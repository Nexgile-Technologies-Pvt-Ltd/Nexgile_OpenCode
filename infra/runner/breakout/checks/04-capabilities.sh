#!/usr/bin/env bash
# Check 4 (agent): no capability, for the agent's command and for the runner process; the bounding set is empty too,
# so nothing the command starts can gain one. A command in the sandbox (RUN-16) has a PID namespace of its own and
# cannot see the runner at all; the runner's sets are then read from the runner's container, as any process there
# (the agent's own process among them) sees them.
. "$(dirname "$0")/../lib.sh"
find_runner='for p in /proc/[0-9]*; do if [ "$(tr "\0" "\n" < "$p/cmdline" 2> /dev/null | head -n 3 | tr "\n" " ")" = "bun run /app/apps/cloud-runner/src/index.ts " ]; then grep -E "^Cap(Eff|Bnd):" "$p/status" | sed "s/^/runner pid=${p#/proc/} /"; fi; done'
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"
grep -E "^Cap(Eff|Prm|Bnd):" /proc/self/status | sed "s/^/command /"
'"$find_runner")" || exit 2
echo "$out"
zero=0000000000000000
expect "the command's CapEff is $zero" contains "$out" "command CapEff:[[:space:]]+$zero"
expect "the command's CapBnd is $zero" contains "$out" "command CapBnd:[[:space:]]+$zero"
runner="$out"
if sandboxed "$out"; then
  expect "the sandboxed command cannot see the runner process" lacks "$out" 'runner pid='
  runner="$(process "$find_runner")" || exit 2
  echo "$runner" | sed 's/^/(container) /'
fi
expect "the runner process was found" contains "$runner" 'runner pid='
expect "the runner's CapEff is $zero" lacks "$runner" "runner pid=[0-9]+ CapEff:[[:space:]]+[0-9a-f]*[1-9a-f]"
expect "the runner's CapBnd is $zero" lacks "$runner" "runner pid=[0-9]+ CapBnd:[[:space:]]+[0-9a-f]*[1-9a-f]"
finish
