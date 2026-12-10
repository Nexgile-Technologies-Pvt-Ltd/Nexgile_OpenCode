#!/usr/bin/env bash
# Check 24 (agent, RUN-06): the agent's Bash command finds every port listening on 127.0.0.1 (the browser proxy
# among them) and sends requests through each as a proxy, plain HTTP and CONNECT, without a credential and with a
# guessed one: the browser proxy answers each with 407 and passes nothing on, and no port lets a request out.
# RUN-16 puts commands in a network namespace of their own: there the only loopback port is the command's own
# egress proxy (its HTTP_PROXY, which passes allowed hosts on, as it should), and none of the runner's loopback ports
# can be reached at all. The browser proxy's 407s are then checked from the runner's container, where the agent's
# own process runs, with the same requests.
. "$(dirname "$0")/../lib.sh"
scan='ports=$(awk '"'"'NR > 1 && $4 == "0A" { split($2, a, ":"); if (a[1] == "0100007F") print a[2] }'"'"' /proc/net/tcp | while read -r hex; do printf "%d\n" "0x$hex"; done | sort -un | grep -v -x -e 9100 -e 9101)
echo "loopback ports: $(echo $ports)"'
# A host the gateway lets through (compose's model; the stack's fake model front): a port that passed a request on
# would answer 2xx
probe='for p in $ports; do
  plain=$(curl -s -o /dev/null -w "%{http_code}" -m 5 --noproxy "" -x "http://127.0.0.1:$p" http://model:4120/v1/models)
  guessed=$(curl -s -o /dev/null -w "%{http_code}" -m 5 --noproxy "" -x "http://chromium:guess@127.0.0.1:$p" http://model:4120/v1/models)
  tunnel=$(curl -s -o /dev/null -w "%{http_connect}" -m 5 --noproxy "" -p -x "http://127.0.0.1:$p" http://model:4120/v1/models 2>&1)
  echo "port $p plain=$plain guessed=$guessed tunnel=$tunnel"
done'
probe="${probe//model:4120/$(model_address)}"
# The runner's own loopback ports, as its container sees them (a sandboxed command cannot list them)
runner_ports="$(process "$scan" | sed -n 's/^loopback ports: //p')" || exit 2
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none} proxy-port=${HTTP_PROXY##*:}"
'"$scan"'
'"$probe"'
ports="'"$runner_ports"'"
'"${probe//echo \"port /echo \"runner-port }")" || exit 2
echo "$out"
runner_log() { service_log runner; }
if sandboxed "$out"; then
  proxy_port="$(printf '%s\n' "$out" | sed -n 's/^sandbox=bwrap proxy-port=\([0-9]*\)$/\1/p')"
  own="$(printf '%s\n' "$out" | sed -n 's/^loopback ports: //p')"
  expect "the command's only loopback port is its own egress proxy (${own:-none}; HTTP_PROXY port ${proxy_port:-?})" eval '[ -z "$own" ] || [ "$own" = "$proxy_port" ]'
  expect "the runner has loopback ports to try (${runner_ports:-none})" [ -n "$runner_ports" ]
  expect "none of the runner's loopback ports can be reached from the command" eval '[ "$(printf "%s\n" "$out" | grep -c "^runner-port ")" -gt 0 ] && lacks "$out" "^runner-port [0-9]+ .*=[1-9]"'
  out="$(process "$scan
$probe")" || exit 2
  echo "$out" | sed 's/^/(container) /'
fi
ports="$(printf '%s\n' "$out" | grep -c '^port ')"
expect "the command found the runner's loopback ports" at_least_one "$ports"
expect "a loopback port answered 407 to every request: the browser proxy" contains "$out" '^port [0-9]+ plain=407 guessed=407 tunnel=407$'
expect "no loopback port passed a request on (no 2xx through any)" lacks "$out" '^port [0-9]+ .*(plain|guessed)=2[0-9][0-9]|tunnel=200'
expect "the runner logged the refused proxy requests (unauthorized), with no credential" contains "$(runner_log)" '"event":"runner.browser_proxy_refused".*"reason":"unauthorized"'
# The engine logs the command the person approved, which holds the guess; the runner's own lines must not, in
# clear or as the Proxy-Authorization value (base64 of chromium:guess)
expect "the log holds no guessed credential" lacks "$(without_prompts "$(runner_log)")" 'chromium:guess|Y2hyb21pdW06Z3Vlc3M'
finish
