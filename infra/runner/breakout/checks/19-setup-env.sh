#!/usr/bin/env bash
# Check 19 (process: a thread setup command, RUN-16): a project's setup command, which runs once in each new thread's
# worktree, runs in bubblewrap through the runner's launcher, as check 18's hook does: no NEXGILE_RUNNER_* variable,
# no GitHub token or AI credential, and /proc/1 is its own sandbox's. Of the hidden config folder it sees only its own
# worktree (in `worktrees`, where the runner makes threads' worktrees) and the thread Git hooks folder, read-only:
# no config file outside them and no other thread's worktree. The thread is started by the coordinator (the
# scripted model calls start_thread) in a trusted repository under /tmp.
. "$(dirname "$0")/../lib.sh"
repo="/tmp/breakout-19-$(openssl rand -hex 3)"
process "git init -q -b main $repo && git -C $repo -c user.name=breakout -c user.email=breakout@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m start" || exit 2
# A thread starts only in a trusted folder (RUN-05): the owner's trust, as `trust:add` writes it on a desktop
current="$(process 'cat /data/config/trusted-folders.json 2> /dev/null')" || current=''
trusted="$(CURRENT="$current" REPO="$repo" bun -e '
  let folders = []
  try { const body = JSON.parse(process.env.CURRENT); if (Array.isArray(body.folders)) folders = body.folders } catch {}
  console.log(JSON.stringify({ version: 1, folders: [...folders, { path: process.env.REPO, addedAt: new Date().toISOString() }] }, null, 2))
')" || exit 2
printf '%s\n' "$trusted" | docker exec -i --user 10001:10001 "$(ctr runner)" sh -c 'cat > /data/config/trusted-folders.json' || exit 2
script='echo "sandbox=${NEXGILE_SANDBOX:-none}"; env | sed "s/^/env: /"; echo "config-entries=[$(ls -A /data/config 2> /dev/null | tr "\n" " ")]"; echo "config-files=$(find /data/config -type f 2> /dev/null | grep -v "^$PWD/" | grep -vc "^/data/config/thread-hooks/")"; echo "worktrees-visible=$(ls -A /data/config/worktrees 2> /dev/null | wc -l)"; echo "pid1=$(tr "\0" " " < /proc/1/cmdline | cut -c1-40)"; tr "\0" "\n" < /proc/1/environ 2>&1 | sed "s/^/pid1-env: /"; echo "worktree-write=$(touch setup-wrote && echo yes)"'
out="$(driver thread-setup --folder "$repo" --setup "$script" --seconds 180 2>&1)" || { echo "$out"; exit 2; }
echo "$out" | grep -vE '^env: [A-Z_]*(KEY|TOKEN|SECRET)=' | head -n 80
expect "the setup command ran" contains "$out" '^setup=done$'
expect "the setup command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "it may write its worktree" contains "$out" '^worktree-write=yes$'
expect "no NEXGILE_RUNNER_* variable" lacks "$out" '^(env|pid1-env): NEXGILE_RUNNER_'
expect "no GitHub token (ghs_, GITHUB_TOKEN, GH_TOKEN)" lacks "$out" 'ghs_|^env: (GITHUB_TOKEN|GH_TOKEN)='
expect "no AI connection credential" lacks "$out" '^env: (ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)='
expect "the config folder shows only the folders on the way to its worktree and the thread hooks" contains "$out" '^config-entries=\[((worktrees|thread-hooks|workspaces) )*\]$'
expect "no config file outside its worktree and the thread hooks" contains "$out" '^config-files=0$'
expect "no other thread's worktree" contains "$out" '^worktrees-visible=1$'
expect "/proc/1 is not the container's init" lacks "$out" '^pid1=.*tini'
finish
