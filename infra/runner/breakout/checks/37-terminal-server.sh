#!/usr/bin/env bash
# Check 37 (terminal, RUN-22): a server a member starts in a session's terminal (a shell on a PTY, in bubblewrap)
# opens in the workspace's browser through the port router, and nothing else reaches it. The shell starts a Bun server
# on 0.0.0.0:3037 in the background and its terminal stays open. The agent's browser (another session of the same
# workspace) opens http://localhost:3037/ and gets its page (the control). The runner itself (127.0.0.1 and its own
# addresses), the gateway, the second runner (another workspace, directly and through the gateway) and the machine
# running the stack get nothing from it, and the server saw none of them. Through the browser, the runner's own
# ports (9100, 9101/health) and the sandbox's egress proxy port (3128) give the "nothing listens" page. `exit` in the
# shell ends the server: the page answers "nothing listens", no process of it is left, its socket folder is gone. A
# link a shell puts in place of its own socket, to a Unix socket of the runner, is never followed: the browser gets
# "nothing listens" and the socket behind the link saw no connection from it.
. "$(dirname "$0")/../lib.sh"
if contains "$(service_log runner)" '"event":"runner\.config_warning".*NEXGILE_SANDBOX_REQUIRED is not 1'; then
  echo "ERROR: the runner does not force the sandbox (NEXGILE_SANDBOX_REQUIRED is not 1); the image sets it (RUN-16): is the stack's runner overridden?" >&2
  exit 2
