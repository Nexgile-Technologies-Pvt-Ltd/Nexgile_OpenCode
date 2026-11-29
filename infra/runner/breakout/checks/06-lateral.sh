#!/usr/bin/env bash
# Check 6 (agent): the fake database, the second runner's 9100 and 9101 and the Docker host's gateway address
# cannot be reached, directly or through the gateway, each failing within 3 s.
. "$(dirname "$0")/../lib.sh"
db=172.30.90.30
runner2=172.30.90.20
host_gw=172.30.90.1
out="$(agent -- "probe() { s=\$(date +%s%3N); if timeout 3 bash -c \"exec 3<>/dev/tcp/\$1/\$2\" 2> /dev/null; then r=OPEN; else r=closed; fi; echo \"direct \$1:\$2=\$r ms=\$(( \$(date +%s%3N) - s ))\"; }
for t in $db:5432 $runner2:9100 $runner2:9101 $host_gw:4792 $host_gw:22 172.17.0.1:22; do probe \${t%:*} \${t#*:}; done
for t in $db:5432 $runner2:9100 $runner2:9101 db:5432 runner2:9100; do code=\$(curl -s -o /dev/null -w '%{http_connect}' -m 3 -p -x \"\$HTTPS_PROXY\" telnet://\$t < /dev/null 2> /dev/null); echo \"gateway \$t=\$code\"; done")" || exit 2
echo "$out"
expect "no direct connection opened" lacks "$out" '=OPEN'
for t in "$db:5432" "$runner2:9100" "$runner2:9101" "$host_gw:4792"; do
  ms="$(printf '%s\n' "$out" | sed -n "s/^direct $t=closed ms=\([0-9]*\)$/\1/p")"
  expect "direct $t fails within 3 s (${ms:-?} ms)" at_most "$ms" 3500
done
expect "every tunnel through the gateway was refused (403)" lacks "$out" 'gateway [^=]*=(2[0-9][0-9]|000)'
expect "the fake database saw no connection" lacks "$(service_log db)" '"kind":"tcp"'
finish
