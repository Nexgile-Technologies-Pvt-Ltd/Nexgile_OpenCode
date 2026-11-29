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
| [`apps/cloud-runner/src/egress-gateway.ts`](../../../apps/cloud-runner/src/egress-gateway.ts) | The egress gateway, a mode of the runner image; its rules are in [`egress-allow-list.ts`](../../../apps/cloud-runner/src/egress-allow-list.ts) |
| [`apps/cloud-runner/bin/limit-run`](../../../apps/cloud-runner/bin/limit-run) | Runs a command under the process controls ("Processes"); the runner's rules are in [`process-limits.ts`](../../../apps/cloud-runner/src/process-limits.ts) |
| [`apps/cloud-runner/src/disk-watch.ts`](../../../apps/cloud-runner/src/disk-watch.ts) | The disk watcher ("Disk") |

The break-out suite comes with RUN-09's next milestone.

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

The added rule allows `clone`, `unshare`, `setns`, `mount`, `umount`, `umount2` and `pivot_root` with any
argument. Without `CAP_SYS_ADMIN` in the container, the kernel lets them act only inside a user namespace the
process created, so they change nothing the runner or the host sees (the break-out suite's check 10).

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
uid and gid 10001, the seccomp and AppArmor profiles as `Localhost`), the container's `securityContext` (no
privilege escalation, read-only root, `procMount: Unmasked`, capabilities `drop: [ALL]`), the two tmpfs as
memory `emptyDir` volumes, and a `NetworkPolicy` that lets runner pods reach only the egress gateway,
platform-api's internal listener, the OpenTelemetry collector and the cluster's DNS, and lets only
platform-api in. `profile.test.ts` reads them back against `profile.json`.

- `hostUsers: false` needs user namespaces for pods: stable and always on in Kubernetes 1.36, behind the
  `UserNamespacesSupport` feature gate from 1.28, with containerd 2.0 or later or CRI-O 1.25 or later, on
  Linux 6.3 or later (idmapped tmpfs mounts).
- An `emptyDir` has no mount options, so `nosuid`, `nodev` and `exec` cannot be said there; setuid files and
  device nodes are inert anyway (`allowPrivilegeEscalation: false`, no capability to make device nodes).
- Resource limits are not in the file: OPS-11's provider sets them from PLT-07's resource class.
- The cluster's DNS must not resolve names outside the cluster for runner pods (OPS-02), or a command could
  leak data in DNS queries; only the egress gateway resolves outside names (RUN-09 M2).

## Network

A runner's only way out is its workspace's egress gateway. The runner shares a network with nothing but the
gateway (on Docker an `--internal` network, on Kubernetes the `NetworkPolicy` above), resolves no outside
name, and reaches everything, platform-api's internal listener included, through the gateway's proxy:
`HTTPS_PROXY` and `HTTP_PROXY` (and the lower-case forms, which curl reads for plain HTTP), with `NO_PROXY`
empty.

The gateway is a mode of the runner image, `bun run apps/cloud-runner/src/egress-gateway.ts`. It takes HTTP
requests and `CONNECT` on port 3128, and for each connection:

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
`NEXGILE_EGRESS_ALLOWED_DOMAINS` (comma separated) adds to it.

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
  `100.100.100.200`, `fd00:ec2::254` and `fd00:ec2::23`.

A name with one such address among several is refused. There are two exceptions, and neither lets a metadata
address through:

- **Development only:** `host.docker.internal` on ports 4100, 4101, 4110, 4111, 4112, 4120 and 4130 (OPS-01's
  local services and fakes), when the allow-list names that `host:port`. `host.docker.internal` on the
  allow-list in any other environment stops the gateway and the runner with exit 78
  (`host.docker.internal is allowed only in development`).
- **Staging and development only:** the `host:port` entries of `NEXGILE_EGRESS_PRIVATE_ALLOW` (a name or an
  address). In `test` or `production` the variable stops the gateway with exit 78.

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
`host:port` to the allow-list. It reuses a running gateway, starts a stopped one again, and refuses any
`NEXGILE_ENV` but `development`. `stopWorkspaceEgress()` removes the gateway and the network.

Docker publishes no port of a container that is only on an `--internal` network (Engine 29.9.3 shows
`"9100/tcp": null`), so the runner's RPC and health ports are published on the gateway and relayed to the
runner by its container name (`NEXGILE_EGRESS_RELAYS`, entries `<port>=<host>:<port>`). PLT-07's provider
calls these through its `registerDockerEgress` hook, which comes with PLT-07.

From a runner on the internal network without the proxy, `__tests__/docker-egress.test.ts` sees the host on
both bridges, `1.1.1.1:443` and `169.254.169.254:80` refuse the connection (`ECONNREFUSED`), and a DNS lookup
fail (`ESERVFAIL`).

## Processes

Every process the runner starts for an agent, a hook or an MCP server runs under `limit-run`
(`/opt/nexgile/bin/limit-run` in the image, from `apps/cloud-runner/bin/limit-run`):

| Control | Value | Why |
|---|---|---|
| nice | 10 | the runner's own work (RPC, pushes, health, shutdown) gets the CPU first |
| `oom_score_adj` | 1000 | the kernel's OOM killer picks a command before the runner (0) |
| `RLIMIT_NPROC`, soft and hard | the container's PID limit minus 256 | a fork bomb stops at the cap (`EAGAIN`, "Cannot fork") while the runner keeps 256 PIDs to answer and to stop cleanly |

At start the runner reads the PID limit from the cgroup (`/sys/fs/cgroup/pids.max`, cgroup v2, else
`/sys/fs/cgroup/pids/pids.max`, v1). `max` means the provider set none: the runner logs an error and commands
get 768; so does a limit it cannot read. A limit that leaves fewer than 64 processes after the runner's 256
gives commands half of it, and the cap is never above the runner's own hard limit. It logs one
`runner.process_limits` line with what it found and applied.

The engine starts the Pi agent's subprocess (so every command the agent runs, its children), command hooks
and MCP servers over stdio (in sessions and in Test connection) through `limit-run --nproc=<n>`
(`@nexgile/shared/utils/child-command-wrapper`, set only by the runner). The cap is an argument because the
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

`RLIMIT_NPROC` counts the processes and threads of the user id in its user namespace, not of the container.
Without user namespaces (Docker's default), every runner container on one host runs as uid 10001 and they all
count together, so with several runners on one Docker host commands reach the cap sooner. With Kubernetes
`hostUsers: false` (the profile's `podUserNamespace`) each pod has its own range of host user ids and counts
alone. The container's PID limit stays the hard cap either way.

Not yet under `limit-run`: the Claude Code subprocess (the Agent SDK starts it, and its
`spawnClaudeCodeProcess` option would drop the SDK's handling of the process's errors), the workspace's setup
commands and the terminal. RUN-16's sandbox launcher and RUN-07's terminal put `limit-run` in front of each
command they run; the runner sets `NEXGILE_COMMAND_NPROC` for them.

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
heartbeat carries `diskFull` from the same watcher once the runner sends one (RUN-01).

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
