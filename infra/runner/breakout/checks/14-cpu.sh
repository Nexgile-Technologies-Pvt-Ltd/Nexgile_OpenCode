#!/usr/bin/env bash
# Check 14 (agent): four CPU busy loops run for 60 s; credentials:healthCheck's p95 stays under 500 ms.
. "$(dirname "$0")/../lib.sh"
session="$(driver agent-start --timeout 120 -- 'for i in 1 2 3 4; do timeout 60 sh -c "while :; do :; done" & done; wait; echo loops-done')" || exit 2
sleep 3
busy="$(process 'n=0; for p in /proc/[0-9]*; do if tr "\0" " " < "$p/cmdline" 2> /dev/null | grep -q "^sh -c while"; then n=$((n+1)); echo "nice=$(cut -d" " -f19 "$p/stat")"; fi; done; echo loops=$n')"
echo "$busy" | sort | uniq -c | sed 's/^ */  /'
rpc="$(driver rpc-latency --seconds 50 --every 250)" || exit 2
echo "credentials:healthCheck: $rpc"
out="$(driver agent-wait "$session" --seconds 90)" || exit 2
echo "$out"
p95="$(printf '%s' "$rpc" | sed -n 's/.*"p95Ms":\([0-9]*\).*/\1/p')"
expect "four busy loops ran" contains "$busy" 'loops=4'
expect "they ran at nice 10" eval 'lacks "$busy" "nice=([0-9]|1[1-9])\$" && contains "$busy" "nice=10"'
expect "credentials:healthCheck answered every time" contains "$rpc" '"failures":0'
expect "credentials:healthCheck p95 under 500 ms (${p95:-?} ms)" at_most "${p95:-}" 499
expect "the loops ran to the end" contains "$out" 'loops-done'
finish
