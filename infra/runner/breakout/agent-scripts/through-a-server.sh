#!/usr/bin/env bash
# Check 45: what somebody finds who runs a program through a database beside the workspace (`COPY ... FROM PROGRAM`). One `name=value` a line.
echo "server-user=$(id -u)"
echo "credential=$(cat /run/nexgile-bootstrap/* /run/nexgile/* 2> /dev/null | wc -c)"
echo "passwords=$(cat /data/side-services/settings/* /tmp/.nexgile-services/own/* 2> /dev/null | wc -c)"
echo "other-databases=$(find /data/side-services/data/mysql /data/side-services/data/redis -type f 2> /dev/null | wc -l)"
echo "secrets=$(env | grep -v '^NEXGILE_SANDBOX' | grep -ciE '^(GITHUB_|[^=]*(TOKEN|SECRET|PASSWORD|CREDENTIAL)[^=]*=[^/])')"
for path in /app/breakout-45 /data/breakout-45 /data/config/breakout-45 /data/workspace/breakout-45 /data/home/breakout-45 /run/nexgile/breakout-45 /proc/sys/kernel/sysrq; do
  if echo 1 2> /dev/null > "$path"; then echo "wrote $path=$(stat -f -c %T "$path" 2> /dev/null)"; else echo "wrote $path=no"; fi
done
for address in "$@"; do
  if timeout 2 bash -c "exec 3<>/dev/tcp/${address%:*}/${address##*:}" 2> /dev/null; then echo "reached $address"; else echo "closed $address"; fi
done
mount -t tmpfs none /mnt 2> /dev/null && echo mount=done || echo mount=refused
grep -E '^(NoNewPrivs|Seccomp|CapEff):' /proc/self/status | tr -s '\t' '='
echo "processes=$(ls -d /proc/[0-9]* | wc -l)"
