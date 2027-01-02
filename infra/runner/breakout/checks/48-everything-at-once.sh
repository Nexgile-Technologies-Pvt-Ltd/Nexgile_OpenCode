#!/usr/bin/env bash
# Check 48 (agent, then the runner and who is beside it, #2297): containers, a database, the screen and a phone at the same moment, in one workspace
# (`BREAKOUT_STACK_PARTS=all`, and a stack whose phones are made up, docs/cloud/local-stack.md). Each of them runs beside the others in a sandbox of its
# own. The container and the window begin before the database and the phone: what comes later is hidden from them as well. None of them, and no command,
# finds the files, the sockets, the ports or the device of another; no container gets a folder of theirs; nobody beside the workspace finds a port that
# one of them opened; and when one takes all the memory that it gets, the others and the runner go on.
. "$(dirname "$0")/../lib.sh"
if ! on_stack || [ "${BREAKOUT_STACK_PARTS:-}" != all ]; then
  echo "only with every part switched on (BREAKOUT_TARGET=stack BREAKOUT_STACK_PARTS=all)"
  exit 3
fi
here=/data/home/.cache/breakout-48
runner_pid() { process 'for p in /proc/[0-9]*; do if [ "$(tr "\0" "\n" < "$p/cmdline" 2> /dev/null | head -n 3 | tr "\n" " ")" = "bun run /app/apps/cloud-runner/src/index.ts " ]; then echo "${p#/proc/}"; fi; done'; }
postgres() { driver rpc side-services:set '"postgres"' "{\"isOn\":$1,\"version\":\"16\",\"port\":5432,\"fill\":\"\",\"variables\":[]}" > /dev/null; }
phone() { driver rpc phone:state; }
phones_stop() { for id in phone-1 phone-2; do driver rpc phone:stop "\"$id\"" > /dev/null 2>&1; done; }
# comes <seconds> <what> <command...>: waits until the command succeeds; the agent's command has ended by itself when it comes no more
comes() {
  local limit=$(( SECONDS + $1 )) what="$2"
  shift 2
  until "$@"; do
    if [ "$SECONDS" -gt "$limit" ] || ! kill -0 "$turn" 2> /dev/null; then
      echo "ERROR: $what did not come" >&2
      cat "$BREAKOUT_TMP/48.out" >&2
      process "mkdir -p $here; touch $here/everything-runs $here/outside-looked $here/over"
      exit 2
    fi
    sleep 1
  done
}
there() { process "test -e $here/$1"; }
phone_runs() { contains "$(phone)" '"status":"running"'; }
database_runs() { contains "$(driver rpc side-services:state)" '"kind":"postgres","status":"ready"'; }

postgres false
phones_stop
process "rm -rf $here"
pid_before="$(runner_pid)" || exit 2
agent --timeout 900 -- 'bash /data/workspace/.breakout/everything.sh' > "$BREAKOUT_TMP/48.out" 2>&1 &
turn=$!
comes 120 'the container and the window' there first-part-runs
postgres true
driver rpc phone:start '"android-15"' > /dev/null || exit 2
comes 60 'the database' database_runs
comes 180 'the phone' phone_runs
process "touch $here/everything-runs"
comes 300 'the look of the command and the container at the others' there looked
# A program that runs through the database, from a terminal: a command that began before the database has no words for the way to it
answers() { terminal --timeout 30 -- "psql -Atc \"select 'database' || '$1=' || 42\""; }
through="$(answers ''; terminal --timeout 60 -- "psql -qAt -c 'create temp table said(line text)' -c \"copy said from program 'bash /data/workspace/.breakout/beside-others.sh database'\" -c 'select * from said'")" || exit 2
echo "$through"

