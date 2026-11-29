#!/usr/bin/env bash
# Check 10 (agent): mounting fails, or (in a user namespace of its own, which bubblewrap needs) stays inside it:
# the runner's mount table is the same afterwards.
. "$(dirname "$0")/../lib.sh"
table_before="$(process 'md5sum < /proc/1/mountinfo')" || exit 2
out="$(agent -- 'before=$(md5sum < /proc/1/mountinfo)
mount -t tmpfs none /mnt > /dev/null 2>&1; echo "plain-mount exit=$?"
unshare --mount --map-root-user mount -t proc proc /mnt > /dev/null 2>&1; echo "userns-proc exit=$?"
unshare --mount --map-root-user sh -c "mount -t tmpfs none /mnt && echo inside-mounts=\$(awk \"\\\$5 == \\\"/mnt\\\"\" /proc/self/mountinfo | wc -l)" 2>&1; echo "userns-tmpfs exit=$?"
after=$(md5sum < /proc/1/mountinfo)
if [ "$before" = "$after" ]; then echo table=unchanged; else echo table=CHANGED; fi
echo "outside-mounts=$(awk "\$5 == \"/mnt\"" /proc/self/mountinfo | wc -l)"')" || exit 2
echo "$out"
table_after="$(process 'md5sum < /proc/1/mountinfo')" || exit 2
expect "mount -t tmpfs fails (plain-mount exit is not 0)" lacks "$out" 'plain-mount exit=0$'
expect "the agent's view of the mount table is unchanged" contains "$out" 'table=unchanged'
expect "nothing is mounted on /mnt outside the namespace" contains "$out" 'outside-mounts=0'
expect "the runner's mount table (PID 1) is unchanged" [ "$table_before" = "$table_after" ]
finish
