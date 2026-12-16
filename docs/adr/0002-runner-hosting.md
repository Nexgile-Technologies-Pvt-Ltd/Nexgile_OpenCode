# 0002. Runner hosting behind a RunnerProvider interface

- Status: Accepted
- Date: 2026-12-03
- Decision: D2
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

The cloud runs one runner per workspace: the same headless engine the desktop app embeds, in its own container or microVM with a persistent volume (plan §7.2). The runner reuses the headless server (`packages/server/src/index.ts`, `packages/server-core/src/bootstrap/headless-start.ts`). One process per workspace is needed because the engine keeps one config folder per process (`packages/shared/src/config/paths.ts:48`) and reads and writes the disk directly (plan §3.5).

Nothing in the repository is a client of a hosting system today: `bun.lock` has no `dockerode`, `@kubernetes/client-node` or `e2b` package, and `git grep -il kubernetes` on `cc05c931` finds the word only in tool icons, permission rules, a source-catalog category list, prompts, playground samples, tests and the plan (13 files). `apps/cloud-runner/src/index.ts` is a scaffold (`export {}`).

The implementing issues already assume an interface: PLT-07 proposes `RunnerProvider` in `apps/platform-api/src/modules/runners/provider.ts` (idempotent `ensureVolume`, `create`, `start`, `wake`, `stop`, `delete`, `deleteVolume`, `status`, `listManaged`), with `DockerRunnerProvider` for development and `FakeRunnerProvider` for tests, selected by `RUNNER_PROVIDER`; `NEXGILE_ENV=production` refuses `docker`. RUN-02 builds one OCI image for `linux/amd64` and `linux/arm64`; RUN-09 writes the isolation profile for Docker and for Kubernetes and recommends a microVM or gVisor runtime in production, because a container shares the host kernel.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| Own Kubernetes cluster: one pod and one volume per workspace, a sandboxed runtime (gVisor or Kata Containers) on dedicated nodes | A cluster to run, patch and scale; node pools sized for idle and busy runners; volume snapshots through the CSI driver | Full control of isolation, egress (`NetworkPolicy`) and cost; same cloud as the control plane | Operating effort; a weak runtime setting puts tenants on one kernel; bubblewrap and Chromium need user namespaces inside the runtime (not confirmed for gVisor or Kata on `cc05c931`, RUN-09) |
| A managed sandbox or microVM service with persistent volumes | Per-second fees above raw compute; an adapter for its API; data leaves our cloud account | microVM isolation and fast start without running a cluster | Vendor limits on volume size, snapshots, egress control and regions; lock-in; another subprocessor (OPS-14) |
| Local Docker | Docker on the developer's machine | The development and local-stack provider (PLT-07, OPS-01); the contract tests run against it | Not an isolation boundary for strangers' code; refused in production |

## Recommendation

Build against a `RunnerProvider` interface with a local Docker provider first (PLT-07), and pick the production provider separately. Whatever Aryan picks for production must meet all of these, which the implementing issues already test:

1. One isolated container or microVM per workspace, with a kernel boundary stronger than a plain container (RUN-09); Chromium keeps its own sandbox (RUN-06 never passes `--no-sandbox`).
2. A persistent volume per workspace that survives stop and start (RUN-08), with snapshots and copies to a second region (OPS-11 `VolumeSnapshots`, OPS-06).
3. Create in 60 s or less and wake in 30 s or less at p95 (OPS-11), with resource classes `small`, `medium` and `large` (PLT-07).
4. All egress through RUN-09's gateway; no route from runners to the database (OPS-02 step 5).
5. A region and network the control plane reaches privately (OPS-02's internal listener).

The production choice comes with the cloud provider and region for OPS-02 (staging and production base) and OPS-11 (runner hosts). Aryan answers three questions on #378: the cloud provider and region; own Kubernetes with a sandboxed runtime or a named managed service; and the accounts for `ops`, `staging` and `production`.

## Decision

Accepted with a wider scope than the recommendation: **AWS, Google Cloud, Azure and Oracle Cloud (OCI) are all supported, and settings pick the cloud** (Aryan, 2026-12-03: "We need to support GCP, AWS and Azure based on settings" and "and support OCI too"). The `RunnerProvider` interface and the Docker provider stay; production runners use one `kubernetes` provider on each cloud's managed Kubernetes, one pod and one volume per workspace, in a per-pod microVM runtime class.

| Setting | aws | gcp | azure | oci |
|---|---|---|---|---|
| `cloud` (OpenTofu) and `NEXGILE_CLOUD` (platform-api defaults) | `aws` | `gcp` | `azure` | `oci` |
| Kubernetes | EKS Auto Mode | GKE | AKS | OKE, bare-metal managed nodes |
| `RUNNER_K8S_RUNTIME_CLASS` | `isolated-sandbox` | GKE Sandbox microVM (`microvm`, confirmed by OPS-11) | `kata-vm-isolation` | `kata` (Kata Containers we install) |
| Object storage driver | `s3` | `gcs` | `azure-blob` | `s3` (S3 Compatibility API) |
| Key provider | `aws-kms` | `gcp-kms` | `azure-key-vault` | `oci-vault` |
| Default region, backup region | `us-east-2`, `us-west-2` | `us-central1`, `us-east1` | `eastus2`, `centralus` | `us-ashburn-1`, `us-phoenix-1` |

Nexgile's own staging and production start on AWS. GCP, Azure and OCI each keep a conformance environment that a workflow applies, tests (provider contract, RUN-09 break-out, OPS-12 isolation) and destroys. Each environment has its own account, project, subscription or compartment (`ops`, `staging`, `production`, `backup`, `dr`). Row-level security does not depend on `BYPASSRLS` (PLT-02 adds policies for the migrator and system roles), and the internal listener uses TLS on every cloud. OCI's virtual nodes are not used for runners: they support no `NetworkPolicy`, `seccompProfile` or Block Volume claims. On AWS the microVM is the boundary and not the pod's fields: a Nitro Sandbox's guest kernel gives the runner no user namespace, so with `runtime.guest_user_namespaces` a runner pod there carries one privileged init container and its runner container runs without the runtime's seccomp profile (found on staging, 16 December 2026; on in staging by Aryan's decision that day, off in production until OPS-11's owner has reviewed it, #437; [runner-hosting.md](../cloud/runner-hosting.md#what-d2-named)). The full record, with every setting and the list of what only Aryan can provide, is the linked comment.

## Consequences

- PLT-07, RUN-01, RUN-02, RUN-08 and RUN-09 build and test against Docker and the fake provider, with a shared contract suite (`provider-contract.ts`) that every later provider must pass.
- The production adapter (`providers/<name>.ts`) and its hosts are OPS-11; the provider-independent module contracts of OPS-02 start before the choice (its milestone M1), and its provider folders wait for it.
- Load and cost tests (OPS-08) measure the chosen provider; their numbers may move this ADR.

## Issues this unblocks

PLT-07, RUN-01, RUN-02, RUN-08, RUN-09, OPS-02, OPS-08 (and OPS-11, which builds the production provider).

## Until accepted

A `RunnerProvider` interface; local Docker provider first. Use `RUNNER_PROVIDER=docker` in development and `fake` in tests; write infrastructure as provider-independent module contracts (OPS-02 M1) and leave provider folders empty until this ADR is accepted.

## How to revisit

Look at this again after OPS-08's load and cost tests, if a provider misses the wake or create targets above, or if a security review (OPS-05, OPS-15) finds the isolation too weak. A changed provider gets a new ADR that supersedes this one; the interface stays.