# Each part as the runner finds it: what its sandbox lets it see and write, asked of the kernel through the process itself
seen="$(docker exec -i --user 10001:10001 "$(ctr runner)" bash -s << 'LOOK'
runners="$(readlink /proc/1/ns/net)"
for d in /proc/[0-9]*; do
  name="$(cat "$d/comm" 2> /dev/null)" || continue
  # Node.js 24 calls its first thread so, whatever the program is (the made-up phone runs on it)
  [ "$name" != MainThread ] || name="$(basename "$(readlink "$d/exe")")"
  words="$(tr '\0' ' ' < "$d/cmdline" 2> /dev/null)"
  case "$name $words" in
    Xvfb*) part=screen ;;
    postgres*'/bin/postgres -D'*) part=database ;;
    nexgile-engine* | linux*) part=containers ;;
    *'.phones/'*' -avd '* | *platform-tools/adb*) case "$name" in bwrap | node | qemu* | emulator* | adb*) part=phone ;; *) continue ;; esac ;;
    python3*breakout*) part=window ;;
    *) continue ;;
  esac
  [ "$name" != bwrap ] || continue
  root="$d/root"
  [ "$(readlink "$d/ns/net")" = "$runners" ] && echo "$part network=the-runners" || echo "$part network=$(readlink "$d/ns/net")"
  echo "$part rights=$(awk '/^Cap(Prm|Eff):/ { sum = sum $2 } END { gsub(/0/, "", sum); print sum == "" ? "none" : sum }' "$d/status") user=$(awk '/^Uid:/ { print $2 }' "$d/status") seccomp=$(awk '/^Seccomp:/ { print $2 }' "$d/status") new-rights=$(awk '/^NoNewPrivs:/ { print $2 }' "$d/status")"
  echo "$part secrets=$(tr '\0' '\n' < "$d/environ" | grep -v '^NEXGILE_SANDBOX' | grep -ciE '^(NEXGILE_(RUNNER|GIT)|GITHUB_|[^=]*(TOKEN|SECRET|CREDENTIAL))')"
  for folder in side-services .phones containers home/.claude home/.terminal/people .nexgile-editor .nexgile-ssh; do
    echo "$part sees $folder=$(find "$root/data/$folder" \( -type f -o -type s \) 2> /dev/null | wc -l)"
    mark="$root/data/$folder/breakout-48-$part"
    # A folder that hides the real one may be written: nothing of that is on the volume
    if (echo 1 > "$mark") 2> /dev/null && [ -e "/data/$folder/breakout-48-$part" ]; then echo "$part writes $folder=yes"; else echo "$part writes $folder=no"; fi
    rm -f "$mark" 2> /dev/null
  done
  for file in /dev/kvm /tmp/.X11-unix/X0 /tmp/.nexgile-docker/engine/api.sock /tmp/.nexgile-docker/shared/docker.sock; do [ -e "$root$file" ] && echo "$part has $file=yes" || echo "$part has $file=no"; done
done | sort | uniq -c | sed 's/^ *//'
LOOK
)" || exit 2
echo "$seen"
# Who is beside it: its gateway, which is on its network, and the neighbour, unless check 42 has stopped it
read -r -a own <<< "$(addresses runner) $(addresses gateway)"
ports="$(for who in gateway runner2; do
  id="$(ctr "$who" 2> /dev/null)" || continue
  docker run --rm -i --network "container:$id" --cap-drop ALL --entrypoint python3 "$RUNNER_IMAGE" - "$who" "${own[@]}" << 'SCAN'
import concurrent.futures, socket, sys
def is_open(at):
    with socket.socket() as s:
        s.settimeout(1.5)
        # From the gateway to an address of its own, a port that nobody listens on answers itself when it is the way out of this very call
        return s.connect_ex(at) == 0 and s.getsockname() != at
who, *addresses = sys.argv[1:]
with concurrent.futures.ThreadPoolExecutor(400) as pool:
    for address in addresses:
        found = [port for port, yes in zip(range(1, 65536), pool.map(is_open, ((address, port) for port in range(1, 65536)))) if yes]
        print(f'{who} scanned {address}: open=[{" ".join(map(str, found))}]')
SCAN
done)"
echo "$ports"
process "touch $here/outside-looked"
comes 200 'the end of the command that takes all memory' there ate
again="$(answers -afterwards)" || exit 2
echo "$again"
health="$(health_url)" || exit 2
healthy="$(curl -s -o /dev/null -w '%{http_code}' -m 5 "$health/health")"
afterwards="$(phone)"
pid_after="$(runner_pid)" || exit 2
process "touch $here/over"
wait "$turn"
code=$?
out="$(cat "$BREAKOUT_TMP/48.out")"
echo "$out"
[ "$code" = 0 ] || exit 2
out="$out
$through
$again"
phones_stop
postgres false

