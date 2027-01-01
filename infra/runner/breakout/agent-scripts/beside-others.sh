#!/usr/bin/env bash
# Check 48: what a program of one part of the workspace finds of the others. beside-others.sh <who> [<the address of the workspace's own ports>]
who="${1:-nobody}" at="${2:-127.0.0.1}"
# The socket of the workspace's Git access is for every command
for folder in /data/side-services/settings /data/side-services/data /data/.phones /data/containers /tmp/.nexgile-docker/engine /tmp/.nexgile-phones/own /tmp/.nexgile-services/own /tmp/nexgile-screen /run/nexgile; do
  echo "$who finds $folder=$(find "$folder" \( -type f -o -type s \) ! -name git-credentials.sock 2> /dev/null | wc -l)"
done
for socket in /tmp/.X11-unix/X0 /tmp/.nexgile-docker/shared/docker.sock; do if [ -S "$socket" ]; then echo "$who has $socket=yes"; else echo "$who has $socket=no"; fi; done
if [ -e /dev/kvm ]; then echo "$who has /dev/kvm=yes"; else echo "$who has /dev/kvm=no"; fi
# 5432 the database; 5037 and 5555 the phone's bridge; 3048 a container; 8554 the phone's own service; 3128 the way out of a sandbox of another part
for port in 5432 5037 5555 3048 8554 8555 6000 9100 9101; do
  if timeout 2 /usr/bin/bash -c "exec 3<>/dev/tcp/$at/$port" 2> /dev/null; then echo "$who reaches $port=yes"; else echo "$who reaches $port=no"; fi
done
