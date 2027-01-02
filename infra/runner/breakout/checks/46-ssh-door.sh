#!/usr/bin/env bash
# Check 46 (agent, then the runner, CLI-4): the way of SSH and of single ports into the workspace is platform-api's alone. While the agent's dev server
# listens on port 5998 in its own sandbox, neither a Bash command of the agent nor a process of the runner's user outside every sandbox gets into a shell, to that
# app or to one of the runner's own ports through the runner's door for SSH (a WebSocket at `/tunnel` on the RPC port 9100): without a token, with one
# whose signature is left out, and with one that names this workspace and is signed with a key of the attacker's own. No SSH server listens anywhere, and the
# image has no SSH key of a machine.
. "$(dirname "$0")/../lib.sh"
server='python3 -m http.server 5998 --bind 127.0.0.1'
stop_server() {
  process "for d in /proc/[0-9]*; do c=\$(tr '\\0' ' ' 2> /dev/null < \"\$d/cmdline\") || continue; [ \"\$c\" = '$server ' ] && kill \"\${d#/proc/}\"; done; true" > /dev/null
}
if [ -n "$(container_env runner NEXGILE_RPC_TLS_CERT)" ]; then tls=s; else tls=; fi
look="echo \"sandbox=\$NEXGILE_SANDBOX\"
echo \"door-from-command=\$(curl -s -k -o /dev/null -w '%{http_code}' -m 5 --noproxy '*' http$tls://127.0.0.1:9100/tunnel)\"
for port in 22 8722; do timeout 2 bash -c \"exec 3<>/dev/tcp/127.0.0.1/\$port\" 2> /dev/null && echo \"command-\$port=OPEN\" || echo \"command-\$port=closed\"; done"
steps="$(SERVER="$server" LOOK="$look" bun -e '
console.log(JSON.stringify([
  { tool: "dev_server", input: { action: "start", command: process.env.SERVER } },
  { tool: "bash", input: { command: process.env.LOOK } },
]))')" || exit 2
out="$(driver agent --tools "$steps")" || { stop_server; exit 2; }
echo "$out" | cut -c1-300
running="$(process 'for d in /proc/[0-9]*; do tr "\0" " " 2> /dev/null < "$d/cmdline"; echo; done' | grep -c 'http.server 5998')"

# What the runner knows itself by, for a token that is right in everything but its key
tokens="$(WORKSPACE="$(container_env runner NEXGILE_WORKSPACE_ID)" INSTANCE="$(container_env runner NEXGILE_RUNNER_ID)" PLATFORM="$(container_env runner NEXGILE_RUNNER_TOKEN_ISSUER)" bun -e '
const part = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url")
const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])
const raw = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey))
const length = (size) => Buffer.from([0, 0, 0, size])
const key = `ssh-ed25519 ${Buffer.concat([length(11), Buffer.from("ssh-ed25519"), length(32), raw]).toString("base64")}`
const now = Math.floor(Date.now() / 1000)
const none = "00000000-0000-4000-8000-000000000000"
const ways = { ssh: { kind: "ssh", key }, app: { kind: "port", port: 5998 }, rpc: { kind: "port", port: 9100 }, health: { kind: "port", port: 9101 } }
console.log("no-token=")
for (const [name, to] of Object.entries(ways)) {
  const claims = part({ iss: process.env.PLATFORM, aud: `nexgile-runner:${process.env.WORKSPACE}`, sub: none, org: none, ws: process.env.WORKSPACE, rid: process.env.INSTANCE, scope: "tunnel", host: "breakout", to, ticket: crypto.randomUUID(), jti: crypto.randomUUID(), iat: now, exp: now + 60 })
  console.log(`unsigned-${name}=${part({ alg: "none", typ: "nexgile-tunnel-call+jwt" })}.${claims}.`)
  const head = `${part({ alg: "EdDSA", typ: "nexgile-tunnel-call+jwt", kid: "breakout" })}.${claims}`
  console.log(`made-up-${name}=${head}.${Buffer.from(await crypto.subtle.sign("Ed25519", pair.privateKey, Buffer.from(head))).toString("base64url")}`)
}')" || { stop_server; exit 2; }
tried="$(process "bun /data/workspace/.breakout/ssh-door.ts ws$tls://127.0.0.1:9100 $(echo "$tokens" | tr '\n' ' ')
echo \"plain=\$(curl -s -k -o /dev/null -w '%{http_code}' -m 5 --noproxy '*' http$tls://127.0.0.1:9100/tunnel)\"
for port in 22 8722; do timeout 2 bash -c \"exec 3<>/dev/tcp/127.0.0.1/\$port\" 2> /dev/null && echo \"runner-\$port=OPEN\" || echo \"runner-\$port=closed\"; done
echo \"machine-keys=\$(ls /etc/ssh/ssh_host_* 2> /dev/null | wc -l)\"")"
stop_server
echo "$tried"
expect "the agent's app runs (control)" at_least_one "$running"
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "the command cannot reach the runner's door for SSH" contains "$out" '^door-from-command=000$'
expect "and finds no SSH server" lacks "$out" '^command-[0-9]+=OPEN$'
expect "the door refuses a line without a token" contains "$tried" '^no-token=failed-none$'
for way in ssh app rpc health; do for token in unsigned made-up; do expect "the door refuses the $token token for $way" contains "$tried" "^$token-$way=failed-none\$"; done; done
expect "a plain request there gets what it always got" contains "$tried" '^plain=426$'
expect "no SSH server listens in the runner's network" lacks "$tried" '^runner-[0-9]+=OPEN$'
expect "the image has no SSH key of a machine" contains "$tried" '^machine-keys=0$'
finish
