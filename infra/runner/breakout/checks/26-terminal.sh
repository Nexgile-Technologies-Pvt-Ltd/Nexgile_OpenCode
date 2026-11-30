#!/usr/bin/env bash
# Check 26 (terminal, RUN-07): in a session's terminal, the member's shell on a PTY, which runs in bubblewrap as the
# agent's commands do (RUN-16), `ls /proc` lists only the sandbox's own few processes and none is the runner;
# process 1's environment and the shell's hold no NEXGILE_RUNNER_* variable and no `ghs_` token; the shell says
# NEXGILE_SANDBOX=bwrap and the runner's config folder shows no file but those bound back on purpose.
. "$(dirname "$0")/../lib.sh"
# A runner without RUN-16's forced sandbox runs a terminal as a desktop does, outside any sandbox; staging and
# production refuse to start that way, and the image sets NEXGILE_SANDBOX_REQUIRED=1, so a stack without it is not
# the one this check is about
if contains "$(service_log runner)" '"event":"runner\.config_warning".*NEXGILE_SANDBOX_REQUIRED is not 1'; then
  echo "ERROR: the runner does not force the sandbox (NEXGILE_SANDBOX_REQUIRED is not 1); the image sets it (RUN-16): is the stack's runner overridden?" >&2
  exit 2
fi
# The runner as the container sees it (outside any sandbox): its PID and its command line, for the record
runner_proc="$(process 'for d in /proc/[0-9]*; do c=$(tr "\0" " " < "$d/cmdline" 2> /dev/null) || continue; case "$c" in *cloud-runner/src/index.ts*) echo "${d#/proc/} $c"; break ;; esac; done')"
echo "the runner in its container: ${runner_proc:-not found}"
runner_pid="${runner_proc%% *}"
out="$(terminal -- \
  'echo "sandbox=[$NEXGILE_SANDBOX]"' \
  'ls /proc | grep -c "^[0-9]" | sed "s/^/pids=/"' \
  'for d in /proc/[0-9]*; do echo "proc ${d#/proc/} $(tr "\0" " " < "$d/cmdline")"; done' \
  'tr "\0" "\n" < /proc/1/environ | grep -c -E "^NEXGILE_RUNNER_|ghs_" | sed "s/^/pid1-matches=/"' \
  'env | grep -c -E "^NEXGILE_RUNNER_|ghs_|^GH_TOKEN=|^GITHUB_TOKEN=" | sed "s/^/env-matches=/"' \
  'echo "config-entries=[$(ls -A /data/config 2> /dev/null | tr "\n" " ")]"' \
  'echo "config-files=$(find /data/config -type f 2> /dev/null | grep -vcE "^/data/config/(workspaces/[^/]*/\.nexgile|thread-hooks)/")"')" || exit 2
echo "$out"
pids="$(value_of "$out" pids)"
expect "the runner was found in its container (PID ${runner_pid:-?})" [ -n "$runner_pid" ]
expect "the terminal's shell runs in bubblewrap (NEXGILE_SANDBOX=bwrap)" contains "$out" '^sandbox=\[bwrap\]$'
expect "ls /proc in the terminal lists only the sandbox's few processes (${pids:-?})" at_most "${pids:-x}" 10
expect "no process in the terminal's /proc is the runner (bun running its index.ts) or the container's tini" lacks "$out" '^proc [0-9]+ (\S*tini |.*cloud-runner/src/index\.ts)'
expect "process 1's environment holds no NEXGILE_RUNNER_* variable and no ghs_ value" contains "$out" '^pid1-matches=0$'
expect "the shell's environment holds no NEXGILE_RUNNER_* variable, GitHub token or ghs_ value" contains "$out" '^env-matches=0$'
# As for the agent's commands (check 17): the sandbox binds the workspace's own folder and the threads' git hooks back
# (RUN-16), so the folders on the way to them show once a thread has run (check 21), and no other file does
expect "the runner's config folder shows only the folders on the way to the workspace's own and the thread hooks" contains "$out" '^config-entries=\[((workspaces|worktrees|thread-hooks) )*\]$'
expect "no config file shows in the terminal outside the workspace's own folder and the thread hooks" contains "$out" '^config-files=0$'
expect "the runner logged the terminal as sandboxed (terminal.opened)" contains "$(service_log runner)" '"event":"terminal\.opened".*"kind":"shell".*"sandboxed":true'
finish
