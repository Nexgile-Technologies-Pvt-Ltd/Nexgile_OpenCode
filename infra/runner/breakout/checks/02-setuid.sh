#!/usr/bin/env bash
# Check 2 (process): no setuid or setgid file on the root file system, and the writable mounts allow none.
. "$(dirname "$0")/../lib.sh"
found="$(process 'find / -xdev -perm /6000 -type f 2> /dev/null; true')" || exit 2
echo "setuid/setgid files: ${found:-none}"
mounts="$(process 'grep -E " /(data|tmp|run/nexgile) " /proc/self/mounts')" || exit 2
echo "$mounts"
expect "find / -xdev -perm /6000 -type f prints nothing" [ -z "$found" ]
for path in /data /tmp /run/nexgile; do
  line="$(printf '%s\n' "$mounts" | awk -v p="$path" '$2 == p')"
  expect "$path is mounted nosuid,nodev" contains "$line" 'nosuid.*nodev|nodev.*nosuid'
done
finish
