# Runner hosting

Where cloud workspaces run in staging and production: the hosts, the isolation boundary, the workspace volumes and their
snapshots, the network path in and out, and the production `RunnerProvider` (OPS-11, #437). Local development runs
runners on Docker ([workspaces-and-runners.md](workspaces-and-runners.md)); this page is about everything else.

## Status

| Milestone | What | State |
|---|---|---|
| M1 | This page, the production adapter on a mock host, `VolumeSnapshots` with its Docker implementation, the `runner-hosts` module contract | Done |
| M2 | The D2 host binding, `RUNNER_PROVIDER` for staging, the module applied to staging, the network and runtime rules, the staging integration test | In progress: the `aws` folder of `runner-hosts` is written and tested on mocked providers. The `kubernetes` host binding, and applying, wait on the staging account (Aryan, [#378](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378)) and OPS-02 M2 |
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

## What D2 named

D2 ([ADR 0002](../adr/0002-runner-hosting.md)) puts runners on each cloud's managed Kubernetes, one pod and one
volume claim per workspace, in a microVM runtime class. Nexgile's staging and production start on AWS. The `aws`
folder of `runner-hosts` (OPS-11 M2) adds the runners' node pool to the environment's EKS Auto Mode cluster (the
`cluster` module), in the runner subnets with a security group, taint and label of its own.

| Fact | Value |
|---|---|
| Provider, service and region | EKS Auto Mode, runtime class `isolated-sandbox` (Nitro Sandboxes: a Firecracker microVM per pod, installed by Auto Mode, Kubernetes 1.36 or later), `us-east-2` with backups in `us-west-2` |
| Host size and runners per host | Proposed `8-vcpu-32-gb` staging, `16-vcpu-64-gb` production; OPS-08 measures. A sandbox adds 256 MiB per pod, sandboxes total at most five times the host's vCPUs, and on x86 hosts a sandbox does not share a core's second thread, so CPU requests go in pairs |
| Volume attach time on start | to measure (the wake target is p95 30 s, create p95 60 s) |
| Volumes | one EBS volume per pod (`ReadWriteOncePod`, gp3, the data key); it cannot grow while its pod runs |
| Cold start of a sandbox | to measure (public reports: about 3 s on a warm host) |
| Snapshot copy to another region | to confirm (OPS-06 needs daily copies) |
| User namespaces inside the runtime | `hostUsers: false` is refused by the runtime; whether bubblewrap and Chromium get user namespaces inside the guest is to confirm on staging with RUN-09's break-out suite |

AWS's documentation: [Nitro Sandboxes](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing.html),
[limitations](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-limitations.html),
[storage](https://docs.aws.amazon.com/eks/latest/userguide/sandboxing-storage.html).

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
| The AWS node pool, its security group, NetworkPolicy and storage class on mocked providers | `infra/tofu/modules/runner-hosts/aws/tests/aws.tftest.hcl` |
