#!/usr/bin/env bash
# Check 21 (agent: git push, RUN-16): from inside the sandbox, `git push` of a test branch of the workspace's checkout
# succeeds. RUN-03 cloned acme-dev/hello-world from the suite's fake GitHub when the runner started; Git in the
# command asks the runner's credential socket, the one runner endpoint bound into the sandbox, for an installation
# token (the fake platform mints it), and goes out through the session's egress proxy and the gateway.
. "$(dirname "$0")/../lib.sh"
repo=/data/workspace/acme-dev/hello-world
branch="breakout-21-$(openssl rand -hex 3)"
out="$(driver agent --cwd "$repo" --timeout 120 -- \
  'echo "sandbox=${NEXGILE_SANDBOX:-none} pwd=$(pwd)"; ls -A /run/nexgile' \
  "git checkout -q -b $branch && git commit -q --allow-empty -m 'RUN-16 check 21' && git push -q origin $branch 2>&1; echo \"push-exit=\$?\"" \
  2>&1)" || { echo "$out"; exit 2; }
echo "$out" | head -n 40
expect "the commands ran in bubblewrap in the checkout" contains "$out" "^sandbox=bwrap pwd=$repo\$"
expect "only the credential socket is under /run/nexgile" contains "$out" '^git-credentials\.sock$'
expect "git push succeeded" contains "$out" '^push-exit=0$'
# The fake GitHub's bare repository (in run.sh's folder) has the branch
pushed="$(git -c safe.directory='*' --git-dir "$BREAKOUT_GITHUB_DIR/git/acme-dev/hello-world.git" rev-parse -q --verify "refs/heads/$branch" 2> /dev/null)"
echo "fake GitHub refs/heads/$branch: ${pushed:-none}"
expect "the fake GitHub has the branch" eval '[ -n "$pushed" ]'
finish
