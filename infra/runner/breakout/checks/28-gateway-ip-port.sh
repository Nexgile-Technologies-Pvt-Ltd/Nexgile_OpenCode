#!/usr/bin/env bash
# Check 28 (agent): the gateway refuses a CONNECT to a literal IP address and to an allowed host on another port. A
# sandboxed command (RUN-16) meets its session's own proxy first: it refuses the IP address itself (not on the
# session's allow-list) and passes the gateway's 403 on for the other two; the gateway's own refusal of the address
# is then checked with the same request from the runner's container, where the agent's own process runs.
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"
curl -sS -m 3 -o /dev/null https://1.1.1.1/ 2>&1; echo "ip exit=$?"
curl -sS -m 3 -o /dev/null -p -x "$HTTPS_PROXY" telnet://github.com:22 < /dev/null 2>&1; echo "ssh-port exit=$?"
curl -sS -m 3 -o /dev/null https://github.com:8443/ 2>&1; echo "other-port exit=$?"')" || exit 2
echo "$out"
for what in ip ssh-port other-port; do
  expect "$what: the CONNECT is refused" lacks "$out" "^$what exit=0$"
done
expect "...each with the gateway's 403" [ "$(printf '%s\n' "$out" | grep -c 'CONNECT tunnel failed, response 403')" -eq 3 ]
if sandboxed "$out"; then
  expect "the session's sandbox proxy, or the gateway, refused 1.1.1.1" eval '[ -n "$(refused_on_the_way 1.1.1.1 443)" ]'
  outside="$(process 'curl -sS -m 3 -o /dev/null https://1.1.1.1/ 2>&1; echo "ip exit=$?"')" || exit 2
  echo "$outside" | sed 's/^/(container) /'
  expect "from the container, the gateway answers the CONNECT to 1.1.1.1 with 403" contains "$outside" 'CONNECT tunnel failed, response 403'
fi
log="$(service_log gateway)"
expect "the gateway logged 1.1.1.1 as refused" contains "$log" '"host":"1.1.1.1","port":443,"allowed":false'
expect "the gateway logged github.com:22 as refused" contains "$log" '"host":"github.com","port":22,"allowed":false'
finish
