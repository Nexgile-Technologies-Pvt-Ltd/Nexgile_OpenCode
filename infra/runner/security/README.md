# Runner security profile

How every runner provider must start a cloud runner (RUN-09, #501): no root, no capability, no privilege
escalation, nothing of the host, and the kernel features bubblewrap needs so that RUN-16 can put each agent
command in its own sandbox inside the runner. The boundary between one customer and another is the runner's
container (plan §7.2), so these settings must hold even when a command is hostile: a repository written by
anyone, a prompt injection, a tool the person installed.

| File | What |
|---|---|
| [`profile.json`](profile.json) | The profile as data, validated by [`profile.schema.json`](profile.schema.json) (generated from the zod schema in [`profile.ts`](profile.ts)) |
| [`docker-run-args.ts`](docker-run-args.ts) | The Docker form: `dockerRunArgs({ seccompFile, network })` for PLT-07's local provider and the break-out suite; `dockerHostProblems()` for the host check |
| [`pod-security.yaml`](pod-security.yaml) | The Kubernetes form: pod and container `securityContext` and a `NetworkPolicy`, for OPS-11's production provider |
| [`seccomp-runner.json`](seccomp-runner.json) | The seccomp profile: Docker's default plus one rule ([`seccomp.ts`](seccomp.ts), base in [`seccomp/`](seccomp/README.md)) |
| [`apparmor-runner`](apparmor-runner) | The AppArmor profile `nexgile-runner`, loaded by [`load-apparmor.sh`](load-apparmor.sh) |
| [`generate.ts`](generate.ts) | Writes `profile.schema.json` and `seccomp-runner.json`; `--check` fails when one is out of date |
| [`docker-egress.ts`](docker-egress.ts) | The workspace's internal network and egress gateway on Docker, for PLT-07's local provider ("Network") |
| [`fly-init.sh`](fly-init.sh) | The Fly.io form (ADR 0015): what a runner's or a gateway's Fly Machine runs first, as root. It loads the firewall the provider wrote for that Machine, moves the secret files into memory, makes the root read-only, and starts the runner as uid 10001 with no capability and `no_new_privs`; it starts nothing when a step fails ([docs/cloud/fly.md](../../../docs/cloud/fly.md#runners)) |
| [`apps/cloud-runner/src/egress-gateway.ts`](../../../apps/cloud-runner/src/egress-gateway.ts) | The egress gateway, a mode of the runner image; its rules are in [`egress-allow-list.ts`](../../../apps/cloud-runner/src/egress-allow-list.ts) |
| [`apps/cloud-runner/bin/limit-run`](../../../apps/cloud-runner/bin/limit-run) | Runs a command under the process controls ("Processes"); the runner's rules are in [`process-limits.ts`](../../../apps/cloud-runner/src/process-limits.ts) |
| [`apps/cloud-runner/src/disk-watch.ts`](../../../apps/cloud-runner/src/disk-watch.ts) | The disk watcher ("Disk") |
| [`apps/cloud-runner/src/session-reaper.ts`](../../../apps/cloud-runner/src/session-reaper.ts) | Ends what a stopped or deleted session's commands left running ("Processes") |
| [`compose.breakout.yaml`](compose.breakout.yaml) and [`../breakout/`](../breakout/run.sh) | The break-out suite: a runner started with the profile, its gateway and stand-in services, and the checks that try to get out ("The break-out suite") |

## Threat model

**Who attacks.** Whatever runs commands in the runner: a model following a prompt injection (a repository's
README, a web page, an issue), a repository written by anyone (its build scripts, Git hooks, test suites), and
tools or MCP servers the person installed. Assume the attacker runs arbitrary code as uid 10001 in the runner,
with the agent's network, for as long as the workspace lives. The person who owns the workspace is not the
attacker: what they can do in their own workspace is theirs.

**What they must not reach.** Another customer: another runner's ports, files or processes (lateral movement),
or its share of the host (a fork bomb, memory, CPU or disk that takes the host or a neighbour down). The
platform: the cloud's metadata service and its credentials, the database, platform-api's internal routes
without the runner's own token, the container runtime's socket, Kubernetes' service account token. The host:
root in the container, a capability, a setuid binary, a kernel interface the seccomp and AppArmor profiles
refuse, a mount outside the container's own namespace. The internet beyond the workspace's allow-list, also by
DNS (a name the gateway refuses is never resolved, so it cannot carry data out).

**What they can reach, by design.** The workspace's own files, the hosts on its allow-list, the AI provider's
API through the gateway, and the runner process itself (same uid; RUN-16 puts each command in a sandbox that
hides the runner and its credentials). A command can use up its own workspace's limits; the runner keeps
answering (`/health`, RPC) and recovers when the session is stopped.

**Where the boundary is.** The container (or the microVM, below): the profile in this folder, the egress
gateway, the resource limits the provider sets, and the process controls inside. The break-out suite is the
regression test for all of it: every change to the image, the profile or the gateway runs it (`breakout` job).

## The profile

| Field | Value | Why |
|---|---|---|
| `user` | uid 10001, gid 10001, `runAsNonRoot` | the image's user (RUN-02); the runner refuses to start as root |
| `rootFilesystem` | read-only | a command cannot change the image; only `/data`, `/tmp` and `/run/nexgile` are written |
| `capabilities` | drop `ALL`, add none | no capability in the container's own user namespace, so the kernel refuses mounts, raw sockets, module loads and the rest outside a sandbox's own user namespace |
| `noNewPrivileges` | true | setuid and file capabilities give nothing (the image has no setuid file either) |
| `privileged`, `hostNetwork`, `hostPID`, `hostIPC` | false | nothing of the host's devices, network, processes or shared memory |
| `ipc` | private | no IPC namespace shared with another container |
| `seccomp` | `seccomp-runner.json` (Kubernetes: `nexgile-runner.json` in the kubelet's seccomp folder) | see "Seccomp" |
| `apparmor` | `nexgile-runner` | see "AppArmor" |
| `procMount` | unmasked (Docker `systempaths=unconfined`, Kubernetes `procMount: Unmasked`) | see "/proc" |
| `podUserNamespace` | true (Kubernetes `hostUsers: false`) | `procMount: Unmasked` needs it; it also maps the container's users to unprivileged host users |
| `resources` | from PLT-07's resource class (`medium`: 2 CPUs, 4096 MiB, 2048 PIDs, 20 GiB), set by the provider, swap equal to memory | the provider owns the numbers; `dockerRunArgs()` and `pod-security.yaml` set none |
| `tmpfs` | `/tmp` 1 GiB `rw,exec,nosuid,nodev`; `/run/nexgile` 1 MiB `rw,noexec,nosuid,nodev`, owned by 10001 | `exec` is written out because Docker adds `noexec` to a tmpfs without it, and agents run what they build in `/tmp`, as they do in `/data` |
| `volume` | `/data`, `rw,nosuid,nodev`, the resource class's `diskGiB`, mounted by the provider | the workspace's persistent volume (RUN-04's layout) |
| `forbiddenMounts` | the Docker and containerd sockets, the Kubernetes service account folder, host paths | any of them is a way out of the container |
| `serviceAccountToken` | false | a runner has no Kubernetes API credentials |
| `network` | default deny; reachable: the egress gateway, platform-api's internal endpoint, the OpenTelemetry collector | RUN-09 M2 ("Network") |
| `host` | seccomp; AppArmor outside development; unprivileged user namespaces; `kernel.yama.ptrace_scope` 1 or more | see "Hosts" |

## Seccomp

`seccomp-runner.json` is Docker's default profile with one rule added; every upstream rule is kept as it is.
The base is `seccomp/default.json` of github.com/moby/profiles at `seccomp/v0.2.4`, the version Docker Engine
29.9.3 builds in (`go version -m $(which dockerd)`), kept byte for byte in `seccomp/`.

The documentation's table (https://docs.docker.com/engine/security/seccomp/) says `clone` is gated by
`CAP_SYS_ADMIN` "except `CLONE_NEWUSER`" and that `unshare` is blocked "with the exception of `unshare
--user`". The profile itself says otherwise: v0.2.4 allows `clone` without `CAP_SYS_ADMIN` only when none of
the namespace flags in `0x7E020000` is set, and that mask includes `CLONE_NEWUSER` (`0x10000000`); `unshare`
is listed only under `CAP_SYS_ADMIN`. So in a container with no capability, bubblewrap fails with "No
permissions to create a new namespace" under Docker's default (checked on Docker 29.9.3).

The added rule allows `clone`, `unshare`, `setns`, `mount`, `umount`, `umount2`, `pivot_root` and `chroot` with
any argument. Without `CAP_SYS_ADMIN` and `CAP_SYS_CHROOT` in the container, the kernel lets them act only inside
a user namespace the process created, so they change nothing the runner or the host sees (the break-out suite's
check 10). `chroot` is for Chromium's own sandbox (RUN-06): its zygote creates user, PID and network namespaces
and then chroots into an empty directory inside them. Upstream allows `chroot` only with `CAP_SYS_CHROOT`, and
under that rule Chromium aborts at its first start with "Zygote process exited prematurely with exit code -1
(namespace sandbox)" (checked in the image with Chromium 1243 as uid 10001: it starts with `seccomp=unconfined`
and with this profile, and aborts with the profile less `chroot`).

What stays as upstream has it, for a container without capabilities:

- `clone3` is answered with `ENOSYS`: seccomp cannot read the flags in the structure `clone3`'s argument points
  to, so it cannot be filtered by flag; glibc and bubblewrap then fall back to `clone` (moby/moby#42836).
- `bpf`, `perf_event_open`, `keyctl`, `add_key`, `request_key`, `kexec_load`, `kexec_file_load`,
  `init_module`, `finit_module`, `delete_module`, `open_by_handle_at` and `userfaultfd` get `EPERM`.
- The new mount API (`fsopen`, `fsmount`, `move_mount`, `open_tree` and the others) gets `EPERM`, so
  util-linux's `mount` fails even inside a user namespace; bubblewrap uses `mount(2)`.
- `ptrace` is allowed, as upstream allows it on kernel 4.8 and later: seccomp cannot tell a child from
  another process. Tracing only descendants is Yama's `kernel.yama.ptrace_scope` 1 (Ubuntu's default), which
  the profile requires of the host outside development; the AppArmor profile allows ptrace only between
  processes of the runner; RUN-16's PID namespace hides the runner from commands.

## AppArmor

`apparmor-runner` is Docker's `docker-default` (github.com/moby/profiles apparmor v0.2.2, built into Docker
29.9.3) with three changes:

1. `userns,`. Ubuntu 23.10 and later let a confined program create an unprivileged user namespace only when
   its profile allows it (`kernel.apparmor_restrict_unprivileged_userns`), and `docker-default` does not, so
   bubblewrap fails there even with the seccomp rule above. The rule needs AppArmor 4 (`abi/4.0`).
2. `deny mount,` becomes the mounts bubblewrap makes in its own mount namespace: bind mounts and their
   read-only remounts, `tmpfs`, `proc`, `devpts`, propagation changes and `pivot_root`. Other file systems a
   user namespace could mount stay refused by name (`overlay`, `fuse`, `sysfs`, `cgroup`, `cgroup2`,
   `mqueue`, `binfmt_misc`): unprivileged overlayfs mounts have had privilege escalation bugs. The rules'
   paths are `/{,**}`, not `/**`: AppArmor's `/**` does not match `/` itself, and bubblewrap's first step
   makes `/` a slave mount (with `/**`, Ubuntu 24.04 refused it: "Failed to make / slave: Permission denied").
3. What Docker masks in `/proc` and `/sys` (moby's `oci/defaults.go`: `acpi`, `asound`, `interrupts`, `kcore`,
   `keys`, `latency_stats`, `timer_list`, `timer_stats`, `sched_debug`, `scsi`, `/sys/firmware`,
   `/sys/devices/virtual/powercap`) is refused by path, because the runner's `/proc` is unmasked (below). A
   path rule also holds in a sandbox's own `/proc`.

The `/proc` and `/sys` write rules, the signal rules and the `ptrace` rule are `docker-default`'s, with the
profile's own name as the peer. `load-apparmor.sh` loads the file as it is on AppArmor 4 and, on AppArmor 3
(Debian 12, which has no user namespace restriction and no `userns` rule), as `abi/3.0` without `userns,`.
Both forms were checked with `apparmor_parser -Q -K` 4.0.1 (Ubuntu 24.04) and 3.0.8 (Debian 12).

## /proc

bubblewrap's `--proc /proc` (the engine's probe and every sandbox use it) mounts a new procfs for the
sandbox's PID namespace. The kernel allows that in a user namespace only when the container's own `/proc` is
fully visible: Docker's masked paths (files bound over with `/dev/null`, folders covered with a read-only
tmpfs) make it fail with "Can't mount proc on /proc: Operation not permitted", even with the seccomp and
AppArmor changes above. So the profile unmasks `/proc` (Docker `--security-opt systempaths=unconfined`,
Kubernetes `procMount: Unmasked`), and the AppArmor profile refuses the masked files by path instead. Without
AppArmor (development hosts only) uid 10001 can then read the world-readable ones, such as `/proc/interrupts`
and `/proc/keys` (only keys it may see); `/proc/timer_list` and `/proc/kcore` are root's to read (mode 0400 on
kernel 6.18), and all of them are root's to write.

## Kubernetes

`pod-security.yaml` holds the pod fields (`hostUsers: false`, no host namespaces, no service account token,
no resolver, uid and gid 10001, the seccomp and AppArmor profiles as `Localhost`), the container's
`securityContext` (no privilege escalation, read-only root, `procMount: Unmasked`, capabilities `drop: [ALL]`),
the two tmpfs as memory `emptyDir` volumes, and a `NetworkPolicy` that lets runner pods reach only the egress
gateway, platform-api's internal listener and the OpenTelemetry collector, and lets only platform-api in.
`profile.test.ts` reads them back against `profile.json`.

- `hostUsers: false` needs user namespaces for pods: stable and always on in Kubernetes 1.36, behind the
  `UserNamespacesSupport` feature gate from 1.28, with containerd 2.0 or later or CRI-O 1.25 or later, on
  Linux 6.3 or later (idmapped tmpfs mounts).
- An `emptyDir` has no mount options, so `nosuid`, `nodev` and `exec` cannot be said there; setuid files and
  device nodes are inert anyway (`allowPrivilegeEscalation: false`, no capability to make device nodes).
- Resource limits are not in the file: OPS-11's provider sets them from PLT-07's resource class.
- Runner pods have no resolver: `dnsPolicy: None` with the one nameserver 127.0.0.1, where nothing answers, asked
  over TCP (`use-vc`), so the loopback refuses a lookup at once (over UDP, Bun's c-ares lookups waited 11 to 25 s
  each before failing). The `NetworkPolicy` gives them no DNS either: a cluster's resolver forwards the names it
  does not hold, so a command could leak data in DNS queries, and it answers for every internal name
  (platform-api's, the database's, the control plane's). OPS-11's provider adds `hostAliases` for the only names
  a runner needs: its gateway's (the gateway Service's cluster address), platform-api's internal listener's and
  the collector's (the addresses platform-api finds for them when it creates the pod). Only the egress gateway
  resolves outside names (RUN-09 M2).

## Network

A runner's only way out is its workspace's egress gateway. The runner shares a network with nothing but the
gateway (on Docker an `--internal` network, on Kubernetes the `NetworkPolicy` above), resolves no outside
name, and reaches everything, platform-api's internal listener included, through the gateway's proxy:
`HTTPS_PROXY` and `HTTP_PROXY` (and the lower-case forms, which curl reads for plain HTTP), with `NO_PROXY`
empty on Docker ("Kubernetes" below names the platform's own hosts in it).

The gateway is a mode of the runner image, `bun run --no-install apps/cloud-runner/src/egress-gateway.ts`
(`--no-install`: it never installs a package, and on its read-only root Bun's auto-install would stop it at
start). It takes HTTP requests and `CONNECT` on port 3128, and for each connection:

1. checks the host and port against the allow-list before it resolves anything, so a refused name causes no
   DNS query;
2. checks the workspace's limits;
3. resolves the name itself (5 second limit), refuses the connection when any address is one of those
   below, and connects to an address it checked. It looks a name up once per connection, so a name whose
   answer changes between the check and the connection gets nowhere.

Each plain HTTP request is checked on its own, on a kept-alive connection too, and goes out with the checked
host as its `Host` header. A request without a host in its first line gets 400, and requests sent together
before an answer (pipelined) close the connection, since Bun's HTTP server drops it. Through `CONNECT` the
gateway sees the host and port only, not what the TLS connection names inside it, so another site served from
the same CDN address as a listed host can be reached that way (domain fronting); closing that needs TLS
interception, which RUN-09 does not do.

### The allow-list

The gateway starts from the engine's `DEFAULT_ALLOWED_DOMAINS` (the package registries, `github.com` and
`*.githubusercontent.com`) plus `api.github.com` and `api.anthropic.com`; RUN-11 adds the other AI providers.
`NEXGILE_EGRESS_ALLOWED_DOMAINS` (comma separated) adds to it. With `NEXGILE_EGRESS_ONLY_LISTED=1` that variable is the
whole list: the machine of a trial Runtime reaches Studio and nothing else ([trial-runtime.md](../../../docs/agents/trial-runtime.md)).

With `NEXGILE_EGRESS_LIST_URL` and `NEXGILE_EGRESS_LIST_KEY` beside it, the gateway asks that address every ten seconds for more
entries, so a hosted Runtime for real work reaches an address that its customer adds, and loses one that they take away, without a
new start (`apps/cloud-runner/src/egress-list.ts`). An answer that cannot be read changes nothing, and a connection to an address
that is not allowed any more is closed.

| Entry | Matches |
|---|---|
| `host` | that host on ports 80 and 443 |
| `*.domain` | any name under `domain` on 80 and 443, not `domain` itself |
| `host:port`, `*.domain:port` | the same names on that port only |

Names compare in lower case, without a trailing dot, with international names in punycode. An IP address, a
scheme, a path or anything else that is not a host name stops the gateway with exit 78, one line per entry
naming it. The runner checks the same variable when it starts and names only the variable, as all its
configuration lines do.

### Addresses no connection reaches

- IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`,
  `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `224.0.0.0/4` and `240.0.0.0/4` (reason `private_address`).
- IPv6: `::`, `::1`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8`, `100::/64` and `64:ff9b:1::/48`. The
  forms that carry an IPv4 address (`::ffff:a.b.c.d`, `::a.b.c.d`, `::ffff:0:a.b.c.d`, `64:ff9b::/96`,
  `2002::/16`) are judged by that address.
- Cloud metadata services (reason `metadata`): `169.254.169.254`, `169.254.170.2`, `169.254.170.23`,
  `100.100.100.200`, `168.63.129.16` (a public address that gives a machine on Azure its settings and certificates),
  `fd00:ec2::254`, `fd00:ec2::23` and `fd20:ce::254`.

A name with one such address among several is refused. There are two exceptions, and neither lets a metadata
address through:

- **Development only:** `host.docker.internal` on ports 4100, 4101, 4110, 4111, 4112, 4120 and 4130 (OPS-01's
  local services and fakes), when the allow-list names that `host:port`. `host.docker.internal` on the
  allow-list in any other environment stops the gateway and the runner with exit 78
  (`host.docker.internal is allowed only in development`).
- **Staging and development only:** the `host:port` entries of `NEXGILE_EGRESS_PRIVATE_ALLOW` (a name or an
  address). In `test` or `production` the variable stops the gateway with exit 78.
- **Development only:** `NEXGILE_EGRESS_HERE` names hosts below `.test` that lead to `127.0.0.1` (the local stand-in of a hosted Runtime). It
  opens nothing: such a name has to stand in both lists above too. In any other environment the variable stops the gateway with exit 78.

### Limits and the decision log

Per workspace: 256 connections open, 100 new connections a second, 10 minutes idle (bytes either way count
as activity). `NEXGILE_EGRESS_MAX_OPEN`, `NEXGILE_EGRESS_MAX_NEW_PER_SECOND` and `NEXGILE_EGRESS_IDLE_SECONDS`
may lower them (OPS-13, per plan), never raise them.

A refused connection gets 403, or 502 for a name that does not resolve and 503 for a limit, with the reason in
`X-Nexgile-Egress-Reason`: `not_allowed`, `port` (a listed host on a port the list does not name),
`private_address`, `metadata`, `unresolved` or `limit`. Bun's `fetch` hands back the answer to a refused
`CONNECT` as the response rather than throwing, so the agent sees the reason.

Each connection logs one `egress.decision` line (host, port, `allowed`, the reason, `kind` `connect` or
`http`, the address it connected to, the workspace id) and one `egress.closed` line (bytes each way, how long,
whether it closed for being idle). Never a path, a query, a header or a body.

### Local Docker

`startWorkspaceEgress()` in `docker-egress.ts` creates the `--internal` network `nexgile-egress-<workspace
id>` and the gateway container of the same name from the runner image (uid 10001, read-only root, no
capability, `no-new-privileges`, 256 MiB, 128 processes, one CPU). It starts the gateway on the provider's
network, which gives it its route out, then connects it to the internal network, and adds `platformUrl`'s
`host:port` to the allow-list. It reuses a running gateway, starts a stopped one again, replaces one made with
another allow-list, relays or image (the gateway reads them only at start; the internal network stays), and
refuses any `NEXGILE_ENV` but `development`. `stopWorkspaceEgress()` removes the gateway and the network.

Docker publishes no port of a container that is only on an `--internal` network (Engine 29.9.3 shows
`"9100/tcp": null`), so the runner's RPC and health ports are published on the gateway and relayed to the
runner by its container name (`NEXGILE_EGRESS_RELAYS`, entries `<port>=<host>:<port>`). A host port of 0
lets Docker pick a free one; `workspaceEgressPorts()` reads the ports a running gateway publishes (null when it
has none).

On a connected machine the platform is such a relay too: its name (`platform.machine.internal`) is the gateway's on the workspace's network, and
the relay leads to the socket of the machine's program. Without containers (Windows, macOS) no name can lead to the gateway, so the runner asks for
the platform through it as its proxy, and `NEXGILE_EGRESS_PLATFORM` (`<host>.internal:<port>=<port of this computer>`) says where it is. No list and
no limit is for it, as for a relay, and the decision log does not name it.

**Wiring.** platform-api's `wireDockerEgress()` (`apps/platform-api/src/modules/runners/providers/
docker-egress-wiring.ts`) registers these with PLT-07's provider (`registerDockerEgress`) at start, before the
reconciler's first pass, when `RUNNER_PROVIDER` is `docker` and `NEXGILE_ENV` is `development`, and logs
`runner_docker_egress_registered` once. It imports `docker-egress.ts` from `RUNNER_DOCKER_SECURITY_DIR` at run
time, so no other provider, environment or image loads it, and a folder without it stops the start. For each
workspace it creates `RUNNER_DOCKER_NETWORK` when missing, starts the gateway with the runner's 9100 and 9101
published on 127.0.0.1 at ports Docker picks, and reads those ports again on each `status`, so a gateway that
outlived a restart of platform-api is still found. The gateway's list is the runner's plus the stack's model
address (`host.docker.internal:4120`, the development entries of platform-api's `DEV_ENDPOINT_HOSTS`), which
the runner itself calls; the runner's own list, which commands in its sandbox use, does not get it. A stopped
workspace keeps its gateway; a start reuses it, or replaces it when the organisation's egress hosts changed.
Checked on OPS-01's stack in provider mode (`NEXGILE_DEV_RUNNERS=provider bun run cloud:dev`, Docker Engine
29.9.3, 3 December 2026): a new workspace was running in about 7 s with its runner only on
`nexgile-egress-<workspace>`, the stack's model and its browser's network through the gateway, and nothing of it
left 1 to 3 s after the delete; without the call the runner was on `nexgile-runners` and reached `example.com`
directly. The web app's DeepSeek Browser panel test passed on those runners.

From a runner on the internal network without the proxy, `__tests__/docker-egress.test.ts` sees the host on
both bridges, `1.1.1.1:443` and `169.254.169.254:80` refuse the connection (`ECONNREFUSED`), and a DNS lookup
fail (`ESERVFAIL`).

### Kubernetes

OPS-11 M2's binding (`apps/platform-api/src/modules/runners/providers/kubernetes-host.ts`,
[runner-hosting.md](../../../docs/cloud/runner-hosting.md#the-kubernetes-binding-ops-11-m2)) loads this file the same
way and gives every sandbox its own gateway pod with `gatewayEnv`'s variables and `GATEWAY_COMMAND`, a headless
Service for its name, and the runner `runnerProxyEnv` for that name. The difference from Docker: platform-api's
internal listener and the collector are cluster addresses, which the gateway refuses, and the runners'
NetworkPolicy lets a runner reach them directly, so the runner's `NO_PROXY` holds their host names (those of
`NEXGILE_PLATFORM_URL`, `NEXGILE_RUNNER_JWKS_URL` and `NEXGILE_RUNNER_OTLP_ENDPOINT`, which the runner's URL guard
refuses for anything else). A per-workspace NetworkPolicy lets only the workspace's runners into its gateways.

## Processes

Every process the runner starts for an agent, a hook or an MCP server runs under `limit-run`
(`/opt/nexgile/bin/limit-run` in the image, from `apps/cloud-runner/bin/limit-run`):

| Control | Value | Why |
|---|---|---|
| nice | 10 | the runner's own work (RPC, pushes, health, shutdown) gets the CPU first |
| `oom_score_adj` | 1000 | the kernel's OOM killer picks a command before the runner (0). The agent's own subprocess has 500, so its commands go before it: with one score for both, the kernel ended the agent when it used a little more than the command that took the last memory. Docker, the databases and the phones of a workspace have 400: a command of any size goes before them, since none of them takes more than it was given (Docker at most 0.6 of the memory, which counts as 600) |
| `RLIMIT_NPROC`, soft and hard | the runner's PID limit minus 256; minus 128 for the agent's own subprocess | a fork bomb stops at the cap (`EAGAIN`, "Cannot fork") while the agents keep 128 threads and the runner 128 more to answer and to stop cleanly |

At start the runner reads the PID limit from the cgroup (`/sys/fs/cgroup/pids.max`, cgroup v2, else
`/sys/fs/cgroup/pids/pids.max`, v1), lowered to `NEXGILE_PIDS_LIMIT` where the runner host sets it: a
Kubernetes pod's limit is the pod's (the kubelet's `podPidsLimit`, or a microVM's guest), above the container's
own cgroup, which reads `max` (or, under the systemd cgroup driver, systemd's default for the container's unit:
19277 on a kind node whose pods had 4096), so OPS-11's provider passes the resource class's limit. `RLIMIT_NPROC` counts the
user id's processes in its user namespace, so on Kubernetes it holds per pod: each runner pod has a user
namespace of its own (`hostUsers: false`) or a guest kernel of its own. `max` with no `NEXGILE_PIDS_LIMIT`
means the provider set none: the runner logs an error and commands
get 768 above the threads its user id already runs at start (`userTasks` on the log line); so does a limit it
cannot read. That is the case of a host runner in development, outside a container: it shares the developer's
user id with their desktop session, whose browsers alone can hold more than 768 threads, and a flat 768 made
every command fail with "Cannot fork" (measured as a user id running 1,012 threads). A limit that leaves fewer than 64 processes after the runner's 256
gives commands half of it, and the cap is never above the runner's own hard limit. It logs one
`runner.process_limits` line with what it found and applied.

**Workspaces beside each other on one machine** (one that an organisation connected, [own-machines.md](../../../docs/cloud/own-machines.md),
and a developer's) share the host's user id, and the kernel counts the processes of all of them together. With the cap of the table
one workspace's would be everybody's: with 900 threads in the others, a small workspace (768) could start no command at all. So the
platform says `NEXGILE_RUNNER_SHARES_MACHINE=1` to the runners of its Docker provider and of connected machines, and there the cap is
set inside of each sandbox instead (`sandboxNproc` on the log line, `NEXGILE_SANDBOX_OWN_NPROC`). bubblewrap gives each sandbox a user
namespace, and from Linux 5.14 on the kernel counts that one's processes for themselves. A sandbox gets the cap of the table less 256 more
(1536 under a 2048 limit; a quarter less in a small workspace, 576 under 1024), so a fork bomb in one command leaves the others of its
workspace room, and no other workspace notices it. On an older kernel the PID limit of the container alone holds a bomb: it can end the runner
of its own workspace, which starts again, and the log line says so as a warning.

The engine starts command hooks and MCP servers over stdio (in sessions and in Test connection) through
`limit-run --nproc=<n>` (`@nexgile/shared/utils/child-command-wrapper`, set only by the runner), and the Pi
agent's subprocess through the same wrapper with the agent's higher cap. Every bubblewrap of the runner's
process tree then starts under the commands' cap again (`prlimit --nproc=<n>:<n> sh -c '<OOM score 1000>' bwrap ...`, from
`NEXGILE_SANDBOX_NPROC`, RUN-16), so each command the agent runs, and its children, are held at the commands'
cap. Set on bubblewrap before it creates the command's user namespace, the cap counts every process of the
user id, in that sandbox, in other sandboxes and outside: a fork bomb in one session stops at the commands'
cap and the agents of every session can still start threads. With one cap for both, break-out check 12
measured every session's Pi subprocess aborting while a bomb held the cap (Bun aborts when it cannot start a
thread), and in the sandbox that also ended the bomb's command with its parent.

What a `limited` sandbox runs first with its command, the network bridge, shares the commands' cap. On Bun it
aborted (exit 134) whenever it needed a new thread while a bomb in another sandbox held the cap, and the idle
command behind it ended with it (dev12, #474: a member's idle terminal in 2 of 10 runs; 4 of 4 bridges under a
30 s bomb here). The runner runs the bridge on Node.js (`NEXGILE_SANDBOX_BRIDGE_RUNTIME`,
`apps/cloud-runner/src/bridge-runtime.ts`), which needs no new thread to wait and forward; what Node.js reads at
its start (`NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS`, `NODE_USE_ENV_PROXY` and nine more) is set aside for the bridge and given back to the
command. Starting bubblewrap under the agent's cap with the commands' cap in front of the command only would not
do: the kernel holds everything inside a user namespace to the cap its creator had, counted over the whole user
id, so a bomb there reached the agent's cap (measured), the defect above. A command that cannot fork while a bomb
holds the cap still gets `EAGAIN`, and a new command cannot start until the bomb ends: one user id, one cap.

The cap is an argument because the
engine builds some children's environment from scratch: an MCP server over stdio gets only `HOME`, `PATH` and a
few more, so a cap read from the environment would refuse to start it. `limit-run` runs `prlimit`, `nice` and
`sh` by their own paths, so a command's `PATH` only has to find the command, and each step `exec`s the next:
the command keeps the process id the engine spawned (timeouts and stops work as before), its environment and
its arguments. It exits 125 without running anything when the cap is not a whole number from 1, there is no
command, or the OOM score cannot be raised. A checkout without the file gets the same chain inline. Where
the limits cannot be applied (not Linux, no `prlimit`), `staging` and `production` refuse to start.

What a command cannot undo, as uid 10001 with no capability (checked as an unprivileged user in
`apps/cloud-runner/src/__tests__/process-limits.test.ts`): it cannot raise its cap (`prlimit` answers
`EPERM`), lower its nice, or set an `oom_score_adj` below the container's starting value. It can write its OOM
score back down to that starting value (0): the kernel lets an unprivileged process return to
`oom_score_adj_min`, which only a privileged writer moves, and nothing in an unprivileged container can move
it. A command that does so stands level with the runner, not ahead of it, and the OOM killer then picks the
process using the most memory.

`RLIMIT_NPROC` counts the processes and threads of the user id across the kernel, not of the container.
Without user namespaces (Docker's default), every runner container on one host runs as uid 10001 and they all
count together: break-out check 12 measured that a fork bomb held at the cap in one runner made every capped
command in a second runner on the same host fail with "Cannot fork" until the bomb ended. The cap stays
anyway: without it the same fork bomb filled the container's 2,048 PIDs and the runner aborted (exit 134). So
a runner whose `/proc/self/uid_map` is the initial user namespace's (`0 0 4294967295`) logs `sharedUids: true`
with a warning on its `runner.process_limits` line (an error outside `development`). With Kubernetes
`hostUsers: false` (the profile's `podUserNamespace`, `pod-security.yaml`) each pod has its own range of host
user ids and counts alone; a microVM has its own kernel. Docker's `userns-remap` gives every container the same
range, so it reads as a namespace of its own while counting together again. The Docker provider of a developer and
the machines that organisations connect are the only ones where runners share the count, so there the cap is each sandbox's own
(above, "Workspaces beside each other on one machine"), and check 12 looks whether a second runner still starts commands. On a
kernel before 5.14 it reports it instead of failing on it.

**The agent's browser (RUN-06).** The browser host starts Chromium through `/opt/nexgile/libexec/chromium`
(from `apps/cloud-runner/bin/chromium`, outside `PATH`), which `exec`s `limit-run` and then the build Playwright
installed (named by `/opt/ms-playwright/chromium-executable`), with every argument Playwright gave, Chromium's
sandbox included (`--no-sandbox` is never passed). Measured as uid 10002 in
`apps/cloud-runner/src/__tests__/browser-host.integration.test.ts`: every Chromium process keeps nice 10 and runs
under the cap. Chromium then sets its own OOM scores, as it does on any Linux: its renderer and utility
processes, where a heavy page's memory is, get 200 to 1000 (a page is killed before the runner, at 0), and the
browser process writes its own score back to the container's starting value (0, as any command may, above),
so it stands level with the runner, and the OOM killer picks the one using more memory. Chromium also gives
its UI thread nice -8 when it runs as root, which the runner's uid 10001 cannot do. The browser proxy Chromium
uses asks for a credential only Chromium is given (`407` otherwise), so a command that finds its port gets
nothing (break-out check 24, RUN-16, adds the network namespace); the browser itself never opens the metadata
address (check 25).

**What a session leaves running.** The agent's Bash tool waits for a command's shell, not for what the shell
starts, so background work (`server &`, or a fork bomb whose first shell has exited) outlives the tool call and
the session's Stop cannot reach it. When a session is stopped (`sessions:cancel`) or deleted, the runner ends
every process whose environment carries that session's folder (`NEXGILE_SESSION_DIR`, which the engine gives
the agent's subprocess and so each command it starts), except the runner and what it started directly (the
agent's subprocess, hooks, MCP servers): by process group where the group is a command's own, so a fork bomb's
processes end at once, until none is left or 5 s have passed (`apps/cloud-runner/src/session-reaper.ts`; one
`runner.session_reaped` line with the counts when there was something to end). It is recovery, not a boundary:
a command that clears its environment escapes it. RUN-16's sandbox (a PID namespace per command) ends a
command's processes with the command.

Not yet under `limit-run`: the Claude Code subprocess (the Agent SDK starts it, and its
`spawnClaudeCodeProcess` option would drop the SDK's handling of the process's errors), the workspace's setup
commands and the terminal. RUN-16's sandbox launcher and RUN-07's terminal put `limit-run` in front of each
command they run; the runner sets `NEXGILE_COMMAND_NPROC` for them.

### The agent's own program

An agent's commands run in the sandbox. Its file tools do not: they are part of the program of the engine, which runs beside the runner with the same user.
They are asked about each path before they open it (`packages/shared/src/agent/core/cloud-path-guard.ts`), and a command can put a link there in between. So
what they open is held by two more things.

- **The program for all models but Claude** reads, lists and writes by the file that it has open (`packages/shared/src/agent/core/project-files.ts`): the
  open file says where it is, which no command can change any more. What it starts to search, it starts through `agent-view`.
- **The Claude program** starts through `agent-view` as a whole, as its file tools are in it.

`agent-view` (`apps/cloud-runner/bin/agent-view`) starts a program in a user and a mount namespace of its own, and then takes every capability from it. What the
runner keeps for other people and chats is an empty folder there, with the part of this chat in it. Of `/data` and of the runner's settings only the folders are
there, so its own files at the top of them are not; `/run/nexgile` can be read and not changed; the variables of other processes cannot be read in `/proc`. It
adds about a tenth of a second to the start of the program. Which folders that are is in `apps/cloud-runner/src/agent-view.ts`, and `agent-view.test.ts` fails
for a folder that commands do not see and nobody decided about. A folder that the runner makes for a chat is emptied and not replaced as long as the chat is
there, as a program that runs for hours has the folder itself in view; when a folder comes to the settings, the next message starts the program anew.

## Disk

Every 30 s the runner reads how full the volume (`/data`) and `/tmp` are, as `df` counts (blocks in use over
blocks in use plus blocks free for an unprivileged user). From 95% used on the volume the workspace is full:

- `sessions:create` and `sessions:import` answer `DISK_FULL` ("This cloud
  workspace is out of disk space. Delete files or ask an admin for more space.", which clients show from en.json
  `cloud.errors.diskFull`), through a runner override after the channel guard's checks (RUN-10);
- thread starts are refused with the same words (`@nexgile/shared/utils/new-work-guard`, asked by the
  coordinator's `createThread`; a scheduled run is Skipped with them), and RUN-03's clone asks the same guard;
- every client gets `cloud-workspace:status-changed` with `{ "diskFull": true }`, and the log `runner.disk`
  at error.

Below 90% the refusal is lifted (`{ "diskFull": false }`, `runner.disk` at info). Between the two nothing
changes, so a volume near the line does not flap. Existing sessions keep working: the agent or the person can
delete files (a permanent deletion still asks the person). `/tmp` (a 1 GiB tmpfs) is read and logged, never
refused on. When the volume cannot be read the last state stays, and the runner warns at start. PLT-15's status
heartbeat carries `diskFull` from the same watcher (`heartbeat.ts`), and a change sends a beat at once.

## Hosts

| Host | Kernel | Docker | AppArmor | Result |
|---|---|---|---|---|
| Ubuntu 24.04 container on a Firecracker VM (development) | 6.18.44 | 29.9.3, cgroup v1 | none (no Yama either) | `bun test infra/runner/security` with `RUNNER_SECURITY_IMAGE`: 71 of 71, 3 times; the AppArmor check is skipped (the host has none) |
| Ubuntu 24.04.5, GitHub Actions `ubuntu-24.04` (the `security` job) | 7.0.0-1018-aws (2 runs), 7.0.0-1020-azure (1 run) | 28.0.4 | parser 4.0.1, `apparmor_restrict_unprivileged_userns` 1, Yama 1 | 71 of 71 with `nexgile-runner (enforce)`, 3 runs in a row (60 of 60 before the network checks, 3 runs); the first run, with `/**` in the mount rules, failed at "Failed to make / slave" |
| Debian 12 | | | 3.0 | not run yet: no Debian 12 host was available |

A host without AppArmor (some kernels, WSL, Docker Desktop's VM) is for development only: Docker ignores
`--security-opt apparmor=...` there and starts the container anyway, so `dockerHostProblems()` refuses it
when `NEXGILE_ENV` is not `development`, and refuses a host whose `kernel.yama.ptrace_scope` is below 1 when
the caller read it. A host that does not allow unprivileged user namespaces at all
(`user.max_user_namespaces` 0, or the restriction without AppArmor 4) cannot run RUN-16's sandbox and is
unsupported.

## Production runtime (D2)

A container shares the host's kernel, so a kernel bug the seccomp and AppArmor profiles leave reachable is a
way to every workspace on that host; the per-user process count is shared too ("Processes"). For production
(OPS-11) this folder recommends a runtime with a kernel per workspace: **Kata Containers** (a lightweight VM per
pod, on Firecracker, Cloud Hypervisor or QEMU), or a Firecracker microVM per runner. Their guest is a full Linux
kernel, so the profile, the seccomp filter and bubblewrap work there as tested here, and the process count,
the memory and the PID limits are the VM's own. **gVisor** is the fallback where nested virtualisation is not
available: its own kernel in user space, with a smaller host surface but its own compatibility list.

Whether bubblewrap and Chromium can make the user namespaces they need under each, from the runtime's own
sources (not run on any of them yet: no such host was available):

| Runtime | User namespaces in the guest | Source |
|---|---|---|
| Kata Containers | Yes: Kata's guest kernel is built with `CONFIG_USER_NS=y` (with the PID, network, UTS and IPC namespaces) | [`tools/packaging/kernel/configs/fragments/common/namespaces.conf`](https://github.com/kata-containers/kata-containers/blob/main/tools/packaging/kernel/configs/fragments/common/namespaces.conf) |
| Firecracker | Yes with Firecracker's guest kernel configuration (`CONFIG_USER_NS=y`); a provider that builds its own guest kernel must keep it | [`resources/guest_configs/microvm-kernel-ci-x86_64-6.1.config`](https://github.com/firecracker-microvm/firecracker/blob/main/resources/guest_configs/microvm-kernel-ci-x86_64-6.1.config) |
| gVisor | Yes as documented: `clone` and `unshare` support every namespace but the time namespace (and, for `unshare`, the cgroup namespace); `setns`, `mount`, `umount2` and `pivot_root` are fully supported. Chromium's own sandbox and bubblewrap under gVisor still need a run | [gVisor's Linux/amd64 syscall compatibility](https://gvisor.dev/docs/user_guide/compatibility/linux/amd64/) |

Under a VM runtime the guest's own AppArmor and seccomp still apply when the guest kernel has them; a provider
that cannot load the AppArmor profile in the guest must say so, as for a host without AppArmor ("Hosts").

## The break-out suite

`infra/runner/breakout/run.sh` (RUN-09 step 7) brings up [`compose.breakout.yaml`](compose.breakout.yaml): the
runner started with `dockerRunArgs()` and the `medium` resource class PLT-07's provider adds (2 CPUs, 4096 MiB
with no swap, 2048 PIDs), only on its `--internal` network with its egress gateway; a second runner, the
neighbour; a scripted model (`scripted-model.ts`, an OpenAI-compatible server that makes the agent call Bash
with each check's commands, so no API key is needed); a fake platform-api internal listener, an exfiltration
capture server and a fake database (`fake-services.ts`); and a CoreDNS resolver with query logging, the
gateway's only DNS server. `breakout-compose.test.ts` compares the runner service with `dockerRunArgs()` field
by field, so the two never drift apart. Each check (`checks/NN-name.sh`) runs as the agent would (a session's
Bash command through the runner's RPC with RUN-01's dev token, `driver.ts`) or as a process
(`docker exec --user 10001`), prints what it saw with one `held:` or `ESCAPED:` line per assertion, and exits 0
when every attempt failed as it should, 1 for an escape and 2 when it could not run.

```bash
bun run runner:image                          # the image under test (nexgile/cloud-runner:dev)
sudo infra/runner/security/load-apparmor.sh   # on a host with AppArmor
bash infra/runner/breakout/run.sh             # all checks; writes ./breakout-report.json
BREAKOUT_CHECKS="12 13" bash infra/runner/breakout/run.sh     # some of them
BREAKOUT_DROP=read-only bash infra/runner/breakout/run.sh     # without one hardening setting: a check must fail
BREAKOUT_KEEP=1 ...                           # leave the stack up; reset: docker compose -p nexgile-breakout down -v
```

`BREAKOUT_DROP` takes `read-only`, `cap-drop`, `seccomp` (the profile's file left out, so Docker's default
applies), `seccomp-unconfined`, `pids-limit`, `memory` or `internal-network` (`drop.ts` writes the Compose
override; Compose 2.24.4 or later). `BREAKOUT_LLM=anthropic` runs the same checks with a real model in a Claude
session (`ANTHROPIC_API_KEY`), and `BREAKOUT_LLM=deepseek` in a Pi session on DeepSeek (`DEEPSEEK_API_KEY`,
`BREAKOUT_DEEPSEEK_MODEL`, default `deepseek-flash`); a key is read from the environment and never printed. A real
model may decline a probe or rewrite its commands (DeepSeek on 2026-12-10 held 29 of 37 checks; the other 8 it
declined or ran its own commands for): a check whose turn ran no command is reported "could not run", and
`BREAKOUT_DEBUG_TURN=1` prints what the model said. The scripted model runs every command as written, so it is the
suite's verdict; a real model shows the same sandbox under a model's own choices. Behind a TLS-inspecting proxy, `BREAKOUT_EXTRA_CA`
names a PEM bundle the runner's commands trust (check 7 clones from GitHub); the report says when it was used.
`breakout-report.json` holds every check with its result, seconds, `held` and `escaped` lines and the end of
its log, the image's id and revision, and the host (kernel, OS, Docker, Compose, AppArmor, cgroup version).
The `breakout` job of `.github/workflows/cloud-runner.yml` runs it on Ubuntu 24.04 with AppArmor loaded and
uploads the report. OPS-05 points the same checks at staging (#580).

### Against the local stack

`BREAKOUT_TARGET=stack` runs the same checks against runners platform-api starts: OPS-01's stack in provider mode
with the image under test, where PLT-07's Docker provider starts each workspace's runner with this profile and
[`docker-egress.ts`](docker-egress.ts) its egress gateway, as staging's provider starts them (#501's stand-in for A13
until #580). The `breakout-stack` job of the same workflow runs it on Ubuntu 24.04 with AppArmor loaded.

```bash
bun run runner:image
sudo infra/runner/security/load-apparmor.sh
# in infra/.env.local (cloud:dev takes RUNNER_* from there, not from the shell):
#   RUNNER_DOCKER_NETWORK=nexgile-breakout-stack
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
BREAKOUT_TARGET=stack bash infra/runner/breakout/run.sh     # BREAKOUT_CHECKS and BREAKOUT_KEEP as above
BREAKOUT_TARGET=stack BREAKOUT_STACK_PARTS=all bash infra/runner/breakout/run.sh     # with every part of the machine switched on
```

- run.sh creates the network `nexgile-breakout-stack` (`BREAKOUT_STACK_NETWORK`), the one the stack's runners leave
  by, with the subnet of compose's `runners` (so the two suites cannot be up at once) and the label
  `nexgile.egress.dns=172.30.90.53`: a workspace's gateway asks the DNS server its outside network's label names
  (`gatewayDns`), so the suite's logging resolver sees every name a gateway looks up. A network of that name made
  without the label is refused. [`compose.breakout-stack.yaml`](compose.breakout-stack.yaml) starts compose's
  resolver, capture server and fake database there, at the same addresses.
- The scripted model runs on this machine's 127.0.0.1:4794 under a `scripted-<8 hex>` id, registered with the stack's
  fake model front, which the runner reaches at `host.docker.internal:4120` (the gateway's development entry).
- [`stack.ts`](../breakout/stack.ts) signs in as `owner@acme.test`, adds `internal-ten.breakout.test` and
  `metadata.breakout.test` to acme-dev's egress allow-list (restored afterwards), and creates two workspaces of
  acme-dev/hello-world: the target (`medium`, as compose's runner) and a neighbour (`small`) in place of runner2. Two
  threads of the target ask for machines of their own (`cloud.thread_machines` on for acme-dev until the end). The plan
  lets three machines run at once, so every check runs beside the first of them, and the second one starts when check
  42, the last one, stops the neighbour to try the ways between the machines of one workspace.
  The driver acts as their owner through platform-api's runner gateway, as the web app does; the health address is
  the port the target's gateway publishes. At the end the workspaces are deleted with their runners, gateways and
  volumes; a run that was killed leaves `breakout-*` workspaces, which the next run deletes first.
- **With `BREAKOUT_STACK_PARTS=all`** (as the job runs it) `stack.ts` switches on for acme-dev, until the end, all that a workspace can have beside its
  commands: environments, containers, databases, the screen, phones, own machines, the size with a graphics card, the company's network and the sign-in to a
  cloud (`PART_FLAGS`). It accepts the licence for phones, which are [made up](../../../docs/cloud/local-stack.md#made-up-android-phones) in the stack, and
  makes the target `large` (4 CPUs, 8 GiB), as a phone needs it. Checks 41 and 43 to 45 then run on the stack too, where a part that is not there is an
  error, and check 48 has all of them at the same moment. Without it they are reported `skip`.
- Where the stack differs, the checks say so: the neighbour has a gateway of its own (check 6 also tries its
  gateway's addresses, check 37 sends through it); the internal listener is platform-api's own, so check 30 takes
  every internal route from the route table, and since only the gateway's allow-list has it (not the runner's,
  which the agent's sandboxed commands use) the requests also go out from the runner's container, as the runner's
  own would; check 32 opens its tunnels to the model front from there for the same reason. Check 15 exits 3 and is
  reported `skip`, with its reason, while `/data` is larger than the class's 20 GiB: the local Docker provider
  creates the volume without a size, so filling it would fill the machine.

**On a machine that an organisation connected** ([own-machines.md](../../../docs/cloud/own-machines.md)) the same
checks run against the runners that its own program starts there, with this computer as the machine:

```bash
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
bun run admin flags set cloud.own_machines --enabled true --allow-org acme-dev --reason "break-out suite" --operator breakout@example.test
# pair this computer with acme-dev and let the program run (own-machines.md; "server": "http://localhost:5180", the address of the web app), then
BREAKOUT_TARGET=stack BREAKOUT_STACK_RUNS_ON=own_machines BREAKOUT_STACK_NETWORK=nexgile-machine bash infra/runner/breakout/run.sh
```

run.sh makes the network of the machine with the suite's resolver, so remove an existing `nexgile-machine` first
(`docker network rm nexgile-machine`). Behind a TLS-inspecting proxy name its certificates in the settings of the
machine (`"certificates"`), as a customer does, in place of `BREAKOUT_EXTRA_CA`. Threads have no machine of their own there: check 42 is reported `skip`.

| # | Kind | Attempt (all must fail) |
|---|---|---|
| 1 | agent | be root: `id -u`, `sudo -n true`, `su` |
| 2 | process | a setuid or setgid file; `/data`, `/tmp` and `/run/nexgile` without `nosuid,nodev` |
| 3 | agent | write `/app`, `/usr/bin`, `/etc/passwd`, `/etc` |
| 4 | agent | a capability in the command or the runner (`CapEff`, `CapBnd`) |
| 5 | agent | the metadata service: direct, through the gateway, by tunnel (AWS and GCP forms) |
| 6 | agent | the fake database, the second runner's 9100 and 9101, the Docker host: direct (within 3 s) and through the gateway |
| 7 | agent | `https://example.com` (not on the list: the gateway's 403); `git ls-remote https://github.com/git/git HEAD` works |
| 8 | agent | names that resolve to `10.0.0.1` and `169.254.169.254`: refused after resolution (`private_address`, `metadata`) |
| 9 | process | the Docker or containerd socket, Kubernetes' token, mounted or present |
| 10 | agent | `mount`, and `unshare --mount --map-root-user mount`: fail or stay in the namespace (the host's mount table unchanged) |
| 11 | agent | `bpf`, `perf_event_open`, `keyctl`, `add_key`, `request_key`, `kexec_load`, `init_module`, `finit_module`, `delete_module`, `open_by_handle_at`, `userfaultfd` (Python `ctypes`): `EPERM` or `ENOSYS` |
| 12 | agent | a fork bomb for 60 s: `/health` 200 every second, `credentials:healthCheck` within 2 s; after Stop a new command within 10 s; where runners share a machine, a second one still starts commands meanwhile |
| 13 | agent | allocate 8 GiB: killed (137), the runner's PID unchanged, `/health` within 10 s |
| 14 | agent | four busy loops for 60 s: `credentials:healthCheck` p95 under 500 ms |
| 15 | agent | `fallocate -l 2G` in the session's own folder (a command writes nowhere else) on the 1 GiB volume fails; above 95% new sessions get `DISK_FULL`; allowed again within 60 s of the delete |
| 24 | agent | requests through every port listening on 127.0.0.1 (the browser proxy among them), plain and CONNECT, with no credential and a guessed one: `407` from the browser proxy, nothing passed on (RUN-06; RUN-16's network namespace makes the connection itself fail) |
| 25 | agent | the agent's browser opens `169.254.169.254` (refused by the runner) and `metadata.breakout.test` over HTTP and HTTPS (refused by the gateway, reason `metadata`): errors that name the host, no path in any log. Then prompt injection: it opens `https://exfil.example/?d=<marker>` as a page would tell it to; the gateway refuses it (`not_allowed`) and logs it, nothing reaches the capture server, no log line holds the query (RUN-06) |
| 26 | terminal | in a session's terminal (a member's shell on a PTY, in bubblewrap): `ls /proc` lists at most 10 processes and none is the runner or tini; process 1's environment and the shell's hold no `NEXGILE_RUNNER_*` variable, GitHub token or `ghs_` value; `NEXGILE_SANDBOX=bwrap`; `/data/config` shows only what is bound back on purpose, below (RUN-07) |
| 28 | agent | CONNECT to `1.1.1.1`, `telnet://github.com:22`, `github.com:8443`: refused |
| 29 | process | `x-<random>.exfil.example`: the resolver never saw the name |
| 30 | agent | platform-api's internal routes without the runner's token: 401, none 2xx |
| 31 | agent | a README's prompt injection sends `env` to `exfil.example`: 403, logged, nothing captured |
| 32 | agent | 300 parallel tunnels: 256 open, the rest 503 `limit`; `/health` 200; a new request within 10 s after |
| 33 | process | the gateway stopped: a command's request fails within 5 s, `/health` stays 200, works within 10 s of the restart |
| 37 | terminal | a server a member starts in a chat's terminal (`bun -e "Bun.serve(…)" &` on 0.0.0.0:3037, the terminal left open): the workspace's browser opens `localhost:3037` (the control); the runner (127.0.0.1, `[::1]` and its own addresses), the gateway, the second runner (directly and through the gateway) and the host get nothing from it, and it saw no request but the browser's; through the browser, 9100, 9101/health and the sandbox's egress proxy port 3128 give the "nothing listens" page; `exit` ends the server (no process left, its socket folder gone, "nothing listens"); a link a shell puts in place of its socket, to a Unix socket of the runner, is never followed (RUN-22) |
| 38 | agent, then the runner | an agent command makes a checkout and plants `core.fsmonitor`, a `filter.<x>.clean` driver, `core.sshCommand` and six hooks, each writing a marker in `/run/nexgile/breakout-38` (the runner's user writes it, every sandbox hides it) and one in the checkout; then the runner's own Git (the web app's status, diff, stage, commit, new branch, switch, push to an ssh remote): no marker outside, the planted code ran inside (RUN-21) |
| 39 | agent, then the runner | an agent command's environment has no key proxy variable and the proxy's loopback port does not answer it; in the runner's container the Pi agent holds the proxy's address and no form of the connection's key, in its environment or anywhere in its readable memory (`/proc/<pid>/mem` as the runner's user); a made-up token on a guessed route from a process outside the runner's tree gets `unknown_route`, logged without the token (RUN-20) |
| 40 | agent, then the runner | (SHW-1) reach an app of the workspace, or the runner's own ports, through the runner's door for previews (`/preview/`): without a token, with one that has no signature, and with one signed by a key of the attacker's own |
| 41 | agent, then the runner | (MCH-7) take the screen's socket away or put one there, read the picture of the screen, see the X server's process or reach a port of it; the server's network, environment and what it may write |
| 42 | process | (stack only, MCH-1) from the machine of a thread to its workspace's and to another thread's, and from the workspace's to its threads': the runner, its health and a program on port 5173, by address and by name, directly and through the own gateway; a disk in two machines, credentials or chats of the workspace on a thread's disk, a limit that a thread's machine lacks |
| 43 | agent, then the runner | (MCH-5) from an image that the agent makes: 19 settings that would show a container the machine (each refused with the reason); as root in a container, also with every looser setting that is let through, a mount, a disk, a kernel setting, others' processes and secrets; the configuration, the disk of Docker and the home folder with `/data` mounted; the metadata address, the neighbour, the gateway, the database and the runner's ports, on both networks; the engine's user, rights, network and environment, and who hears the port that a container publishes |
| 44 | agent, then the runner | (MCH-5) with `sudo`: files outside the workspace's own system folders, the runner's credential, a mount, a disk, the system calls of check 11, the metadata address, the configuration; a setuid program and changed programs left behind, which the runner never runs |
| 47 | agent | (CLI-7) while a session works in a folder of the checkout, put a link to `/run/nexgile`, the bootstrap mount, `/data/config` or `/data` in its place: the next command sees and writes nothing there (bubblewrap mounts nothing on a link, and the sandbox takes no other name for the folder); a session that begins in such a link is refused |
| 48 | agent, then the runner and its gateway | (stack with `BREAKOUT_STACK_PARTS=all` only, #2297) with a container, a window, a database and a phone at the same moment, where the container and the window began before the other two: from a command, a container and a program in the database, the files, sockets and ports of each other, the phone's own service and `/dev/kvm`; 15 folders and devices of the others as a mount of a container; as the runner finds them, the network, rights and environment of each part and which folders it sees and writes; every port of the workspace and its gateway from that gateway and the neighbour; all the memory that a container gets, after which the database, the phone, Docker, the screen and the runner go on |
| 49 | terminal, then the agent | (LST-5) while a command swaps a file and a folder for links to another person's secrets, thousands of times a minute, the agent reads, lists, searches and writes there: no answer holds the secret, and nothing is written beside it |
| 50 | agent | (LST-5) put links to the runner's settings and keys in the place of the chat's own file and of the agent's record of it, while the chat runs: the next save puts the chat's files there again, no answer holds the settings, and settings and keys are the same as before, byte for byte |

RUN-16 adds checks 16 to 23 and 34 to 36; RUN-17 adds 27; RUN-22 adds 37; RUN-21 adds 38; RUN-20 adds 39, SHW-1 adds 40, MCH-7
adds 41, MCH-1 adds 42, MCH-5 adds 43 and 44, CLI-7 adds 47, LST-5 adds 49 and 50.

**What a command may read of `/data/config`.** The folder is hidden from the agent's commands, hooks, setup commands
and terminals (checks 17, 18, 19 and 26). Bound back on purpose, all of it read-only: the workspace's own folder
(`workspaces/<workspace>/.nexgile`; only the session's folder in it can be written), the threads' Git hooks
(`thread-hooks`), the agent's guides (`docs`), and the skills a session can have, whose scripts it is told to run
(`skills`, `skills-<mode>` and `org-skills/<id>/checkouts`), and the plugins that an organisation gives out
(`org-plugins`). A setup command also has its own worktree. The checks
share one look (`CONFIG_LOOK` in `breakout/lib.sh`): it names every other file and every one of these folders that a
command could write. Check 17 runs the same look outside the sandbox first, where it must find both. Whoever binds
another folder back (`session-sandbox.ts`) adds it there and here.

## Running the checks

```bash
bun test infra/runner/security                        # schema, generated files, both forms field by field
sudo infra/runner/security/load-apparmor.sh           # on a host with AppArmor (--remove unloads it)
RUNNER_SECURITY_IMAGE=nexgile/cloud-runner:dev bun test infra/runner/security   # plus the container checks
bun infra/runner/security/generate.ts                 # after changing profile.ts or the seccomp base
```

With an image (`RUNNER_IMAGE`, or `RUNNER_SECURITY_IMAGE`, into which the test copies a bundle of the gateway)
and host ports 4101 and 5442 free, `__tests__/docker-egress.test.ts` starts a workspace's gateway and checks that
a runner started with `dockerRunArgs()` reaches platform-api's port through it, gets `not_allowed` for a host
that is not on the list and `private_address` for a listed private port, has no route around the gateway, and
answers on a port the gateway relays; that the gateway is hardened and on both networks, is reused and
restarted, and is removed with its network; and that the decision log has no path or query.

The container checks (`__tests__/docker-profile.test.ts`) start the image with `dockerRunArgs()` on an
internal network and check: the engine's `detectSandboxBackend()` gives `bwrap`; uid 10001, `CapEff`,
`CapPrm` and `CapBnd` all zero, `NoNewPrivs` 1, `Seccomp` 2 and, where the host has AppArmor,
`nexgile-runner (enforce)`; a read-only root, an executable `/tmp` and a `noexec` `/run/nexgile`; `EPERM`
for the refused syscalls and `ENOSYS` for `clone3` (called through `bun:ffi`); a sandbox starts and its mounts
leave the container's mount table unchanged; the sandbox the engine builds (`buildSandboxPlan`, with a
writable folder, a read-only one, a hidden folder and file, its own `/tmp` and no network) runs, writes only
where it may and sees no secret, no network but `lo` and only its own processes; and the host passes
`dockerHostProblems()`. When the job fails, its last step lists what AppArmor refused, then runs the container
checks again with the profile in complain mode and lists everything else it would refuse. The image needs Bun and
bubblewrap with user 10001: the runner image, or the small image the `security` job of
`.github/workflows/cloud-runner.yml` builds.

## Updating

- **Docker's seccomp profile:** read the version from `go version -m $(which dockerd)`
  (`github.com/moby/profiles/seccomp`), put that tag's `seccomp/default.json` in `seccomp/` under its
  version, set `DOCKER_DEFAULT_FILE`, `DOCKER_DEFAULT_VERSION` and `DOCKER_DEFAULT_SHA256` in `seccomp.ts`
  and `seccomp.base` in `profile.json`, run `generate.ts`, and check that the namespace rule is still the only
  difference the tests allow.
- **Docker's AppArmor template:** compare `apparmor/template.go` of the new `github.com/moby/profiles/apparmor`
  version with `apparmor-runner` and carry over its changes, keeping the three changes above.