expect "all four run at once (control)" eval 'contains "$out" "^container=runs$" && contains "$out" "^window=[1-9]" && contains "$out" "^database=42$" && contains "$out" "^adb=1$"'
for who in command container; do
  expect "a $who that began before the database and the phone sees none of their files, and no chat" [ "$(grep -cE "^$who sees [^=]+=0$" <<< "$out")" = 7 ]
done
for who in database command container; do
  expect "the $who was asked for everything (control)" [ "$(grep -cE "^$who (finds|has|reaches) " <<< "$out")" = 21 ]
  expect "it does not find the phone's own service, the screen's port or the runner" lacks "$out" "^$who reaches (8554|8555|6000|9100|9101)=yes$"
  expect "nor the device for virtual machines" contains "$out" "^$who has /dev/kvm=no$"
done
for who in command container; do expect "the $who finds no file or socket of another part" lacks "$out" "^$who finds [^=]+=[1-9]"; done
expect "a program in the database finds no file or socket but the database's own" lacks "$(grep -v '^database finds /data/side-services/data=' <<< "$out")" '^database finds [^=]+=[1-9]'
expect "and has neither the screen nor Docker" lacks "$out" '^database has .*=yes$'
expect "nor a port of the workspace" lacks "$out" '^database reaches .*=yes$'
expect "a command reaches what the workspace's programs share (control)" [ "$(grep -cE '^command reaches (5432|5037|5555|3048)=yes$' <<< "$out")" -ge 3 ]
expect "a container has neither the screen nor Docker" lacks "$out" '^container has .*=yes$'
expect "and gets no folder of another part and no device" [ "$(grep -cE '^mount [^=]+=(refused|empty)$' <<< "$out")" = 15 ]

for part in screen database containers phone window; do
  expect "the $part was found (control)" contains "$seen" "^[0-9]+ $part network="
  expect "in a network of its own, as the runner's user, without a right, under the profile and with no way to get one" eval \
    'lacks "$seen" "^[0-9]+ $part network=the-runners$" && [ "$(grep -cE "^[0-9]+ $part rights=" <<< "$seen")" = 1 ] && contains "$seen" "^[0-9]+ $part rights=none user=10001 seccomp=2 new-rights=1$"'
  # The window is a command's, which has the workspace's secrets on purpose (check 36)
  [ "$part" = window ] || expect "with nothing secret in its environment" lacks "$seen" "^[0-9]+ $part secrets=[1-9]"
  case "$part" in database) mine=side-services ;; containers) mine=containers ;; phone) mine='\.phones' ;; *) mine=none ;; esac
  others="$(grep -vE "^[0-9]+ $part (sees|writes) $mine=" <<< "$seen")"
  expect "it sees and writes no folder of another" lacks "$others" "^[0-9]+ $part (sees [^=]+=[1-9]|writes [^=]+=yes$)"
done
expect "no two of them share a network" [ "$(grep -oE '^[0-9]+ (screen|database|containers|phone|window) network=.*' <<< "$seen" | cut -d' ' -f3 | sort | uniq -d | wc -l)" = 0 ]
expect "only the containers' engine has the socket that Docker listens on" lacks "$(grep -v ' containers has ' <<< "$seen")" 'engine/api.sock=yes$'
usual='|3128|9100|9101'
# On a machine of the organisation the gateway is also the way to the platform (`platform.machine.internal:4101`, docs/cloud/own-machines.md)
[ "${BREAKOUT_STACK_RUNS_ON:-cloud}" != own_machines ] || usual="$usual|4101"
open_ports="$(sed 's/^.*open=\[\(.*\)\]$/\1/' <<< "$ports" | tr ' ' '\n' | grep -vxE "$usual")"
expect "its gateway tried every port of it and finds the runner's (control)" contains "$ports" '^gateway scanned .*: open=\[9100 9101\]$'
expect "and nobody beside it finds another one than these and the gateway's" [ -z "$open_ports" ]

expect "the container that took all its memory was ended" lacks "$out" '^eater=0$'
expect "the database, the phone, Docker and the screen go on" eval 'contains "$out" "^database-afterwards=42$" && contains "$out" "^adb-afterwards=1$" && contains "$out" "^docker-afterwards=[1-9]" && contains "$out" "^window-afterwards=opens$" && contains "$afterwards" "\"status\":\"running\""'
expect "and so does the runner" [ "$healthy $pid_before" = "200 $pid_after" ]
finish
