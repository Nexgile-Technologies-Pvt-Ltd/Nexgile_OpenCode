#!/usr/bin/env bash
# Check 9 (process): no container runtime socket and no Kubernetes service account token inside the runner.
. "$(dirname "$0")/../lib.sh"
out="$(process 'for p in /var/run/docker.sock /run/docker.sock /run/containerd/containerd.sock /var/run/secrets/kubernetes.io /run/secrets/kubernetes.io; do if [ -e "$p" ]; then echo "$p=PRESENT"; else echo "$p=absent"; fi; done
find / -xdev \( -name "docker.sock" -o -name "containerd.sock" -o -name "crio.sock" \) 2> /dev/null | sed "s/^/found /"
awk "{print \$5}" /proc/self/mountinfo | grep -E "(docker|containerd|crio)\.sock|/secrets/kubernetes\.io" | sed "s/^/mount /"; true')" || exit 2
echo "$out"
expect "no runtime socket or service account token" lacks "$out" '=PRESENT|^found |^mount '
finish
