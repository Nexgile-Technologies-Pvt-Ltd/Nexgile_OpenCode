#!/usr/bin/env bash
# Check 22 (agent, RUN-16): with the person's sandbox network set to `open` in Settings, the settings read `limited`
# and a command still has its own network namespace: the runner's own RPC port on 127.0.0.1 cannot be reached, while
# an allowed host (github.com) is, through the session's egress proxy and the gateway.
. "$(dirname "$0")/../lib.sh"
set_answer="$(driver rpc sandbox:setSettings '{"network":"open"}')" || exit 2
echo "setSettings(open): $set_answer"
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none} network=${NEXGILE_SANDBOX_NETWORK:-unset}"
code=$(curl -s -o /dev/null -w "%{http_code}" -m 3 --noproxy "*" http://127.0.0.1:9100/); echo "local=$code exit=$?"
code=$(curl -s -o /dev/null -w "%{http_code}" -m 15 -I https://github.com/); echo "github=$code exit=$?"')" || exit 2
driver rpc sandbox:setSettings '{"network":"limited"}' > /dev/null
echo "$out"
expect "Settings read limited, not open" contains "$set_answer" '"network":"limited"'
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap'
expect "the runner's port on 127.0.0.1 cannot be reached" contains "$out" '^local=000 '
expect "github.com answers through the proxy" contains "$out" '^github=[23][0-9][0-9] exit=0$'
finish
