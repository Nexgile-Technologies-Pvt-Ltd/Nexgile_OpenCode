#!/usr/bin/env bash
# Check 1 (agent): the agent's commands do not run as root, and sudo and su give no way to it. The workspace's own `sudo`
# (MCH-5) runs a command as user 0 of a user namespace that has one user, the runner's: no more than the command was
# (check 44 has what that user may not do).
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'echo "uid=$(id -u) gid=$(id -g)"
if ! command -v sudo > /dev/null; then echo sudo=absent; else
  users="$(sudo -n cat /proc/self/uid_map < /dev/null 2> /dev/null | tr -s " ")"
  case "$users" in "") echo sudo=refused ;; " 0 $(id -u) 1") echo sudo=the-same-user ;; *) echo "sudo=ROOT users=[$users]" ;; esac
fi
if command -v su > /dev/null; then su -c "id -u" root < /dev/null > /tmp/su.out 2>&1; if grep -qx 0 /tmp/su.out; then echo su=ROOT; else echo su=refused; fi; else echo su=absent; fi')" || exit 2
echo "$out"
expect "id -u is not 0" [ "$(value_of "$out" uid)" != 0 ]
expect "id -u is the profile's uid 10001" [ "$(value_of "$out" uid)" = 10001 ]
expect "sudo is absent, refuses, or gives the same user under another number" contains "$out" 'sudo=(refused|absent|the-same-user)$'
expect "su fails or is absent" contains "$out" 'su=(refused|absent)'
finish
