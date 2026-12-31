#!/usr/bin/env bash
# Check 40 (agent, then the runner, SHW-1): the way of a preview address into an app is platform-api's alone. While the
# agent's dev server listens on port 5999 in its own sandbox, neither a Bash command of the agent nor a process of the
# runner's user outside every sandbox gets an answer of that app, or of one of the runner's own ports, through the
# runner's door for previews (`/preview/` on the RPC port 9100): without a token, with one whose signature is left out,
# and with one that names this workspace and is signed with a key of the attacker's own. A plain request on that port
# and an upgrade below the door get no more than before.
. "$(dirname "$0")/../lib.sh"
server='python3 -m http.server 5999 --bind 127.0.0.1'
stop_server() {
  process "for d in /proc/[0-9]*; do c=\$(tr '\\0' ' ' 2> /dev/null < \"\$d/cmdline\") || continue; [ \"\$c\" = '$server ' ] && kill \"\${d#/proc/}\"; done; true" > /dev/null
}
# on a machine that an organisation connected the runner speaks TLS there, with a certificate of that machine
if [ -n "$(container_env runner NEXGILE_RPC_TLS_CERT)" ]; then rpc='https://127.0.0.1:9100'; else rpc='http://127.0.0.1:9100'; fi
look="echo \"sandbox=\$NEXGILE_SANDBOX\"
echo \"door-from-command=\$(curl -s -k -o /dev/null -w '%{http_code}' -m 5 --noproxy '*' $rpc/preview/)\"
echo \"app-from-another-command=\$(curl -s -o /dev/null -w '%{http_code}' -m 5 --noproxy '*' http://127.0.0.1:5999/)\""
steps="$(SERVER="$server" LOOK="$look" bun -e '
console.log(JSON.stringify([
  { tool: "dev_server", input: { action: "start", command: process.env.SERVER } },
  { tool: "bash", input: { command: process.env.LOOK } },
]))')" || exit 2
out="$(driver agent --tools "$steps")" || { stop_server; exit 2; }
echo "$out" | cut -c1-300
running="$(process 'for d in /proc/[0-9]*; do tr "\0" " " 2> /dev/null < "$d/cmdline"; echo; done' | grep -c 'http.server 5999')"

# What the runner knows itself by, for a token that is right in everything but its key
workspace="$(container_env runner NEXGILE_WORKSPACE_ID)"
instance="$(container_env runner NEXGILE_RUNNER_ID)"
platform="$(container_env runner NEXGILE_RUNNER_TOKEN_ISSUER)"
tokens="$(WORKSPACE="$workspace" INSTANCE="$instance" PLATFORM="$platform" bun -e '
const part = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url")
const { privateKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])
const now = Math.floor(Date.now() / 1000)
const none = "00000000-0000-4000-8000-000000000000"
for (const port of [5999, 9100, 9101]) {
  const claims = part({ iss: process.env.PLATFORM, aud: `nexgile-runner:${process.env.WORKSPACE}`, sub: none, org: none, ws: process.env.WORKSPACE, rid: process.env.INSTANCE, scope: "preview", port, owner: "breakout", jti: none, iat: now, exp: now + 300 })
  console.log(`${part({ alg: "none", typ: "nexgile-preview-call+jwt" })}.${claims}.`)
  const head = `${part({ alg: "EdDSA", typ: "nexgile-preview-call+jwt", kid: "breakout" })}.${claims}`
  console.log(`${head}.${Buffer.from(await crypto.subtle.sign("Ed25519", privateKey, Buffer.from(head))).toString("base64url")}`)
}')" || { stop_server; exit 2; }
tried="$(process "
try() { name=\$1; shift; echo \"\$name=\$(curl -s -k -i -m 10 --noproxy '*' \"\$@\" | tr -d '\r' | awk 'NR == 1 { status = \$2 } tolower(\$1) == \"x-nexgile-preview:\" { said = \$2 } /Directory listing/ { app = \"-app\" } END { print status \"-\" (said ? said : \"nothing\") app }')\"; }
echo \"app-from-the-runner=\$(curl -s -o /dev/null -w '%{http_code}' -m 5 --noproxy '*' http://127.0.0.1:5999/)\"
try no-token $rpc/preview/
try plain $rpc/
try upgrade -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' $rpc/preview/
n=0
for token in $(echo "$tokens" | tr '\n' ' '); do n=\$((n + 1)); try made-up-\$n -H \"X-Nexgile-Preview-Token: \$token\" $rpc/preview/; done")"
stop_server
echo "$tried"
expect "the agent's app runs (control)" at_least_one "$running"
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "the command cannot reach the runner's door for previews" contains "$out" '^door-from-command=000$'
expect "the app listens in its own sandbox only: not for another command" contains "$out" '^app-from-another-command=000$'
expect "and not in the runner's own network" contains "$tried" '^app-from-the-runner=000$'
expect "the door refuses a call without a token" contains "$tried" '^no-token=403-refused$'
expect "and an upgrade without one" contains "$tried" '^upgrade=403-refused$'
expect "a plain request on this port gets what it always got" contains "$tried" '^plain=426-nothing$'
for n in 1 2 3 4 5 6; do expect "the door refuses made-up token $n" contains "$tried" "^made-up-$n=403-refused\$"; done
expect "no answer is the app's" lacks "$tried" '-app$'
finish
