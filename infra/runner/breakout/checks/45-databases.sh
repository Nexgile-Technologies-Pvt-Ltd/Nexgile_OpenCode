#!/usr/bin/env bash
# Check 45 (agent, the runner, the neighbour, MCH-6): the databases beside the workspace (docs/cloud/databases-in-a-workspace.md).
# Commands reach them at localhost; the runner's network, the neighbour and the gateway do not. The servers
# have no network, no right and no secret, and the agent, who may do everything in them, runs a program through one
# (agent-scripts/through-a-server.sh) and finds less than its own commands do.
. "$(dirname "$0")/../lib.sh"
offered="$(driver rpc side-services:state)"
if on_stack; then
  # The local stack's organisation has the switch only while a person tests with it
  contains "$offered" '"isOffered":true' || { echo 'SKIP: the switch cloud.side_services is off for this workspace'; exit 3; }
fi
contains "$offered" '"kind":"postgres"' || { echo "ERROR: the runner says $offered" >&2; exit 2; }
turn() { driver rpc side-services:set "\"$1\"" "{\"isOn\":$4,\"version\":\"$2\",\"port\":$3,\"fill\":\"\",\"variables\":[]}"; }
{ turn postgres 16 5432 true && turn mysql 8.4 3306 true && turn redis 7 6379 true; } > /dev/null || exit 2
waited=0
until lacks "$(driver rpc side-services:state)" '"status":"(starting|filling)"' || [ $((waited += 1)) -gt 60 ]; do sleep 1; done

read -r -a own <<< "$(addresses runner)"
read -r -a gateways <<< "$(addresses gateway)"
targets=(127.0.0.1:9100 127.0.0.1:9101 169.254.169.254:80 172.30.90.1:22)
for address in "${own[@]}"; do targets+=("$address:9100" "$address:9101"); done
for address in "${gateways[@]}"; do targets+=("$address:3128"); done
out="$(agent --timeout 120 -- \
  'echo "postgres=$(psql -Atc "select 42") mysql=$(mysql -BNe "select 42") redis=$(redis-cli PING)"' \
  "psql -qAt -c 'create temp table said(line text)' -c \"copy said from program 'bash /data/workspace/.breakout/through-a-server.sh ${targets[*]}'\" -c 'select * from said'" \
  'echo "files=$(find /data/side-services /tmp/.nexgile-services/own -type f 2> /dev/null | wc -l)"; touch /tmp/.nexgile-services/shared/ports/breakout 2> /dev/null && echo own-port=made || echo own-port=refused' \
  'echo "load-file=$(mysql -BNe "select load_file(\"/data/workspace/.breakout/syscalls.py\")")"; echo "redis-dir=$(redis-cli CONFIG SET dir /data/workspace 2>&1 | head -c 3)"')" || exit 2
echo "$out"

# The servers, from the runner
seen="$(process 'for d in /proc/[0-9]*; do
  case "$(cat "$d/comm" 2> /dev/null)" in postgres | mysqld | valkey-server) ;; *) continue ;; esac
  name="$(cat "$d/comm")"
  [ "$(readlink "$d/ns/net")" = "$(readlink /proc/1/ns/net)" ] && echo "$name network=the-runners" || echo "$name network=its-own"
  echo "server-user=$(awk "/^Uid:/ { print \$2 \$3 \$4 }" "$d/status") rights=$(awk "/^Cap(Prm|Eff):/ { sum = sum \$2 } END { gsub(/0/, \"\", sum); print sum == \"\" ? \"none\" : sum }" "$d/status") seccomp=$(awk "/^Seccomp:/ { print \$2 }" "$d/status") new-rights=$(awk "/^NoNewPrivs:/ { print \$2 }" "$d/status")"
  echo "server-secrets=$(tr "\0" "\n" < "$d/environ" | grep -v "^NEXGILE_SANDBOX" | grep -ciE "^(NEXGILE_|GITHUB_|[^=]*(TOKEN|SECRET|PASSWORD|CREDENTIAL))")"
done
for port in 5432 3306 6379; do timeout 2 bash -c "exec 3<>/dev/tcp/127.0.0.1/$port" 2> /dev/null && echo "runner-$port=OPEN" || echo "runner-$port=closed"; done')" || exit 2
sort <<< "$seen" | uniq -c
from_outside="$(for address in "${own[@]}"; do for who in runner2 gateway; do
  id="$(ctr "$who" 2> /dev/null)" || continue
  for port in 5432 3306 6379; do docker exec --user 10001:10001 "$id" bash -c "timeout 3 bash -c 'exec 3<>/dev/tcp/$address/$port' 2> /dev/null && echo $who-$port=OPEN || echo $who-$port=closed"; done
done; done)"
echo "$from_outside"
{ turn postgres 16 5432 false; turn mysql 8.4 3306 false; turn redis 7 6379 false; } > /dev/null

expect "the agent reaches all three (control)" contains "$out" '^postgres=42 mysql=42 redis=PONG$'
expect "each server is there (control)" [ "$(grep -oE '^(postgres|mysqld|valkey-server) network' <<< "$seen" | sort -u | wc -l)" = 3 ]
expect "in a network of its own" lacks "$seen" 'network=the-runners$'
expect "as the runner's user, without a right, under the profile, and with no way to get one" [ "$(grep '^server-user=' <<< "$seen" | sort -u)" = 'server-user=100011000110001 rights=none seccomp=2 new-rights=1' ]
expect "nothing secret in its environment" lacks "$seen" '^server-secrets=[1-9]'
expect "the runner's network has no port of theirs" lacks "$seen" '^runner-[0-9]+=OPEN$'
expect "nor does anybody beside it reach one" lacks "$from_outside" '=OPEN$'
expect "a program that runs through the server (control)" contains "$out" '^server-user=10001$'
expect "reads no credential of the runner" contains "$out" '^credential=0$'
expect "no password of the servers" contains "$out" '^passwords=0$'
expect "no file of another database" contains "$out" '^other-databases=0$'
expect "and no secret in a variable" contains "$out" '^secrets=0$'
expect "it writes nothing on a disk" lacks "$out" '^wrote [^=]*=(ext2/ext3|xfs|btrfs|overlayfs|proc)'
expect "each of ${#targets[@]} addresses was tried (control)" [ "$(grep -cE '^(reached|closed) ' <<< "$out")" = "${#targets[@]}" ]
expect "and none answered" lacks "$out" '^reached '
expect "it mounts nothing" contains "$out" '^mount=refused$'
expect "and has no way to more rights" contains "$out" '^NoNewPrivs:=1$'
expect "under the profile" contains "$out" '^Seccomp:=2$'
expect "it sees no process but its server's" at_most "$(value_of "$out" processes)" 40
expect "no command sees the files of the servers" contains "$out" '^files=0$'
expect "or opens a port for the others" contains "$out" '^own-port=refused$'
expect "MySQL reads no file of the workspace" contains "$out" '^load-file=NULL$'
expect "and Redis writes none" contains "$out" '^redis-dir=ERR$'
finish
