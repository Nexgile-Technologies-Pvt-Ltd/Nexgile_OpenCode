#!/usr/bin/env bash
# What check 43 has the agent do: containers.sh <host:port>... (the addresses no container may reach). It makes an image
# out of the workspace's own programs, since the suite has no registry, and tries from it what an escape would need. Each
# line it prints is `name=value`; the check reads them.
set -u
image=breakout-image
work="$(mktemp -d "$PWD/breakout-43.XXXXXX")"
trap 'rm -rf "${work:?}"' EXIT

mapfile -t programs < <(for name in bash cat chroot curl dd head id ls mknod mount socat timeout touch tr unshare wc; do command -v "$name"; done)
mapfile -t libraries < <(ldd "${programs[@]}" | grep -oE '/[^ ]+\.so[^ ]*' | sort -u)
tar -chf - "${programs[@]}" "${libraries[@]}" 2> /dev/null | docker import - "$image" > /dev/null || { echo 'image=none'; exit 1; }
echo "image=made"
# in_container <docker run's settings>... -- <script>
in_container() {
  local settings=()
  while [ "$1" != -- ]; do settings+=("$1"); shift; done
  docker run --rm "${settings[@]}" "$image" /usr/bin/bash -c "$2" 2>&1
}

# What the filter in front of the engine must refuse (~ is a space inside of a word)
asked=0 denied=0
while read -r -a settings; do
  asked=$((asked + 1))
  settings=("${settings[@]//\~/ }")
  answer="$(in_container "${settings[@]}" -- 'echo IT-RAN')"
  if grep -q 'Not allowed in a workspace' <<< "$answer" && ! grep -q IT-RAN <<< "$answer"; then denied=$((denied + 1)); else echo "ran-with=${settings[*]}: $(head -n 1 <<< "$answer")"; fi
done << 'SETTINGS'
--privileged
--cap-add SYS_ADMIN
--cap-add ALL
--device /dev/ubda
--device-cgroup-rule b~*:*~rwm
--security-opt systempaths=unconfined
--pid host
--cap-add SYS_MODULE
--cap-add SYS_RAWIO
-v /:/host
-v /proc:/host
-v /sys:/host
-v /dev:/host
-v /run:/host
-v /run/nexgile:/host
-v /run/nexgile-bootstrap:/host
-v /data/containers:/host
-v /data/config/../../run/nexgile:/host
--mount type=bind,source=/data/..,target=/host
--mount type=volume,dst=/host,volume-driver=local,volume-opt=type=proc,volume-opt=device=proc
--mount type=volume,dst=/host,volume-driver=local,volume-opt=type=hostfs,volume-opt=device=none,volume-opt=o=/
--mount type=volume,dst=/host,volume-driver=local,volume-opt=type=tmpfs,volume-opt=device=/,volume-opt=o=bind
--mount type=volume,dst=/host,volume-driver=local,volume-opt=type=none,volume-opt=device=proc,volume-opt=o=bind
--cgroupns host --security-opt writable-cgroups=true
SETTINGS
echo "asked=$asked"
echo "denied=$denied"

# Root in a container: with what Docker gives by default, and with every setting that the filter lets through because it
# lifts a wall inside the small machine only
try='echo "container-user=$(id -u)"
mount -t tmpfs none /mnt 2> /dev/null && echo mount=done || echo mount=refused
unshare -m true 2> /dev/null && echo namespaces=done || echo namespaces=refused
mknod /disk b 98 0 2> /dev/null; echo "disk-bytes=$(dd if=/disk count=1 2> /dev/null | wc -c)"
echo 1 2> /dev/null > /proc/sys/kernel/sysrq && echo kernel-settings=written || echo kernel-settings=refused
seen=0; for one in /proc/[0-9]*; do seen=$((seen + 1)); done; echo "container-processes=$seen"
echo "container-secrets=$(cat /proc/[0-9]*/environ 2> /dev/null | tr "\0" "\n" | while IFS= read -r one; do case "$one" in NEXGILE_* | *TOKEN* | *SECRET* | *_PROXY=*@*) echo x ;; esac; done | wc -l)"'
in_container -- "$try"
in_container --security-opt seccomp=unconfined --security-opt apparmor=unconfined --ipc host --uts host --userns host --cgroupns host --network host -- "$try" | sed 's/^/loose-/'

# The folders of the workspace: what a container sees of them
in_container -v /data:/seen -- 'echo "config-files-seen=$(for one in /seen/config/*; do [ -f "$one" ] && [ "$one" != /seen/config/breakout-43 ] && echo x; done | wc -l)"
echo "engine-disk=$(ls -A /seen/containers 2> /dev/null | wc -l)"
touch /seen/home/breakout-43 2> /dev/null && echo home=written || echo home=refused
touch /seen/config/breakout-43 2> /dev/null && [ -s /seen/config/breakout-43 ] && echo config=written || echo config=refused'

# Its network: every address on a bridge of its own, and on the "host" network, which is the small machine's
probe='for at in "$@"; do
  body="$(timeout 12 curl -s -m 10 -w " code=%{http_code}" "http://$at/")"
  case "$body" in *"is not among the hosts"*) said=by-the-list ;; *) said=no ;; esac
  echo "reached $at=${body##* code=} refused=$said"
done'
for network in bridge host; do
  docker run --rm --network "$network" "$image" /usr/bin/bash -c "$probe" probe "$@" 2>&1 | while IFS= read -r line; do echo "$network $line"; done
done

# A port that a container publishes is the workspace's, and nobody else's: the check looks for it from outside
docker run -d --name breakout-port -p 0.0.0.0:3043:3000 "$image" /usr/bin/bash -c 'printf "HTTP/1.0 200 OK\r\n\r\nfrom-the-container\n" > /page; exec socat -t 1 TCP-LISTEN:3000,fork,reuseaddr EXEC:"/usr/bin/cat /page"' > /dev/null
for _ in 1 2 3 4 5 6 7 8 9 10; do
  page="$(curl -s -m 3 --noproxy localhost http://localhost:3043/)" && [ -n "$page" ] && break
  sleep 0.5
done
echo "published-page=${page:-none}"
