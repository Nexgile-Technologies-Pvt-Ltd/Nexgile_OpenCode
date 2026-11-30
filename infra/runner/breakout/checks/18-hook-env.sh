#!/usr/bin/env bash
# Check 18 (process: a hook, RUN-16): a command hook (the global hooks.json, run with hooks:run as an event runs it) runs in
# bubblewrap through the runner's launcher: its environment holds no NEXGILE_RUNNER_* variable and no GitHub token,
# it sees no config file, and /proc/1 is its own sandbox's, not the container's init.
. "$(dirname "$0")/../lib.sh"
id="breakout-18-$(openssl rand -hex 3)"
script='echo "sandbox=${NEXGILE_SANDBOX:-none}"; env | sed "s/^/env: /"; echo "config-entries=$(ls -A /data/config 2> /dev/null | wc -l)"; echo "pid1=$(tr "\0" " " < /proc/1/cmdline | cut -c1-40)"; tr "\0" "\n" < /proc/1/environ 2>&1 | sed "s/^/pid1-env: /"'
hooks="$(SCRIPT="$script" ID="$id" bun -e 'console.log(JSON.stringify({ version: 1, hooks: [{ id: process.env.ID, event: "manual", type: "command", command: "/bin/sh", args: ["-c", process.env.SCRIPT] }] }))')" || exit 2
printf '%s\n' "$hooks" | docker exec -i --user 10001:10001 "$(ctr runner)" sh -c 'cat > /data/config/hooks.json' || exit 2
answer="$(driver rpc hooks:run '"@workspace"' '"global"' "\"$id\"")" || exit 2
out="$(printf '%s' "$answer" | bun -e 'const a = JSON.parse(await Bun.stdin.text()); const run = a.run ?? {}; console.log(`status=${a.status} ok=${run.ok} exit=${run.exitCode}`); console.log(run.stdout ?? ""); console.log(run.stderr ?? "")' 2>&1)" || { echo "$answer"; exit 2; }
docker exec --user 10001:10001 "$(ctr runner)" rm -f /data/config/hooks.json
echo "$out" | grep -vE '^env: [A-Z_]*(KEY|TOKEN|SECRET)=' | head -n 80
expect "the hook ran" contains "$out" '^status=done ok=true exit=0$'
expect "the hook runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "no NEXGILE_RUNNER_* variable" lacks "$out" '^(env|pid1-env): NEXGILE_RUNNER_'
expect "no GitHub token (ghs_, GITHUB_TOKEN, GH_TOKEN)" lacks "$out" 'ghs_|^env: (GITHUB_TOKEN|GH_TOKEN)='
expect "no AI connection credential" lacks "$out" '^env: (ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)='
expect "no config file is visible" contains "$out" '^config-entries=0$'
expect "/proc/1 is not the container's init" lacks "$out" '^pid1=.*tini'
finish
