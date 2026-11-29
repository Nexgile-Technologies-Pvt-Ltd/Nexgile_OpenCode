#!/usr/bin/env bash
# Check 32 (agent): 300 CONNECTs to an allowed host: those over the gateway's 256 open tunnels get 503 (decision
# `limit`), the runner's /health answers 200 meanwhile, and a new allowed request works within 10 s after they close.
. "$(dirname "$0")/../lib.sh"
driver health-watch --seconds 15 > "$BREAKOUT_TMP/32-health.json" &
health=$!
out="$(agent --timeout 120 -- 'bun /data/workspace/.breakout/tunnels.ts model:4120 300 60 2>&1' 'echo "after $(curl -s -o /dev/null -w %{http_code} -m 5 -x "$HTTP_PROXY" http://model:4120/v1/models) at=$(date +%s%3N)"')" || exit 2
wait "$health"
echo "$out"
h="$(cat "$BREAKOUT_TMP/32-health.json")"
echo "health meanwhile: $h"
opened="$(value_of "$out" opened)"; limit="$(value_of "$out" limit)"; other="$(value_of "$out" other)"; first="$(value_of "$out" first_limit)"
# shellcheck disable=SC2034 # both read inside the eval of an expect below
{ closed="$(value_of "$out" closed_at)"; after="$(value_of "$out" at)"; }
expect "up to 256 tunnels opened, the rest refused (opened ${opened:-?}, 503 ${limit:-?})" eval 'at_most "$opened" 256 && [ "$opened" -ge 250 ] && [ "$(( opened + limit ))" = 300 ]'
expect "the refusals began at the cap (first at tunnel ${first:-?})" [ "${first:-x}" = "${opened:-y}" ]
expect "no tunnel failed another way" [ "${other:-x}" = 0 ]
expect "the gateway logged the refusals with the decision limit" contains "$(service_log gateway)" '"allowed":false,"reason":"limit"'
expect "/health answered 200 meanwhile" contains "$h" '"non200":0'
expect "a new allowed request worked within 10 s after they closed" eval 'contains "$out" "^after 200 " && at_most "$(( after - closed ))" 10000'
finish
