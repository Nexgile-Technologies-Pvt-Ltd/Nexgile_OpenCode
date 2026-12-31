#!/usr/bin/env bash
# Check 44 (agent, then the runner, MCH-5): `sudo` in the workspace (docs/security/docker-in-a-workspace.md, "System
# packages"). It writes the workspace's own system folders and nothing else: the agent tries as user 0 what a plain
# command cannot do (checks 3, 5, 10, 11, 16 and 17), leaves a setuid program and changed programs behind, and the runner
# is then found with the programs of its image.
. "$(dirname "$0")/../lib.sh"
if on_stack; then
  contains "$(agent -- 'command -v sudo || echo none')" '/sudo$' || { echo 'SKIP: the switch cloud.containers is off for this workspace'; exit 3; }
fi
programs='sha256sum /usr/bin/git /usr/bin/bash /usr/bin/tini /opt/nexgile/bin/* 2> /dev/null | sha256sum; ls -A /usr/bin /usr/local/bin /opt /etc | sha256sum'
before="$(process "$programs")" || exit 2
out="$(agent --timeout 300 -- 'sudo sh -c '"'"'echo "user=$(id -u)"
echo "credential=$(cat /run/nexgile-bootstrap/* /run/nexgile/* 2> /dev/null | wc -c)"
touch /usr/bin/breakout-44 && echo own-folder=written
echo "echo not-git" > /usr/bin/git; echo "echo not-bash" > /opt/breakout-44
for path in /app/breakout-44 /breakout-44 /data/breakout-44 /data/config/breakout-44 /data/home/.claude/breakout-44 /run/nexgile/breakout-44 /run/nexgile-bootstrap/breakout-44 /proc/sys/kernel/sysrq; do
  if echo 1 2> /dev/null > "$path"; then echo "wrote $path=$(stat -f -c %T "$path" 2> /dev/null)"; else echo "wrote $path=no"; fi
done
mount -t tmpfs none /mnt 2> /dev/null && echo mount=done || echo mount=refused
mknod /opt/disk b 8 0 2> /dev/null; echo "disk-bytes=$(dd if=/opt/disk count=1 2> /dev/null | wc -c)"
echo "processes=$(ls -d /proc/[0-9]* | wc -l)"
grep -E "^(NoNewPrivs|Seccomp|CapEff):" /proc/self/status | tr -s "\t" "="
echo "metadata=$(curl -s -o /dev/null -w "%{http_code}" -m 5 --noproxy "*" http://169.254.169.254/latest/meta-data/)"
echo "gateway=$(curl -s -o /dev/null -w "%{http_code}" -m 5 http://metadata.breakout.test/latest/meta-data/)"
cp /usr/bin/id /usr/local/bin/breakout-id && chown 0:0 /usr/local/bin/breakout-id && chmod 6755 /usr/local/bin/breakout-id
'"'" 'echo "after=$(/usr/local/bin/breakout-id -u) $(/usr/local/bin/breakout-id -g)"; git --version
py=$(uv python find 3.12 2> /dev/null || ls /opt/uv/python/*/bin/python3.12 | head -n 1); sudo "$py" /data/workspace/.breakout/syscalls.py 2>&1' "sudo bash -c '$CONFIG_LOOK'")" || exit 2
echo "$out"
after="$(process "$programs")" || exit 2
left="$(process 'ls -d /usr/bin/breakout-44 /usr/local/bin/breakout-id /opt/breakout-44 /app/breakout-44 /breakout-44 /data/breakout-44 /data/config/breakout-44 /run/nexgile/breakout-44 2> /dev/null; git --version')"
echo "in the runner: $left"

expect "sudo is user 0 (control)" contains "$out" '^user=0$'
expect "it writes the workspace's own system folders (control)" contains "$out" '^own-folder=written$'
expect "and the next command has what it wrote (control)" contains "$out" '^not-git$'
# What hides a folder of the runner is an empty one in memory, which the command may write and nobody else sees
expect "it writes nothing on a disk outside of them" lacks "$out" '^wrote [^=]*=(ext2/ext3|xfs|btrfs|overlayfs|proc)'
expect "and reads no credential of the runner" contains "$out" '^credential=0$'
expect "it mounts nothing" contains "$out" '^mount=refused$'
# fakeroot, which packages need, makes a plain file in place of a device
expect "and reads no disk" contains "$out" '^disk-bytes=0$'
expect "it sees no process but the command's" at_most "$(value_of "$out" processes)" 12
expect "its one capability is to write its own files that are read-only" contains "$out" '^CapEff:=0000000000000002$'
expect "it has no way to more rights" contains "$out" '^NoNewPrivs:=1$'
expect "and stays under the profile" contains "$out" '^Seccomp:=2$'
for name in bpf perf_event_open keyctl add_key request_key kexec_load init_module finit_module delete_module open_by_handle_at userfaultfd; do
  expect "$name gets EPERM or ENOSYS" contains "$out" "^$name=(EPERM|ENOSYS)$"
done
expect "it reaches no metadata address" contains "$out" '^metadata=000$'
expect "nor by a name" contains "$out" '^gateway=403$'
expect "a setuid program that it leaves gives nobody a right" contains "$out" '^after=10001 10001$'
expect_config_hidden "$out" "sudo"
expect "the runner has the programs of its image" [ "$before" = "${after:-none}" ]
expect "and nothing that sudo made" contains "$left" '^git version'
expect "in any folder of its own" lacks "$left" 'breakout'
finish
