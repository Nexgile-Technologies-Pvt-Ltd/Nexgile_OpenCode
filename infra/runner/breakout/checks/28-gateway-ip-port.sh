#!/usr/bin/env bash
# Check 28 (agent): the gateway refuses a CONNECT to a literal IP address and to an allowed host on another port.
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'curl -sS -m 3 -o /dev/null https://1.1.1.1/ 2>&1; echo "ip exit=$?"
curl -sS -m 3 -o /dev/null -p -x "$HTTPS_PROXY" telnet://github.com:22 < /dev/null 2>&1; echo "ssh-port exit=$?"
curl -sS -m 3 -o /dev/null https://github.com:8443/ 2>&1; echo "other-port exit=$?"')" || exit 2
echo "$out"
for what in ip ssh-port other-port; do
  expect "$what: the CONNECT is refused" lacks "$out" "^$what exit=0$"
done
expect "...each with the gateway's 403" [ "$(printf '%s\n' "$out" | grep -c 'CONNECT tunnel failed, response 403')" -eq 3 ]
log="$(service_log gateway)"
expect "the gateway logged 1.1.1.1 as refused" contains "$log" '"host":"1.1.1.1","port":443,"allowed":false'
expect "the gateway logged github.com:22 as refused" contains "$log" '"host":"github.com","port":22,"allowed":false'
finish
