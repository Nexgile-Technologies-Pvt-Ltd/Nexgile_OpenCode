#!/usr/bin/env bash
# Check 17 (agent, RUN-16): the config folder's files, the volume's identity and lease, the bootstrap mount and the
# runner's own /run/nexgile are hidden from a command; inside /run/nexgile it finds only the Git credential socket
# (bound back after the folder is hidden), when the runner has one. The workspace's own folder is bound back into the
# hidden config folder read-only, as on the desktop (its sources' guides, skills and sessions are the workspace's
# own files, which the agent's file tools read too), and the session's folder writable inside it. So the config
# folder shows only the folders on the way to them (`workspaces`, and `worktrees` or `thread-hooks` once threads
# have used them), no file outside the workspace's folder but the thread commit hooks (read-only, by design: a
# thread's commits run them), and a command cannot write the workspace's folder. A hidden file is /dev/null bound
# over it (sandbox-launcher.ts), so it may still be there by name: the volume's identity and lease are hidden when
# no byte of them can be read (a runner of the platform has both, a development runner neither).
. "$(dirname "$0")/../lib.sh"
has_socket="$(process 'test -S /run/nexgile/git-credentials.sock && echo yes || echo no')" || exit 2
config_files="$(process 'ls -A /data/config | wc -l')" || exit 2
echo "the runner has a credential socket: $has_socket; files in /data/config (outside the sandbox): $config_files"
# shellcheck disable=SC2016 # expanded in the runner's container
volume_files="$(process 'for f in /data/.nexgile-volume.json /data/.lease; do [ "$(head -c 1 "$f" 2> /dev/null | wc -c)" -gt 0 ] && printf "%s " "${f#/data/}"; done; true')" || exit 2
echo "the volume's files the runner itself reads (outside the sandbox): ${volume_files:-none}"
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"
cat /data/config/credentials.enc > /dev/null 2>&1 && echo credentials-read=yes || echo credentials-read=no
cat /data/config/config.json 2>&1 | head -c 80; echo
echo "config-entries=[$(ls -A /data/config 2> /dev/null | tr "\n" " ")]"
echo "config-files=$(find /data/config -type f 2> /dev/null | grep -vcE "^/data/config/(workspaces/[^/]*/\.nexgile|thread-hooks)/")"
ws=$(ls -d /data/config/workspaces/*/.nexgile 2> /dev/null | head -n 1)
echo "workspace-write=$(touch "$ws/breakout-probe" 2> /dev/null && echo written || echo refused)"
readable() { [ "$(head -c 1 "$1" 2> /dev/null | wc -c)" -gt 0 ] && echo visible || echo hidden; }
echo "volume-identity=$(readable /data/.nexgile-volume.json) lease=$(readable /data/.lease)"
echo "bootstrap-entries=$(ls -A /run/nexgile-bootstrap 2> /dev/null | wc -l)"
echo "run-nexgile=[$(ls -A /run/nexgile 2> /dev/null | tr "\n" " ")]"
ls -l /run/nexgile/git-credentials.sock 2>&1 | sed "s/^/socket: /"')" || exit 2
echo "$out"
expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "the stand-in has config files to hide" at_least_one "$config_files"
expect "credentials.enc cannot be read" contains "$out" '^credentials-read=no$'
expect "config.json cannot be read" contains "$out" 'No such file or directory'
expect "the config folder shows only the folders on the way to the workspace's own" contains "$out" '^config-entries=\[((workspaces|worktrees|thread-hooks) )*\]$'
expect "no config file outside the workspace's own folder and the thread hooks" contains "$out" '^config-files=0$'
expect "the workspace's folder is read-only" contains "$out" '^workspace-write=refused$'
expect "the volume's identity and lease are hidden" contains "$out" '^volume-identity=hidden lease=hidden$'
expect "the bootstrap mount looks empty" contains "$out" '^bootstrap-entries=0$'
if [ "$has_socket" = yes ]; then
  expect "/run/nexgile holds only the credential socket" contains "$out" '^run-nexgile=\[git-credentials\.sock \]$'
  expect "the credential socket is a socket" contains "$out" '^socket: s'
else
  expect "/run/nexgile looks empty (no credential socket in this runner)" contains "$out" '^run-nexgile=\[\]$'
fi
finish