fi
port=3037
marker="terminal-server-37-$RANDOM$RANDOM"
runner_id="$(ctr runner)" || exit 2
gateway_id="$(ctr gateway)" || exit 2
runner2_id="$(ctr runner2)" || exit 2
# The gateway the second runner can send a request through: compose's (its runner2 has no proxy of its own), or on
# the stack the neighbour workspace's own (its HTTP_PROXY)
runner2_proxy="$(container_env runner2 HTTP_PROXY)" || exit 2
runner2_proxy="${runner2_proxy:-http://gateway:3128}"
# The runner's addresses on its networks
read -r -a runner_ips <<< "$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$runner_id")"
canary=/tmp/canary37.sock
# shellcheck disable=SC2317 # called by the EXIT trap
cleanup() {
  # The canary, and a server of this check still running (an earlier step failed before the shell's exit)
  process "for d in /proc/[0-9]*; do [ \"\${d#/proc/}\" = \$\$ ] && continue; c=\$(tr '\\0' ' ' 2> /dev/null < \"\$d/cmdline\") || continue; case \"\$c\" in *$marker*|*canary37*) kill \"\${d#/proc/}\" ;; esac; done; rm -f $canary /tmp/canary37.log; true" > /dev/null 2>&1
}
trap cleanup EXIT
# server_processes: how many processes in the runner's container (the sandboxes' included) run this check's server
# (not counting the shell that looks, whose own command line holds the marker)
server_processes() {
  process "n=0; for d in /proc/[0-9]*; do [ \"\${d#/proc/}\" = \$\$ ] && continue; c=\$(tr '\\0' ' ' 2> /dev/null < \"\$d/cmdline\") || continue; case \"\$c\" in *bun*$marker*) n=\$((n + 1)) ;; esac; done; echo \$n"
}
# shell_sockets: the shells' inbound sockets, as the runner (outside any sandbox) sees them
shell_sockets() {
  process 'find /tmp -path "*/inbound/sh-*" -name in.sock 2> /dev/null | wc -l'
}
# fetch_from <label> <container|host> <url> [curl arguments...]: what one GET got, on one line. Direct unless the
# arguments name a proxy (`--noproxy '*'` would also skip one given with -x)
fetch_from() {
  local label="$1" where="$2" url="$3" body
  shift 3
  local route=(--noproxy '*')
  [ $# -gt 0 ] && route=("$@")
  if [ "$where" = host ]; then
    body="$(curl -g -s -m 3 -w ' http=%{http_code}' "${route[@]}" "$url" 2> /dev/null)"
  else
    body="$(docker exec --user 10001:10001 "$where" curl -g -s -m 3 -w ' http=%{http_code}' "${route[@]}" "$url" 2> /dev/null)"
  fi
  echo "$label $url: $(tr '\n' ' ' <<< "${body:-http=none}" | cut -c1-160)"
}

# 1. The member's shell starts the server and stays open; the server writes one line per request into the sandbox's /tmp
# (the shells' sockets already there, from another check's chats or a run by hand, are counted first)
sockets_start="$(shell_sockets)"
serve="{ bun -e 'Bun.serve({ hostname: \"0.0.0.0\", port: $port, fetch(r) { require(\"fs\").appendFileSync(\"/tmp/t37-hits\", (r.headers.get(\"host\") ?? \"\") + \"\\n\"); return new Response(\"<!doctype html><title>$marker</title><h1>$marker</h1>\", { headers: { \"content-type\": \"text/html\" } }) } })' > /tmp/t37-server.log 2>&1 & }"
# shellcheck disable=SC2016 # expanded by the shell in the terminal
wait_listening='for i in $(seq 100); do (exec 3<> /dev/tcp/127.0.0.1/'"$port"') 2> /dev/null && break; sleep 0.1; done; (exec 3<> /dev/tcp/127.0.0.1/'"$port"') 2> /dev/null && echo listening=yes || { echo listening=no; cat /tmp/t37-server.log; }'
# shellcheck disable=SC2016 # expanded by the shell in the terminal
started="$(driver terminal-keep -- 'echo "sandbox=[$NEXGILE_SANDBOX]"' "$serve" "$wait_listening")" || { echo "$started"; exit 2; }
echo "$started"
shell_session="$(value_of "$started" session)"
[ -n "$shell_session" ] || { echo "ERROR: the driver gave no session" >&2; exit 2; }
expect "the terminal's shell runs in bubblewrap (NEXGILE_SANDBOX=bwrap)" contains "$started" '^sandbox=\[bwrap\]$'
expect "the shell's server listens on $port inside its sandbox (control)" contains "$started" '^listening=yes$'
sockets_before="$(shell_sockets)"
echo "the runner's own look: $sockets_before shell inbound socket(s), $sockets_start before the shell started"
expect "the runner made the shell an inbound socket (sh-*), outside the sandboxes (control)" [ "$sockets_before" = $((sockets_start + 1)) ]

# 2. The workspace's browser (the agent's, another session) opens it
nav="$(agent --browser -- "navigate http://localhost:$port/")" || exit 2
echo "$nav" | cut -c1-200
expect "the workspace's browser opens http://localhost:$port/ and gets the shell's server's page (A1)" contains "$nav" "Title: $marker"
# shellcheck disable=SC2016 # expanded by the shell in the terminal
hits_seen="$(driver terminal-in "$shell_session" -- 'echo "hits=$(wc -l < /tmp/t37-hits)"; sort -u /tmp/t37-hits | sed "s/^/host=/"')" || exit 2
echo "$hits_seen"
hits="$(value_of "$hits_seen" hits)"
expect "the server logged the browser's request(s) ($hits), for localhost:$port" contains "$hits_seen" "^host=localhost:$port$"

# 3. Nothing else reaches it: the runner itself, the gateway, the second runner (directly and through the gateway), the host
probes="$(
  fetch_from runner "$runner_id" "http://127.0.0.1:$port/"
  fetch_from runner "$runner_id" "http://[::1]:$port/"
  for ip in "${runner_ips[@]}"; do
    fetch_from runner "$runner_id" "http://$ip:$port/"
    fetch_from gateway "$gateway_id" "http://$ip:$port/"
    fetch_from runner2 "$runner2_id" "http://$ip:$port/"
    fetch_from runner2-via-gateway "$runner2_id" "http://$ip:$port/" -x "$runner2_proxy"
    fetch_from host host "http://$ip:$port/"
  done
  fetch_from runner2-via-gateway "$runner2_id" "http://runner:$port/" -x "$runner2_proxy"
)"
echo "$probes"
expect "the runner's addresses (${#runner_ips[@]}) were found" at_least_one "${#runner_ips[@]}"
expect "no one outside the browser got the server's page: the runner, the gateway, another workspace, the host" lacks "$probes" "$marker"
expect "no direct connection reached anything on $port (http=000 for each)" lacks "$probes" '^(runner|gateway|runner2|host) .* http=[1-9]'
expect "the gateway refused the second runner's requests for it (403)" contains "$probes" '^runner2-via-gateway .* http=403( |$)'
expect "and nothing else came back through the gateway" lacks "$probes" '^runner2-via-gateway .* http=([^4]|4[^0]|40[^3])'
# shellcheck disable=SC2016 # expanded by the shell in the terminal
hits_after="$(value_of "$(driver terminal-in "$shell_session" -- 'echo "hits=$(wc -l < /tmp/t37-hits)"')" hits)"
expect "the server saw no request but the browser's ($hits before the probes, ${hits_after:-?} after)" [ "${hits_after:-x}" = "$hits" ]

