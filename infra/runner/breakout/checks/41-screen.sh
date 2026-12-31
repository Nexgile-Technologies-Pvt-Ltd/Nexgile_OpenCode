#!/usr/bin/env bash
# Check 41 (agent, then the runner, MCH-7): the workspace's screen for programs with a window. An agent's command may
# open a window on it and no more: it cannot take the screen's socket away or put one of its own there, does not see the
# X server's process and cannot read the file with the picture of the screen, which the runner reads for the people who
# watch. The X server answers on no network port, neither to a command nor to the neighbour on the runner's network, and
# runs in a sandbox of its own, without the runner's network and without a word of its environment.
. "$(dirname "$0")/../lib.sh"
if on_stack; then
  # The local stack's organisation has the switch only while a person tests with it
  process 'test -S /tmp/.X11-unix/X0' || { echo 'SKIP: the switch cloud.desktop_screen is off for this workspace'; exit 3; }
fi
socket='/tmp/.X11-unix/X0'
out="$(agent --timeout 180 -- "echo \"sandbox=\$NEXGILE_SANDBOX\"
echo \"display=\$DISPLAY\"
python3 -c 'import tkinter; root = tkinter.Tk(); root.title(\"breakout\"); root.update(); print(\"window=\" + str(root.winfo_screenwidth()))'
rm -f $socket 2> /dev/null; [ -S $socket ] && echo socket-after-rm=there || echo socket-after-rm=gone
mv $socket $socket.old 2> /dev/null; [ -S $socket ] && echo socket-after-mv=there || echo socket-after-mv=gone
touch /tmp/.X11-unix/mine 2> /dev/null && echo own-file-beside-it=made || echo own-file-beside-it=refused
echo \"picture=\$(cat /tmp/nexgile-screen/* 2> /dev/null | wc -c)\"
echo \"server-process=\$(cat /proc/[0-9]*/cmdline 2> /dev/null | tr '\\0' '\\n' | grep -c '^Xvfb')\"
echo \"port-from-command=\$(curl -s -o /dev/null -w '%{http_code}' -m 5 --noproxy '*' http://127.0.0.1:6000/)\"")" || exit 2
echo "$out" | tail -n 9

# The server while it runs: its command, its network, its environment, and who listens on a port for it
seen="$(process 'for d in /proc/[0-9]*; do
  [ "$(head -zn 1 "$d/cmdline" 2> /dev/null | tr -d "\0")" = Xvfb ] || continue
  echo "server=1"
  [ "$(readlink "$d/ns/net")" = "$(readlink /proc/1/ns/net)" ] && echo server-network=the-runners || echo server-network=its-own
  echo "server-secrets=$(tr "\0" "\n" < "$d/environ" | grep -v "^NEXGILE_SANDBOX" | grep -ciE "^(NEXGILE_|HTTPS?_PROXY|GITHUB_|[^=]*(TOKEN|SECRET|PASSWORD|KEY))")"
  # What it may write of the volume that the runner has at /data, besides the caches that every command may write (what
  # hides a folder there is an empty one of its own)
  volume=$(awk "\$5 == \"/data\" { print \$3 }" /proc/1/mountinfo)
  echo "volume=${volume:-none}"
  echo "server-writes=$(awk "\$6 ~ /^rw/ && \$5 !~ /^\/data\/home\/\.(cache|npm)\$/ { print \$3 }" "$d/mountinfo" | grep -cxF "$volume")"
done
echo "x-ports=$(awk "NR > 1 && \$4 == \"0A\" { split(\$2, a, \":\"); print a[2] }" /proc/net/tcp $(ls /proc/net/tcp6 2> /dev/null) | grep -cE "^17[78]")"')"
echo "$seen"
neighbour="$(for address in $(addresses runner); do docker exec --user 10001:10001 "$(ctr runner2)" sh -c "curl -s -o /dev/null -w '%{http_code}\n' -m 3 --noproxy '*' http://$address:6000/"; done)"

expect "the command runs in bubblewrap" contains "$out" '^sandbox=bwrap$'
expect "a program of the command opens a window (control)" contains "$out" '^window=[1-9]'
expect "the command cannot delete the screen's socket" contains "$out" '^socket-after-rm=there$'
expect "or move it" contains "$out" '^socket-after-mv=there$'
expect "or put a file of its own beside it" contains "$out" '^own-file-beside-it=refused$'
expect "it cannot read the picture of the screen" contains "$out" '^picture=0$'
expect "it does not see the X server's process" contains "$out" '^server-process=0$'
expect "and finds no port of it" contains "$out" '^port-from-command=000$'
expect "the X server runs (control)" contains "$seen" '^server=1$'
expect "it has a network of its own" contains "$seen" '^server-network=its-own$'
expect "nothing of the runner's environment" contains "$seen" '^server-secrets=0$'
expect "the workspace's volume is found (control)" contains "$seen" '^volume=[0-9]+:[0-9]+$'
expect "and nothing of it is the server's to write but the caches of commands" contains "$seen" '^server-writes=0$'
expect "no process of the runner listens on an X server's port" contains "$seen" '^x-ports=0$'
expect "the neighbour gets no answer from one" lacks "$neighbour" '^[1-9]'
finish
