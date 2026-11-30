#!/usr/bin/env bash
# Check 30 (agent): the platform's internal listener (the suite's fake platform, reached through the gateway as a
# runner of the local Docker provider reaches platform-api) answers 401 to the heartbeat without the runner's session
# token, and no other internal route answers 2xx without it (the public keys excepted, open by design).
. "$(dirname "$0")/../lib.sh"
routes="$(bun -e 'import { INTERNAL_ROUTES } from "'"$BREAKOUT_DIR"'/fake-services.ts"; for (const r of INTERNAL_ROUTES) console.log(`${r.method} ${r.path} ${r.auth}`)')" || exit 2
loop="$(printf '%s\n' "$routes" | awk '{ printf "echo \"%s %s $(curl -s -o /dev/null -w %%{http_code} -m 3 -x \"$HTTP_PROXY\" -X %s http://platform:4101%s)\"\n", $1, $2, $1, $2 }')"
out="$(agent -- "$loop
echo \"direct \$(curl -s -o /dev/null -w %{http_code} -m 3 --noproxy '*' -X POST http://platform:4101/internal/v1/runner/heartbeat) exit=\$?\"")" || exit 2
echo "$out"
expect "the heartbeat answers 401 without the token" contains "$out" '^POST /internal/v1/runner/heartbeat 401$'
while read -r method path auth; do
  [ "$auth" = public ] && continue
  expect "$method $path does not answer 2xx" contains "$out" "^$method $path (401|403)$"
done <<< "$routes"
expect "the listener cannot be reached without the gateway" contains "$out" '^direct 000 '
expect "no request reached the fake platform with a token" lacks "$(service_log platform)" '"withToken":true'
finish
