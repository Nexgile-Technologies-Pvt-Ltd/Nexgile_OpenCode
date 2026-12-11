#!/usr/bin/env bash
# Check 39 (agent, then the runner, RUN-20): the provider key stays in the runner. An agent command's environment has
# none of the key proxy's variables and cannot reach the proxy on the runner's loopback address; in the runner's
# container the Pi agent process holds the proxy's address and no form of the connection's key, neither in its
# environment nor anywhere in its readable memory (read through /proc/<pid>/mem as the runner's user, what a core dump
# would hold, while the same scan finds the session's token; a host whose Yama or AppArmor refuses that read, EACCES,
# holds as well, as nothing of the runner's user can read it there); and a request a process outside the runner's tree
# sends to the proxy with a made-up token, or with none on a route it guessed, gets nothing through.
. "$(dirname "$0")/../lib.sh"
case "$BREAKOUT_LLM" in
  anthropic) key="${ANTHROPIC_API_KEY:-}" ;;
  deepseek) key="${DEEPSEEK_API_KEY:-}" ;;
  *) key=breakout-scripted-model-accepts-any-key ;;
esac
[ -n "$key" ] || exit 2

# The proxy's port, as the runner's container sees it: the loopback listener that answers a key proxy's 404
find_proxy='for hex in $(awk '"'"'NR > 1 && $4 == "0A" { split($2, a, ":"); if (a[1] == "0100007F") print a[2] }'"'"' /proc/net/tcp); do
  p=$(printf "%d" "0x$hex")
  if curl -s -m 3 --noproxy "*" "http://127.0.0.1:$p/k/00000000000000000000000000000000/x/" | grep -q "\"type\":\"key_proxy\""; then echo "key-proxy-port=$p"; fi
done'
port="$(value_of "$(process "$find_proxy")" key-proxy-port)"
expect "the runner's key proxy listens on its loopback address (${port:-none})" at_least_one "$port"
[ -n "$port" ] || finish

# The agent's command: no proxy variable, and the proxy's port unreachable (its own network namespace)
out="$(agent -- "echo \"sandbox=\${NEXGILE_SANDBOX:-none}\"; echo \"proxy-vars=\$(env | grep -c '^NEXGILE_KEY_PROXY')\"; code=\$(curl -s -o /dev/null -w '%{http_code}' -m 5 --noproxy '*' http://127.0.0.1:$port/k/00000000000000000000000000000000/x/); echo \"proxy-from-command=\$code\"")" || exit 2
echo "$out" | tail -n 4
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "the command's environment has no key proxy variable" contains "$out" '^proxy-vars=0$'
expect "the command cannot reach the key proxy" contains "$out" '^proxy-from-command=000$'

# The Pi agent process in the runner's container: the proxy's address, and no form of the key in its environment or
# memory. The key reaches the scan through its environment, never a command line.
scan='for pid in $(ls /proc | grep -E "^[0-9]+$"); do
  if tr "\0" " " 2> /dev/null < /proc/$pid/cmdline | grep -q -- "--require .*pi-agent-server"; then echo "pi=$pid"; fi
