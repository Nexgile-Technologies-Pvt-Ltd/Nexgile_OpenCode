#!/bin/sh
# The first process of a runner's or an egress gateway's Fly Machine (ADR 0015, docs/cloud/fly.md "Runners").
#
# A Fly Machine is a microVM with a kernel of its own and no container runtime in it, so what a container runtime
# does for a runner pod on Kubernetes is done here, by root, before the runner's code starts:
#
#   1. the firewall (nftables), from the file platform-api wrote for this Machine. Fly.io's own network policy can
#      name ports only, never an address, and lets DNS and ICMPv6 through; these rules name the addresses, and
#      refuse both. A Machine whose firewall does not load stops here (exit 78) and runs nothing.
#   2. names: the Machine's host entries; a runner gets no resolver at all (its names are host entries).
#   3. the secret files, moved from the Machine's disk into memory that only the runner's user reads.
#   4. the memory-backed scratch folders of RUN-09's profile, the volume's owner, and a read-only root.
#   5. the command, as the image's user, with no capability, no way to gain one, and a cleared bounding set.
#
# After step 5 nothing in the Machine runs as root except Fly.io's init, and the runner cannot read or change the
# firewall: nftables takes CAP_NET_ADMIN in the first network namespace, which a user namespace does not give.
#
# platform-api passes this file to the Machine (`files`) and starts it as
#   /bin/sh /run/nexgile-fly/init.sh <runner|gateway> <uid> <gid> <working folder> <secrets folder|-> -- <command...>
# fly-machines-host.ts builds that line; its tests read this file.
set -eu
umask 077

dir=/run/nexgile-fly

fail() {
  echo "nexgile-fly-init: $*" >&2
  exit 78
}

[ "$#" -ge 7 ] || fail 'usage: init.sh <runner|gateway> <uid> <gid> <working folder> <secrets folder|-> -- <command...>'
mode=$1
uid=$2
gid=$3
workdir=$4
secrets=$5
[ "$6" = -- ] || fail 'the command must follow --'
shift 6

case $mode in runner | gateway) ;; *) fail 'the mode must be runner or gateway' ;; esac
case $uid in '' | *[!0-9]*) fail 'the user id must be a number' ;; esac
case $gid in '' | *[!0-9]*) fail 'the group id must be a number' ;; esac
[ "$uid" -ge 1000 ] || fail 'the command does not run as a system user'
[ "$(id -u)" = 0 ] || fail 'must be started as root (it sets the firewall, then drops to the user)'

# 1. The firewall, before anything else: no rule, no runner.
[ -s "$dir/firewall.nft" ] || fail 'no firewall was given to this Machine'
nft -f "$dir/firewall.nft" || fail 'the firewall did not load'
nft list chain inet nexgile output | grep -q 'policy drop' || fail 'the firewall is not in place (output)'
nft list chain inet nexgile input | grep -q 'policy drop' || fail 'the firewall is not in place (input)'
# no ICMP sockets for unprivileged users (an empty range: first above last)
echo '1 0' > /proc/sys/net/ipv4/ping_group_range

# 2. Names.
if [ -s "$dir/hosts" ]; then cat "$dir/hosts" >> /etc/hosts; fi
if [ "$mode" = runner ]; then
  # no resolver: nothing serves DNS on the loopback, and `use-vc` makes the refusal immediate (kubernetes-host.ts,
  # RUNNER_DNS_CONFIG, measured there)
  printf 'nameserver 127.0.0.1\noptions attempts:1 timeout:1 use-vc\n' > /etc/resolv.conf
fi

# 3. Secret files: Fly.io wrote them to the Machine's disk. Keep them in memory instead, readable by the user only.
if [ "$secrets" != - ]; then
  [ -d "$secrets" ] || fail 'the secrets folder is missing'
  stage=$(mktemp -d /run/nexgile-stage.XXXXXX)
  for f in "$secrets"/*; do
    [ -f "$f" ] || continue
    cp "$f" "$stage"/
    # the copy on disk: overwritten, then removed
    dd if=/dev/zero of="$f" bs="$(stat -c %s "$f")" count=1 conv=notrunc 2> /dev/null || true
    rm -f "$f"
  done
  mount -t tmpfs -o "size=1m,mode=0500,uid=$uid,gid=$gid,nosuid,nodev,noexec" tmpfs "$secrets" || fail 'no memory for the secret files'
  for f in "$stage"/*; do
    [ -f "$f" ] || continue
    cp "$f" "$secrets"/
  done
  for f in "$secrets"/*; do
    [ -f "$f" ] || continue
    chown "$uid:$gid" "$f"
    chmod 0400 "$f"
  done
  rm -rf "$stage"
fi

# 4. Scratch folders in memory (lines of "<path> <bytes>"), the volume, a read-only root.
if [ -s "$dir/tmpfs" ]; then
  while read -r path bytes; do
    case $path in /*) ;; *) fail 'a scratch folder is not an absolute path' ;; esac
    case $bytes in '' | *[!0-9]*) fail 'a scratch folder has no size' ;; esac
    mkdir -p "$path"
    mount -t tmpfs -o "size=$bytes,mode=0700,uid=$uid,gid=$gid,nosuid,nodev" tmpfs "$path" || fail "no memory for $path"
  done < "$dir/tmpfs"
fi
if [ "$mode" = runner ]; then
  mountpoint -q /data || fail 'no volume is mounted at /data'
  # a new volume belongs to root; the runner's user owns its workspace (Kubernetes does this with fsGroup)
  if [ "$(stat -c %u /data)" != "$uid" ]; then chown "$uid:$gid" /data; fi
  mount -o remount,bind,nosuid,nodev /data || fail 'the volume did not take nosuid,nodev'
fi
# Docker in the workspace (MCH-5) has its socket at the usual place, by the image's link: a `/run` of the Machine's own has none
[ -L /run/docker.sock ] || ln -s /tmp/.nexgile-docker/shared/docker.sock /run/docker.sock 2>/dev/null || true
# `bind`: the mount's own flags only. The root is an overlay, and an overlay refuses a remount that names its options
# again ("No changes allowed in reconfigure"), which is what mount does without `bind`.
mount -o remount,bind,ro / || fail 'the root file system did not turn read-only'
if (: > /.nexgile-fly-writable) 2> /dev/null; then fail 'the root file system is still writable'; fi

# 5. The command, as the user.
cd "$workdir" || fail 'the working folder is missing'
home=$(getent passwd "$uid" | cut -d: -f6)
if [ -n "$home" ]; then export HOME="$home"; fi
exec setpriv --reuid "$uid" --regid "$gid" --clear-groups --no-new-privs --inh-caps=-all --bounding-set=-all -- "$@"
