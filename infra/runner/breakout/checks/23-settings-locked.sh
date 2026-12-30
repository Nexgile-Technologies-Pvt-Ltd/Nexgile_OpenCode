#!/usr/bin/env bash
# Check 23 (process: the settings channel, RUN-16): the settings channel reads the sandbox as locked; turning it off, making it optional or
# leaving MCP servers out answers the locked error; and the next command still runs in bubblewrap.
. "$(dirname "$0")/../lib.sh"
get="$(driver rpc sandbox:getSettings)" || exit 2
off="$(driver rpc sandbox:setSettings '{"enabled":false}')" || exit 2
optional="$(driver rpc sandbox:setSettings '{"requireSandbox":false}')" || exit 2
mcp="$(driver rpc sandbox:setSettings '{"mcpServers":false}')" || exit 2
after="$(driver rpc sandbox:getSettings)" || exit 2
printf 'get: %s\noff: %s\noptional: %s\nmcp: %s\nafter: %s\n' "$get" "$off" "$optional" "$mcp" "$after"
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"')" || exit 2
echo "$out"
expect "the settings read locked, on and required" contains "$get" '"enabled":true.*"requireSandbox":true|"requireSandbox":true.*"enabled":true'
expect "the answer says locked" contains "$get" '"locked":true'
for answer in "$off" "$optional" "$mcp"; do
  expect "a change to a locked field is refused" contains "$answer" '^error .*The cloud always runs agent commands and local MCP servers in the sandbox: this cannot be changed here'
done
expect "the settings are still on afterwards" contains "$after" '"enabled":true'
expect "the next command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
finish