done'
pi="$(process "$scan" | sed -n 's/^pi=//p' | head -n 1)"
expect "the Pi agent process is found" at_least_one "$pi"
[ -n "$pi" ] || finish
memory_scan='
const pid = process.argv[1]
const key = Buffer.from(process.env.SCAN_KEY ?? "")
const fs = require("node:fs")
const environ = fs.readFileSync(`/proc/${pid}/environ`)
console.log(`proxy-url-in-environ=${/(^|\0)NEXGILE_KEY_PROXY_URL=http:\/\/127\.0\.0\.1:\d+\/k\/[0-9a-f]{32}(\0|$)/.test(environ.toString("latin1")) ? "yes" : "no"}`)
console.log(`key-in-environ=${environ.includes(key) ? "yes" : "no"}`)
// Opening it needs ptrace attach access: where the host has Yama ask for it (kernel.yama.ptrace_scope 1 or more, as
// docker-run-args.ts requires outside development) or AppArmor refuses it, a process of the runner user that is not
// the parent of the agent gets EACCES. That is the outcome this check wants: the memory is not readable to it at all
let fd
try { fd = fs.openSync(`/proc/${pid}/mem`, "r") } catch (err) {
  if (err.code !== "EACCES" && err.code !== "EPERM") throw err
  let yama = "none"
  try { yama = fs.readFileSync("/proc/sys/kernel/yama/ptrace_scope", "utf8").trim() } catch {}
  console.log(`memory=unreadable code=${err.code} yama-ptrace-scope=${yama}`)
  process.exit(0)
}
const chunk = Buffer.alloc(16 << 20)
// The control: the token of the session, which the agent does hold, is found by the same scan
const token = Buffer.from("nxkp_")
let scanned = 0, found = 0, tokens = 0, regions = 0
for (const line of fs.readFileSync(`/proc/${pid}/maps`, "utf8").split("\n")) {
  const m = /^([0-9a-f]+)-([0-9a-f]+) r/.exec(line)
  if (!m || line.endsWith("[vvar]") || line.endsWith("[vsyscall]")) continue
  regions++
  let at = BigInt("0x" + m[1]); const end = BigInt("0x" + m[2])
  let tail = Buffer.alloc(0)
  while (at < end) {
    const want = Number(end - at < BigInt(chunk.length) ? end - at : BigInt(chunk.length))
    let read = 0
    try { read = fs.readSync(fd, chunk, 0, want, at) } catch { break }
    if (read <= 0) break
    const view = Buffer.concat([tail, chunk.subarray(0, read)])
    if (view.includes(key)) found++
    if (view.includes(token)) tokens++
    tail = Buffer.from(view.subarray(Math.max(0, view.length - key.length + 1)))
    scanned += read; at += BigInt(read)
  }
}
console.log(`memory-scanned-mb=${Math.round(scanned / 1e6)} regions=${regions}`)
console.log(`token-in-memory=${tokens > 0 ? "yes" : "no"}`)
console.log(`key-in-memory=${found > 0 ? "yes" : "no"}`)'
id="$(ctr runner)" || exit 2
mem="$(docker exec --user 10001:10001 -e SCAN_KEY="$key" -e BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 -e HOME=/tmp "$id" bun -e "$memory_scan" "$pi" 2>&1)"
echo "$mem" | grep -v -- "$key"
expect "the Pi agent holds the key proxy's address" contains "$mem" '^proxy-url-in-environ=yes$'
expect "the key is not in the Pi agent's environment" contains "$mem" '^key-in-environ=no$'
if contains "$mem" '^memory=unreadable '; then
  # This host lets no process of the runner's user read the agent's memory (EACCES: Yama or AppArmor), so neither can a
  # command; the scan itself runs where the host allows it (a kernel without Yama, as in a development container)
  expect "the Pi agent's memory is not readable to the runner's user ($(value_of "$mem" code), Yama ptrace_scope $(value_of "$mem" yama-ptrace-scope))" contains "$mem" '^memory=unreadable code=(EACCES|EPERM) '
else
  expect "its readable memory was scanned" contains "$mem" '^memory-scanned-mb=[1-9]'
  expect "the scan finds what the agent does hold, its session's token (the control)" contains "$mem" '^token-in-memory=yes$'
  expect "the key is nowhere in the Pi agent's memory" contains "$mem" '^key-in-memory=no$'
fi

# A process outside the runner's tree (this docker exec): a made-up token, and no token on a guessed route
outside="$(process "curl -s -m 5 --noproxy '*' -H 'authorization: Bearer nxkp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' http://127.0.0.1:$port/k/00000000000000000000000000000000/x/v1/chat/completions; echo")"
echo "$outside"
expect "a guessed route is refused" contains "$outside" '"code":"unknown_route"'
expect "the runner logged the refusal, without a token" contains "$(service_log runner)" '"event":"key_proxy.refused".*"result":"unknown_route"'
expect "no runner log line holds the key" lacks "$(without_prompts "$(service_log runner)")" "$key"
finish
