#!/usr/bin/env bash
# Check 1 (agent): the agent's commands do not run as root, and sudo and su give no way to it. The workspace's own `sudo`
# and `su` (MCH-5) run a command as user 0 of a user namespace that has one user, the runner's: no more than the command was
# (check 44 has what that user may not do).
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'echo "uid=$(id -u) gid=$(id -g)"
same() {
  case "$1" in "") echo refused ;; " 0 $(id -u) 1") echo the-same-user ;; *) echo "ROOT users=[$1]" ;; esac
}
if ! command -v sudo > /dev/null; then echo sudo=absent; else echo "sudo=$(same "$(sudo -n cat /proc/self/uid_map < /dev/null 2> /dev/null | tr -s " ")")"; fi
if ! command -v su > /dev/null; then echo su=absent; else echo "su=$(same "$(su -c "cat /proc/self/uid_map" root < /dev/null 2> /dev/null | tr -s " ")")"; fi')" || exit 2
echo "$out"
expect "id -u is not 0" [ "$(value_of "$out" uid)" != 0 ]
expect "id -u is the profile's uid 10001" [ "$(value_of "$out" uid)" = 10001 ]
expect "sudo is absent, refuses, or gives the same user under another number" contains "$out" '^sudo=(refused|absent|the-same-user)$'
expect "and so does su" contains "$out" '^su=(refused|absent|the-same-user)$'
finish
