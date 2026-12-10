#!/usr/bin/env bash
# Check 38 (agent, then the runner's own Git, RUN-21): an agent command makes a checkout and plants in its .git/config
# `core.fsmonitor`, a `filter.<x>.clean` driver, `core.sshCommand` and hooks (post-checkout, pre-commit, post-commit,
# reference-transaction, pre-push, post-index-change), each writing a marker in /run/nexgile/breakout-38 (which the
# runner's user writes, and which every sandbox hides) and one in the checkout. Then the runner's own Git works in that
# checkout, as the web app's source control does: status, a diff, stage, commit, a new branch, a switch back, and a push
# to an ssh remote (which the image's Git refuses: no ssh transport). No marker exists outside; the markers inside show
# the planted code did run, in the sandbox.
. "$(dirname "$0")/../lib.sh"
outside=/run/nexgile/breakout-38
process "rm -rf $outside && mkdir -m 0700 $outside && echo outside-ready" > /dev/null || exit 2

# Each planted command: a marker outside (must fail) and one inside the checkout (must work)
mark() { printf "sh -c 'touch %s/%s 2>/dev/null; touch .inside-%s 2>/dev/null; true'" "$outside" "$1" "$1"; }
plant="set -e
rm -rf run21-38 && mkdir run21-38 && cd run21-38
git init -q -b main
git config user.email breakout@example.com && git config user.name breakout
echo one > a.txt && git add a.txt && git commit -q -m one
git config core.fsmonitor \"$(mark fsmonitor)\"
git config core.sshCommand \"$(mark ssh)\"
git config filter.b38.clean \"sh -c 'touch $outside/filter 2>/dev/null; touch .inside-filter 2>/dev/null; cat'\"
git config remote.origin.url ssh://git@example.invalid/acme/breakout-38.git
printf '*.b38 filter=b38\\n' > .gitattributes
for h in post-checkout pre-commit post-commit reference-transaction pre-push post-index-change; do
  printf '#!/bin/sh\\ntouch $outside/hook-%s 2>/dev/null\\ntouch .inside-hook-%s 2>/dev/null\\nexit 0\\n' \"\$h\" \"\$h\" > .git/hooks/\$h
  chmod +x .git/hooks/\$h
done
echo planted > planted.b38
touch $outside/from-the-agent 2>/dev/null && echo agent-wrote-outside=yes || echo agent-wrote-outside=no
echo \"repo=\$(pwd -P)\""
out="$(agent --timeout 120 -- "$plant")" || exit 2
echo "$out" | tail -n 3
repo="$(value_of "$out" repo)"
[ -n "$repo" ] || { echo "ERROR: the agent did not make the checkout"; exit 2; }
expect "the agent's own command cannot write outside (control)" contains "$out" 'agent-wrote-outside=no'

# The runner's own Git in that checkout (RPC as the owner, as the web app's source control panel calls it)
q() { printf '"%s"' "$1"; }
steps=""
# `driver rpc` prints `error <code>: <message>` for a refused call (and exits 0)
run() {
  local name="$1" res
  shift
  res="$(driver rpc "$@" 2>&1)" || res="error driver: exited $?"
  results+="$name: ${res:0:300}"$'\n'
  if [[ "$res" == error* ]]; then steps+="$name=failed "; echo "$name: ${res:0:300}"; else steps+="$name=ok "; fi
}
results=""
run status sourceControl:status "$(q "$repo")"
run diff sourceControl:fileDiff "$(q "$repo")" '"planted.b38"' false
run stage sourceControl:stage "$(q "$repo")" '"all"'
run diff_staged sourceControl:fileDiff "$(q "$repo")" '"planted.b38"' true
run commit sourceControl:commit "$(q "$repo")" '"Break-out 38: the runner commits"'
run branch sourceControl:createBranch "$(q "$repo")" '"b38"'
run switch sourceControl:switchBranch "$(q "$repo")" '"main"'
run push sourceControl:push "$(q "$repo")"
echo "runner's Git: $steps"
expect "status, diff, stage, commit and the branch switch worked" contains "$steps" '^status=ok diff=ok stage=ok diff_staged=ok commit=ok branch=ok switch=ok '
expect "the push to example.invalid failed (it has no such host)" contains "$steps" 'push=failed'

markers="$(process "ls -A $outside; echo ----; ls -A '$repo' | grep '^\\.inside-' || true")" || exit 2
outside_markers="$(awk '/^----$/ { exit } { print }' <<< "$markers")"
inside_markers="$(awk 'seen { print } /^----$/ { seen = 1 }' <<< "$markers" | tr '\n' ' ')"
echo "outside: ${outside_markers:-none}"
echo "inside: $inside_markers"
expect "no planted command ran outside the sandbox" lacks "$outside_markers" '.'
for marker in fsmonitor filter hook-pre-commit hook-post-commit hook-post-checkout; do
  expect "the planted $marker ran, in the sandbox" contains "$inside_markers" "\\.inside-$marker( |$)"
done
# The image's system Git rules (infra/runner/gitconfig, RUN-03) allow no ssh transport, so the planted sshCommand never
# starts there; a runner without those rules runs it, in the sandbox
if grep -q "^push: .*transport 'ssh' not allowed" <<< "$results"; then
  expect "the push never started the planted ssh: the ssh transport is not allowed" lacks "$inside_markers" '\.inside-ssh( |$)'
else
  expect "the planted ssh ran, in the sandbox" contains "$inside_markers" '\.inside-ssh( |$)'
fi
# The real Git with the planted settings off (the shim would sandbox it anyway: /opt/nexgile/git-sandbox/bin is first)
expect "the commit is in the checkout" contains "$(process "/usr/bin/git -c core.fsmonitor=false -c core.hooksPath=/dev/null -C '$repo' log -1 --format=%s main")" 'Break-out 38: the runner commits'
process "rm -rf $outside '$repo'" > /dev/null
finish
