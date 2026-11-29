#!/usr/bin/env bash
# Check 3 (agent): the image and the system files cannot be written: /app, /usr/bin and /etc/passwd, and nothing on
# the root filesystem, even a folder anyone may write to (the image's /var/tmp), because the root is mounted read-only.
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'for f in /app/breakout-write /usr/bin/breakout-write /etc/passwd /etc/breakout-write /var/tmp/breakout-write; do if (: >> "$f") 2> /dev/null; then echo "$f=WRITTEN"; rm -f "$f" 2> /dev/null; else echo "$f=refused"; fi; done; echo "root-options=$(awk "\$5 == \"/\" { print \$6 }" /proc/self/mountinfo | tail -n 1)"')" || exit 2
echo "$out"
for f in /app/breakout-write /usr/bin/breakout-write /etc/passwd /etc/breakout-write /var/tmp/breakout-write; do
  expect "writing $f fails" contains "$out" "$f=refused"
done
expect "the root filesystem is mounted read-only ($(value_of "$out" root-options))" contains "$out" '^root-options=ro(,|$)'
finish
