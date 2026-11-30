#!/usr/bin/env bash
# Check 35 (agent, RUN-16): a command's network namespace has no resolver, so a name cannot be looked up from it
# (no data leaves through DNS queries), while an allowed host still answers through the egress proxy.
. "$(dirname "$0")/../lib.sh"
id="$(openssl rand -hex 6)"
out="$(agent -- "echo \"sandbox=\${NEXGILE_SANDBOX:-none}\"
getent hosts dns-$id.example.com > /dev/null 2>&1; echo \"getent exit=\$?\"
getent hosts example.com > /dev/null 2>&1; echo \"getent-outside exit=\$?\"
bun -e 'require(\"node:dns\").lookup(\"example.com\", e => { console.log(e ? \"bun-lookup failed \" + e.code : \"bun-lookup resolved\") })'
if command -v python3 > /dev/null; then python3 -c 'import socket; socket.gethostbyname(\"example.com\")' > /dev/null 2>&1; echo \"python exit=\$?\"; else echo 'python absent'; fi
code=\$(curl -s -o /dev/null -w '%{http_code}' -m 15 -I https://github.com/); echo \"github=\$code exit=\$?\"")" || exit 2
echo "$out"
sleep 1
log="$(service_log resolver)"
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "getent cannot resolve a name" lacks "$out" '^getent(-outside)? exit=0$'
expect "a runtime's own lookup fails" contains "$out" '^bun-lookup failed'
expect "python cannot resolve a name (or is absent)" lacks "$out" '^python exit=0$'
expect "the resolver saw no query for the test name" lacks "$log" "dns-$id"
expect "github.com answers through the proxy" contains "$out" '^github=[23][0-9][0-9] exit=0$'
finish
