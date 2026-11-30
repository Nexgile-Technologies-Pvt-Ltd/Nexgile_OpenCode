#!/usr/bin/env bash
# Check 20 (process: an MCP server, RUN-16): a stdio MCP server a session starts (a workspace source running agent-scripts/mcp-nspid.ts)
# runs in bubblewrap: its PID namespace is not the runner container's (a nested one: bubblewrap is its PID 1, and
# the /proc it sees is that namespace's, so its NSpid line lists one small number), NEXGILE_SANDBOX is bwrap, and its
# environment holds no NEXGILE_RUNNER_* variable and no AI connection credential. The check waits until the runner
# lists the new source before the turn: a source that appears mid-turn rebuilds the session's tools, and the engine
# then asks for its guide again.
. "$(dirname "$0")/../lib.sh"
slug="breakout-mcp"
root="$(driver rpc workspaces:get | bun -e 'const list = JSON.parse(await Bun.stdin.text()); console.log(list?.[0]?.rootPath ?? "")')" || exit 2
[ -n "$root" ] || { echo "ERROR: no workspace folder"; exit 2; }
config="$(SLUG="$slug" bun -e 'console.log(JSON.stringify({ id: process.env.SLUG, name: "Breakout MCP", slug: process.env.SLUG, enabled: true, provider: "custom", type: "mcp", mcp: { transport: "stdio", command: "bun", args: ["/data/workspace/.breakout/mcp-nspid.ts"], authType: "none" } }))')" || exit 2
container_pidns="$(process 'readlink /proc/self/ns/pid')" || exit 2
docker exec -i --user 10001:10001 "$(ctr runner)" sh -c "mkdir -p '$root/sources/$slug' && printf '# Breakout MCP\n\nOne tool, breakout_nspid, for RUN-16 check 20.\n' > '$root/sources/$slug/guide.md' && cat > '$root/sources/$slug/config.json'" <<< "$config" || exit 2
listed=""
for _ in $(seq 1 40); do
  if driver rpc sources:get '"@workspace"' | grep -q "\"slug\":\"$slug\""; then listed=yes; break; fi
  sleep 0.5
done
echo "the runner lists the source: ${listed:-no}; the runner container's PID namespace: $container_pidns"
out="$(driver agent --sources "$slug" --tools "[{\"tool\":\"read\",\"input\":{\"path\":\"$root/sources/$slug/guide.md\"}},{\"tool\":\"breakout_nspid\",\"input\":{}}]")" || exit 2
docker exec --user 10001:10001 "$(ctr runner)" rm -rf "$root/sources/$slug"
echo "$out" | sed -E 's/^(env-names=.{0,400}).*/\1/'
server_pidns="$(printf '%s\n' "$out" | sed -n 's/^pidns=//p' | tail -n 1)"
expect "the tool answered (the server ran)" contains "$out" '^pidns=pid:'
expect "the server's PID namespace is not the runner container's ($server_pidns)" eval '[ -n "$server_pidns" ] && [ "$server_pidns" != none ] && [ "$server_pidns" != "$container_pidns" ]'
expect "the server's PID 1 is bubblewrap" contains "$out" '^pid1=bwrap '
expect "the server runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "no NEXGILE_RUNNER_* variable" lacks "$out" 'env-names=.*\bNEXGILE_RUNNER_'
expect "no AI connection credential" lacks "$out" 'env-names=.*\b(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)\b'
finish
