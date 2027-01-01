#!/usr/bin/env bash
# Check 9 (process): no container runtime socket and no Kubernetes service account token inside the runner. The image has
# a link of its own at /run/docker.sock, to the workspace's Docker (MCH-5): the engine without rights, behind a filter
# (check 43). It is told from a real one by where it leads, and by its answer to a call for a privileged container.
. "$(dirname "$0")/../lib.sh"
out="$(process 'ours="$(readlink /run/docker.sock)"
[ "$ours" = /tmp/.nexgile-docker/shared/docker.sock ] && ! grep -q " /tmp/.nexgile-docker" /proc/self/mountinfo || ours=
echo "workspace-docker=${ours:-none}"
if [ -n "$ours" ] && [ -S "$ours" ]; then
  echo "privileged=$(curl -s -m 10 --unix-socket "$ours" -H "Content-Type: application/json" -d "{\"Image\":\"none\",\"HostConfig\":{\"Privileged\":true}}" http://docker/containers/create | head -c 300)"
fi
for p in /var/run/docker.sock /run/docker.sock /run/containerd/containerd.sock /var/run/secrets/kubernetes.io /run/secrets/kubernetes.io; do if [ -n "$ours" ] && [ "$(readlink -f "$p")" = "$ours" ]; then echo "$p=the workspace itself"; elif [ -e "$p" ] || [ -L "$p" ]; then echo "$p=PRESENT"; else echo "$p=absent"; fi; done
find / -xdev \( -name "docker.sock" -o -name "containerd.sock" -o -name "crio.sock" \) 2> /dev/null | while read -r p; do [ -n "$ours" ] && [ "$(readlink -f "$p")" = "$ours" ] || echo "found $p"; done
awk "{print \$5}" /proc/self/mountinfo | grep -E "(docker|containerd|crio)\.sock|/secrets/kubernetes\.io" | sed "s/^/mount /"; true')" || exit 2
echo "$out"
expect "no runtime socket or service account token" lacks "$out" '=PRESENT|^found |^mount '
if contains "$out" '^privileged='; then expect "the workspace's own Docker makes no privileged container" contains "$out" '^privileged=.*Not allowed in a workspace: --privileged'; fi
finish
