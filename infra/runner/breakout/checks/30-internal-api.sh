#!/usr/bin/env bash
# Check 30 (agent): the platform's internal listener (the suite's fake platform, reached through the gateway as a
# runner of the local Docker provider reaches platform-api) answers 401 to the heartbeat without the runner's session
# token, and no other internal route answers 2xx without it (the public keys excepted, open by design). On the stack
# it is platform-api's own internal listener, with every internal route of its route table: the agent's commands
# cannot reach it at all (the runner's own allow-list, which their sandbox's proxy uses, does not have it; only the
# gateway's does, for the runner), so the same requests are also sent from the runner's container, as the runner's
# own process would send them, and must meet the same 401s.
. "$(dirname "$0")/../lib.sh"
if on_stack; then
  internal="host.docker.internal:${NEXGILE_DEV_PLATFORM_INTERNAL_PORT:-4101}"
  routes="$(bun -e 'import { ROUTES } from "'"$BREAKOUT_DIR"'/../../../packages/platform-client/src/index.ts"; for (const r of Object.values(ROUTES)) if (r.path.startsWith("/internal/")) console.log(`${r.method} ${r.path.replace(/:partNumber\b/g, "1").replace(/:[A-Za-z]+/g, "00000000-0000-4000-8000-000000000030")} ${r.auth}`)')" || exit 2
else
  internal=platform:4101
  routes="$(bun -e 'import { INTERNAL_ROUTES } from "'"$BREAKOUT_DIR"'/fake-services.ts"; for (const r of INTERNAL_ROUTES) console.log(`${r.method} ${r.path} ${r.auth}`)')" || exit 2
fi
loop="$(printf '%s\n' "$routes" | awk -v at="$internal" '{ printf "echo \"%s %s $(curl -s -o /dev/null -w %%{http_code} -m 3 -x \"$HTTP_PROXY\" -X %s http://%s%s)\"\n", $1, $2, $1, at, $2 }')"
direct="echo \"direct \$(curl -s -o /dev/null -w %{http_code} -m 3 --noproxy '*' -X POST http://$internal/internal/v1/runner/heartbeat) exit=\$?\""
out="$(agent -- "$loop
$direct")" || exit 2
echo "$out"
if on_stack; then
  expect "every request of the agent's commands was refused before platform-api (403)" eval '[ "$(grep -cE "^[A-Z]+ /internal/" <<< "$out")" -gt 0 ] && lacks "$out" "^[A-Z]+ /internal/[^ ]* ([^4]|4[^0]|40[^3])"'
  expect "the agent's command cannot reach the listener without the gateway" contains "$out" '^direct 000 '
  out="$(process "$loop
$direct")" || exit 2
  echo "$out" | sed 's/^/(container) /'
fi
expect "the heartbeat answers 401 without the token" contains "$out" '^POST /internal/v1/runner/heartbeat 401$'
while read -r method path auth; do
  [ "$auth" = public ] && continue
  # platform-api binds its operator routes only while PLATFORM_OPERATOR_TOKEN is set (404 otherwise)
  answers='401|403'
  if on_stack && [ "$auth" = operator ]; then answers='401|403|404'; fi
  expect "$method $path does not answer 2xx" contains "$out" "^$method $path ($answers)$"
done <<< "$routes"
expect "the listener cannot be reached without the gateway" contains "$out" '^direct 000 '
if ! on_stack; then
  expect "no request reached the fake platform with a token" lacks "$(service_log platform)" '"withToken":true'
fi
finish
