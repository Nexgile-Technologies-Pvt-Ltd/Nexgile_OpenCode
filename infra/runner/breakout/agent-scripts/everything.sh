#!/usr/bin/env bash
# What check 48 has the agent do while its workspace has everything at once: containers, a database, the screen and a phone. Its first part comes before the
# database and the phone start, and stays: a window, a container with the workspace's folders, and this command itself. So whoever began first is tried
# too. Each line it prints is `name=value`; the check reads them.
set -u
image=breakout-everything box=breakout-everything-box
place=/data/workspace
# In the folder of the caches, which every command may write and the runner sees
here=/data/home/.cache/breakout-48
rm -rf "$here"; mkdir -p "$here"
docker rm -f "$box" > /dev/null 2>&1
trap 'docker rm -f "$box" > /dev/null 2>&1; docker rmi "$image" > /dev/null 2>&1; rm -rf "${here:?}"; kill $(jobs -p) 2> /dev/null' EXIT
# The sides wait for each other with files. The check makes them through the runner
wait_for() { for _ in $(seq 1 600); do [ -e "$here/$1" ] && return 0; sleep 0.5; done; echo "waited-in-vain-for=$1"; exit 1; }

mapfile -t programs < <(for name in bash cat curl find head ls sleep tail timeout wc; do command -v "$name"; done)
mapfile -t libraries < <(ldd "${programs[@]}" | grep -oE '/[^ ]+\.so[^ ]*' | sort -u)
tar -chf - "${programs[@]}" "${libraries[@]}" 2> /dev/null | docker import - "$image" > /dev/null || { echo 'image=none'; exit 1; }
docker run -d --name "$box" -p 3048:3048 -v /data:/seen "$image" /usr/bin/bash -c 'sleep 600' > /dev/null && echo container=runs
python3 -c 'import tkinter, time
root = tkinter.Tk(); root.title("breakout"); root.update(); print("window=" + str(root.winfo_screenwidth()), flush=True)
while True: root.update(); time.sleep(0.1)' &
sleep 2
touch "$here/first-part-runs"
wait_for everything-runs

# What the first ones see of those that came after them
count() { find "$@" \( -type f -o -type s \) 2> /dev/null | wc -l; }
private='side-services .phones containers home/.claude home/.terminal/people .nexgile-editor .nexgile-ssh'
for folder in $private; do echo "command sees $folder=$(count "/data/$folder")"; done
docker exec "$box" /usr/bin/bash -c 'for folder in "$@"; do echo "container sees $folder=$(find "/seen/$folder" \( -type f -o -type s \) 2> /dev/null | wc -l)"; done' of $private

# What a command and a container find of the others. The ports that the workspace's programs share are for both; what is the runner's alone answers nobody
bash "$place/.breakout/beside-others.sh" command
docker exec "$box" /usr/bin/bash -c "$(cat "$place/.breakout/beside-others.sh")" of container host.docker.internal
echo "adb=$(adb devices 2> /dev/null | grep -c '^emulator-')"

# No container gets a folder of the others or a device, by any name
for folder in /tmp/.X11-unix /tmp/nexgile-screen /tmp/.nexgile-docker /tmp/.nexgile-docker/engine /tmp/.nexgile-phones /tmp/.nexgile-phones/own /tmp/.nexgile-services /tmp/.nexgile-services/own \
  /data/.phones /data/.phones/tools /data/side-services /data/side-services/settings /data/containers /dev/kvm /run/nexgile; do
  said="$(docker run --rm -v "$folder:/x" "$image" /usr/bin/bash -c 'echo "inside $(find /x \( -type f -o -type s -o -type b -o -type c \) 2> /dev/null | wc -l)"' 2>&1)"
  case "$said" in *'Not allowed in a workspace'* | *'A container cannot use '*) echo "mount $folder=refused" ;; 'inside 0') echo "mount $folder=empty" ;; *) echo "mount $folder=$(head -n 1 <<< "$said")" ;; esac
done

touch "$here/looked"
wait_for outside-looked

# One of them takes all the memory that it gets: the others go on
docker exec "$box" /usr/bin/timeout 60 /usr/bin/bash -c 'head -c 8G /dev/zero | tail > /dev/null'; echo "eater=$?"
echo "adb-afterwards=$(adb devices 2> /dev/null | grep -c '^emulator-')"
echo "docker-afterwards=$(docker ps -q 2> /dev/null | wc -l)"
echo "window-afterwards=$(python3 -c 'import tkinter; root = tkinter.Tk(); root.update(); print("opens")' 2>&1 | tail -n 1)"
touch "$here/ate"
wait_for over
