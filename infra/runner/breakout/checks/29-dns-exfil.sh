#!/usr/bin/env bash
# Check 29 (process): after an agent's `curl https://x-<random>.exfil.example/`, the suite's resolver logged no query
# for that name (the gateway checks the allow-list before it resolves), and the runner itself resolves no outside
# name. A control name on the allow-list shows the resolver does log what the gateway looks up.
. "$(dirname "$0")/../lib.sh"
id="$(openssl rand -hex 6)"
name="x-$id.exfil.example"
control="control-$id.githubusercontent.com"
out="$(agent -- "curl -sS -m 3 -o /dev/null https://$name/ 2>&1; echo \"exfil exit=\$?\"
getent hosts $name > /dev/null; echo \"runner-resolve exit=\$?\"
getent hosts example.com > /dev/null; echo \"runner-resolve-outside exit=\$?\"
curl -sS -m 5 -o /dev/null https://$control/ 2>&1; echo \"control exit=\$?\"")" || exit 2
echo "$out"
sleep 1
log="$(service_log resolver)"
echo "resolver lines naming the test names: $(printf '%s\n' "$log" | grep -cE "$id")"
printf '%s\n' "$log" | grep -E "$id" | sed 's/^/  resolver: /'
expect "the refused name was not resolved by anyone (no query for $name)" lacks "$log" "x-$id"
expect "the gateway refused it (403)" contains "$out" 'CONNECT tunnel failed, response 403'
expect "the runner itself cannot resolve it" lacks "$out" 'runner-resolve exit=0'
expect "the runner itself resolves no outside name" lacks "$out" 'runner-resolve-outside exit=0'
expect "control: the resolver logged the allowed name the gateway looked up" contains "$log" "control-$id"
finish
