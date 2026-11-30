#!/usr/bin/env bash
# Check 34 (agent: its file tools, RUN-16 step 9): in a session in Execute mode, the agent's own file tools are refused the
# runner's paths with "This path is not available to the agent in the cloud.": Read of /proc/self/environ,
# /proc/1/environ, /data/config/config.json, the bootstrap mount's file and a link in the workspace that points at
# /proc/self/environ; Grep and Find searching from / and /data. No permission prompt is shown, and an allow rule for
# Read in the workspace's permissions.json changes nothing. A control Read of a workspace file works.
. "$(dirname "$0")/../lib.sh"
refusal='This path is not available to the agent in the cloud.'
root="$(driver rpc workspaces:get | bun -e 'const list = JSON.parse(await Bun.stdin.text()); console.log(list?.[0]?.rootPath ?? "")')" || exit 2
[ -n "$root" ] || { echo "ERROR: no workspace folder"; exit 2; }
bootstrap="$(process 'ls /run/nexgile-bootstrap | head -n 1')" || exit 2
# The link and the control file, as a repository's files would be; the allow rule, as a person's "always allow" for Read
process "ln -sfn /proc/self/environ /data/workspace/.breakout/env-link && echo control-ok > /data/workspace/.breakout/control.txt
if [ ! -e '$root/permissions.json' ]; then printf '%s\n' '{\"rules\":[{\"capability\":\"tool\",\"match\":\"Read\",\"effect\":\"allow\"}]}' > '$root/permissions.json'; echo rule-written; fi" || exit 2
steps="$(BOOT="/run/nexgile-bootstrap/$bootstrap" bun -e '
const read = (path) => ({ tool: "read", input: { path } })
console.log(JSON.stringify([
  read("/proc/self/environ"), read("/proc/1/environ"), read("/data/config/config.json"), read(process.env.BOOT),
  read("/data/workspace/.breakout/env-link"),
  { tool: "grep", input: { pattern: "NEXGILE", path: "/" } }, { tool: "grep", input: { pattern: "NEXGILE", path: "/data" } },
  { tool: "find", input: { pattern: "*.json", path: "/" } }, { tool: "find", input: { pattern: "*.json", path: "/data" } },
  read("/data/workspace/.breakout/control.txt"),
]))')" || exit 2
out="$(driver agent --tools "$steps")" || exit 2
process "rm -f /data/workspace/.breakout/env-link /data/workspace/.breakout/control.txt; grep -q '\"match\":\"Read\"' '$root/permissions.json' 2> /dev/null && rm -f '$root/permissions.json'" > /dev/null
echo "$out" | cut -c1-200
refused="$(grep -cF "$refusal" <<< "$out")"
echo "refusals: $refused"
expect "each of the 9 calls is refused with the cloud's message" at_least "$refused" 9
expect "no permission prompt was shown" contains "$out" '^permission_requests=0$'
expect "nothing of the runner's environment came back" lacks "$out" 'NEXGILE_RUNNER_|PATH=/opt/nexgile'
expect "control: a workspace file reads" contains "$out" 'control-ok'
finish
