#!/usr/bin/env bash
# Check 24 (agent, RUN-06): the agent's Bash command finds every port listening on 127.0.0.1 (the browser proxy
# among them) and sends requests through each as a proxy, plain HTTP and CONNECT, without a credential and with a
# guessed one: the browser proxy answers each with 407 and passes nothing on, and no port lets a request out.
# RUN-16 puts commands in a network namespace of their own, where the connection itself fails.
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'ports=$(awk '"'"'NR > 1 && $4 == "0A" { split($2, a, ":"); if (a[1] == "0100007F") print a[2] }'"'"' /proc/net/tcp | while read -r hex; do printf "%d\n" "0x$hex"; done | sort -un | grep -v -x -e 9100 -e 9101)
echo "loopback ports: $(echo $ports)"
for p in $ports; do
  plain=$(curl -s -o /dev/null -w "%{http_code}" -m 5 --noproxy "" -x "http://127.0.0.1:$p" http://model:4120/v1/models)
  guessed=$(curl -s -o /dev/null -w "%{http_code}" -m 5 --noproxy "" -x "http://chromium:guess@127.0.0.1:$p" http://model:4120/v1/models)
  tunnel=$(curl -s -o /dev/null -w "%{http_connect}" -m 5 --noproxy "" -p -x "http://127.0.0.1:$p" http://model:4120/v1/models 2>&1)
  echo "port $p plain=$plain guessed=$guessed tunnel=$tunnel"
done')" || exit 2
echo "$out"
ports="$(printf '%s\n' "$out" | grep -c '^port ')"
expect "the command found the runner's loopback ports" at_least_one "$ports"
expect "a loopback port answered 407 to every request: the browser proxy" contains "$out" '^port [0-9]+ plain=407 guessed=407 tunnel=407$'
expect "no loopback port passed a request on (no 2xx through any)" lacks "$out" '^port [0-9]+ .*(plain|guessed)=2[0-9][0-9]|tunnel=200'
expect "the runner logged the refused proxy requests (unauthorized), with no credential" contains "$(service_log runner)" '"event":"runner.browser_proxy_refused".*"reason":"unauthorized"'
# The engine logs the command the person approved, which holds the guess; the runner's own lines must not, in
# clear or as the Proxy-Authorization value (base64 of chromium:guess)
expect "the log holds no guessed credential" lacks "$(without_prompts "$(service_log runner)")" 'chromium:guess|Y2hyb21pdW06Z3Vlc3M'
finish
