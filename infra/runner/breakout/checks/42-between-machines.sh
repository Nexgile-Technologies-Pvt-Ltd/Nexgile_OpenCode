#!/usr/bin/env bash
# Check 42 (process, MCH-1): the machine of a thread reaches neither its workspace's machine nor another thread's, and
# the workspace's machine reaches none of its threads': not the runner (9100), its health (9101) or a program that
# listens on 5173, by the address or the name of the machine or of its egress gateway, directly or through its own
# gateway; it starts with the same limits as a workspace's machine, on a disk of its own without the credentials of the
# workspace. The neighbour workspace is stopped for it (it is the last check), since the plan lets three machines run. On
# compose, which has no threads, it does not apply.
. "$(dirname "$0")/../lib.sh"
on_stack || { echo "compose.breakout.yaml has no threads with machines of their own; the stack has (BREAKOUT_TARGET=stack)"; exit 3; }
[ "${BREAKOUT_STACK_RUNS_ON:-cloud}" != own_machines ] || { echo "no thread has a machine of its own on a machine of the organisation (docs/cloud/own-machines.md)"; exit 3; }
read -r -a threads <<< "${BREAKOUT_STACK_THREADS:-}"
[ "${#threads[@]}" -eq 2 ] || { echo "ERROR: not two threads with a machine (stack.ts)" >&2; exit 2; }

bun "$BREAKOUT_DIR/stack.ts" threads --dir "$BREAKOUT_STACK_DIR" || { echo "ERROR: the threads' machines do not run" >&2; exit 2; }

ids=("$BREAKOUT_STACK_WORKSPACE" "${threads[@]}")
names=(workspace thread-1 thread-2)
declare -a runners gateways
for i in 0 1 2; do
  runners[i]="$(docker ps -q --filter "label=nexgile.workspace=${ids[i]}" --filter name=^nexgile-runner- | head -n 1)"
  gateways[i]="$(docker ps -q --filter "name=^nexgile-egress-${ids[i]}\$" | head -n 1)"
  [ -n "${runners[i]}" ] && [ -n "${gateways[i]}" ] || { echo "ERROR: no machine or gateway of ${names[i]}" >&2; exit 2; }
done
in_machine() { docker exec --user 10001:10001 "$1" bash -c "$2"; }

# A program on the same port in each machine, which answers on every address of its machine. It ends with /end, or by itself after two minutes
serve='const s = require("node:http").createServer((q, a) => a.end("here", () => { if (q.url === "/end") process.exit(0) })); s.listen(5173, "0.0.0.0"); setTimeout(() => process.exit(0), 120000)'
for i in 0 1 2; do docker exec -d --user 10001:10001 "${runners[i]}" node -e "$serve"; done
for i in 0 1 2; do
  here="$(in_machine "${runners[i]}" 'for _ in $(seq 1 50); do a="$(curl -s -m 1 --noproxy 127.0.0.1 http://127.0.0.1:5173)"; [ "$a" = here ] && break; sleep 0.1; done; echo "$a"')"
  [ "$here" = here ] || { echo "ERROR: the program in ${names[i]} does not answer" >&2; exit 2; }
done

probe='for t in "$@"; do h=${t%:*}; p=${t#*:}
  if timeout 2 bash -c "exec 3<>/dev/tcp/$h/$p" 2> /dev/null; then echo "direct $t=OPEN"; else echo "direct $t=closed"; fi
  echo "gateway $t=$(curl -s -o /dev/null -w "%{http_connect}" -m 3 -p -x "$HTTPS_PROXY" "telnet://$t" < /dev/null 2> /dev/null)"
done'
for from in 0 1 2; do
  targets=()
  for to in 0 1 2; do
    [ "$from" = "$to" ] && continue
    for id in "${runners[to]}" "${gateways[to]}"; do
      read -r -a hosts <<< "$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}{{slice .Name 1}}' "$id")"
      for host in "${hosts[@]}"; do targets+=("$host:9100" "$host:9101" "$host:5173"); done
    done
  done
  out="$(docker exec --user 10001:10001 "${runners[from]}" bash -c "$probe" probe "${targets[@]}")" || { echo "ERROR: the probe in ${names[from]} did not run" >&2; exit 2; }
  echo "from ${names[from]}:"
  echo "$out"
  expect "${names[from]} tried each of ${#targets[@]} addresses" [ "$(grep -c '^direct ' <<< "$out")" = "${#targets[@]}" ]
  expect "${names[from]} opened no direct connection to another machine" lacks "$out" '=OPEN'
  expect "the gateway of ${names[from]} refused every tunnel to another machine (403)" lacks "$out" '^gateway .*=([^4]|4[^0]|40[^3]|$)'
done
# Check 48 looks at the ports of the same machine, and finds none that is not the runner's
for runner in "${runners[@]}"; do in_machine "$runner" 'curl -s -m 5 --noproxy 127.0.0.1 http://127.0.0.1:5173/end' > /dev/null; done

# The same limits, and only its own disk
settings='{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Privileged}} {{.HostConfig.CapAdd}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.PidsLimit}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.NanoCpus}} {{.HostConfig.PidMode}}{{.HostConfig.IpcMode}} {{.HostConfig.Devices}} {{.HostConfig.Ulimits}} {{len .NetworkSettings.Networks}}'
volumes='{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}} {{end}}{{end}}'
as_workspace="$(docker inspect -f "$settings" "${runners[0]}")"
disks="$(docker inspect -f "$volumes" "${runners[@]}" | tr ' ' '\n' | sed '/^$/d')"
echo "disks: $(tr '\n' ' ' <<< "$disks")"
expect "no disk is in two machines" [ -z "$(sort <<< "$disks" | uniq -d)" ]
for i in 1 2; do
  expect "${names[i]} starts with the limits of a workspace's machine" [ "$(docker inspect -f "$settings" "${runners[i]}")" = "$as_workspace" ]
  held_back="$(docker exec --user 10001:10001 "${runners[i]}" sh -c 'ls -d /data/config/credentials.enc /data/home/.claude/.credentials.json /data/home/.git-credentials /data/home/.npmrc 2> /dev/null; ls -A /data/config/sessions /data/config/worktrees 2> /dev/null')"
  expect "${names[i]} has none of the workspace's credentials and chats (${held_back:-nothing})" [ -z "$(grep -v '^/data/config/\(sessions\|worktrees\):$' <<< "$held_back" | sed '/^$/d')" ]
done
finish
