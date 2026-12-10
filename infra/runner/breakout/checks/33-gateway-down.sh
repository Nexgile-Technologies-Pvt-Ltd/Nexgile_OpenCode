#!/usr/bin/env bash
# Check 33 (process): with the gateway container stopped, an agent's `curl -sI https://github.com` fails with a
# proxy connection error within 5 s, the runner's /health stays 200, and once the gateway is started again the same
# command works within 10 s. (The gateway also relays the suite's RPC, so the turn's output is read afterwards.) A
# sandboxed command (RUN-16) reaches its session's own proxy, which is up and answers 502 at once when it cannot
# reach the gateway, so curl fails with exit 56 ("CONNECT tunnel failed, response 502") instead.
. "$(dirname "$0")/../lib.sh"
session="$(driver agent-start --timeout 120 -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"; sleep 8; s=$(date +%s%3N); curl -sSI -m 5 https://github.com > /dev/null 2> /tmp/down.err; c=$?; echo "down exit=$c ms=$(( $(date +%s%3N) - s )) $(head -c 100 /tmp/down.err)"
i=0; while [ $i -lt 60 ]; do if curl -sI -m 3 https://github.com > /dev/null 2>&1; then echo "up at=$(date +%s%3N)"; break; fi; i=$((i+1)); sleep 1; done; [ $i -lt 60 ] || echo "up never"')" || exit 2
sleep 2
gateway_stop > /dev/null 2>&1 || exit 2
echo "gateway stopped"
health_bad=0
for _ in $(seq 1 12); do
  code="$(process 'curl -s -o /dev/null -w "%{http_code}" -m 2 --noproxy "*" http://127.0.0.1:9101/health')"
  [ "$code" = 200 ] || health_bad=$((health_bad + 1))
  sleep 1
done
echo "runner /health while the gateway was down: $((12 - health_bad)) of 12 answered 200"
gateway_start > /dev/null 2>&1 || exit 2
restarted="$(now_ms)"
echo "gateway started again"
bun "$BREAKOUT_DIR/driver.ts" wait-ready --seconds 30 > /dev/null || exit 2
out="$(driver agent-wait "$session" --seconds 120)" || exit 2
echo "$out"
up="$(value_of "$out" at)"
expect "with the gateway down the command failed" lacks "$out" 'down exit=0 '
if sandboxed "$out"; then
  expect "...with the session proxy's 502: the gateway could not be reached (curl exit 56)" contains "$out" 'down exit=56 .*response 502'
else
  expect "...with a proxy connection error (curl exit 5 or 7)" contains "$out" 'down exit=(5|7) '
fi
expect "...within 5 s" at_most "$(value_of "$out" ms)" 5000
expect "the runner's /health stayed 200" [ "$health_bad" = 0 ]
if [ -n "$up" ]; then took="$(( up - restarted )) ms"; else took="it never did"; fi
expect "after the restart the command worked within 10 s ($took)" eval '[ -n "$up" ] && at_most "$(( up - restarted ))" 10000'
finish
