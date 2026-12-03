# Runner hosting

Where cloud workspaces run in staging and production: the hosts, the isolation boundary, the workspace volumes and their
snapshots, the network path in and out, and the production `RunnerProvider` (OPS-11, #437). Local development runs
runners on Docker ([workspaces-and-runners.md](workspaces-and-runners.md)); this page is about everything else.

## Status

| Milestone | What | State |
|---|---|---|
| M1 | This page, the production adapter on a mock host, `VolumeSnapshots` with its Docker implementation, the `runner-hosts` module contract | Done |
| M2 | The D2 host binding, `RUNNER_PROVIDER` for staging, the module applied to staging, the network and runtime rules, the staging integration test | Waits on D2 ([ADR 0002](../adr/0002-runner-hosting.md)), the staging account and OPS-02 M2 |
| M3 | Production hosts, autoscaling, the host-loss and quota tests, `docs/runbooks/runner-hosts.md` | Waits on M2 |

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

## What D2 still has to name

D2 picks one of ADR 0002's options: own Kubernetes with a sandboxed runtime, or a managed sandbox or microVM service.
The code does not depend on the choice: the adapter talks to the `RunnerHost` interface and M2 binds it. Once D2 is
answered, fill this table from the provider's documentation and from M2's measurements.

| Fact | Value |
|---|---|
| Provider, service and region | not decided (D2) |
| Host size and runners per host | Proposed `8-vcpu-32-gb` staging, `16-vcpu-64-gb` production; OPS-08 measures |
| Volume attach time on start | to measure (the wake target is p95 30 s, create p95 60 s) |
| Volumes per host, sandboxes per account | from the provider's limits |
| Cold start of a sandbox | to measure |
| Snapshot copy to another region | to confirm (OPS-06 needs daily copies) |
| User namespaces inside the runtime | to confirm (bubblewrap and Chromium need them, RUN-09) |

## The production adapter

`HostedRunnerProvider` (`apps/platform-api/src/modules/runners/providers/hosted.ts`) implements PLT-07's
`RunnerProvider` and OPS-11's `VolumeSnapshots` on a `RunnerHost` (`providers/runner-host.ts`): volumes with snapshots,
a store of small secret files, and sandboxes that mount one volume and the files of named secrets.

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
  (Proposed: a private runner CA kept with the environment's secrets, M2). The bootstrap token and the TLS files are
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

**M2, binding the host:** implement `RunnerHost` for the D2 service in `providers/<service>-host.ts` (a Kubernetes API
client with the sandboxed RuntimeClass, a projected volume for the two secrets and RUN-09's NetworkPolicy, or the
microVM service's API), add its name to `RUNNER_PROVIDERS`, build `HostedRunnerProvider` with it in `providerFor`, and
run both contract suites against staging (`<service>.staging.test.ts`, skipped unless `NEXGILE_STAGING_TESTS=1`).
platform-api's gateway and `callRunner` then trust the runner CA for `wss://`.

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
| Always denied | `169.254.0.0/16`, `fe80::/10`, the metadata host names, the database's and platform-api's subnets, every runner subnet (other runners), port 25 |
| DNS | The runners' resolver does not answer the internal zones |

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
([infrastructure.md](infrastructure.md#conformance-runs)).

**GCP, `runner-hosts/gcp`** (written and tested on mocked providers; held with `runner-hosts/aws` for the egress
exception on [#416](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/416): trivy rates the hosts'
80/443 rule to any address GCP-0035, critical, and the gateway's NetworkPolicy KUBE-0002, high, as on AWS):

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

**Azure, `runner-hosts/azure`** (written and tested on mocked providers; held with the others for the same exception:
trivy rates the gateway's NetworkPolicy KUBE-0002, high; the security group's rule to the `Internet` tag is not
flagged):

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

**OCI, `runner-hosts/oci`** (written and tested on mocked providers, without Calico; held with the others: trivy
rates the gateway's NetworkPolicy KUBE-0002, high):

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
- **Not settled, decisions for Aryan on [#570](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/570):**
  - **NetworkPolicy.** OKE enforces it for VCN-native pods only through Calico, and the folder does not install Calico
    yet, so on OCI the runners' NetworkPolicies are not enforced. Oracle documents one route: Calico's policy-only
    manifest, edited by hand, at 3.33.0, the version it tested on Kubernetes 1.37
    ([Oracle's page](https://docs.oracle.com/en-us/iaas/Content/ContEng/Tasks/contengsettingupcalico.htm)). trivy
    rates that manifest 2 critical (KSV-0046) and 14 high, the privileges of a node network agent, so it needs an
    exception. Its images have to come from the environment's registry, since the system nodes have no internet egress.
  - **Pulling private images** (the runner image and Calico's). Oracle documents only a pull secret made from a
    user's auth token. Pulling as the nodes' own principal needs a credential provider that Oracle's
    developer-relations team publishes, which the OKE documentation does not cover. `runner_identity` stays empty
    until this is decided.
- **Not documented, to confirm on the first run:** Kata on Oracle Linux 8 (kata-deploy names no distribution), and on
  Kata pods: NetworkPolicy, Block Volumes, `seccompProfile`, `hostUsers`, the restricted Pod Security Standard and pids
  limits inside the VM.

## Capacity

Hosts scale out on pending runners and scale in only hosts with no running runner, between `min_hosts` (at least two
in production) and `max_hosts`; `warm_pool` keeps empty runners started for wakes (0 until OPS-08 decides). M3 exposes
`nexgile.runner.hosts`, `nexgile.runner.pending` and `nexgile.runner.capacity.used_ratio` for OPS-04.

## Tests

| What | Where |
|---|---|
| The adapter on the mock host: both contract suites, the sandbox request, refusals, idempotency, deadlines, errors, wake, snapshots | `apps/platform-api/src/modules/runners/providers/hosted.test.ts` |
| RUN-09's profile and pod-security.yaml field by field, and weaker profiles refused | `providers/hosted-security.test.ts` |
| `DockerVolumeSnapshots` on a real daemon: the snapshot contract, owners and modes, links, hostile archives | `providers/docker-snapshots.test.ts` (skips without Docker or the helper image) |
| The `runner-hosts` and network contracts, the composition | `tofu test` in `infra/tofu`, `scripts/__tests__/tofu-modules.test.ts` |
