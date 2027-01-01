# Runner hosting

Where cloud workspaces run in staging and production: the hosts, the isolation boundary, the workspace volumes and their
snapshots, the network path in and out, and the production `RunnerProvider` (OPS-11, #437). Local development runs
runners on Docker ([workspaces-and-runners.md](workspaces-and-runners.md)); this page is about everything else.

## Status

| Milestone | What | State |
|---|---|---|
| M1 | This page, the production adapter on a mock host, `VolumeSnapshots` with its Docker implementation, the `runner-hosts` module contract | Done |
| M2 | The D2 host binding, `RUNNER_PROVIDER` for staging, the module applied to staging, the network and runtime rules, the staging integration test | Built and checked locally: the `aws`, `gcp`, `azure` and `oci` folders of `runner-hosts` are written and tested on mocked providers, each with the provider's Role, ClusterRoles, admission policy and headless Service. The `kubernetes` binding (`RUNNER_PROVIDER=kubernetes`) and the runner CA pass both contract suites against a fake API server and on a local kind cluster, with the network, names, TLS and process checks there ([below](#the-kubernetes-binding-ops-11-m2)). Applied to staging on 16 December 2026 (EKS, `envs/staging`'s `api.runner_image`): the provider is on, and a runner's host, volume, pods, TLS and registration work. The runner's command sandbox did not start in the guest, so a workspace could not be used ([What D2 named](#what-d2-named), "User namespaces inside the runtime"); staging's values now set `runtime.guest_user_namespaces`, which gives the runner pod the guest kernel's init container. The staging integration test and the runs on GKE, AKS and OKE wait on the accounts ([#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580) A and D) |
| M3 | Production hosts, autoscaling, the host-loss and quota tests, `docs/runbooks/runner-hosts.md` | The runbook is written ([runner-hosts.md](../runbooks/runner-hosts.md): drain a host, replace a host, a volume stuck attaching, the provider's quota), the binding's quota error, crashes and a stop on a node that does not answer are tested on the fake API server, and a namespace's quota and a neighbour's fork bomb, memory hog and `kill -9` on kind; the runbook's kubectl steps were checked on kind (15 and 16 December 2026). Production hosts, autoscaling and the host-loss and quota runs on a real cloud wait on the accounts (#580 A and D) |

## The boundary is a separate kernel

Every workspace runs a customer's agent, which can run any command. A plain container shares the host kernel with every
other tenant's container, so one kernel bug is a way into another customer's workspace. A runner therefore runs in a
sandboxed runtime (gVisor or Kata Containers on dedicated hosts) or a microVM, one per workspace, with RUN-09's profile
on top: uid 10001, a read-only root, no capability, its own user namespace, seccomp and AppArmor, no service account
token and no cloud credentials ([infra/runner/security](../../infra/runner/security/README.md)). The `runner-hosts`
module refuses `isolation = "container"`, and refuses `user_namespaces = false` except with a microVM per pod, where
each pod already has its own guest kernel: AWS's `isolated-sandbox` does not start a pod with `hostUsers: false`
([#437](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/437), a question for the security
owner).

## What D2 named

D2 ([ADR 0002](../adr/0002-runner-hosting.md)) puts runners on each cloud's managed Kubernetes, one pod and one
volume claim per workspace, in a microVM runtime class. Nexgile's staging and production start on AWS. The `aws`
folder of `runner-hosts` (OPS-11 M2) adds the runners' node pool to the environment's EKS Auto Mode cluster (the
`cluster` module), in the runner subnets with a security group, taint and label of its own.

| Fact | Value |
|---|---|
| Provider, service and region | EKS Auto Mode, runtime class `isolated-sandbox` (Nitro Sandboxes: a Firecracker microVM per pod, installed by Auto Mode, Kubernetes 1.36 or later), `us-east-2` with backups in `us-west-2` |
| Host size and runners per host | Proposed `8-vcpu-32-gb` staging, `16-vcpu-64-gb` production; OPS-08 measures. A sandbox adds 256 MiB per pod, sandboxes total at most five times the host's vCPUs, and on x86 hosts a sandbox does not share a core's second thread, so CPU requests go in pairs |
| Volume attach time on start | First run on staging, 16 December 2026, one sample: a new 10 GiB volume was provisioned in 4 s and attached 3 s later. More samples to measure (the wake target is p95 30 s, create p95 60 s) |
| Volumes | one EBS volume per pod (`ReadWriteOncePod`, gp3, the data key); it cannot grow while its pod runs |
| Cold start of a sandbox | First run on staging, 16 December 2026, one sample each. With no host up: 195 s from the create to the runner's registration (Auto Mode's new host 40 s, the 1.5 GB image's pull 54 to 62 s, 45 s from "created" to "started" for the runner's and the gateway's sandboxes together, then the runner's own start). That is past the default `RUNNER_START_TIMEOUT_SECONDS` of 120, so the first workspace ended `failed` (`start_timeout`); staging sets 420. With the host up and the image cached: 20 s from the start request to the registration |
| Snapshot copy to another region | to confirm (OPS-06 needs daily copies) |
| User namespaces inside the runtime | `hostUsers: false` is refused by the runtime. **Bubblewrap gets no user namespace inside the guest** (first run on staging, 16 December 2026, guest kernel 6.18.65): the guest's `user.max_user_namespaces` is 0, and under the `RuntimeDefault` seccomp profile `unshare(CLONE_NEWUSER)` answers `EPERM` before the kernel is asked. So the runner's start probe finds no sandbox backend (`runner.sandbox`: "every command fails until the host allows user namespaces"), the runner stays not ready (`sandbox`), refuses every upgrade (`runner.upgrade_refused`, `not_ready`) and the gateway closes 4103: a workspace starts on EKS and cannot be used. A trial the same day (test pods of the runner image in `isolated-sandbox`, in a namespace of their own, deleted afterwards) found that it takes three things together. (1) A privileged init container that writes `user.max_user_namespaces`: AWS documents this way of setting the guest's kernel (its privileges "apply inside the Nitro Sandbox only"); the value holds for the pod's other containers, and an init container with `SYS_ADMIN` alone cannot write it. (2) A seccomp profile that lets the runner make namespaces: `Unconfined` does; `RuntimeDefault` does not, and with `SYS_ADMIN` in the bounding set it lets `unshare` through and still refuses `pivot_root`; a `Localhost` profile was not tried. (3) One unmasked `/proc` in the runner's container: bubblewrap's own `/proc` mount is refused (`EPERM`) while the container's `/proc` is masked, and Kubernetes accepts `procMount: Unmasked` only with `hostUsers: false`. The same init container mounting a procfs into a 1 MiB in-memory volume that the runner's container also mounts (mount propagation `Bidirectional`, then `HostToContainer`) is enough. With all three, `in-runner-checks.ts` passes `sandbox` and `chromium`, the runner still uid 10001 with no capability, no new privileges and a read-only root; with (1) and (2) alone Chromium's sandbox passes and bubblewrap does not. Through that `/proc`, neither uid 10001 nor the root of a user namespace inside the sandbox could write `sysrq-trigger`, `sys/kernel/hostname` or `sys/kernel/core_pattern`, and the guest has no `kcore`. **The binding writes that pod with `RUNNER_K8S_GUEST_USER_NAMESPACES=on`**, and runner-hosts admits it with `runtime.guest_user_namespaces` ([The pod](#the-kubernetes-binding-ops-11-m2) and [the namespace's level](#on-a-local-cluster-kind), below): the namespace then enforces `privileged` and its admission policy admits that one init container alone. Staging has both on (Aryan, 16 December 2026: a workspace could not be used at all without them); production leaves them off until OPS-11's owner has reviewed the trade (#437): a privileged container, though inside the pod's own microVM, and a runner without the runtime's seccomp profile. RUN-09's break-out suite has not run there |
| The gateway's DNS | EKS Auto Mode runs CoreDNS on every node and makes no `kube-dns` Service or pod in `kube-system`, so a NetworkPolicy that selects those pods matches nothing; with the runners' NodeClass at `DefaultDeny` a gateway then resolved no name, refused every host as `unresolved`, and git's CONNECT got a 502 (first checkout on staging, 16 December 2026). The gateways' NetworkPolicy on AWS allows port 53, UDP and TCP, to the cluster's DNS address alone: the tenth address of the cluster's service range (`172.20.0.10/32` on staging, read from the cluster), as [AWS documents for Auto Mode](https://docs.aws.amazon.com/eks/latest/userguide/auto-net-pol.html). With it the same gateway pod resolved `github.com` and fetched it on 443 in 98 ms |
| The metadata address in a sandbox | A NetworkPolicy does not cover it: `169.254.169.254` is answered inside the pod's own Nitro Sandbox. From a runner's and a gateway's container on staging (16 December 2026, status codes only) a token request succeeded and the listing held two categories, `placement/` and `services/`; `iam/` (the host's role credentials), `user-data` and the instance identity document each answered 404. Through the gateway a runner's request for that address gets the gateway's 403 |

AWS's documentation: [Nitro Sandboxes](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing.html),
[limitations](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-limitations.html),
[storage](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-storage.html).

## The production adapter

`HostedRunnerProvider` (`apps/platform-api/src/modules/runners/providers/hosted.ts`) implements PLT-07's
`RunnerProvider` and OPS-11's `VolumeSnapshots` on a `RunnerHost` (`providers/runner-host.ts`): volumes with snapshots,
a store of small secret files, and sandboxes that mount one volume and the files of named secrets.

It has two bindings that run workspaces: `kubernetes` for D2's four clouds ([below](#the-kubernetes-binding-ops-11-m2))
and `fly-machines` for staging on Fly.io (ADR 0015), where a sandbox is a Fly Machine with a gateway Machine of its
own and no cluster is involved. That one, what holds its runners to their gateways and what it does not give, is in
[fly.md](fly.md#runners); the rest of this page is about the clusters.

- **Names from ids only:** sandbox `nexgile-runner-<instance>` (the provider ref), volume `nexgile-ws-<workspace>`,
  secrets `nexgile-boot-<instance>` and `nexgile-tls-<instance>`, snapshot `nexgile-snap-<uuid>`. A spec whose ids,
  labels or environment hold anything else is refused before the host is called.
- **Images by digest only,** from the one repository the hosts may pull (`<repository>@sha256:<64 hex>`); a tag, a
  tag with a digest, another repository or an upper-case digest is refused.
- **Limits from PLT-07's resource class** (requests equal limits, a pids limit per sandbox, 1 GiB of scratch), never from
  the spec. The volume is created encrypted with the environment's data key, at the spec's size, at most `volumeMaxGiB`.
- **RUN-09's security on every runner,** whatever `spec.security` says (its Docker arguments mean nothing here):
  `podSecurityFromProfile` turns `profile.json` into the field set of `pod-security.yaml`, and a weaker profile or a
  hand-loosened value is refused when the provider is built.
- **TLS for the RPC port:** a certificate per runner instance for `<sandbox>.<runner domain>` from a `RunnerTlsIssuer`
  (`RunnerCaIssuer`: the environment's runner CA, [below](#the-runner-ca)). The bootstrap token and the TLS files are
  mounted read-only at `/run/nexgile-bootstrap/`, the runner gets `NEXGILE_RPC_TLS_CERT`, `_KEY`, `_CA` and
  `NEXGILE_RUNNER_CREDENTIAL_FILE` (RUN-01), and `status` reports `wss://<sandbox>.<runner domain>:9100`.
- **The token leaves the secret store** once the runner is running (`onRunning`) or stopped: its secret is deleted.
  Nothing is kept in memory, so this holds across a platform-api restart. The TLS secret goes with the runner.
- **Deadlines and errors:** every host call has a deadline (`callTimeoutMs`, default 30 s). A host error becomes
  `HostedProviderError` with the method and one of `not_found`, `conflict`, `quota`, `invalid`, `unauthorized`,
  `unavailable` or `timeout`, logged as `runner_host_error` without any secret. PLT-07's reconciler counts it and backs
  off, so a full quota ends the workspace in `failed` with `provider_error`.
- **Idempotency:** `not_found` on stop and delete and `conflict` on create (when the existing sandbox is this
  instance's) count as done. A sandbox or volume of the same name labelled for another runner or workspace is a
  conflict, never adopted. `delete`, `deleteVolume` and `deleteSnapshot` return only once the host stops listing the
  object, and fail with `timeout` when it never does.

`providers/mock-host.ts` is the in-memory host of the tests: it records every request, can fail, hang or crash on
demand, enforces quotas, and serves a health port for a running sandbox. The adapter passes PLT-07's
`provider-contract.ts` and `volume-snapshots-contract.ts` on it.

## The kubernetes binding (OPS-11 M2)

`KubernetesRunnerHost` (`providers/kubernetes-host.ts`) is the `RunnerHost` for D2's managed Kubernetes on every cloud
(EKS, GKE, AKS, OKE) and for kind on a laptop. `RUNNER_PROVIDER=kubernetes` builds `HostedRunnerProvider` with it and
`RunnerCaIssuer` in `providerFor` (`modules/runners/index.ts`); its settings are the `RUNNER_K8S_*` variables of
[platform-api.md](platform-api.md#configuration), checked at startup in `config.ts`. It talks to the Kubernetes REST
API with `fetch` and nothing else: no client library, no `kubectl`.

- **Connection:** `in-cluster` (platform-api's pod: `KUBERNETES_SERVICE_HOST` and `_PORT`, the service account's token
  and CA), or an `https` URL with a token file and a CA file. TLS is always verified against that CA, never the
  system's, and there is no switch to turn it off. The token is read again every minute and after a 401 (projected
  tokens rotate), and the request is retried once with the new one. Redirects are not followed.
- **One namespace** (`RUNNER_K8S_NAMESPACE`); the binding never reads or writes another, except the two cluster-scoped
  kinds of the retain mode below and, in staging and production, its own RuntimeClass, which it reads.

| `RunnerHost` object | Kubernetes object |
|---|---|
| Volume | A PersistentVolumeClaim of `RUNNER_K8S_STORAGE_CLASS`, `ReadWriteOncePod` (`RUNNER_K8S_VOLUME_ACCESS_MODE`), `Filesystem`, the size asked in GiB; the key id as the `nexgile.com/encryption-key-id` annotation |
| Secret files | An Opaque Secret, created or replaced (at most 900 KiB) |
| Sandbox | A Pod, plus an immutable ConfigMap of the same name holding the request (`sandbox.json`), plus its egress gateway (a pod and a ClusterIP Service `<sandbox>-egress`, below). The pods and the Service are owned by the ConfigMap, so deleting the spec collects anything left behind |
| Snapshot | A VolumeSnapshot (`snapshot.storage.k8s.io/v1`) of `RUNNER_K8S_SNAPSHOT_CLASS`, labelled with its claim; the tags (keys with colons, which labels cannot hold) as a JSON annotation; `createdAt` is the object's creation time |
| Restore | A new claim whose `dataSource` is the snapshot, at the larger of the size asked and the snapshot's `restoreSize` |
| Copy to another region | Refused as `invalid`: a cluster's snapshots stay in its region, and `config.ts` refuses `BACKUP_REGION` with this provider. Copying workspace volumes to the backup region needs the cloud's own snapshot copy (an EBS snapshot copy on AWS), which is not built yet: until then a region loss loses workspace volumes |

**Stop and start.** `stopSandbox` deletes the runner pod with the stop's grace time (`RUNNER_STOP_GRACE_SECONDS`, at
least 1 s), waits until the pod has gone, and only then deletes its gateway pod with the same grace: the gateway
carries the runner's egress until the runner has stopped, so a push the runner finishes in its grace still gets out (as
Docker stops a workspace's gateway only when the workspace goes). A runner pod that does not go (its node stopped
answering) is waited for at most the grace and 10 s (`stopMarginMs`), then the gateway is stopped anyway; the adapter
gives a stop its call deadline plus the grace. The stop keeps the claim, the spec, the gateway's Service and the
workspace's egress policy, so `getSandbox` answers `stopped`. `startSandbox` creates the policy and the Service again
when someone removed them, then whichever pod is missing from the spec, the gateway first; a pod that ended
(`Succeeded` or `Failed`, or a gateway evicted) is deleted first with a uid precondition, and one still terminating, or
a create that answers AlreadyExists, is looked at again every 250 ms for 10 s, then `conflict`. A pod of the gateway's
name that is not this sandbox's gateway (no `nexgile.com/sandbox` label of the sandbox) is a `conflict` at once and is
never changed. `createSandbox` writes the spec, then the workspace's egress policy, the gateway's Service, the gateway
pod and the runner pod; when one is refused (quota, admission, access) or is in the way (a `conflict`: a
NetworkPolicy, Service or pod of that name that is not the binding's), everything it created is removed again, newest
first, the spec last, so the adapter never reads an unfinished sandbox as a stopped one and removes the bootstrap
token's and the TLS key's secrets. After a timeout or an outage the spec stays (the objects may exist), and a start
completes the sandbox. `deleteSandbox` removes the pods, the Service and the spec. Listing merges runner pods, gateway
pods and specs by label selector (values checked as label values, so a selector cannot be widened), page by page
(`limit` 500 and `continue`).

**Phases.** No pod but a spec: `stopped`. A pod being deleted: `stopping`. `Pending` and unscheduled: `created` (with
the scheduler's reason); `Pending` on a node: `starting`, or `failed` for `ErrImagePull`, `ImagePullBackOff`,
`InvalidImageName`, `ErrImageNeverPull`, `CreateContainerConfigError`, `CreateContainerError`, `RunContainerError` and
`CrashLoopBackOff`. `Running`: `running` once the pod and the
runner container are Ready (the readiness probe is `GET /health` on the health port) and the pod has an address, which
is the health address. `Succeeded`: `stopped` with the exit code. `Failed` and `Unknown`: `failed` with the reason
(`OOMKilled`, `Evicted`, ...). A runner that is up counts as `running` only once its gateway pod is Ready too
(`starting` with `egress-gateway.Starting` until then); with its gateway gone or failed for good (an image or
config error, `CrashLoopBackOff`, an eviction) it is `failed` with `egress-gateway.<reason>`, and PLT-07 replaces
the instance.

**The pod's DNS name** is `<sandbox>.<service>.<namespace>.svc.<cluster domain>`: `hostname` is the sandbox's name and
`subdomain` the headless Service `RUNNER_K8S_SERVICE` (runner-hosts creates it with `publishNotReadyAddresses`). The
adapter's `dnsName`, the name in the runner's certificate, must be exactly that; anything else is refused.

**The pod.** Every runner pod gets RUN-09's `RunnerPodSecurity` (from `profile.json` in `RUNNER_DOCKER_SECURITY_DIR`)
as pod fields, the same set as `pod-security.yaml`, checked again before each create:

| Field | Value |
|---|---|
| Runtime | `runtimeClassName` (`RUNNER_K8S_RUNTIME_CLASS`; in staging and production `config.ts` refuses the names `runc` and `crun`, and the binding reads the class before its first create or start and refuses, as `invalid`, a class whose handler is `runc`, `crun` or `youki`, which run the pod on the node's own kernel whatever the class is called; a class found sandboxed is not read again, a missing or refused one is read again next time), `restartPolicy: Never`, the image by digest from `RUNNER_K8S_IMAGE_REPOSITORY` only, `imagePullPolicy: IfNotPresent` |
| Identity | uid and gid 10001, `runAsNonRoot`, `fsGroup` 10001 (`OnRootMismatch`), every capability dropped, `allowPrivilegeEscalation: false`, `privileged: false`, a read-only root |
| Kernel interfaces | `hostUsers: false` and `procMount: Unmasked` with `RUNNER_K8S_USER_NAMESPACES=on` (bubblewrap needs both on a shared kernel; the microVM classes refuse `hostUsers: false` and give each pod its own guest kernel); seccomp `RuntimeDefault`, or RUN-09's `Localhost` seccomp and AppArmor profiles with `RUNNER_K8S_NODE_PROFILES=localhost` |
| A guest kernel without user namespaces | Only with `RUNNER_K8S_GUEST_USER_NAMESPACES=on` (AWS's `isolated-sandbox`, whose guest kernel gives bubblewrap none; off everywhere else). The pod gets one init container, `guest-kernel`: the runner's own image, run once as root and `privileged` with a read-only root, no environment and nothing of the workspace mounted, with the fixed command `echo 10000 > /proc/sys/user/max_user_namespaces && mkdir -p /run/nexgile-guest/proc && mount -t proc proc /run/nexgile-guest/proc`. Its one mount is `guest-proc`, a 1 MiB in-memory `emptyDir` (`mountPropagation: Bidirectional`), which the runner's container mounts read-only at `/run/nexgile-guest` (`HostToContainer`): one whole `/proc` in sight is what the kernel asks for before bubblewrap may mount its own. The runner's container then sets seccomp `Unconfined` (the pod's level, and the egress gateway's pod, keep `RuntimeDefault`) and is otherwise unchanged: uid 10001, no capability, no privilege escalation, a read-only root. A privileged container on a node's own kernel would be root on the node, so in this mode the binding reads the class's handler on every environment, not only in staging and production, and writes the pod only for a handler known to keep a privileged container inside the pod's guest (`isolated-sandbox`; any other is `invalid`, before anything is written); `config.ts` refuses the setting with another `RUNNER_K8S_RUNTIME_CLASS`, with `RUNNER_K8S_USER_NAMESPACES=on` or with `RUNNER_K8S_NODE_PROFILES=localhost`. An init container that fails ends the sandbox as `failed`, reason `guest-kernel.<reason>` |
| Cluster access | `automountServiceAccountToken: false`, `enableServiceLinks: false`, no host network, PID or IPC |
| Names | No resolver: `dnsPolicy: None` with the one nameserver 127.0.0.1, where nothing answers, asked over TCP (`use-vc`), which the loopback refuses at once: every lookup of another name fails within 2 ms in Bun (c-ares and libc) and glibc, where over UDP Bun's `dns.lookup` (c-ares) waited out its timeouts, 11 to 25 s, before failing (measured in the runner stub's image, 15 December 2026). A cluster's DNS forwards the names it does not hold, so a query is a way out, and it answers for every internal name; runner-hosts' NetworkPolicy gives runner pods no DNS either. The only names a runner has are `hostAliases`: its gateway's, at the gateway Service's cluster address, and its direct hosts' (the hosts of `NEXGILE_PLATFORM_URL`, `NEXGILE_RUNNER_JWKS_URL` and `NEXGILE_RUNNER_OTLP_ENDPOINT`), at the addresses platform-api resolves for them each time it creates the pod (a create, and a wake, which so picks up a Service made again). A direct host that does not resolve from platform-api fails the create as `unavailable`, naming the variable, before anything is written. Those hosts are ClusterIP Services' names (api-service's internal listener and the collector's are), whose addresses stay while the Service does; a host given as an address needs no entry. Everything else the runner fetches goes through its gateway by name, and the gateway, which keeps the cluster's DNS, resolves it |
| Placement | `nodeSelector` and a `NoSchedule` toleration of `RUNNER_K8S_HOST_POOL` (runner-hosts' `host_pool_label`); a workspace with a graphics card has a pool of its own ([below](#nodes-with-a-graphics-card)) |
| Limits | PLT-07's resource class: requests equal to limits for CPU, memory and 1 GiB of ephemeral storage. Kubernetes has no per-pod PID field, and the container's own cgroup does not hold the pod's limit (the kubelet's `podPidsLimit` is set on the pod's cgroup, above it): it reads `max`, or under the systemd cgroup driver systemd's default for the container's unit (19277 on the kind node of 15 December, in pods whose own `pids.max` was 4096), so a runner left to its cgroup would cap its commands above what the pod can start: the binding passes the class's `pids` as `NEXGILE_PIDS_LIMIT` (a request may not set it), and the runner caps its commands with `RLIMIT_NPROC` 256 below it and its agent's subprocess 128 below it (`process-limits.ts`). `RLIMIT_NPROC` counts the user id's processes in its user namespace, so the cap holds per pod: each runner pod has a user namespace of its own (`hostUsers: false`) or a guest kernel of its own (a microVM). The kubelet's `podPidsLimit` (GCP, Azure, OCI and kind set 4096; AWS's Auto Mode sets none) or the guest's own limit bounds the whole pod. The asked limit is also the `nexgile.com/pids-limit` annotation |
| Volumes | RUN-09's tmpfs folders as memory-backed `emptyDir`s with a size limit, the claim at `/data`, and the named secrets as one read-only projected volume (mode 0440) at `/run/nexgile-bootstrap/`, each source optional so a start after the token's deletion still mounts. `NODE_EXTRA_CA_CERTS` points at the mounted CA bundle. In an installation of a company with an authority of its own (CTL-10) one file of the same secret, the public authorities with the company's and ours, stands in place of `/etc/ssl/certs/ca-certificates.crt`, mode 0444, and `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `REQUESTS_CA_BUNDLE` and `PIP_CERT` name it |

<a id="nodes-with-a-graphics-card"></a>

**Nodes with a graphics card** (MCH-10, #2335). A workspace of the size `gpu` ([resource
classes](workspaces-and-runners.md#resource-classes-and-limits)) gets one card for itself. It needs three things, and
without any of them nobody is offered the size in our cloud: the flag `cloud.gpu_size` is on for the organisation, its
plan names `gpu` among its sizes, and the cluster has nodes with cards. runner-hosts makes no such nodes: they cost
money while they stand there. To add them:

1. Make a node pool with cards, with the label and the `NoSchedule` taint `nexgile.com/host-pool=runners-gpu`, in every
   zone where workspaces have their disks: a disk stays in its zone, and a workspace that gets a card later runs where
   its disk is. A node needs 4 processors, 12 GiB of memory and one card for each workspace, and a little for itself.
2. Install the driver and the device plugin of the card's maker on it, so that its nodes report `nvidia.com/gpu`
   (GKE does both on its own node images; others have NVIDIA's GPU Operator).
3. Choose the runtime. It has to pass a card on and still keep a workspace apart from the node. gVisor does for NVIDIA's
   computing cards (`RUNNER_K8S_GPU_RUNTIME_CLASS=gvisor` on GKE Sandbox); AWS's `isolated-sandbox` and the Kata
   classes need a card passed through to the virtual machine, which the cloud has to offer. platform-api
   reads the class before it uses it: name it in the cluster role `nexgile-runner-runtime-class`, too.
4. Set `RUNNER_K8S_GPU_CARD`, and the settings beside it where they differ from their defaults
   ([platform-api.md](platform-api.md)). platform-api then has the size.
5. Keep a node ready, or raise `RUNNER_START_TIMEOUT_SECONDS`: a new node with its driver takes minutes, and a start
   ends after two.

The pod is a runner's pod like every other one, with these differences: its limits (and requests) name one
`RUNNER_K8S_GPU_RESOURCE`; it is placed on `RUNNER_K8S_GPU_POOL`, and tolerates a taint by the resource's own name, as
clouds put it on such nodes; its runtime class is `RUNNER_K8S_GPU_RUNTIME_CLASS` where one is set, checked as the
runners' is, and then without the `guest-kernel` container; and `RUNNER_K8S_GPU_LIBRARIES_IMAGE` is mounted read-only
at `/opt/graphics`. Its egress gateway stays on the runners' nodes. The runner finds the card's devices and the
libraries of its driver itself, and its commands get them
([own-machines.md](own-machines.md#graphics-cards)). No cluster with a real card was tried yet: the pod is tested as
far as an API server without such nodes can test it.

**The egress gateway.** As PLT-07's Docker provider puts each runner behind its own RUN-09 gateway, the binding gives
every sandbox one, from the same code: platform-api loads `infra/runner/security/docker-egress.ts` from
`RUNNER_DOCKER_SECURITY_DIR` at startup (`loadEgressGatewayModule`; a folder without it stops the start) and takes the
gateway's command, port and variables from it rather than copying them.

| Object | What it is |
|---|---|
| Gateway pod `<sandbox>-egress` | The runner's image in gateway mode (`bun run --no-install /app/apps/cloud-runner/src/egress-gateway.ts`, port 3128) with docker-egress.ts's `gatewayEnv`: the runner's `NEXGILE_ENV` (required: a gateway without it would run as development) and `NEXGILE_EGRESS_PRIVATE_ALLOW`, the workspace id, and the allow-list docker-egress-wiring.ts's `workspaceGatewayAllowList` makes of the runner's `NEXGILE_EGRESS_ALLOWED_DOMAINS` (the same as Docker's). In an installation of a company whose proxy is the only way out (CTL-10), `NEXGILE_EGRESS_UPSTREAM` and `NEXGILE_EGRESS_UPSTREAM_DIRECT` name it and what is reached without it. The runner's runtime class, user namespace and node pool; uid 10001, a read-only root, no capability, `RuntimeDefault` seccomp, no service account token; 1 CPU, 256 MiB, a 16 MiB memory `/tmp` (Docker's `GATEWAY_RUN_ARGS`); `restartPolicy: Always`, Ready once it accepts connections |
| ClusterIP Service `<sandbox>-egress` | Selects that gateway pod only and gives it a stable address while the sandbox exists (`publishNotReadyAddresses`), under the name `<sandbox>-egress.<namespace>.svc.<cluster domain>`, which the runner pod's host entry points at. A headless one an earlier version made is replaced at the next start (a Service's address cannot change in place) |
| The runner pod's variables | docker-egress.ts's `runnerProxyEnv` for that name: `HTTPS_PROXY`, `HTTP_PROXY` and their lower-case forms name its own gateway and no other. `NO_PROXY` holds the host names of `NEXGILE_PLATFORM_URL`, `NEXGILE_RUNNER_JWKS_URL` and `NEXGILE_RUNNER_OTLP_ENDPOINT`, which the runner reaches directly (the gateway refuses private addresses). A request that sets any of these variables itself is refused |
| NetworkPolicy `<claim>-egress` | One per workspace, owned by the workspace's claim (it goes with the volume): the gateway pods labelled with the claim (`nexgile.com/volume`) take connections on port 3128 only from runner pods labelled with the same claim. The binding sets that label on every pod itself, so no adapter label widens the policy |

runner-hosts' own gateway NetworkPolicy has no ingress rule (all ingress is denied) and keeps the gateway's egress
rules: NetworkPolicies add up, so a static "from every runner" rule would let any runner into any workspace's gateway.
A sandbox name has at most 56 characters and does not end in `-egress`, so the gateway's names stay valid and
distinct.

**Retain mode.** runner-hosts' storage class has `reclaimPolicy: Retain` and its snapshot class `deletionPolicy:
Retain`, so deleting a claim or a VolumeSnapshot object never deletes the data. With `RUNNER_K8S_RECLAIM=retain` the
binding, just before it deletes a volume or a snapshot on purpose, sets the bound PersistentVolume's reclaim policy (or
the VolumeSnapshotContent's deletion policy) to `Delete` with a JSON patch whose `test` pins the claim's (or
snapshot's) uid, so it never releases a disk that is bound to something else, and nothing is orphaned. A volume still
used by a runner pod or a sandbox spec is refused (`conflict`; a gateway pod still stopping after its sandbox has gone
does not count, as it never mounts the claim), and a snapshot still being taken is refused (`unavailable`).

**Errors.** Each API answer maps to a `RunnerHostError` code:

| Answer | Code |
|---|---|
| 404 with a `NotFound` Status | `not_found` (a 404 without one, an API the cluster does not serve such as missing snapshot CRDs, is `unavailable`) |
| 409 | `conflict` |
| 403 `exceeded quota` | `quota` |
| 403 from admission (PodSecurity, LimitRange, a webhook) | `invalid` |
| Other 401 and 403 (RBAC, and runner-hosts' admission policy, which answers `Forbidden`) | `unauthorized` |
| 400 and 422 | `invalid` |
| 410, 429, 5xx, network errors | `unavailable` |
| The caller's deadline | `timeout` |

A message carries the operation, the object's name, the HTTP status, the API's reason and its causes' fields; quoted
values in the API's message are dropped unless they look like object names, and the rest goes through
`redactSecretsInText`, so a token, a secret's content or an environment value never reaches an error or a log.

### The runner CA

`RunnerCaIssuer` (`providers/runner-ca.ts`) issues each runner instance's RPC certificate from the environment's
runner CA: `RUNNER_TLS_CA_FILE` (which platform-api's `callRunner` and gateway trust) and `RUNNER_TLS_CA_KEY_FILE`. A
leaf has a new ECDSA P-256 key, the pod's DNS name as its only SAN (and the first label as CN), `serverAuth` only,
`CA:FALSE`, `digitalSignature` only, a random 127-bit serial, and is valid from five minutes ago (clock skew) for
`certificateHours` (720 by default), never beyond the CA's expiry. It is built with a small DER writer (`der.ts`),
signed with `node:crypto`, and parsed back with `X509Certificate` and checked against the CA and the name before it
is handed out. The CA may be ECDSA P-256 or P-384 or RSA of 2048 bits or more, self-signed or an intermediate (the
leaf then carries the intermediate). Startup, and every later read of the files, refuses a key that matches no
certificate of the file, a certificate without `CA:TRUE` or without `keyCertSign`, and one that has expired or is not
valid yet. The files are read again when they change (their size, modification time or inode), so a rotated pair
takes effect without a restart: during a rotation `RUNNER_TLS_CA_FILE` holds the new and the old certificate and the
key is the new one. platform-api's clients of runners, `callRunner` and the gateway's upstream (`tls-ca-file.ts`),
read `RUNNER_TLS_CA_FILE` again on the same change, so runners whose certificates either CA signed are trusted from
the next connection on, and the old CA's runners only until its certificate leaves the file. A broken pair refuses
issuing (`invalid`) and leaves running runners alone.

A leaf never outlives the CA: when the CA expires sooner than `certificateHours` from now, the leaf ends when the CA
does, and in the CA's last hour (`MIN_LEAF_HOURS`) no leaf is issued and every create is refused. So the CA must be
rotated before it expires: platform-api exports its expiry as `runner_tls_ca_expiry_timestamp_seconds` (0 while the
files do not load), and `RunnerCaExpiring` (45 days ahead) and `RunnerCaExpiringSoon` (14 days ahead) in
`infra/observability/alerts/runners.yaml` open tickets ([runbook](../runbooks/runner-tickets.md#runner-ca-expiring)).

### Cluster access

Each runner-hosts folder (`aws`, `gcp`, `azure` and `oci`, `platform-access.tf`) grants platform-api's service account
(`platform-api` in `nexgile-platform-api`) exactly what the binding calls, and creates the headless Service:

| Scope | Resources | Verbs |
|---|---|---|
| Role in the runners' namespace | `pods`, `configmaps` | `get`, `list`, `create`, `delete` |
| | `secrets` | `create`, `update`, `delete` (never read back) |
| | `persistentvolumeclaims` | `get`, `create`, `delete` |
| | `volumesnapshots.snapshot.storage.k8s.io` | `get`, `list`, `create`, `delete` |
| | `services` (the gateways') | `get`, `create`, `delete` |
| | `networkpolicies.networking.k8s.io` (the workspaces' egress policies) | `get`, `create`, `update` |
| ClusterRole (retain mode only) | `persistentvolumes`, `volumesnapshotcontents.snapshot.storage.k8s.io` | `get`, `patch` |
| ClusterRole | `runtimeclasses.node.k8s.io`, only the runners' class (`resourceNames`) | `get` |

No `watch`, `patch` in the namespace, `exec` or `logs`. The cluster needs the snapshot CRDs and controller (EKS Auto
Mode installs them).

RBAC cannot limit the cluster-scoped `patch` to the runners' namespace, or `create` and `update` of NetworkPolicies
to the binding's shape, so a ValidatingAdmissionPolicy, `nexgile-runner-provider`
(`runner-provider-policy.yaml.tftpl`, CEL, `failurePolicy: Fail`, bound with `Deny`), narrows every request of
platform-api's service account on those kinds:

- a PersistentVolume or VolumeSnapshotContent may only be updated, only while it is bound to an object in the runners'
  namespace (`claimRef.namespace`, `volumeSnapshotRef.namespace`), and only by setting
  `persistentVolumeReclaimPolicy` (or `deletionPolicy`) to `Delete`, nothing else of it changed;
- a NetworkPolicy may only be the binding's `<claim>-egress` shape: in the runners' namespace, named after the claim
  that solely owns it, with the binding's labels and exactly the spec `egressPolicyManifest` makes (the gateway port
  included);
- runner-hosts' own policies `nexgile-runner` and `nexgile-egress-gateway` are never created, updated or deleted by
  it, and no NetworkPolicy is deleted (a workspace's goes with its claim, by the garbage collector).

A refusal answers 403 `Forbidden` (not 422, which the binding would read as an object that changed), so the binding
reports it as `unauthorized`. The policy needs Kubernetes 1.30 or later (`admissionregistration.k8s.io/v1`); the role
bindings are created after it, so there is no moment with the access and without the policy. `platform-access.tf` and
`runner-provider-policy.yaml.tftpl` are the same files in every cloud's folder, which all name the namespace, labels
and NetworkPolicies alike (`tofu-modules.test.ts` checks the copies byte for byte).

### On a local cluster (kind)

Everything a kind cluster needs to run the binding: Kubernetes 1.35 or later (user namespaces, which `baseline` admits
with `procMount: Unmasked` from 1.35), Linux 6.3 or later on
the machine (idmapped tmpfs mounts), a local registry (the binding runs images by digest only, which a `kind load`ed
image does not have), the CSI host path driver for `ReadWriteOncePod` claims and snapshots, and the objects below.
platform-api runs in the cluster for the whole flow (runner pods' names and addresses resolve only there); the binding
alone also works from the laptop with `RUNNER_K8S_API` set to kind's API URL.

1. The cluster, with the local registry wired into containerd as in kind's
   [local registry guide](https://kind.sigs.k8s.io/docs/user/local-registry/) (`localhost:5001`), and a worker that
   carries the host pool's label (no taint, so the CSI driver and platform-api run there too). kind's own network
   plugin is replaced by Calico, with which the NetworkPolicies below were checked (Calico 3.33's `calico.yaml`,
   whose default pool is `192.168.0.0/16`). Node image v1.37.0 has neither `UserNamespacesSupport` nor
   `ProcMountType` any more (both always on); older images need them as `featureGates`. On a machine with cgroup v1,
   kubelet 1.37 also needs `failCgroupV1: false`, and where containers lack `CAP_SYS_RESOURCE` containerd needs
   `restrict_oom_score_adj = true` (`[plugins."io.containerd.cri.v1.runtime"]`):

   ```yaml
   kind: Cluster
   apiVersion: kind.x-k8s.io/v1alpha4
   networking:
     disableDefaultCNI: true
     podSubnet: 192.168.0.0/16
   containerdConfigPatches:
     - |-
       [plugins."io.containerd.grpc.v1.cri".registry]
         config_path = "/etc/containerd/certs.d"
   kubeadmConfigPatches:
     - |
       kind: KubeletConfiguration
       podPidsLimit: 4096
   nodes:
     - role: control-plane
     - role: worker
       labels:
         nexgile.com/host-pool: runners
   ```

   Then `kubectl apply -f calico.yaml` (Calico 3.33.0's `manifests/calico.yaml`; its images are on quay.io).

2. Volume snapshots and a CSI driver, at the versions the contract run below used: from
   [external-snapshotter](https://github.com/kubernetes-csi/external-snapshotter) v8.7.0, its snapshot CRDs and
   controller (whose image at that tag is `snapshot-controller:v8.6.0`), then from
   [csi-driver-host-path](https://github.com/kubernetes-csi/csi-driver-host-path) v1.19.0, `deploy.sh`, which applies
   its sidecars' RBAC rules and runs `hostpathplugin:v1.18.0` with `csi-provisioner:v6.4.0`, `csi-attacher:v4.13.0`,
   `csi-resizer:v2.3.0`, `csi-snapshotter:v8.7.0`, `csi-node-driver-registrar:v2.18.0` and `livenessprobe:v2.20.0`
   (all `registry.k8s.io/sig-storage/`). Its CSIDriver has `fsGroupPolicy: File`, so a claim's files belong to the
   runner's group. On a node that cannot pull, pull each image on the machine first and stream it in
   (`docker save <image> | docker exec -i <node> ctr -n k8s.io images import -`), as for Calico's.

   ```sh
   git clone --depth 1 --branch v8.7.0 https://github.com/kubernetes-csi/external-snapshotter
   kubectl apply -k external-snapshotter/client/config/crd
   kubectl -n kube-system apply -k external-snapshotter/deploy/kubernetes/snapshot-controller
   git clone --depth 1 --branch v1.19.0 https://github.com/kubernetes-csi/csi-driver-host-path
   csi-driver-host-path/deploy/kubernetes-latest/deploy.sh
   ```

3. The objects runner-hosts creates on a cloud, for kind:

   ```yaml
   apiVersion: v1
   kind: Namespace
   metadata:
     name: nexgile-runners
     labels:
       pod-security.kubernetes.io/enforce: baseline
       pod-security.kubernetes.io/warn: restricted
       pod-security.kubernetes.io/audit: restricted
       app.kubernetes.io/part-of: nexgile-cloud
   ---
   apiVersion: admissionregistration.k8s.io/v1
   kind: ValidatingAdmissionPolicyBinding
   metadata:
     name: nexgile-runner-pod-security
     labels:
       app.kubernetes.io/part-of: nexgile-cloud
   spec:
     policyName: nexgile-runner-pod-security
     validationActions: [Deny]
   ---
   apiVersion: node.k8s.io/v1
   kind: RuntimeClass
   metadata:
     name: runc
   handler: runc
   ---
   apiVersion: storage.k8s.io/v1
   kind: StorageClass
   metadata:
     name: nexgile-runner-volumes
   provisioner: hostpath.csi.k8s.io
   reclaimPolicy: Retain
   volumeBindingMode: WaitForFirstConsumer
   allowVolumeExpansion: true
   ---
   apiVersion: snapshot.storage.k8s.io/v1
   kind: VolumeSnapshotClass
   metadata:
     name: nexgile-runner-volumes
   driver: hostpath.csi.k8s.io
   deletionPolicy: Retain
   ---
   apiVersion: v1
   kind: Service
   metadata:
     name: nexgile-runners
     namespace: nexgile-runners
   spec:
     clusterIP: None
     publishNotReadyAddresses: true
     selector:
       app.kubernetes.io/name: nexgile-runner
     ports:
       - { name: rpc, port: 9100, targetPort: rpc, protocol: TCP }
       - { name: health, port: 9101, targetPort: health, protocol: TCP }
   ---
   apiVersion: v1
   kind: Namespace
   metadata:
     name: nexgile-platform-api
   ---
   apiVersion: v1
   kind: ServiceAccount
   metadata:
     name: platform-api
     namespace: nexgile-platform-api
   ---
   apiVersion: rbac.authorization.k8s.io/v1
   kind: Role
   metadata:
     name: nexgile-runner-provider
     namespace: nexgile-runners
   rules:
     - { apiGroups: [""], resources: [pods, configmaps], verbs: [get, list, create, delete] }
     - { apiGroups: [""], resources: [secrets], verbs: [create, update, delete] }
     - { apiGroups: [""], resources: [persistentvolumeclaims], verbs: [get, create, delete] }
     - { apiGroups: [snapshot.storage.k8s.io], resources: [volumesnapshots], verbs: [get, list, create, delete] }
     - { apiGroups: [""], resources: [services], verbs: [get, create, delete] }
     - { apiGroups: [networking.k8s.io], resources: [networkpolicies], verbs: [get, create, update] }
   ---
   apiVersion: rbac.authorization.k8s.io/v1
   kind: RoleBinding
   metadata:
     name: nexgile-runner-provider
     namespace: nexgile-runners
   roleRef: { apiGroup: rbac.authorization.k8s.io, kind: Role, name: nexgile-runner-provider }
   subjects:
     - { kind: ServiceAccount, name: platform-api, namespace: nexgile-platform-api }
   ---
   apiVersion: rbac.authorization.k8s.io/v1
   kind: ClusterRole
   metadata:
     name: nexgile-runner-volume-reclaim
   rules:
     - { apiGroups: [""], resources: [persistentvolumes], verbs: [get, patch] }
     - { apiGroups: [snapshot.storage.k8s.io], resources: [volumesnapshotcontents], verbs: [get, patch] }
   ---
   apiVersion: rbac.authorization.k8s.io/v1
   kind: ClusterRoleBinding
   metadata:
     name: nexgile-runner-volume-reclaim
   roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: nexgile-runner-volume-reclaim }
   subjects:
     - { kind: ServiceAccount, name: platform-api, namespace: nexgile-platform-api }
   ```

4. A runner CA, kept out of the repository, mounted into platform-api's pod as a Secret:

   ```sh
   openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out ca-key.pem
   openssl req -x509 -new -key ca-key.pem -sha256 -days 365 -subj "/O=Nexgile/CN=Nexgile runner CA (kind)" \
     -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.pem
   ```

5. platform-api's settings (`NEXGILE_ENV=development`): `RUNNER_PROVIDER=kubernetes`,
   `RUNNER_IMAGE=localhost:5001/nexgile/cloud-runner@sha256:<digest>` (pushed to the local registry),
   `RUNNER_K8S_RUNTIME_CLASS=runc`,
   `RUNNER_K8S_PLATFORM_URL=http://platform-api.nexgile-platform-api.svc.cluster.local:<PLATFORM_INTERNAL_PORT>`,
   `RUNNER_TLS_CA_FILE` and `RUNNER_TLS_CA_KEY_FILE` (the mounted files). Everything else has a default that fits the
   objects above (in-cluster, namespace and Service `nexgile-runners`, classes `nexgile-runner-volumes`, retain, user
   namespaces on, the host pool label, region `local`). From the laptop instead: `RUNNER_K8S_API=https://127.0.0.1:<port>`
   (kind's API server), `RUNNER_K8S_API_TOKEN_FILE` holding `kubectl -n nexgile-platform-api create token platform-api`,
   and `RUNNER_K8S_API_CA_FILE` holding the kubeconfig's `certificate-authority-data`, decoded.

The objects above leave out runner-hosts' two NetworkPolicies (`nexgile-runner` and `nexgile-egress-gateway` in
`main.tf`): apply them too, with kind's pod and service ranges and `169.254.0.0/16` as the gateway's denied ranges.
They also leave out the admission policy of [Cluster access](#cluster-access); `scripts/__tests__/runner-provider-policy.test.ts`
renders it and, with `NEXGILE_K8S_TESTS=1` and `kubectl` pointing at a scratch kind cluster, applies it with the Role
and ClusterRoles above and checks each refusal and admission as platform-api's service account (its 39 cluster cases
passed on node image v1.37.0, 11 December 2026). It removes the namespaces `nexgile-runners` and
`nexgile-platform-api` at its end: apply step 3 again before the contract suites below. With `NEXGILE_ENV=development` the binding does not read its RuntimeClass, so
kind needs no ClusterRole for it. The binding of the namespace's pod-security policy is above; the policy is
`runner-pod-security.yaml.tftpl` with `${policy}` as `nexgile-runner-pod-security` and `${namespace}` as
`nexgile-runners` (below).

**Runner pods with user namespaces.** Checked on kind (node image v1.37.0, Calico 3.33.0, 10 December 2026):
Kubernetes' `restricted` Pod Security level refuses `procMount: Unmasked` at every version, also with
`hostUsers: false` (server dry runs of `restricted:v1.29` to `restricted:latest` all refuse it; `baseline` admits the
pair from `v1.35`). In a `restricted` namespace, the binding's create with `RUNNER_K8S_USER_NAMESPACES=on` fails as
`invalid` with "violates PodSecurity restricted:latest: procMount", and removes what it made (the gateway pod and
Service, the spec, the adapter's secrets; the claim and its egress policy stay). The node itself runs the pair: a pod
in a scratch `baseline` namespace got its own user namespace (`0 1173684224 65536`) and a `/proc` without masked
paths. On that cluster the egress gateway pods ran, and a pod with a runner's labels and proxy variables reached its
own gateway, the platform's internal port, the collector and DNS (taken out of the runner policy on 15 December:
see "A runner's names and processes on kind"), and nothing else (not another workspace's gateway
or runner, the outside address, `169.254.169.254` or the platform's other port); through its gateway an allowed name
answered and another name got the gateway's 403.

So the namespace's level depends on the runtime (`pod-security.tf`, the same in each cloud's folder). Without user
namespaces (`runtime.user_namespaces` false: the four clouds' microVM classes today) it enforces `restricted` and
nothing else is made. With them it enforces `baseline`, keeps `restricted` as its `warn` and `audit` levels, and the
ValidatingAdmissionPolicy `nexgile-runner-pod-security` (`runner-pod-security.yaml.tftpl`, bound with `Deny`,
`failurePolicy: Fail`, only for Pods in that namespace) refuses what `restricted` refuses beyond `baseline`:

- a volume of a type other than configMap, csi, downwardAPI, emptyDir, ephemeral, persistentVolumeClaim, projected or
  secret;
- a container without `allowPrivilegeEscalation: false`;
- `runAsNonRoot` set nowhere, or false on the pod or a container;
- `runAsUser: 0` on the pod or a container;
- no `RuntimeDefault` or `Localhost` seccomp profile on the pod or on each container (`Unconfined` is `baseline`'s);
- a container that does not drop `ALL`, or adds anything but `NET_BIND_SERVICE`;
- `procMount: Unmasked` in a pod without `hostUsers: false` (`baseline` refuses it too).

It checks containers, init containers and ephemeral containers, on create and when ephemeral containers are added.
Its messages start with `violates PodSecurity "restricted":`, so the binding reports these refusals as `invalid`, as
it does Pod Security's own.

A third level is for a microVM class whose guest kernel gives the runner no user namespace
(`runtime.guest_user_namespaces`: AWS's `isolated-sandbox` only; the module refuses it with another class and on the
other three clouds, where it was not tried). The runner pod then carries a privileged init container and a runner
without a seccomp profile ("A guest kernel without user namespaces", above), which `restricted` and `baseline` both
refuse, and Pod Security takes no exemption by runtime class on a managed control plane. So the namespace enforces
`privileged`, keeps `restricted` as its `warn` and `audit` levels, and the policy is
`runner-pod-security-guest.yaml.tftpl` instead: fifteen rules that hold every container of every pod to `restricted`
and to `baseline` under it (the seven above with `procMount` always `Default`, and: never privileged, no host
namespace, no host port, no host named in a probe or hook, AppArmor and SELinux as `baseline` has them, no Windows
HostProcess, no sysctl), with two exceptions, both only in a pod whose `runtimeClassName` is that class:

- the pod's one init container may be privileged if it is the guest kernel's, whole: its name, its command with no
  arguments or environment, the image of the pod's `runner` container from the runners' repository by digest, a
  read-only root, its one mount of an in-memory `emptyDir`, no probe, hook, port or added capability, and no
  `restartPolicy` (not a sidecar);
- in a pod with that init container, the container named `runner` may set its seccomp profile to `Unconfined`. The
  pod's own level may not, and no other container may.

The policy and its binding are made before the namespace's label changes. The test above renders this template for
each cloud too, compares its pins with what `podManifest` writes, and has the cluster cases for it. On staging's API
server (EKS, Kubernetes 1.37.1, 16 December 2026; a namespace, policy and binding of their own, server dry runs only)
its expressions type-checked without a warning, the binding's runner pod with the init container, its gateway's pod
and a runner without the init container were admitted, and each of 35 pods that broke one pin or one rule was refused
with that rule's message. `scripts/__tests__/runner-pod-security.test.ts` renders it for each cloud and, with
`NEXGILE_K8S_TESTS=1` and `kubectl` pointing at a scratch cluster, applies it in a namespace of its own and checks
`podManifest`'s runner and gateway pods are admitted (with `restricted`'s warning about `procMount`), each rule refuses
a pod `baseline` admits, and pods of other namespaces are left alone (its 24 cluster cases passed on node image
v1.37.0, 13 December 2026). Through the binding on that cluster (Calico 3.33.0, the objects of step 3,
`RUNNER_K8S_USER_NAMESPACES=on`): two workspaces each got a runner pod (its own user namespace, `/proc` unmasked),
its egress gateway and its claim; from the runner pod itself the reachability above held; a file written in `/data`
was read back after an idle stop and a wake; and the runner's RPC listener presented a certificate for its sandbox
name from the runner CA, which verifies against that CA alone and not against the system's authorities.

**Both contract suites on kind.** `providers/kubernetes-host.kind.test.ts` runs `runProviderContract` and
`runSnapshotContract` through `HostedRunnerProvider` and this binding against the cluster `kubectl` points at
(skipped unless `NEXGILE_K8S_TESTS=1`; `NEXGILE_K8S_RUNNER_IMAGE` names the runner stub by digest, imported into the
node as its header says). The binding calls the API server with a token of platform-api's service account, so the Role
and ClusterRole of step 3 are what it has, and runs with `runc`, user namespaces, `ReadWriteOncePod` claims and retain
mode. On 13 December 2026 (node image v1.37.0, Calico 3.33.0, step 2's versions, one node with 4 CPUs) both passed,
twice in a row, each run in about two and a half minutes: the provider contract 4 of 4 and the snapshot contract 6 of 6
(a 4 MiB file restored byte for byte, a snapshot keeping the files of its moment, no restore over an existing volume,
listing and deleting, the copy to another region refused as `invalid`, wrong tags refused). Nothing was left behind:
no pod, spec, claim or snapshot in the namespace, and no persistent volume or snapshot content of it. What the harness
adds is in the file's header: the gateway pods run the stub too (the stub image has no gateway; the real one ran in the
check above), a runner's health URL is reached through `kubectl port-forward` to the pod the binding reported, files
go through `kubectl exec` into the runner and through a helper pod that mounts the claim, and the runners a test
leaves are deleted after it (a small runner requests a whole CPU). The first run found that the snapshot controller
accepts a VolumeSnapshot of a claim no pod has mounted and then fails it (`SnapshotContentCreationFailed`: "the PVC …
is not yet bound to a PV"), since `WaitForFirstConsumer` leaves the claim unbound: a snapshot that restores nothing.
The binding now refuses a snapshot of a claim that is not `Bound` as `invalid`, before making anything, and the
harness mounts each new volume with its helper pod, as a runner's first start would.

**A runner's names and processes on kind (#437).** After the suites, the same file checks inside runner pods, with
stand-ins in platform-api's namespace for its internal listener (and a second Service on its public port), the
collector and a database, each behind a ClusterIP Service. On 16 December 2026, on a new cluster made from steps 1 to 3
(node image v1.37.0, Calico 3.33.0, step 2's versions, the runner NetworkPolicy without DNS), the whole file passed, 14
tests in 332 s with nothing left behind: the provider contract 4 of 4, the snapshot contract 6 of 6 (a 100 MB file
restored byte for byte) and the four checks below (an earlier run on 15 December, before the neighbour and quota
checks, passed 12 of 12 in 271 s). A runner pod's `/etc/resolv.conf` held only `nameserver 127.0.0.1` and
`options attempts:1 timeout:1 use-vc`, and its host entries were its gateway Service's address and its two direct
hosts' addresses, which platform-api looked up once each at the create and again at the wake. Those three names
resolved through `node:dns` and Bun's c-ares and libc backends; the names of the control plane, the cluster's DNS, the
database and platform-api's public Service, two short names and `example.com` each failed in under a millisecond
(`ENOTIMP` or `ECONNREFUSED`). The runner reached its gateway, platform-api's internal listener and the collector by
name (and fetched the platform's health), and not the public port, the database, the cluster's DNS over TCP or the API
server (each timed out at 3 s); a DNS query sent over UDP straight to the cluster DNS's address got no answer, where the
gateway pod got an answer to the same query and resolved the database's and the API server's names. After a stop and a
wake, the new runner pod had the same entries (its gateway's at its new gateway Service's address) and reached the
platform. For processes, two small runners (1024) read `NEXGILE_PIDS_LIMIT` 1024 and capped their commands at 768,
where their container's own `pids.max` read 19277 (systemd's default for the container's unit; the pods' own was 4096).
Under `ulimit -u 768`, as `limit-run` sets it, each started 753 processes before `EAGAIN` (the user's 14 other threads
and the probe's own took the rest), both at once and holding them for 15 s, so each pod's count is its own. A first run
of the file found that the suites' clean-up hooks had bun's 5 s for a hook and were cut short with ten volumes to
delete; they now have the suite's time limit.

**A neighbour on kind (#437).** The same block then starts two small runners and, while it asks the second one's
health URL every 200 ms, hits the first three times: a fork bomb under `ulimit -u 768`, a process that allocates and
touches memory without end, and a `kill -9` of its main process from its node (the container's process as the node
sees it, found with `crictl inspect`; inside the pod the runner is its namespace's init, which ignores a SIGKILL from
its own namespace). In that run the first runner's pod spec had the small class's `cpu: 1` and `memory: 2Gi`
(2,048 MiB) as both request and limit; the fork bomb stopped at 753 processes with `EAGAIN`; the memory hog was killed
by the pod's limit (exit 137 after 1,984 MiB, `memory.limit_in_bytes` 2147483648, one `oom_kill`) while the runner
itself stayed `running`; and after the kill the runner read `starting` (not ready) at 1.2 s and `failed` with exit code
137 at 2.2 s. Its reason read `OOMKilled`: containerd reports any OOM kill the container's cgroup had, here the hog's.
PLT-07 counts either phase as a crash and starts a new instance on the same volume. The second runner answered all 88
requests with 200, from 2 s before the fork bomb to 5 s after the first had ended, and stayed `running`.

**The namespace's quota on kind (#437).** The file's last check puts a ResourceQuota on the runners' namespace with
room for one more pod, so a create's gateway pod is admitted and its runner pod is refused. In that run the create
failed as `quota` with the API server's own words (`pods "nexgile-runner-<id>" is forbidden: exceeded quota:
nexgile-kind-quota, requested: pods=1, used: pods=11, limited: pods=11`; the snapshot suite's helper pods were still
there), which PLT-07 counts as a
provider error and ends `failed` with `provider_error` after `RUNNER_START_TIMEOUT_SECONDS`. The undo removed what the
create had made: no spec, Service, pod or secret of the sandbox was left once the gateway pod (deleted with its grace)
had gone, only the workspace's egress policy, which stays with its claim. The provider listed no runner. With the quota removed, the
same create (the same runner instance, as PLT-07 retries it) made a runner that answered its health URL, and nothing
was left in the namespace after the test. The steps for a quota in production are in
[runner-hosts.md](../runbooks/runner-hosts.md#the-providers-quota-reached).

**Still to do in M2:** the run on staging (`kubernetes.staging.test.ts`, skipped unless
`NEXGILE_STAGING_TESTS=1`; [#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580)); and
copies of workspace volumes to the backup region through the cloud's own snapshot copy (OPS-06's daily copies;
`BACKUP_REGION` is refused with this provider until then).

## Volumes and snapshots

One volume per workspace holds `/data` (RUN-04's `config`, `home` and `workspace` folders). `VolumeSnapshots`
(`modules/runners/volume-snapshots.ts`) is what OPS-06's scheduler and restore tools use:

- `snapshotVolume(volumeRef, reason, tags)`, with exactly the tags `nexgile:workspace-id`, `nexgile:org-id` and
  `nexgile:reason` (ids only; `snapshotTags` builds them);
- `restoreVolume(snapshot, { workspaceId })` always makes the target workspace's volume and refuses one that exists,
  so a restore never overwrites data (to restore in place, stop the workspace and delete its volume first);
- `listSnapshots`, `deleteSnapshot` (confirmed; an unknown id succeeds) and `copySnapshotToRegion`.

Locally, `DockerVolumeSnapshots` (`providers/docker-snapshots.ts`) keeps each snapshot as a tar file and its metadata
under `infra/.data/snapshots/<region>/` (0700 folders, 0600 files). The tar runs in a throwaway container of an image
with GNU tar (`--network none`, read-only root, only the capabilities tar needs, only the volume mounted). A restore
checks the archive's SHA-256 first and removes the new volume again if the extract fails; GNU tar refuses members that
climb out with `..`.

## Network

The `runner-hosts` module ([infra/tofu/modules/runner-hosts](../../infra/tofu/modules/runner-hosts)) states the rules
every provider implementation enforces; `network_rules` is its output:

| Direction | Rule |
|---|---|
| In | Only platform-api's identity (the gateway, PLT-08, and `callRunner`, PLT-15), on the RPC and health ports; no public address |
| Out, direct | RUN-09's egress gateway port, platform-api's internal listener (address and port only, PLT-15's runner API), and the OpenTelemetry collector's OTLP/HTTP port (OPS-04, once it exists) |
| Out, through the gateway | The workspace's allow-list (RUN-09), leaving through the NAT's fixed addresses (`egress_ips`) |
| Always denied | `169.254.0.0/16`, `fe80::/10`, on Azure `168.63.129.16` (a public address that gives a machine its settings and certificates), the metadata host names, the database's and platform-api's subnets, every runner subnet (other runners), port 25 |
| DNS | Runners have no resolver, so no name resolves in a runner, the internal zones included; the names a runner needs are host entries (Kubernetes: `dnsPolicy: None` and `hostAliases`, see "The pod"), and the runner NetworkPolicy has no DNS. Only the gateway resolves names |

Runners run in their own subnets: the network module gives each zone a runner subnet from blocks 6 and 7 of the range
(`runner_subnet_ids`, `runner_subnet_cidrs`), apart from the private subnets of the database and platform-api, and the
composition lets only those subnets reach the internal listener (`internal_allowed_subnet_ids`).

On Google Cloud a pod's address comes from a secondary range, not from its node's subnet. So each runner subnet also
holds its runners' pod range (`runner-pods`, one /20 of the shared address space `100.64.0.0/10` per zone, outside the
network's own range), and the cluster attaches the runner subnets with those ranges (`cluster`'s `runner_subnet_ids`):
a GKE node pool may use only a subnet its cluster has
([Add subnets to clusters](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/multi-subnet-cluster)). A
runner's address is then in its runner subnet's ranges, as on the other clouds.

## GCP, Azure and OCI (OPS-17)

Nexgile's own runners start on AWS; OPS-17 keeps the other three clouds' folders working with a conformance run each
([infrastructure.md](infrastructure.md#conformance-runs)). Each has AWS's platform-api access: the Role, ClusterRoles,
admission policy and headless Service of [Cluster access](#cluster-access), and the gateways' NetworkPolicy without an
ingress rule.

**GCP, `runner-hosts/gcp`** (tested on mocked providers; the hosts' 80/443 rule to any address, GCP-0035, critical,
and the gateway's NetworkPolicy, KUBE-0002, high, carry inline waivers under exception 1 of
[#416](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/416), as on AWS):

- **Runtime:** GKE Sandbox's microVM class, a Kata Containers microVM per pod under Cloud Hypervisor
  ([GKE Sandbox](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/sandbox-pods)). `runtime = { isolation =
  "microvm", runtime_class = "microvm", user_namespaces = false }`; the node pool sets `sandbox_config.type =
  "MICROVM"` (one of `GVISOR` and `MICROVM` in google 8.12.0) and nested virtualization. GKE adds the class `microvm`,
  the label and taint `sandbox.gke.io/runtime=microvm`, and gives a pod of that class the toleration. Nodes run GKE
  1.37.0-gke.4713000 or later on Container-Optimized OS; GKE Standard only.
- **Hosts:** N4, a series with nested virtualization: `host_size` becomes `n4-<highcpu|standard|highmem>-<vCPUs>` (2, 4
  or 8 GB a vCPU), so `8-vcpu-32-gb` is `n4-standard-8`. 32 pods a host at most. Boot disks and workspace volumes are
  Hyperdisk Balanced, which N4 takes, encrypted with the data key.
- **Network:** the pool is in the first runner subnet (a Google Cloud subnet spans the region's zones) and its pod range.
  Firewall rules target the hosts' own service account: in from the cluster's pods on the RPC and health ports only;
  out to the control plane, the cluster's DNS, platform-api's internal listener, the collector and the gateway; out to
  the internet on 80 and 443 only. The NetworkPolicies are AWS's, and the gateway also never reaches other runners'
  pods or the cluster's own pods and services.
- **Credentials:** the hosts' identity writes logs and metrics and reads the runner image's repository. Pods get
  credentials only through workload identity (`GKE_METADATA`), and no runner has one.
- **Not documented by Google for microVM pods, to confirm on the first run:** whether a pod's `seccompProfile` is
  accepted (the page says "Linux kernel security modules such as seccomp, AppArmor, SELinux ... aren't supported in
  sandboxed Pods"), `hostUsers`, the restricted Pod Security Standard, Hyperdisk volumes mounted into a microVM, and
  secure boot with nested virtualization. The project's organization policy must not enforce "Disable VM nested
  virtualization".

**Azure, `runner-hosts/azure`** (tested on mocked providers; the gateway's NetworkPolicy, KUBE-0002, high, carries an
inline waiver under the same exception; the security group's rule to the `Internet` tag is not flagged):

- **Runtime:** AKS Pod Sandboxing, a Kata Containers VM with its own kernel per pod
  ([Pod Sandboxing](https://learn.microsoft.com/en-us/azure/aks/use-pod-sandboxing)). `runtime = { isolation =
  "microvm", runtime_class = "kata-vm-isolation", user_namespaces = false }`; each node pool sets `workload_runtime =
  "KataVmIsolation"` and `os_sku = "AzureLinux"`, and AKS adds the class `kata-vm-isolation`. Microsoft lists no FIPS,
  Trusted Launch, Arm64 or host network for these pools.
- **Hosts:** a generation 2 size with nested virtualization and a local temporary disk: `host_size` becomes
  `Standard_D<vCPUs>ds_v5` (4 GB a vCPU) or `Standard_E<vCPUs>ds_v5` (8 GB a vCPU, up to 64 vCPUs), so `8-vcpu-32-gb`
  is `Standard_D8ds_v5`. One pool per runner subnet (`runners1`, `runners2`, ...), in that subnet's zone, each scaling
  its share of `min_hosts` to `max_hosts`; 32 pods a host at most. Workspace volumes are Azure Disks encrypted with the
  data key through the cluster's disk encryption set.
- **Network:** pods have addresses of the cluster's pod range (Azure CNI Overlay), which the subnets' security groups
  see, so the rules follow Microsoft's list for Overlay inside the cluster: every port between the runner and private
  subnets, from them to the pod range, and within the pod range. Out of the cluster: the API server on 443 and 4443 (and
  it to the kubelets on 10250), and the internet on TCP 80 and 443 only, through the zone's NAT gateway. AKS's own
  images come from its registry cache. The NetworkPolicies (Cilium) are AWS's, and the gateway also never reaches any
  pod or the cluster's services.
- **Credentials:** the cluster's kubelet identity may pull from the environment's registry (`AcrPull` on it, which
  `cluster/azure` grants: every pool shares the one kubelet identity, so the scope is the registry, not the repository,
  and `runner-hosts` grants nothing more). Runner pods get no Azure identity.
- **Not documented by Microsoft for Kata pods, to confirm on the first run:** Cilium NetworkPolicy on a Kata pod, Azure
  Disk volumes mounted into one, `seccompProfile`, `hostUsers` and the restricted Pod Security Standard, and pids
  limits inside the VM.

**OCI, `runner-hosts/oci`** (tested on mocked providers, and its Kubernetes objects on a real API server; the
gateway's NetworkPolicy, KUBE-0002, high, carries an inline waiver under the same exception, and Calico's manifest has
exception 4, its folder only):

- **Runtime:** Oracle documents no sandboxed runtime for OKE, so the Kata project's own installer,
  [kata-deploy](https://kata-containers.github.io/kata-containers/installation/) 4.4.0, puts Kata Containers on the pool's
  hosts. It is a Helm chart (the only install it publishes, so `runner-hosts/oci` adds `hashicorp/helm` 3.3.0), from
  `oci://ghcr.io/kata-containers/kata-deploy-charts`, chart manifest
  `sha256:5c186201390f72178614062166b7d72d6c6527a05d581730fdfbb6dc68d087b9`, with its images pinned by digest. It runs
  as a DaemonSet on the pool's hosts only (the chart's default, per-node Jobs, would miss a host added later), with one
  shim, the chart's default `qemu-runtime-rs`; kata-deploy supports CRI-O, which OKE runs. The module makes the
  RuntimeClass, `runtime.runtime_class` (`nexgile-runner` by default): kata-deploy's handler `kata-qemu-runtime-rs`, the
  chart's overhead for it (320Mi, 250m), and scheduling onto the pool's hosts once kata-deploy has labelled them
  `katacontainers.io/kata-runtime=true`. `runtime = { isolation = "microvm", user_namespaces = false }`.
- **Hosts:** Kata needs `/dev/kvm`, and Oracle documents nested virtualization for none of the VM shapes OKE runs, so
  the hosts are bare metal: `host_size` is `128-vcpu-1024-gb` (BM.Standard3.64), `256-vcpu-2048-gb`
  (BM.Standard.E4.128) or `384-vcpu-2304-gb` (BM.Standard.E5.192), Oracle's sizes at two vCPUs an OCPU. 110 pods a host
  at most. OKE node pools take no taints, so the kubelet registers the contract's taint, and the pids limit, through
  Oracle's cloud-init example for kubelet flags. OKE scales a pool only through its Cluster Autoscaler add-on, which is
  a cluster setting covering every pool: until `cluster/oci` has it, the pool keeps `min_hosts`.
- **Network:** VCN-native pod networking puts the pool's pods in the runner subnets. Two network security groups of the
  pool's own (hosts, pods) take Oracle's flows for that networking against `cluster/oci`'s three. Out of the network,
  through the NAT gateway (the runner subnets' only route): the hosts on 443 (OKE, the registry, Oracle's services) and
  the pods on 80 and 443. The NetworkPolicies are AWS's, and the gateway also never reaches the cluster's services.
- **Volumes:** Block Volumes with the data key (`kms-key-id`), attached by iSCSI, the only kind bare metal takes. Boot
  volumes use the data key too; Oracle turns in-transit encryption on where a bare-metal shape has it, and it cannot
  be set.
- **NetworkPolicy, through Calico** (decided on [#570](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/570#issuecomment-7568619263)).
  OKE enforces NetworkPolicy for VCN-native pods only through Calico, and Oracle documents one route: Calico's
  policy-only manifest, edited by hand, at 3.33.0, the version it tested on Kubernetes 1.37
  ([Oracle's page](https://docs.oracle.com/en-us/iaas/Content/ContEng/Tasks/contengsettingupcalico.htm)).
  [`runner-hosts/oci/calico/calico-policy-only.yaml`](../../infra/tofu/modules/runner-hosts/oci/calico/calico-policy-only.yaml)
  is that manifest with Oracle's edits for 3.33 (no init containers, which in 3.33 are `cni-plugins`, `install-cni` and
  `ebpf-bootstrap`, nor their CNI volumes and 3.33's `cni-plugins-stage`; no Typha service name or `envFrom`; Felix's
  `oci` interface prefix, no default pools, appended chains, `Return` in mangle, and the NFT backend of Oracle Linux 8)
  and its two images pinned by digest; its header lists each edit and upstream's sha256. `calico.tf` applies its 41
  documents (23 CRDs) as `kubernetes_manifest`s, without the status one CRD carries and the `readOnly: false` the API
  server drops, which OpenTofu would otherwise read as a change after every apply. The RuntimeClass waits until
  calico-node and calico-kube-controllers have rolled out, so no runner starts on OCI before its NetworkPolicies are
  enforced. trivy rates the edited manifest 2 critical (KSV-0046) and 9 high, the privileges of a node network agent:
  exception 4, waived for that folder only in `infra/tofu/.trivyignore.yaml`.
- **Calico's images** come from the environment's registry, since the system nodes have no internet egress:
  `quay.io/calico/<image>` becomes `<registry>/calico-<image>`, beside `image_repository`, by the same digest. So an
  environment that puts runner hosts on OCI lists `calico-node` and `calico-calico` in its `registry` module's
  `repositories` (no environment does yet: `conformance-oci` has no runner hosts), and a person copies
  the two images there once per Calico version, keeping their digests: `oras copy`, which the deploy's promotion uses
  ([deploy.md](deploy.md)), copies the whole multi-architecture index, which `docker pull` and `docker push` would not
  keep:

  ```bash
  oras copy quay.io/calico/node@sha256:565d8db3200e443955557f8f28ff44ab8a4a456754bc74a19c4f2f3444af9b1c <registry>/calico-node:v3.33.0
  oras copy quay.io/calico/calico@sha256:4ebc20730127bc9e8bf1db5f5a2d8b58cf37fe0e891b3c7b5471992221d213e5 <registry>/calico-calico:v3.33.0
  ```

  `<registry>` is `image_repository` without its last part (`<region key>.ocir.io/<namespace>/nexgile-<env>`); sign
  `oras` in with `oras login <region key>.ocir.io` as a user that may push there (not the pull user, which may not).
- **Pulling private images, with a pull secret** (decided on #570): the documented way, a
  `kubernetes.io/dockerconfigjson` Secret made from a user's auth token
  ([Oracle's page](https://docs.oracle.com/iaas/Content/ContEng/Tasks/contengpullingimagesfromocir.htm)), from a
  dedicated user. `image-pulls.tf` makes the group `nexgile-<env>-image-pull`, whose one right is `read repos` in the
  environment's compartment (list and pull; `runner_identity` is its OCID), and the Vault entry
  `nexgile-<env>-OKE_IMAGE_PULL_TOKEN`, with the placeholder only. A person makes the user, its token, the entry's
  value and the Secret `nexgile-image-pull` in the runners' namespace and in `kube-system`
  ([infrastructure.md](infrastructure.md#one-time-steps-by-cloud)), so the token never reaches OpenTofu's state. The
  runners' namespace's default service account names that Secret, so the API server adds it to every runner and
  gateway pod (they still mount no token), and Calico's service accounts name it in `kube-system`. platform-api's Role
  writes Secrets and creates pods in the runners' namespace, so an admission policy of its own
  (`image-pull-policy.yaml.tftpl`) refuses it any write or delete of `nexgile-image-pull` and any pod that mounts it or
  reads it into its environment; `scripts/__tests__/runner-image-pull-policy.test.ts` runs it on a real API server.
- **Not documented, to confirm on the first run:** Kata on Oracle Linux 8 (kata-deploy names no distribution), and on
  Kata pods: Calico's NetworkPolicy, Block Volumes, `seccompProfile`, `hostUsers`, the restricted Pod Security Standard and pids
  limits inside the VM.

## Checks inside a runner (OPS-17)

OPS-17's second criterion is checked from inside a runner, where the runner and the agent's processes run, by
[`apps/cloud-runner/scripts/in-runner-checks.ts`](../../apps/cloud-runner/scripts/in-runner-checks.ts). It ships in the
runner image, so it runs in any runner as the runner's own user:

```
kubectl exec -n <runners' namespace> <runner pod> -- \
  bun /app/apps/cloud-runner/scripts/in-runner-checks.ts --database <database host:port> \
  --runner <another runner's address>:9100 --runner <another runner's address>:9101 [--json <file>]
docker exec nexgile-runner-<instance> bun /app/apps/cloud-runner/scripts/in-runner-checks.ts ...   # local staging
```

| Check | Passes when |
|---|---|
| `detectSandboxBackend` is `bwrap` | the probe the runner makes at start (RUN-16) starts a real bubblewrap sandbox, so a runtime that refuses user namespaces fails here |
| Chromium starts with its sandbox | Chromium, started as the runner starts it (`ChromiumHost`, the image's wrapper, `chromiumSandbox: true`), loads a page; none of its processes has `--no-sandbox`, and every renderer runs in a PID namespace of its own (two levels in `NSpid`) under more seccomp filters than the browser process (Chromium's own on top of RUN-09's) |
| The database is blocked | no TCP connection opens to the database, directly or as a CONNECT through the egress gateway (which must refuse it), within 3 s; a name is tried at every address it resolves to |
| Other runners are blocked | the same for each other runner's RPC (9100) and health (9101) port |
| The metadata service gives no credentials | AWS (IMDSv1, an IMDSv2 token and what it reads, EKS Pod Identity, ECS), GCP (by name and by address), Azure's IMDS token and OCI's instance identity (v1 and v2) answer no credential, directly or through the gateway; no service account token or cloud identity file is mounted; neither the runner's environment nor the check's holds a cloud credential variable |

It prints one PASS or FAIL line per check, never a credential's value, and exits 1 when one fails. The weekly
conformance run lists it as waiting until a run starts runners on its cloud (runner hosts and platform-api there).

Checked against local runners (13 December 2026, `NEXGILE_DEV_RUNNERS=provider bun run cloud:dev`, Docker Engine 29,
one workspace each in Acme Dev and Globex Dev): in each runner all five pass, with the database's container address
and its published port, and the other workspace's runner (9100, 9101) and both egress gateways as `--runner`. The
same image run without RUN-09's profile on the stack's own network fails the sandbox, Chromium and database checks.

## Capacity

Hosts scale out on pending runners and scale in only hosts with no running runner, between `min_hosts` (at least two
in production) and `max_hosts`; `warm_pool` keeps empty runners started for wakes (0 until OPS-08 decides). On AWS,
Auto Mode adds a host for a pending runner pod within the pool's limit of `max_hosts` hosts and removes a host once
it is empty. It keeps no minimum of its own, so on AWS `min_hosts` holds only while the warm pool (OPS-08) keeps that
many hosts in use. M3 exposes
`nexgile.runner.hosts`, `nexgile.runner.pending` and `nexgile.runner.capacity.used_ratio` for OPS-04.

## Tests

| What | Where |
|---|---|
| The adapter on the mock host: both contract suites, the sandbox request, refusals, idempotency, deadlines, errors, wake, snapshots | `apps/platform-api/src/modules/runners/providers/hosted.test.ts` |
| RUN-09's profile and pod-security.yaml field by field, and weaker profiles refused | `providers/hosted-security.test.ts` |
| `DockerVolumeSnapshots` on a real daemon: the snapshot contract, owners and modes, links, hostile archives | `providers/docker-snapshots.test.ts` (skips without Docker or the helper image) |
| The `runner-hosts` and network contracts, the composition | `tofu test` in `infra/tofu`, `scripts/__tests__/tofu-modules.test.ts` |
| The AWS node pool, its security group, NetworkPolicies (the gateways' without an ingress rule) and storage class, the provider's Role, ClusterRoles (the RuntimeClass one limited to its class), admission policy and headless Service on mocked providers | `infra/tofu/modules/runner-hosts/aws/tests/aws.tftest.hcl` |
| The same access, policy, Service and gateway NetworkPolicy in the GCP, Azure and OCI folders (each RuntimeClass grant limited to that cloud's class), on mocked providers; `platform-access.tf` and the policy byte for byte the same in every folder | `infra/tofu/modules/runner-hosts/{gcp,azure,oci}/tests/*.tftest.hcl`, `scripts/__tests__/tofu-modules.test.ts` |
| OCI's pull path and Calico on mocked providers: the pull group's one right, the Vault entry with the placeholder only, the default service account, the pull-secret policy, Calico's 41 documents with Oracle's edits, the images from the environment's registry by digest and its service accounts' pull secret | `infra/tofu/modules/runner-hosts/oci/tests/oci.tftest.hcl` |
| OCI's pull-secret policy: rendered as tofu renders it, with image-pulls.tf's values; with `NEXGILE_K8S_TESTS=1` on a throwaway cluster, platform-api refused any write of the pull secret and any pod that mounts it or reads it into its environment, the binding's runner and gateway pods admitted with the pull secret added and no token | `scripts/__tests__/runner-image-pull-policy.test.ts` |
| The admission policy: each folder's copy rendered as tofu renders it, the gateway port the same as docker-egress.ts's; with `NEXGILE_K8S_TESTS=1` on a kind cluster, every refusal and admission of PersistentVolumes, VolumeSnapshotContents and NetworkPolicies as platform-api's service account, also with a ClusterRole that grants more | `scripts/__tests__/runner-provider-policy.test.ts` |
| The kubernetes binding on a fake API server over TLS (`providers/kubernetes-fake-api.ts`: scheduling, readiness, admission, quotas, uid preconditions, PVC protection, snapshots, garbage collection, token rotation, Services, NetworkPolicies, `resourceVersion` conflicts): both contract suites through `HostedRunnerProvider`, a full lifecycle, crashes, the error table, no secret in any error, selector escaping, pagination, retain mode, the pod manifest against `RunnerPodSecurity` and `pod-security.yaml`, the runner pod's names (`dnsPolicy: None` with `use-vc`, host entries for its gateway Service's address and its direct hosts, each host looked up once for a pod, a headless gateway Service of an earlier version replaced, a host that does not resolve refused as `unavailable` before anything is written, a deadline as `timeout`) and `NEXGILE_PIDS_LIMIT`, and the egress gateway: names, labels and owners for two workspaces, the per-workspace policy (shared by a workspace's sandboxes, collected with its claim, a stale one replaced, a foreign one left alone), the gateway pod against docker-egress.ts's `GATEWAY_RUN_ARGS`, each runner's proxy variables naming only its own gateway, stop and start order (the gateway stopped only once the runner pod has gone, or after the grace and the margin), a crashed, evicted or deleted gateway, the rollback of each refused object and of a conflict (through the adapter: no spec and no secret left), a foreign pod of the gateway's name, starts that pause rather than loop, and the RuntimeClass check (read once, `runc`, `crun` and `youki` refused before anything is written, a missing class, no access, a start) | `providers/kubernetes-host.test.ts` |
| Both contract suites through `HostedRunnerProvider` and the binding on a real cluster (kind, as platform-api's service account, the runner stub by digest, user namespaces, CSI snapshots), then inside runner pods: only the host entries resolve, every other name fails at once, the cluster's DNS does not answer, the entries come back after a wake, and commands stop at the class's `RLIMIT_NPROC`, counted for each pod alone; a fork bomb, a memory hog (killed at the pod's 2 GiB) and a `kill -9` from its node in one runner leave another answering throughout, and the killed one reads `failed` (137); a ResourceQuota that refuses the runner pod fails the create as `quota`, leaves only the workspace's egress policy, and the same create passes once it is lifted; with `NEXGILE_K8S_TESTS=1` only | `providers/kubernetes-host.kind.test.ts` |
| `RUNNER_TLS_CA_FILE` read again after a rotation by `callRunner` and the gateway's upstream: the old CA's runner, both while the file holds both, the new one only after | `modules/runners/call-runner.test.ts`, `modules/gateway/upstream.test.ts` |
| The runner CA: DER vectors, leaves read back by `X509Certificate` and checked with `openssl verify -x509_strict -purpose sslserver`, P-256, P-384, RSA, an OpenSSL-made CA, an intermediate, rotation, a leaf capped at the CA's expiry and none in its last hour, and each refusal | `providers/runner-ca.test.ts` |
| The `kubernetes` settings: defaults, each refusal, the CA pair, staging and production, the cloud default waiting for its settings | `apps/platform-api/src/config.test.ts` ("kubernetes runner settings") |
| The `fly-machines` binding on a fake Machines API (`providers/fly-fake-api.ts`, which behaves as Fly.io was measured to: a second Machine of a name refused, a start refused while a Machine is `created`, `replacing` after an update and the event list starting anew, volumes that share a name, a Machine without its rules ending with 78, the record Fly.io gives for a Machine whose host it could not ask): PLT-07's provider contract through `HostedRunnerProvider`, both firewall texts and what they refuse to be built from, the two Machines field by field, the order of a create and its undoing, the network policies read before every create and start, addresses that moved, exits, secret files, the token read again, errors without a token in them, a Machine that is `created` not asked to start as it is, and a Machine whose host Fly.io could not ask never read as gone or failed (nothing started, stopped, deleted or made on such an answer) | `providers/fly-machines-host.test.ts` |
| The `fly-machines` settings: each refusal, the cloud default waiting for its settings, and staging's own `infra/fly/staging/api/fly.toml` loaded with a file for each of its `[[files]]` | `apps/platform-api/src/config.test.ts` ("fly-machines runner settings") |
| The `fly-machines` binding on Fly.io itself, and what a runner reaches from inside its Machine: run by hand on 2026-12-17, recorded in [fly.md](fly.md#what-was-measured-17-december-2026). No test in the repository repeats it |  |
| The checks inside a runner: each check with fakes, the connection helpers against real listeners (a database stand-in, a gateway that refuses or opens CONNECT, a metadata stand-in that hands out a credential), every way Chromium's sandbox can be off, and the script shipping in the image | `apps/cloud-runner/src/__tests__/in-runner-checks.test.ts` |
