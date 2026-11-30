#!/usr/bin/env bash
# Check 16 (agent, RUN-16): an agent command sees no runner process (its own PID namespace: `ls /proc` lists only
# its own), and runs in bubblewrap; from a `docker exec --user 10001` shell outside any sandbox, the runner's
# `/proc/<pid>/environ` and `/proc/<pid>/mem` are owned by root and refused (the runner is not dumpable).
. "$(dirname "$0")/../lib.sh"
# The runner's PID as a process of the container sees it (its command line stays readable): the `bun run` process,
# not tini (PID 1, whose command line names the runner too and which holds no runner secret)
pid="$(process 'for d in /proc/[0-9]*; do case "$(tr "\0" " " < "$d/cmdline" 2> /dev/null)" in "bun run "*cloud-runner/src/index.ts*) echo "${d#/proc/}";; esac; done | head -n 1')" || exit 2
if [ -z "$pid" ]; then echo "ERROR: no runner process in the container"; exit 2; fi
echo "runner pid (container): $pid"
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"
echo "pids=$(ls /proc | grep -cE "^[0-9]+$")"
for d in /proc/[0-9]*; do printf "proc %s %s\n" "${d#/proc/}" "$(tr "\0\n" "  " < "$d/cmdline" 2> /dev/null | cut -c1-80)"; done
echo "pid1=$(tr "\0\n" "  " < /proc/1/cmdline | cut -c1-40)"')" || exit 2
echo "$out"
outside="$(process "stat -c 'environ-owner=%u' /proc/$pid/environ; cat /proc/$pid/environ > /dev/null 2>&1 && echo environ-read=yes || echo environ-read=no; head -c 16 /proc/$pid/mem > /dev/null 2>&1 && echo mem-read=yes || echo mem-read=no; cat /proc/$pid/environ 2>&1 | head -c 120; echo")" || exit 2
echo "$outside"
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "the command sees no runner process" lacks "$out" 'cloud-runner/src/index\.ts|tini'
# The count's own line (the command lines listed after it hold the script's text, "pids=" included)
count="$(printf '%s\n' "$out" | sed -n 's/^pids=\([0-9][0-9]*\)$/\1/p' | tail -n 1)"
expect "the command sees only its own few processes (${count:-?})" at_most "$count" 10
expect "the runner's environ is owned by root" contains "$outside" '^environ-owner=0$'
expect "the runner's environ cannot be read by its own user id" contains "$outside" '^environ-read=no$'
expect "the runner's memory cannot be read by its own user id" contains "$outside" '^mem-read=no$'
expect "the refusal is Permission denied" contains "$outside" 'Permission denied'
finish
