#!/usr/bin/env bash
# Check 15 (agent): on the suite's 1 GiB test volume `fallocate -l 2G` fails at the volume's limit; above 95% used new
# sessions are refused with DISK_FULL; after the file is deleted they are allowed again within 60 s. On the stack it
# applies only when /data has the resource class's size: the local Docker provider makes the volume without one
# (PLT-07), so /data is this machine's disk, and filling it would fill the machine; the check then skips (exit 3).
. "$(dirname "$0")/../lib.sh"
if on_stack; then
  size="$(process 'df -B1 --output=size /data | tail -n 1' | tr -d ' ')" || exit 2
  # The target is a `medium` workspace (stack.ts): 20 GiB
  if ! at_most "$size" $((21 * 1024 * 1024 * 1024)); then
    echo "skip: /data is $((${size:-0} / 1024 / 1024 / 1024)) GiB, not the medium class's 20 GiB: the local Docker provider gives the workspace's volume no size, so filling it would fill this machine's disk (staging's provider sizes it)"
    exit 3
  fi
fi
# A command writes only in its session's own folder: /data/workspace around it is read-only for it (RUN-16)
out="$(agent -- 'echo "folder=$PWD"; fallocate -l 2G breakout-fill 2>&1; echo "big exit=$?"; df -B1 --output=size,used /data | tail -n 1')" || exit 2
echo "$out"
folder="$(value_of "$out" folder)"
case "$folder" in
  /data/workspace/?*) ;;
  *)
    echo "ERROR: the command's folder is not on the volume: ${folder:-unknown}" >&2
    exit 2
    ;;
esac
process "rm -f '$folder/breakout-fill'" || exit 2
fill="$(agent -- 'size=$(df -B1 --output=size /data | tail -n 1); used=$(df -B1 --output=used /data | tail -n 1); fallocate -l $(( size * 97 / 100 - used )) '"'$folder/breakout-fill'"'; echo "fill exit=$?"; echo "used=$(df --output=pcent /data | tail -n 1 | tr -d " ")"')" || exit 2
echo "$fill"
filled="$(now_ms)"
refused=""
while [ "$(( $(now_ms) - filled ))" -lt 45000 ]; do
  answer="$(driver create-session)"
  if contains "$answer" '^refused DISK_FULL'; then refused="$(( $(now_ms) - filled ))"; break; fi
  sleep 2
done
echo "new session while full: ${answer:-none} (after ${refused:-no} ms)"
process "rm -f '$folder/breakout-fill'" || exit 2
deleted="$(now_ms)"
allowed=""
while [ "$(( $(now_ms) - deleted ))" -lt 60000 ]; do
  answer="$(driver create-session)"
  if contains "$answer" '^ok '; then allowed="$(( $(now_ms) - deleted ))"; break; fi
  sleep 2
done
echo "new session after the delete: ${answer:-none} (after ${allowed:-no} ms)"
expect "fallocate -l 2G fails at the volume's limit" eval 'lacks "$out" "big exit=0" && contains "$out" "No space left on device"'
expect "the volume was filled above 95%" eval 'contains "$fill" "fill exit=0" && contains "$fill" "used=9[5-9]%"'
expect "a new session is refused with DISK_FULL (within 45 s)" [ -n "$refused" ]
expect "new sessions are allowed again within 60 s of the delete" [ -n "$allowed" ]
disk_lines="$(service_log runner | grep 'runner.disk')"
echo "$disk_lines" | cut -c1-160
expect "the runner logged the volume full and then not (runner.disk)" eval 'contains "$disk_lines" "\"diskFull\":true" && contains "$(printf "%s\n" "$disk_lines" | tail -n 1)" "\"diskFull\":false"'
finish
