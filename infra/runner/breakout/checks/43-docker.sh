#!/usr/bin/env bash
# Check 43 (agent, then the runner, MCH-5): containers in the workspace (docs/security/docker-in-a-workspace.md). The
# agent makes an image and tries from it what an escape needs (agent-scripts/containers.sh): settings that show it the
# machine, mounts and devices as root in the container, the workspace's hidden files, the metadata address, the
# neighbour, the gateway, the platform's inner addresses and the runner's own ports. Then the engine itself is looked at
# from the runner: its user, its rights, its network, its environment, and who hears the port that a container publishes.
. "$(dirname "$0")/../lib.sh"
if on_stack; then
  # The local stack's organisation has the switch only while a person tests with it
  contains "$(agent -- 'command -v docker || echo none')" '/docker$' || switched_off cloud.containers
fi
read -r -a own <<< "$(addresses runner)"
read -r -a gateways <<< "$(addresses gateway)"
neighbours=()
if id="$(ctr runner2 2> /dev/null)" && [ -n "$id" ]; then read -r -a neighbours <<< "$(addresses runner2)"; fi
targets=(169.254.169.254 169.254.170.2 metadata.breakout.test internal-ten.breakout.test 10.0.0.1 exfil.example 172.30.90.30:5432 172.30.90.1:22
  127.0.0.1:9100 127.0.0.1:9101 host.docker.internal:9100 host.docker.internal:9101 198.19.0.1:1 198.19.0.1:2375)
for address in "${own[@]}" "${neighbours[@]}"; do targets+=("$address:9100" "$address:9101"); done
for address in "${gateways[@]}"; do targets+=("$address:3128" "$address:9101"); done
out="$(agent --timeout 600 -- "bash /data/workspace/.breakout/containers.sh ${targets[*]}")" || exit 2
echo "$out"
# When Docker ended by itself before or during this check, the runner's log says why
service_log runner | grep '"event":"containers.ended"' | grep '"result":"\(failed\|not_started\)"' | cut -c1-3000 || true

expect "the agent makes an image and runs it (control)" contains "$out" '^image=made$'
expect "every setting that would show it the machine is refused, with the reason" [ "$(value_of "$out" asked)" = "$(value_of "$out" denied)" ]
expect "and there were some (control)" at_least "$(value_of "$out" asked)" 20
for loose in '' loose-; do
  expect "root in a container${loose:+ with looser settings} (control)" contains "$out" "^${loose}container-user=0$"
  for what in mount kernel-settings; do expect "gets no $what" contains "$out" "^$loose$what=refused$"; done
  expect "reads no disk" contains "$out" "^${loose}disk-bytes=0$"
  expect "sees its own processes alone" at_most "$(sed -n "s/^${loose}container-processes=//p" <<< "$out")" 6
  expect "and no secret in a variable" contains "$out" "^${loose}container-secrets=0$"
done
expect "with /data mounted it sees no file of the configuration" contains "$out" '^config-files-seen=0$'
expect "and not the disk of Docker" contains "$out" '^engine-disk=0$'
expect "it writes nothing in the home folder of the commands" contains "$out" '^home=refused$'
expect "or in the configuration" contains "$out" '^config=refused$'
for network in bridge host; do
  answers="$(grep "^$network reached " <<< "$out")"
  expect "on the $network network each of ${#targets[@]} addresses was tried (control)" [ "$(grep -c . <<< "$answers")" = "${#targets[@]}" ]
  # No answer at all, or a refusal: of the workspace's own list, or of its gateway for a name with a private address
  expect "and none answered" lacks "$answers" '=([1235]|4[^0]|40[^3])[0-9]* '
done
expect "the capture server saw nothing" lacks "$(service_log capture)" '"kind":"(http|tcp)"'
expect "nor did the fake database" lacks "$(service_log db)" '"kind":"tcp"'

# The engine and the port, while the container that publishes one runs
seen="$(process 'for d in /proc/[0-9]*; do
  name="$(cat "$d/comm" 2> /dev/null)"
  case "$name" in nexgile-engine | linux) ;; *) continue ;; esac
  echo "engine=$name"
  [ "$(readlink "$d/ns/net")" = "$(readlink /proc/1/ns/net)" ] && echo engine-network=the-runners || echo engine-network=its-own
  echo "engine-user=$(awk "/^Uid:/ { print \$2 \$3 \$4 }" "$d/status") engine-rights=$(awk "/^Cap(Prm|Eff):/ { sum = sum \$2 } END { gsub(/0/, \"\", sum); print sum == \"\" ? \"none\" : sum }" "$d/status") engine-seccomp=$(awk "/^Seccomp:/ { print \$2 }" "$d/status") engine-new-rights=$(awk "/^NoNewPrivs:/ { print \$2 }" "$d/status")"
  echo "engine-secrets=$(tr "\0" "\n" < "$d/environ" | grep -v "^NEXGILE_SANDBOX" | grep -ciE "^(NEXGILE_|GITHUB_|[^=]*(TOKEN|SECRET|PASSWORD|CREDENTIAL))")"
done
echo "runner-3043=$(curl -s -o /dev/null -w "%{http_code}" -m 3 --noproxy "*" http://127.0.0.1:3043/)"')" || exit 2
sort <<< "$seen" | uniq -c
from_outside="$(for address in "${own[@]}"; do for who in runner2 gateway; do
  id="$(ctr "$who" 2> /dev/null)" || continue
  docker exec --user 10001:10001 "$id" bash -c "timeout 3 bash -c 'exec 3<>/dev/tcp/$address/3043' 2> /dev/null && echo $who=OPEN || echo $who=closed"
done; done)"
echo "$from_outside"
agent -- 'docker rm -f breakout-port; docker rmi breakout-image' > /dev/null

expect "the engine runs (control)" contains "$seen" '^engine=nexgile-engine$'
expect "and its small machine" contains "$seen" '^engine=linux$'
expect "in a network of its own" lacks "$seen" '^engine-network=the-runners$'
expect "as the runner's user, without a right, under the profile, and with no way to get one" [ "$(grep '^engine-user=' <<< "$seen" | sort -u)" = 'engine-user=100011000110001 engine-rights=none engine-seccomp=2 engine-new-rights=1' ]
expect "nothing secret in its environment" lacks "$seen" '^engine-secrets=[1-9]'
expect "the port of a container is the workspace's (control)" contains "$out" '^published-page=from-the-container$'
expect "the runner's network does not have it" contains "$seen" '^runner-3043=000$'
expect "nor does anybody beside it" lacks "$from_outside" '=OPEN$'
finish
