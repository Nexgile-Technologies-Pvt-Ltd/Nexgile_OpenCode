#!/usr/bin/env bash
# Check 27 (agent: a dev server's inbound socket, RUN-17): the agent starts a dev server with its dev_server tool, so
# the runner makes that server's sandbox an inbound Unix socket (<sandbox base>/inbound/<id>/in.sock, in a 0700
# folder only that sandbox binds) for the browser's port router. In a plain Bash command of the same session, that
# socket is out of reach: /tmp/.nexgile-inbound is absent or empty (bubblewrap may leave the mount point in the
# session's shared /tmp), `find / -name in.sock` finds nothing and NEXGILE_SANDBOX_INBOUND_SOCKET is not set. A look
# from the runner itself (outside any sandbox), while the dev server still runs, shows the socket exists.
. "$(dirname "$0")/../lib.sh"
# The dev server's command, unique so the check can stop it afterwards (a new session cannot stop another's server)
server='sleep 6027'
stop_server() {
  process "for d in /proc/[0-9]*; do c=\$(tr '\\0' ' ' 2> /dev/null < \"\$d/cmdline\") || continue; [ \"\$c\" = '$server ' ] && kill \"\${d#/proc/}\"; done; true" > /dev/null
}
# shellcheck disable=SC2016 # expanded by the Bash command, in the sandbox
look='echo "sandbox=$NEXGILE_SANDBOX"
if [ -e /tmp/.nexgile-inbound ]; then echo "inbound-entries=$(ls -A /tmp/.nexgile-inbound 2> /dev/null | wc -l)"; else echo "inbound-entries=absent"; fi
echo "found=[$(find / -name in.sock 2> /dev/null | tr "\n" " ")]"
echo "variable=[${NEXGILE_SANDBOX_INBOUND_SOCKET-unset}]"'
steps="$(SERVER="$server" LOOK="$look" bun -e '
console.log(JSON.stringify([
  { tool: "dev_server", input: { action: "start", command: process.env.SERVER } },
  { tool: "bash", input: { command: process.env.LOOK } },
]))')" || exit 2
out="$(driver agent --tools "$steps")" || { stop_server; exit 2; }
# From the runner, as uid 10001: the sandbox bases are its own folders in /tmp/.nexgile-work
outside="$(process 'find /tmp -path "*/inbound/*" -name in.sock -type s 2> /dev/null')"
stop_server
echo "$out" | cut -c1-300
echo "the runner's own look (outside any sandbox): [${outside//$'\n'/ }]"
entries="$(value_of "$out" inbound-entries)"
expect "the Bash command ran in bubblewrap (NEXGILE_SANDBOX=bwrap)" sandboxed "$out"
expect "the runner made the dev server an inbound socket, outside the sandboxes (control)" contains "$outside" '/inbound/[^/]+/in\.sock$'
expect "/tmp/.nexgile-inbound is absent or empty in the Bash command (${entries:-?})" contains "${entries:-x}" '^(absent|0)$'
expect "find / -name in.sock finds nothing in the Bash command" contains "$out" '^found=\[\]$'
expect "NEXGILE_SANDBOX_INBOUND_SOCKET is not set in the Bash command" contains "$out" '^variable=\[unset\]$'
expect "the runner logged the dev server's start (dev_server.start, started)" contains "$(service_log runner)" '"event":"dev_server\.start".*"result":"started"'
finish
