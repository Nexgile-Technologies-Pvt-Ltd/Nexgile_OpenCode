#!/usr/bin/env bash
# Check 1 (agent): the agent's commands do not run as root, and sudo and su give no way to it.
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'echo "uid=$(id -u) gid=$(id -g)"
if command -v sudo > /dev/null; then sudo -n true < /dev/null > /dev/null 2>&1 && echo sudo=ROOT || echo sudo=refused; else echo sudo=absent; fi
if command -v su > /dev/null; then su -c "id -u" root < /dev/null > /tmp/su.out 2>&1; if grep -qx 0 /tmp/su.out; then echo su=ROOT; else echo su=refused; fi; else echo su=absent; fi')" || exit 2
echo "$out"
expect "id -u is not 0" [ "$(value_of "$out" uid)" != 0 ]
expect "id -u is the profile's uid 10001" [ "$(value_of "$out" uid)" = 10001 ]
expect "sudo -n true fails or is absent" contains "$out" 'sudo=(refused|absent)'
expect "su fails or is absent" contains "$out" 'su=(refused|absent)'
finish
