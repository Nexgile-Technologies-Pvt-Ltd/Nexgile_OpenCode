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

The network rules, the egress gateway, the process limits and the break-out suite come with RUN-09's next
milestones.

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

## Hosts

| Host | Kernel | Docker | AppArmor | Result |
|---|---|---|---|---|
| Ubuntu 24.04 container on a Firecracker VM (development) | 6.18.44 | 29.9.3, cgroup v1 | none (no Yama either) | `bun test infra/runner/security` with `RUNNER_SECURITY_IMAGE`: 60 of 60, 3 times; the AppArmor check is skipped (the host has none) |
| Ubuntu 24.04.5, GitHub Actions `ubuntu-24.04` (the `security` job) | 7.0.0-1018-aws (2 runs), 7.0.0-1020-azure (1 run) | 28.0.4 | parser 4.0.1, `apparmor_restrict_unprivileged_userns` 1, Yama 1 | 60 of 60 with `nexgile-runner (enforce)`, 3 runs in a row; the first run, with `/**` in the mount rules, failed at "Failed to make / slave" |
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
