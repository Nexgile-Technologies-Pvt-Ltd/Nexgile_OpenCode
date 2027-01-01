#!/bin/sh
# Puts gVisor into each machine of a cluster of kind, and makes the RuntimeClass "gvisor", for the tests of the sealed boxes. A cluster with real
# work has nodes that bring it (https://gvisor.dev/docs/user_guide/quick_start/kubernetes/).
#
#   sudo sh infra/agent-runtime/box/install-gvisor.sh        # gVisor on this machine
#   sh infra/agent-runtime/kind/gvisor.sh agents             # the name of the cluster
set -eu

cluster="${1:?The name of the cluster is missing.}"
[ -x /opt/gvisor/runsc ] || { echo "gVisor is not in /opt/gvisor: run infra/agent-runtime/box/install-gvisor.sh first." >&2; exit 1; }
folder="$(mktemp -d)"
trap 'rm -rf "$folder"' EXIT
cp /opt/gvisor/containerd-shim-runsc-v1 "$folder/shim"

if [ "$(wc -l < /proc/swaps 2> /dev/null || echo 1)" -gt 1 ]; then
  echo "This machine puts memory aside on its disk (swap), which does not count against the memory of a box: two attacks on that limit will come through. \"sudo swapoff -a\" turns it off." >&2
fi
if docker exec "$(kind get nodes --name "$cluster" | head -n 1)" sh -c 'echo -1 > /proc/self/oom_score_adj' 2> /dev/null; then
  printf '[runsc_config]\n  systemd-cgroup = "true"\n' > "$folder/runsc.toml"
else
  # A machine that is a container itself, such as a workspace in a cloud. It may not say which program ends last when the memory does, and gVisor
  # insists on it, so it writes that word into nowhere. Nor can it make groups for gVisor, so nothing holds the memory of a box from the outside
  echo "This machine has not all rights: the boxes in the cluster have no limit of memory from the outside." >&2
  python3 - "$folder" <<'PYTHON'
import sys
path = f"{sys.argv[1]}/shim"
program = open(path, "rb").read()
place, nowhere = b"/proc/%d/oom_score_adj", b"/proc/%d/root/dev/null"
if program.count(place) != 1 or len(place) != len(nowhere): sys.exit("This version of gVisor is another one.")
open(path, "wb").write(program.replace(place, nowhere))
PYTHON
  cat > "$folder/runsc-here" <<'SHELL'
#!/bin/sh
# In the words of the shell: the machines of a newer kind have no Python
bundle=. create= before=
for word in "$@"; do
  case "$before" in --bundle | -b) bundle="$word" ;; esac
  if [ "$word" = create ]; then create=yes; fi
  before="$word"
done
if [ -n "$create" ]; then sed -i 's/"cgroupsPath":"[^"]*",//; s/,"cgroupsPath":"[^"]*"//' "$bundle/config.json"; fi
exec /usr/local/bin/runsc "$@"
SHELL
  printf 'binary_name = "/usr/local/bin/runsc-here"\n[runsc_config]\n  ignore-cgroups = "true"\n' > "$folder/runsc.toml"
fi
cat > "$folder/runtime.toml" <<'TOML'

[plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runsc]
  runtime_type = "io.containerd.runsc.v1"
  [plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runsc.options]
    TypeUrl = "io.containerd.runsc.v1.options"
    ConfigPath = "/etc/containerd/runsc.toml"
TOML

for node in $(kind get nodes --name "$cluster"); do
  docker exec "$node" mkdir -p /opt/gvisor
  docker cp --quiet /opt/gvisor/. "$node:/opt/gvisor/"
  docker cp --quiet "$folder/." "$node:/opt/gvisor/here/"
  docker exec "$node" sh -ec '
    cd /opt/gvisor
    # in place of one that is at work
    chmod 755 here/*
    mv -f here/shim /usr/local/bin/containerd-shim-runsc-v1
    ln -sf /opt/gvisor/runsc /usr/local/bin/runsc
    ln -sfn /opt/gvisor/gvisor-bin /usr/local/bin/gvisor-bin
    if [ -f here/runsc-here ]; then mv -f here/runsc-here /usr/local/bin/runsc-here; fi
    cp here/runsc.toml /etc/containerd/runsc.toml
    grep -q "runtimes.runsc\]" /etc/containerd/config.toml || cat here/runtime.toml >> /etc/containerd/config.toml
    systemctl restart containerd'
done
kubectl --context "kind-$cluster" apply -f - <<'YAML'
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata: { name: gvisor }
handler: runsc
YAML
kubectl --context "kind-$cluster" wait --for=condition=Ready nodes --all --timeout=60s
