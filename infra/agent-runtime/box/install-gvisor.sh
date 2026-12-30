#!/bin/sh
# Puts gVisor beside a Docker Engine, as its runtime "runsc", for the tests of the sealed box and for a machine to try it on. A machine with real
# work takes the packages of gVisor, which bring its updates: https://gvisor.dev/docs/user_guide/install/
#
#   sudo sh infra/agent-runtime/box/install-gvisor.sh
set -eu

version=20261214.0
case "$(uname -m)" in
  x86_64) arch=x86_64 sum=0017f87e94d855d103158a2d506933ba9ea047010d3edeaba5c8e93a6813a18c5fdb0e9e6c98b9605d8e8377244a121a9937eb0aec4154b4fa6d3c3bef6c51fb ;;
  aarch64 | arm64) arch=aarch64 sum=f0432ea1927fa0a5bddb76678280c3d442cd52df64d22d6f5d5c19ba7945ac9d94e79d3047c349949e1e9d5bbf445006f0e7706cde395f3998b37e6d483becf3 ;;
  *) echo "gVisor has no program for $(uname -m)." >&2; exit 1 ;;
esac

command -v zstd > /dev/null || { echo "Install zstd first, such as with \"apt-get install zstd\": the archive of gVisor needs it." >&2; exit 1; }

folder="$(mktemp -d)"
trap 'rm -rf "$folder"' EXIT
curl -fsSL --retry 3 -o "$folder/gvisor.tar.zstd" "https://storage.googleapis.com/gvisor/releases/release/$version/$arch/gvisor.tar.zstd"
echo "$sum  $folder/gvisor.tar.zstd" | sha512sum -c - >&2
mkdir -p /opt/gvisor
tar --zstd -xf "$folder/gvisor.tar.zstd" -C /opt/gvisor
runsc="$(find /opt/gvisor -name runsc -type f | head -n 1)"
"$runsc" --version
# writes the runtime into /etc/docker/daemon.json, beside what stands there
"$runsc" install
if command -v systemctl > /dev/null && systemctl is-active --quiet docker; then systemctl reload docker; else kill -HUP "$(cat /var/run/docker.pid)"; fi
until docker info --format '{{json .Runtimes}}' | grep -q '"runsc"'; do sleep 1; done
echo "Docker knows the runtime \"runsc\"."