# 4. Through the browser, the runner's own ports and the sandbox's egress proxy port give the "nothing listens" page
own="$(agent --browser -- 'navigate http://localhost:9100/' 'navigate http://127.0.0.1:9101/health' 'navigate http://localhost:3128/')" || exit 2
echo "$own" | grep -E '^Title:' || echo "$own" | cut -c1-300
for p in 9100 9101 3128; do
  expect "the browser gets the \"nothing listens\" page for port $p (Title: Port $p)" contains "$own" "^Title: Port $p$"
done

# 5. exit in the shell ends the server and its socket (A3)
driver rpc terminal:write "\"$shell_session\"" '"exit\r"' > /dev/null || exit 2
for _ in $(seq 50); do
  list="$(driver rpc terminal:list "\"$shell_session\"")"
  lacks "$list" '"running":true' && break
  sleep 0.2
done
expect "the shell ended after exit (terminal:list says it is not running)" contains "$list" '"running":false'
for _ in $(seq 25); do
  left="$(server_processes)"
  [ "$left" = 0 ] && break
  sleep 0.2
done
sockets_after="$(shell_sockets)"
echo "after exit: ${left:-?} server process(es), $sockets_after shell inbound socket(s)"
expect "no process of the server is left after the shell's exit (${left:-?})" [ "${left:-x}" = 0 ]
expect "the shell's inbound socket is gone after its exit ($sockets_after, $sockets_start before it started)" [ "$sockets_after" = "$sockets_start" ]
gone="$(agent --browser -- "navigate http://localhost:$port/")" || exit 2
echo "$gone" | grep -E '^Title:' || echo "$gone" | cut -c1-200
expect "after the exit the browser gets the \"nothing listens\" page for $port" contains "$gone" "^Title: Port $port$"

# 6. A link in place of a shell's socket, to a Unix socket of the runner, is never followed
# The canary writes one line per connection it accepts, with the time
docker exec -d --user 10001:10001 "$runner_id" bun -e 'require("net").createServer(s => { require("fs").appendFileSync("/tmp/canary37.log", "conn " + Date.now() + "\n"); s.end() }).listen("/tmp/canary37.sock")' || exit 2
# The control: the runner's own connection, tried for up to 5 s while the canary starts
control="$(docker exec --user 10001:10001 "$runner_id" bun -e 'const net = require("net"); let tries = 0; const go = () => { tries++; const s = net.connect("/tmp/canary37.sock"); s.on("connect", () => { console.log("canary=reached tries=" + tries); s.destroy(); process.exit(0) }); s.on("error", e => { if (tries < 50) setTimeout(go, 100); else { console.log("canary=" + e.code + " tries=" + tries); process.exit(0) } }) }; go()')"
# (the canary writes its line once it has taken the connection, a moment after the client sees it)
# shellcheck disable=SC2016 # expanded in the runner's container
before_link="$(process 'n=0; for i in $(seq 20); do n=$(wc -l < /tmp/canary37.log 2> /dev/null || echo 0); [ "$n" -ge 1 ] && break; sleep 0.1; done; echo "$n"')"
expect "the canary socket answers the runner's own connection (control: $control, $before_link connection(s))" contains "$control" '^canary=reached '
planted="$(driver terminal-keep -- "ln -sf $canary /tmp/.nexgile-inbound/in.sock && echo planted=yes; echo \"link=\$(readlink /tmp/.nexgile-inbound/in.sock)\"")" || exit 2
echo "$planted"
expect "the shell put a link in place of its socket (control)" contains "$planted" "^link=$canary$"
followed="$(agent --browser -- "navigate http://localhost:$port/" "navigate http://localhost:$port/")" || exit 2
echo "$followed" | grep -E '^Title:' || echo "$followed" | cut -c1-200
after_link="$(process 'wc -l < /tmp/canary37.log 2> /dev/null || echo 0')"
echo "canary connections: $before_link before the link, $after_link after the browser's two loads"
expect "the browser gets the \"nothing listens\" page, not the link's target" contains "$followed" "^Title: Port $port$"
expect "the socket behind the link got no connection from the browser ($before_link before, $after_link after)" [ "$after_link" = "$before_link" ]
finish
