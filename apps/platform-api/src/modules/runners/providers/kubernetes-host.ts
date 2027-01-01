/**
 * `KubernetesRunnerHost` (OPS-11 M2): the `RunnerHost` binding for the runners' Kubernetes cluster (EKS, GKE, AKS, OKE,
 * and kind on a laptop), over the Kubernetes REST API with `fetch` and nothing else. platform-api runs in the same
 * cluster and reaches the API with its service account (`in-cluster`), or with an explicit URL, token file and CA file.
 * TLS is always verified against the cluster's CA; there is no switch to turn it off. Every object lives in one
 * namespace (runner-hosts' `namespace`), and the binding never reads or writes another one.
 *
 * What each `RunnerHost` object is:
 * - A volume is a PersistentVolumeClaim of the configured storage class (runner-hosts' `volume_storage_class`, which
 *   encrypts with the environment's key: `encryptionKeyId` is recorded on the claim as an annotation), one access mode
 *   (ReadWriteOncePod by default: two pods can never write one workspace), the size asked, the adapter's labels.
 * - Secret files are an Opaque Secret; `putSecretFiles` creates or replaces it.
 * - A sandbox is a Pod named as asked plus its spec, an immutable ConfigMap of the same name holding the request
 *   (`sandbox.json`). The pod is created with the spec and owned by it (an ownerReference, so deleting the spec
 *   collects a pod left behind). `stopSandbox` deletes the pod with the grace time and keeps the claim and the spec, so
 *   `getSandbox` answers `stopped`; `startSandbox` creates the pod again from the spec. `deleteSandbox` removes both.
 * - The pod's DNS name is `<sandbox>.<service>.<namespace>.svc.<cluster domain>`: `hostname` is the sandbox's name
 *   and `subdomain` the runners' headless Service (runner-hosts creates it with `publishNotReadyAddresses`, so the
 *   name resolves while the runner starts). The adapter's `dnsName` (its TLS certificate's name) must be exactly that.
 * - The copy of a volume for its workspace's threads (MCH-1) is a VolumeSnapshot too, under a label of its own.
 * - A snapshot is a VolumeSnapshot (snapshot.storage.k8s.io/v1) of the configured class, labelled with its claim; its
 *   tags (keys with colons, which labels cannot hold) are a JSON annotation. `createdAt` is the object's creation time
 *   (whole seconds). A restore is a new claim whose dataSource is the snapshot. A copy to another region is refused
 *   as `invalid`: a cluster's snapshots stay in its region. Copying workspace volumes to the backup region needs the
 *   cloud's own snapshot copy (such as an EBS snapshot copy), which is not built yet.
 * - Every sandbox has RUN-09's egress gateway, the runner's only way out (as PLT-07's Docker provider gives each
 *   workspace with infra/runner/security/docker-egress.ts, which index.ts loads for the gateway's command, port and
 *   variables: `EgressGatewayModule`, nothing copied):
 *   - the gateway pod `<sandbox>-egress`: the runner's image in gateway mode (`bun run --no-install
 *     /app/apps/cloud-runner/src/egress-gateway.ts`) with docker-egress.ts's `gatewayEnv` (the runner's NEXGILE_ENV and
 *     NEXGILE_EGRESS_PRIVATE_ALLOW; the allow-list `egress.allowList` makes of the runner's, docker-egress-wiring.ts's
 *     `workspaceGatewayAllowList`), on the runner's runtime class and node pool, hardened as docker-egress.ts's
 *     GATEWAY_RUN_ARGS (uid 10001, read-only root, every capability dropped, no privilege escalation, RuntimeDefault
 *     seccomp, its own user namespace where the runtime has them, a 16 MiB memory-backed /tmp, 256 MiB of memory and
 *     one CPU at most), `restartPolicy: Always`, ready once it takes connections on its port;
 *   - the ClusterIP Service `<sandbox>-egress` that selects that pod only: the gateway's stable address while the
 *     sandbox exists (`publishNotReadyAddresses`, so it takes connections as soon as the gateway does), under the name
 *     `<sandbox>-egress.<namespace>.svc.<cluster domain>`. The runner pod gets docker-egress.ts's `runnerProxyEnv` for
 *     that name: HTTPS_PROXY, HTTP_PROXY and their lower-case forms name its own gateway and no other; NO_PROXY holds
 *     the hosts of NEXGILE_PLATFORM_URL, NEXGILE_RUNNER_JWKS_URL and NEXGILE_RUNNER_OTLP_ENDPOINT (the runner's direct
 *     hosts, url-guard.ts `directHostEntries`): the runners' NetworkPolicy lets the runner reach them, and the gateway
 *     refuses their private addresses;
 *   - one NetworkPolicy per workspace, `<claim>-egress`, owned by the workspace's claim (so it goes with the volume,
 *     after every sandbox of the workspace): the gateway pods labelled with the claim take connections on the gateway
 *     port from runner pods labelled with the same claim, and from nothing else. The claim is the workspace's key: the
 *     adapter gives each workspace one claim (`nexgile-ws-<workspace id>`), and the binding sets `nexgile.com/volume`
 *     on every pod itself, so no adapter label can widen the policy. runner-hosts' own gateway policy has no ingress
 *     rule: NetworkPolicies add up, so a static "from every runner" rule would let any runner into any gateway.
 *   The gateway pod and Service are owned by the spec, like the runner pod. `createSandbox` creates the policy, the
 *   Service, the gateway and the runner in that order; `stopSandbox` deletes the runner pod, waits until it has gone
 *   (at most its grace and `stopMarginMs`), so the gateway carries its egress to the end, and then deletes the gateway
 *   (the claim, spec, Service and policy stay); `startSandbox` creates whichever pod is missing, the gateway first;
 *   `deleteSandbox` removes all four.
 *   `getSandbox` answers `running` only once the gateway is ready too, and `failed` (reason `egress-gateway.<reason>`)
 *   when the runner is up and its gateway is gone or will not run.
 * - A runner pod has no resolver (#437: a cluster's DNS forwards the names it does not hold, so a query is a way out,
 *   and it answers for every internal name): `dnsPolicy: None` with the one nameserver 127.0.0.1, where nothing
 *   answers, asked over TCP (`use-vc`), so a lookup is refused at once, and host entries (`hostAliases`) for the only names it needs: its gateway's, at
 *   the gateway Service's cluster address, and its direct hosts', at the addresses platform-api finds for them when it
 *   creates the pod (`resolveHost`; platform-api runs in the cluster, and the direct hosts are ClusterIP Services'
 *   names, whose addresses stay while the Service does). runner-hosts' NetworkPolicy gives runner pods no DNS either.
 *   Every other name, internal or not, fails to resolve in the runner; what it fetches goes through its gateway by
 *   name, and the gateway, which keeps the cluster's DNS, resolves it.
 * - Storage and snapshot classes that retain (runner-hosts' classes do: deleting a claim or snapshot object never
 *   deletes the data) are handled in `reclaim: 'retain'` mode: before it deletes a claim or snapshot on purpose, the
 *   binding switches the bound PersistentVolume's reclaim policy (or the VolumeSnapshotContent's deletion policy) to
 *   Delete, after checking it is bound to exactly that object (a JSON patch whose `test` pins the uid), so the data
 *   goes with it and nothing is orphaned. That needs `get` and `patch` on those two cluster-scoped kinds, which
 *   runner-hosts' admission policy narrows to exactly that switch on objects bound in the runners' namespace.
 * - In staging and production (`sandboxedRuntimeOnly`), the sandbox's RuntimeClass must give each pod a sandbox of its
 *   own (a microVM's guest kernel, gVisor): before its first create or start the binding reads the class (runner-hosts
 *   grants `get` on that one class) and refuses, as `invalid`, a class whose handler is runc, crun or youki, which run
 *   the pod on the node's own kernel whatever the class is called. A class found sandboxed is not read again; a missing
 *   or refused one is, on the next create (it may be fixed meanwhile).
 *
 * Every pod gets RUN-09's settings (`RunnerPodSecurity`) as fields of the pod (`podManifest`): its own user namespace
 * (`hostUsers: false`, `procMount: Unmasked`) where the runtime offers it (`userNamespaces`; the microVM classes of the
 * four clouds do not, and give each pod its own guest kernel instead), the localhost seccomp and AppArmor profiles
 * where the nodes have them (`nodeProfiles: 'localhost'`, else RuntimeDefault seccomp), non-root, every capability
 * dropped, no privilege escalation, a read-only root, no service account token, no service links; requests equal to
 * limits for CPU, memory and ephemeral storage; memory-backed emptyDirs for RUN-09's tmpfs folders; the claim at
 * /data; the named secrets as one read-only projected volume with optional sources; `restartPolicy: Never`; the image
 * by digest only. Kubernetes has no per-pod PID limit field, and the container's own cgroup reads `max`, or systemd's
 * default for its unit under the systemd cgroup driver (19277 on kind), not the pod's limit (the kubelet's
 * `podPidsLimit`, on the pod's cgroup above it): the binding gives the runner the asked limit as NEXGILE_PIDS_LIMIT, and the
 * runner caps its commands with RLIMIT_NPROC 256 below it (cloud-runner's process-limits.ts). RLIMIT_NPROC counts the
 * user id's processes in its user namespace, so it holds per pod: each runner pod has a user namespace of its own
 * (`hostUsers: false`) or a guest kernel of its own (a microVM). The kubelet's `podPidsLimit` (or the guest's) is the
 * ceiling over the whole pod; the asked limit is also recorded as an annotation.
 *
 * Errors: 404 NotFound → not_found (a 404 without a Status, an API the cluster does not serve, is unavailable), 409 →
 * conflict, 403 exceeded quota → quota, 403 from an admission check (PodSecurity, LimitRange, a webhook) → invalid,
 * other 401/403 → unauthorized, 400/422 → invalid, 410/429/5xx and network errors → unavailable, the caller's deadline
 * → timeout. Messages carry the operation, the object's name, the HTTP status and the API's reason; quoted values in
 * the API's message are dropped unless they look like object names, so a token, a secret's content or an environment
 * value never reaches an error. The token file is read again every minute and after a 401 (projected service account
 * tokens rotate), and the request is retried once with the new token.
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isIP } from 'node:net'
import { join } from 'node:path'
import type { GraphicsCardKind } from '@nexgile/platform-client/schemas/own-machines'
import { GRAPHICS_LIBRARIES_FOLDER } from '@nexgile/shared/sandbox/graphics'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { checkPodSecurity, type RunnerPodSecurity } from './hosted-security.ts'
import { RunnerHostError, type HostCall, type HostCopy, type HostSandbox, type HostSandboxRequest, type HostSecretFiles, type HostSnapshot, type HostVolume, type RunnerHost, type RunnerHostErrorCode } from './runner-host.ts'

export const SERVICE_ACCOUNT_DIR = '/var/run/secrets/kubernetes.io/serviceaccount'
/** The label RUN-09's NetworkPolicy and the headless Service select runner pods by. */
export const RUNNER_APP_LABEL = Object.freeze({ key: 'app.kubernetes.io/name', value: 'nexgile-runner' })
export const BINDING_LABELS = Object.freeze({
  partOf: 'app.kubernetes.io/part-of',
  managedBy: 'app.kubernetes.io/managed-by',
  /** On a sandbox's spec ConfigMap. */
  spec: 'nexgile.com/sandbox-spec',
  /** The claim a pod, spec, snapshot or egress object belongs to: a workspace's key. */
  volume: 'nexgile.com/volume',
  /** The sandbox a gateway pod or Service belongs to. */
  sandbox: 'nexgile.com/sandbox',
  /** On a VolumeSnapshot that threads' volumes are made from (MCH-1); a backup has none. */
  copy: 'nexgile.com/volume-copy',
})
/** The label runner-hosts' gateway NetworkPolicy (egress) and the binding's per-workspace policies (ingress) select gateway pods by. */
export const GATEWAY_APP_LABEL = Object.freeze({ key: 'app.kubernetes.io/name', value: 'nexgile-egress-gateway' })
/** A sandbox's gateway pod and Service are `<sandbox>-egress`; a workspace's NetworkPolicy is `<claim>-egress`. */
export const EGRESS_SUFFIX = '-egress'
export const ANNOTATIONS = Object.freeze({
  encryptionKeyId: 'nexgile.com/encryption-key-id',
  snapshotTags: 'nexgile.com/snapshot-tags',
  pidsLimit: 'nexgile.com/pids-limit',
})
const PART_OF = 'nexgile-cloud'
const MANAGED_BY = 'nexgile-platform-api'
/** Label prefixes the binding owns: refused in the adapter's labels and left out of the labels it reports. */
const BINDING_PREFIXES = ['app.kubernetes.io/', 'nexgile.com/']
const SPEC_KEY = 'sandbox.json'
const SPEC_VERSION = 1
const SNAPSHOT_API = '/apis/snapshot.storage.k8s.io/v1'
const NETWORK_API = '/apis/networking.k8s.io/v1'
const NODE_API = '/apis/node.k8s.io/v1'
/** RuntimeClass handlers that run a pod's containers on the node's own kernel (namespaces and cgroups, no sandbox). */
export const HOST_KERNEL_HANDLERS: readonly string[] = Object.freeze(['runc', 'crun', 'youki'])
/**
 * The guest kernel's init container (`guestUserNamespaces`, #437). In AWS's Nitro Sandbox each pod has a guest kernel
 * of its own, the runtime refuses `hostUsers: false`, and that kernel gives an unprivileged process no user namespace
 * (`user.max_user_namespaces` is 0) and no /proc of its own (the container's is masked, and Kubernetes takes
 * `procMount: Unmasked` only with `hostUsers: false`). So bubblewrap cannot start, the runner stays not ready and
 * refuses every connection (first run on staging, 16 December 2026). AWS's documented way to set a sandbox's kernel is
 * a privileged init container, whose privileges hold inside that pod's own sandbox and not on the node. This one, the
 * runner's image run once as root before the runner starts, raises the limit and mounts a procfs in a small volume it
 * shares with the runner's container: one whole /proc in sight is what the kernel asks for before bubblewrap may
 * mount its own. The runner's container itself stays as RUN-09 makes it (uid 10001, no capability, no privilege
 * escalation, a read-only root), except for its seccomp profile (`podManifest`).
 *
 * A privileged container on a node's own kernel is root on the node, so the binding writes this only for a runtime
 * class whose handler is one of `GUEST_KERNEL_HANDLERS`, read from the cluster each time (`checkRuntimeClass`), and
 * runner-hosts' admission policy (runner-pod-security-guest.yaml.tftpl) admits a privileged container in the
 * runners' namespace only as this one: this name, this command, the runner's own image, this one mount, in that
 * runtime class.
 */
export const GUEST_KERNEL_CONTAINER = 'guest-kernel'
export const GUEST_PROC_VOLUME = 'guest-proc'
export const GUEST_PROC_MOUNT = '/run/nexgile-guest'
/** `user.max_user_namespaces` in the pod's guest kernel: bubblewrap takes one per command, Chromium a few per page. */
export const GUEST_USER_NAMESPACES_MAX = 10_000
export const GUEST_KERNEL_COMMAND: readonly string[] = Object.freeze([
  'sh',
  '-c',
  `echo ${GUEST_USER_NAMESPACES_MAX} > /proc/sys/user/max_user_namespaces && mkdir -p ${GUEST_PROC_MOUNT}/proc && mount -t proc proc ${GUEST_PROC_MOUNT}/proc`,
])
const GUEST_KERNEL_RESOURCES = Object.freeze({ cpu: '100m', memory: '128Mi', 'ephemeral-storage': '64Mi' })
/**
 * RuntimeClass handlers that give each pod a guest kernel of its own and keep a privileged container inside it:
 * AWS's `isolated-sandbox` (documented by AWS, and what the trial on staging ran in). No other handler is taken on
 * its name.
 */
export const GUEST_KERNEL_HANDLERS: readonly string[] = Object.freeze(['isolated-sandbox'])
const CONTAINER = 'runner'
const GATEWAY_CONTAINER = 'gateway'
/**
 * The gateway's own limits: docker-egress.ts's GATEWAY_RUN_ARGS (`--memory 256m`, `--cpus 1`, `--tmpfs /tmp size=16m`;
 * the tests compare them). It asks for a tenth of a CPU and may use one; memory is reserved as limited.
 */
export const GATEWAY_LIMITS = Object.freeze({ cpuRequest: '100m', cpuLimit: '1', memory: '256Mi', ephemeralStorage: '256Mi', tmp: '16Mi' })
/**
 * The runner's PID limit (its class's `pids`), which the container's cgroup does not show on Kubernetes: cloud-runner's
 * process-limits.ts `PIDS_LIMIT_ENV`, which caps commands 256 below it.
 */
export const PIDS_LIMIT_ENV = 'NEXGILE_PIDS_LIMIT'
/** Variables the binding sets on a runner pod; a request may not. */
const BINDING_ENV = ['NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', PIDS_LIMIT_ENV]
/**
 * A runner pod's resolver: none. 127.0.0.1 is the pod's own loopback, where nothing serves DNS, and `use-vc` asks over
 * TCP, which the loopback refuses at once (ECONNREFUSED within 2 ms in Bun's c-ares and libc lookups and in glibc's):
 * over UDP, c-ares, Bun's `dns.lookup`, waits out its timeouts first (11 to 25 s measured), and every URL check of the
 * runner would wait with it. One try, one second at most. Its names are host entries (`runnerHostAliases`).
 */
export const RUNNER_DNS_CONFIG = Object.freeze({
  nameservers: Object.freeze(['127.0.0.1']),
  options: Object.freeze([Object.freeze({ name: 'attempts', value: '1' }), Object.freeze({ name: 'timeout', value: '1' }), Object.freeze({ name: 'use-vc' })]),
})
/** How long platform-api waits for a direct host's addresses. */
const RESOLVE_TIMEOUT_MS = 5_000
/** The most addresses a direct host's entry takes. */
const MAX_HOST_ADDRESSES = 8
const ENVIRONMENTS = ['development', 'test', 'staging', 'production']
/** Waiting reasons of a pod that will not start without a change (or not soon): reported as failed. */
const FAILED_WAITING = new Set(['ImagePullBackOff', 'ErrImagePull', 'InvalidImageName', 'ErrImageNeverPull', 'CreateContainerConfigError', 'CreateContainerError', 'RunContainerError', 'CrashLoopBackOff'])

export type KubernetesApiAccess = { inCluster: true } | { inCluster?: false; url: string; tokenFile: string; caFile: string }

/**
 * What the binding uses of RUN-09's infra/runner/security/docker-egress.ts. platform-api does not import `infra/` at
 * build time: index.ts loads the file from RUNNER_DOCKER_SECURITY_DIR (`loadEgressGatewayModule`), as the Docker
 * provider's wiring does, and the tests pass the same file.
 */
export interface EgressGatewayModule {
  GATEWAY_PORT: number
  /** AGT-8: the gateway's `browse` listener port (3129 when an older copy does not export it). */
  BROWSE_PORT?: number
  GATEWAY_COMMAND: readonly string[]
  GATEWAY_WORKDIR: string
  gatewayEnv(opts: { workspaceId: string; env: Record<string, string | undefined>; extraAllowed?: readonly string[] }): Array<[string, string]>
  runnerProxyEnv(host: string, direct?: readonly string[]): Record<string, string>
}

export interface KubernetesEgress {
  module: EgressGatewayModule
  /** The gateway's allow-list from the runner's NEXGILE_EGRESS_ALLOWED_DOMAINS (index.ts: `workspaceGatewayAllowList`); default the runner's own. */
  allowList?: (runnerList: string | undefined) => string
}

export const EGRESS_MODULE_FILE = 'docker-egress.ts'

/**
 * RUN-09's docker-egress.ts from `securityDir`, loaded at platform-api's start (Bun requires an ES module without
 * top-level await synchronously). A missing file or export stops the start: a runner without its gateway has no way out.
 */
export function loadEgressGatewayModule(securityDir: string, load: (file: string) => unknown = createRequire(import.meta.url)): EgressGatewayModule {
  const file = join(securityDir, EGRESS_MODULE_FILE)
  if (!existsSync(file)) throw new Error(`kubernetes: RUNNER_DOCKER_SECURITY_DIR has no ${EGRESS_MODULE_FILE} (${file}): point it at RUN-09's infra/runner/security folder, which the platform-api image carries`)
  let loaded: Record<string, unknown> | null
  try {
    loaded = load(file) as Record<string, unknown> | null
  } catch (err) {
    throw new Error(`kubernetes: could not load RUN-09's egress gateway from ${file}: ${err instanceof Error ? err.message : String(err)}`)
  }
  const missing = [
    ...(['gatewayEnv', 'runnerProxyEnv'] as const).filter((n) => typeof loaded?.[n] !== 'function'),
    ...(Number.isInteger(loaded?.GATEWAY_PORT) ? [] : ['GATEWAY_PORT']),
    ...(Array.isArray(loaded?.GATEWAY_COMMAND) && (loaded.GATEWAY_COMMAND as unknown[]).every((a) => typeof a === 'string') ? [] : ['GATEWAY_COMMAND']),
    ...(typeof loaded?.GATEWAY_WORKDIR === 'string' ? [] : ['GATEWAY_WORKDIR']),
  ]
  if (missing.length > 0) throw new Error(`kubernetes: ${file} does not export ${missing.join(', ')}: it is not RUN-09's ${EGRESS_MODULE_FILE}, or an older copy of it`)
  return loaded as unknown as EgressGatewayModule
}

export interface KubernetesRunnerHostOptions {
  api: KubernetesApiAccess
  /** The runners' namespace (runner-hosts' `namespace`). */
  namespace: string
  /** The region volumes and snapshots are in (the cluster's). */
  region: string
  /** runner-hosts' `volume_storage_class`. */
  storageClass: string
  /** The VolumeSnapshotClass of workspace snapshots. */
  snapshotClass: string
  /** The runners' headless Service: each pod's `subdomain`. */
  service: string
  /** Default cluster.local. */
  clusterDomain?: string
  /** Default ReadWriteOncePod. */
  volumeAccessMode?: 'ReadWriteOncePod' | 'ReadWriteOnce'
  /** `hostUsers: false` and `procMount: Unmasked` (runtimes with pod user namespaces); off for the clouds' microVMs. */
  userNamespaces: boolean
  /** `localhost`: RUN-09's seccomp and AppArmor profiles are installed on the nodes; `runtime-default` otherwise. */
  nodeProfiles: 'localhost' | 'runtime-default'
  /**
   * Every runner pod gets the guest kernel's init container (`GUEST_KERNEL_CONTAINER`): for a runtime class whose
   * handler is one of `GUEST_KERNEL_HANDLERS`, where bubblewrap gets no user namespace otherwise. Never with
   * `userNamespaces` or `nodeProfiles: 'localhost'`. The class's handler is then read on every environment, not only
   * with `sandboxedRuntimeOnly`.
   */
  guestUserNamespaces?: boolean
  /** The runner node pool's label and NoSchedule taint (runner-hosts' `host_pool_label`), or null for any node. */
  hostPool: { key: string; value: string } | null
  /** MCH-10: the nodes with graphics cards, for sandboxes with `hasCard`; null: there are none. */
  graphics?: KubernetesGraphics | null
  /** `retain`: the classes retain, and the binding switches a claim's volume or a snapshot's content to Delete first. */
  reclaim: 'retain' | 'delete'
  /** RUN-09's egress gateway of every sandbox. */
  egress: KubernetesEgress
  /**
   * Every address of a runner's direct host (the host of its platform, JWKS or collector URL), for the runner pod's
   * host entries: runner pods have no resolver. Default: `dns.lookup` with `all: true`, from platform-api, which runs
   * in the cluster, where those hosts are ClusterIP Services' names. The kind tests, which run the binding outside
   * the cluster, read the Services' addresses instead.
   */
  resolveHost?: (host: string, signal: AbortSignal) => Promise<string[]>
  /** A pod's terminationGracePeriodSeconds (deleteSandbox's grace; stopSandbox passes its own). Default 30. */
  terminationGraceSeconds?: number
  /** How often the token and CA files are read again. Default 60 s. */
  credentialRefreshMs?: number
  /** How long startSandbox waits for a stopping or ended pod to go before it creates the new one. Default 10 s. */
  restartWaitMs?: number
  /**
   * How long stopSandbox waits, past the stop's grace, for the runner pod to go before it stops the egress gateway
   * anyway (a pod on a node that stopped answering stays terminating). Default 10 s; below the adapter's call timeout,
   * which it adds to the grace for a stop.
   */
  stopMarginMs?: number
  /**
   * Staging and production: refuse (`invalid`) a sandbox whose RuntimeClass's handler runs it on the node's kernel
   * (`HOST_KERNEL_HANDLERS`), whatever the class is called. Needs `get` on that RuntimeClass (runner-hosts grants it).
   */
  sandboxedRuntimeOnly?: boolean
  /** In-cluster only (tests): the service account folder and the environment. */
  serviceAccountDir?: string
  env?: Record<string, string | undefined>
}

// ── Validation ──────────────────────────────────────────────────────────────────────────────────────────────────

const DNS_LABEL = /^(?=.{1,63}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const DNS_SUBDOMAIN = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/
const LABEL_NAME = /^(?=.{1,63}$)[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/
const IMAGE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(\/[a-z0-9]+([._-][a-z0-9]+)*)+@sha256:[0-9a-f]{64}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const SECRET_KEY = /^[-._a-zA-Z0-9]{1,253}$/
const REASON = /^[A-Za-z0-9._-]{1,64}$/
const ABSOLUTE_PATH = /^\/[A-Za-z0-9._/-]{1,255}$/

function invalid(message: string): never {
  throw new RunnerHostError('invalid', `kubernetes: ${message}`)
}

/** True when `name` can name a namespaced object of this binding (a DNS label: lower case, 63 characters). */
export function isObjectName(name: unknown): name is string {
  return typeof name === 'string' && DNS_LABEL.test(name)
}

function checkName(kind: string, name: unknown): string {
  if (!isObjectName(name)) invalid(`a ${kind} name must be a DNS label (lower-case letters, digits and '-', at most 63 characters)`)
  return name
}

function isLabelKey(key: string): boolean {
  const slash = key.indexOf('/')
  if (slash === -1) return LABEL_NAME.test(key)
  return DNS_SUBDOMAIN.test(key.slice(0, slash)) && LABEL_NAME.test(key.slice(slash + 1))
}

/** The adapter's labels, checked as Kubernetes label keys and values, outside the prefixes the binding owns. */
export function checkLabels(labels: Record<string, string>): Record<string, string> {
  if (labels === null || typeof labels !== 'object') invalid('labels must be an object')
  const entries = Object.entries(labels)
  if (entries.length > 32) invalid('at most 32 labels')
  for (const [key, value] of entries) {
    if (!isLabelKey(key)) invalid('a label key is not a Kubernetes label key')
    if (BINDING_PREFIXES.some((p) => key.startsWith(p)) || /(^|\.)(kubernetes\.io|k8s\.io)\//.test(key)) invalid(`label keys under ${BINDING_PREFIXES.join(', ')} and Kubernetes' prefixes are the binding's`)
    if (typeof value !== 'string' || (value !== '' && !LABEL_NAME.test(value))) invalid('a label value is not a Kubernetes label value')
  }
  return { ...labels }
}

/** A label selector matching every pair of `labels` (checked first, so no value can widen it). */
export function labelSelector(labels: Record<string, string>): string {
  return Object.entries(checkLabels(labels))
    .map(([k, v]) => `${k}=${v}`)
    .join(',')
}

function adapterLabels(labels: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(labels ?? {})) if (!BINDING_PREFIXES.some((p) => k.startsWith(p))) out[k] = v
  return out
}

/** Bytes of a Kubernetes quantity (`10Gi`, `500M`, `1.5`, `100m`, `1e3`). */
export function parseQuantity(q: string): number {
  const m = /^([+-]?[0-9.]+)(Ki|Mi|Gi|Ti|Pi|Ei|n|u|m|k|M|G|T|P|E|[eE][+-]?[0-9]+)?$/.exec(String(q).trim())
  if (!m) throw new Error('not a quantity')
  const n = Number(m[1])
  const suffix = m[2] ?? ''
  const binary: Record<string, number> = { Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50, Ei: 2 ** 60 }
  const decimal: Record<string, number> = { n: 1e-9, u: 1e-6, m: 1e-3, '': 1, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18 }
  const factor = binary[suffix] ?? decimal[suffix] ?? (/^[eE]/.test(suffix) ? 10 ** Number(suffix.slice(1)) : Number.NaN)
  const out = n * factor
  if (!Number.isFinite(out)) throw new Error('not a quantity')
  return out
}

const gibOf = (q: string | undefined): number => {
  try {
    return q ? Math.ceil(parseQuantity(q) / 2 ** 30) : 0
  } catch {
    return 0
  }
}

function cpuQuantity(cpus: number): string {
  return Number.isInteger(cpus) ? String(cpus) : `${Math.round(cpus * 1000)}m`
}

function sizeQuantity(bytes: number): string {
  for (const [suffix, factor] of [['Gi', 2 ** 30], ['Mi', 2 ** 20], ['Ki', 2 ** 10]] as const) if (bytes % factor === 0) return `${bytes / factor}${suffix}`
  return String(bytes)
}

/** The volume name of a tmpfs path (`/tmp` → `tmp`, `/run/nexgile` → `run-nexgile`). */
function tmpfsVolumeName(path: string): string {
  return path.replace(/^\/+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'scratch'
}

// ── The pod ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * MCH-10: a node pool whose nodes have graphics cards. A pod gets one for itself by the name under which the device plugin of the card's maker counts them; the
 * plugin puts its devices and the libraries of its driver into the container (the runner finds them: cloud-runner's graphics.ts).
 */
export interface KubernetesGraphics {
  card: GraphicsCardKind
  /** `nvidia.com/gpu`, or the name of a part of a card. */
  resource: string
  /** The pool's label and NoSchedule taint, or null for any node. */
  pool: { key: string; value: string } | null
  /** Null: the runners' own. A runtime that passes no card on needs another beside it. */
  runtimeClass: string | null
  /** More libraries than the driver's, such as those of CUDA, from an image; read-only in each pod. The cluster has volumes of the kind `image` (Kubernetes 1.35, containerd 2.1). */
  libraries: { image: string; folder: string | null } | null
}

export interface PodSettings {
  namespace: string
  service: string
  clusterDomain: string
  userNamespaces: boolean
  nodeProfiles: 'localhost' | 'runtime-default'
  /** The guest kernel's init container and what goes with it (`GUEST_KERNEL_CONTAINER`). */
  guestUserNamespaces?: boolean
  hostPool: { key: string; value: string } | null
  graphics?: KubernetesGraphics | null
  terminationGraceSeconds: number
}

const LIBRARIES_VOLUME = 'graphics-libraries'
const TRUSTED_VOLUME = 'authorities'

/** On which nodes a pod runs: a pool is for its own pods alone. */
function nodesOf(pool: { key: string; value: string } | null, resource?: string): Record<string, unknown> {
  const tolerations = [
    ...(pool ? [{ key: pool.key, operator: 'Equal', value: pool.value, effect: 'NoSchedule' }] : []),
    // clouds taint nodes with cards by the name of the resource
    ...(resource ? [{ key: resource, operator: 'Exists', effect: 'NoSchedule' }] : []),
  ]
  return { ...(pool && { nodeSelector: { [pool.key]: pool.value } }), ...(tolerations.length > 0 && { tolerations }) }
}

/** The cluster DNS name of a sandbox pod (its hostname under the headless Service). */
export function sandboxDnsName(name: string, s: Pick<PodSettings, 'namespace' | 'service' | 'clusterDomain'>): string {
  return `${name}.${s.service}.${s.namespace}.svc.${s.clusterDomain}`
}

/** Checks every field of a sandbox request; throws `invalid` naming the field (never a value). */
export function checkSandboxRequest(r: HostSandboxRequest, s: PodSettings): void {
  checkName('sandbox', r.name)
  if (r.name.length > 63 - EGRESS_SUFFIX.length || !/^[a-z]/.test(r.name) || r.name.endsWith(EGRESS_SUFFIX)) {
    invalid(`a sandbox name starts with a letter, has at most ${63 - EGRESS_SUFFIX.length} characters and does not end in ${EGRESS_SUFFIX} (its gateway is <name>${EGRESS_SUFFIX})`)
  }
  if (typeof r.image !== 'string' || !IMAGE.test(r.image)) invalid('the image must be <repository>@sha256:<64 hex>, by digest only')
  if (typeof r.runtimeClass !== 'string' || !DNS_SUBDOMAIN.test(r.runtimeClass)) invalid('runtimeClass must be a RuntimeClass name')
  if (r.hasCard && !s.graphics) invalid('this cluster has no nodes with graphics cards (RUNNER_K8S_GPU_CARD)')
  const { cpus, memoryMiB, pids, ephemeralGiB } = r.resources ?? ({} as HostSandboxRequest['resources'])
  if (typeof cpus !== 'number' || !(cpus > 0) || cpus > 64 || Math.round(cpus * 1000) !== cpus * 1000) invalid('cpus must be from 0.001 to 64')
  if (!Number.isInteger(memoryMiB) || memoryMiB < 64 || memoryMiB > 1024 * 1024) invalid('memoryMiB must be a whole number from 64')
  if (!Number.isInteger(pids) || pids < 16 || pids > 4_194_304) invalid('pids must be a whole number from 16')
  if (!Number.isInteger(ephemeralGiB) || ephemeralGiB < 1 || ephemeralGiB > 1024) invalid('ephemeralGiB must be a whole number from 1')
  if (r.env === null || typeof r.env !== 'object') invalid('env must be an object')
  for (const [key, value] of Object.entries(r.env)) {
    if (!ENV_NAME.test(key)) invalid('an environment variable name is not allowed')
    if (BINDING_ENV.includes(key)) invalid(`${key} is set by the binding`)
    if (typeof value !== 'string' || value.includes('\0') || value.length > 32_768) invalid(`${key} has a value that is not allowed`)
  }
  // The egress gateway runs in the runner's environment; a gateway without NEXGILE_ENV would run as development.
  if (!ENVIRONMENTS.includes(r.env.NEXGILE_ENV ?? '')) invalid(`NEXGILE_ENV must be one of ${ENVIRONMENTS.join(', ')} (the egress gateway runs in the runner's environment)`)
  checkLabels(r.labels)
  const expected = sandboxDnsName(r.name, s)
  if (r.dnsName !== expected) invalid(`dnsName must be the pod's cluster name ${expected} (the runner domain is <service>.<namespace>.svc.<cluster domain>)`)
  const { rpc, health } = r.ports ?? ({} as HostSandboxRequest['ports'])
  for (const p of [rpc, health]) if (!Number.isInteger(p) || p < 1 || p > 65_535) invalid('ports must be from 1 to 65535')
  if (rpc === health) invalid('the RPC and health ports must differ')
  checkName('volume', r.volume?.name)
  if (r.volume.name.length > 63 - EGRESS_SUFFIX.length) invalid(`a sandbox's volume name has at most ${63 - EGRESS_SUFFIX.length} characters (its workspace's egress policy is <volume>${EGRESS_SUFFIX})`)
  if (r.volume.mountPath !== '/data') invalid('the volume is mounted at /data')
  if (!Array.isArray(r.secrets?.names) || r.secrets.names.length === 0 || r.secrets.names.length > 8) invalid('secrets must name 1 to 8 secrets')
  for (const n of r.secrets.names) checkName('secret', n)
  if (new Set(r.secrets.names).size !== r.secrets.names.length) invalid('a secret is named twice')
  const mount = r.secrets.mountPath
  if (typeof mount !== 'string' || !ABSOLUTE_PATH.test(mount) || mount.includes('..') || mount.includes('//') || mount.endsWith('/')) invalid('the secrets mount path must be an absolute path')
  if (r.trusted && (!r.secrets.names.includes(r.trusted.secret) || !/^[a-z][a-z0-9.-]{0,60}$/.test(r.trusted.file) || !/^\/etc\/ssl\/[a-z0-9./-]+$/.test(r.trusted.mountPath) || r.trusted.mountPath.includes('..'))) invalid('the trusted authorities are a file of one of the secrets, mounted below /etc/ssl')
  try {
    checkPodSecurity(r.security)
  } catch (err) {
    invalid(err instanceof Error ? err.message : 'the security settings are weaker than RUN-09 allows')
  }
  for (const path of ['/data', ...r.security.tmpfs.map((t) => t.path)]) {
    if (mount === path || mount.startsWith(`${path}/`) || path.startsWith(`${mount}/`)) invalid(`the secrets mount path overlaps ${path}`)
  }
}

function ownerReference(kind: 'ConfigMap' | 'PersistentVolumeClaim', owner: { name: string; uid: string }): Record<string, unknown> {
  return { apiVersion: 'v1', kind, name: owner.name, uid: owner.uid, controller: false, blockOwnerDeletion: false }
}

/**
 * The Pod of a sandbox request (checked by `checkSandboxRequest` first). `bindingEnv` is what the binding adds after the
 * request's variables (the egress gateway's proxy variables, `runnerEgressEnv`); `hostAliases` are the pod's only
 * names (`runnerHostAliases`). Exported for the tests.
 */
export function podManifest(r: HostSandboxRequest, s: PodSettings, owner?: { name: string; uid: string }, bindingEnv: Record<string, string> = {}, hostAliases: HostAlias[] = []): Record<string, unknown> {
  const sec: RunnerPodSecurity = r.security
  const seccompProfile = s.nodeProfiles === 'localhost' ? { type: 'Localhost', localhostProfile: sec.seccompLocalhostProfile } : { type: 'RuntimeDefault' }
  const appArmor = s.nodeProfiles === 'localhost' ? { appArmorProfile: { type: 'Localhost', localhostProfile: sec.appArmorLocalhostProfile } } : {}
  // In a guest kernel the init container opened, the runtime's default profile still refuses what bubblewrap does next
  // (`unshare`, then `pivot_root`, even with SYS_ADMIN in the bounding set): the runner's container goes without a
  // profile there. The pod's level keeps the runtime's default, which the egress gateway's pod runs under as before.
  const graphics = r.hasCard ? (s.graphics ?? null) : null
  const guest = s.guestUserNamespaces === true && !graphics?.runtimeClass
  const runnerSeccomp = guest ? { type: 'Unconfined' } : seccompProfile
  const env = Object.entries(r.env).map(([name, value]) => ({ name, value }))
  // The runner trusts platform-api's internal listener through the CA file the adapter mounts with the secrets.
  const ca = r.env.NEXGILE_RPC_TLS_CA
  if (r.trusted) env.push({ name: 'NODE_EXTRA_CA_CERTS', value: r.trusted.mountPath })
  else if (typeof ca === 'string' && ca.startsWith(`${r.secrets.mountPath}/`)) env.push({ name: 'NODE_EXTRA_CA_CERTS', value: ca })
  env.push({ name: PIDS_LIMIT_ENV, value: String(r.resources.pids) })
  for (const [name, value] of Object.entries(bindingEnv)) env.push({ name, value })
  const quantities = { cpu: cpuQuantity(r.resources.cpus), memory: `${r.resources.memoryMiB}Mi`, 'ephemeral-storage': `${r.resources.ephemeralGiB}Gi`, ...(graphics && { [graphics.resource]: '1' }) }
  const tmpfs = sec.tmpfs.map((t) => ({ name: tmpfsVolumeName(t.path), path: t.path, sizeLimit: sizeQuantity(t.sizeBytes) }))
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name: r.name,
      namespace: s.namespace,
      labels: { ...r.labels, [RUNNER_APP_LABEL.key]: RUNNER_APP_LABEL.value, [BINDING_LABELS.partOf]: PART_OF, [BINDING_LABELS.managedBy]: MANAGED_BY, [BINDING_LABELS.volume]: r.volume.name },
      annotations: { [ANNOTATIONS.pidsLimit]: String(r.resources.pids) },
      ...(owner ? { ownerReferences: [ownerReference('ConfigMap', owner)] } : {}),
    },
    spec: {
      runtimeClassName: graphics?.runtimeClass ?? r.runtimeClass,
      hostname: r.name,
      subdomain: s.service,
      restartPolicy: 'Never',
      terminationGracePeriodSeconds: s.terminationGraceSeconds,
      dnsPolicy: 'None',
      dnsConfig: { nameservers: [...RUNNER_DNS_CONFIG.nameservers], options: RUNNER_DNS_CONFIG.options.map((o) => ({ ...o })) },
      ...(hostAliases.length > 0 ? { hostAliases: hostAliases.map((a) => ({ ip: a.ip, hostnames: [...a.hostnames] })) } : {}),
      ...(s.userNamespaces ? { hostUsers: sec.hostUsers } : {}),
      hostNetwork: sec.hostNetwork,
      hostPID: sec.hostPID,
      hostIPC: sec.hostIPC,
      automountServiceAccountToken: sec.automountServiceAccountToken,
      enableServiceLinks: sec.enableServiceLinks,
      ...(graphics ? nodesOf(graphics.pool, graphics.resource) : nodesOf(s.hostPool)),
      securityContext: {
        runAsUser: sec.runAsUser,
        runAsGroup: sec.runAsGroup,
        runAsNonRoot: sec.runAsNonRoot,
        fsGroup: sec.fsGroup,
        fsGroupChangePolicy: 'OnRootMismatch',
        seccompProfile,
        ...appArmor,
      },
      ...(guest ? { initContainers: [guestKernelContainer(r.image)] } : {}),
      containers: [
        {
          name: CONTAINER,
          image: r.image,
          imagePullPolicy: 'IfNotPresent',
          ports: [
            { name: 'rpc', containerPort: r.ports.rpc, protocol: 'TCP' },
            { name: 'health', containerPort: r.ports.health, protocol: 'TCP' },
          ],
          env,
          resources: { requests: { ...quantities }, limits: { ...quantities } },
          readinessProbe: { httpGet: { path: '/health', port: 'health', scheme: 'HTTP' }, periodSeconds: 2, timeoutSeconds: 2, successThreshold: 1, failureThreshold: 3 },
          securityContext: {
            runAsUser: sec.runAsUser,
            runAsGroup: sec.runAsGroup,
            runAsNonRoot: sec.runAsNonRoot,
            privileged: sec.privileged,
            allowPrivilegeEscalation: sec.allowPrivilegeEscalation,
            readOnlyRootFilesystem: sec.readOnlyRootFilesystem,
            ...(s.userNamespaces ? { procMount: sec.procMount } : {}),
            capabilities: { drop: [...sec.capabilitiesDrop] },
            seccompProfile: runnerSeccomp,
            ...appArmor,
          },
          volumeMounts: [
            ...tmpfs.map((t) => ({ name: t.name, mountPath: t.path })),
            { name: 'data', mountPath: r.volume.mountPath },
            { name: 'bootstrap', mountPath: r.secrets.mountPath, readOnly: true },
            ...(r.trusted ? [{ name: TRUSTED_VOLUME, mountPath: r.trusted.mountPath, subPath: r.trusted.file, readOnly: true }] : []),
            ...(guest ? [{ name: GUEST_PROC_VOLUME, mountPath: GUEST_PROC_MOUNT, readOnly: true, mountPropagation: 'HostToContainer' }] : []),
            ...(graphics?.libraries ? [{ name: LIBRARIES_VOLUME, mountPath: GRAPHICS_LIBRARIES_FOLDER, readOnly: true, ...(graphics.libraries.folder && { subPath: graphics.libraries.folder }) }] : []),
          ],
          terminationMessagePolicy: 'File',
        },
      ],
      volumes: [
        ...tmpfs.map((t) => ({ name: t.name, emptyDir: { medium: 'Memory', sizeLimit: t.sizeLimit } })),
        { name: 'data', persistentVolumeClaim: { claimName: r.volume.name } },
        { name: 'bootstrap', projected: { defaultMode: 0o440, sources: r.secrets.names.map((name) => ({ secret: { name, optional: true } })) } },
        // the one file of it, which every program in the workspace may read
        ...(r.trusted ? [{ name: TRUSTED_VOLUME, secret: { secretName: r.trusted.secret, defaultMode: 0o444, items: [{ key: r.trusted.file, path: r.trusted.file }] } }] : []),
        ...(guest ? [{ name: GUEST_PROC_VOLUME, emptyDir: { medium: 'Memory', sizeLimit: '1Mi' } }] : []),
        ...(graphics?.libraries ? [{ name: LIBRARIES_VOLUME, image: { reference: graphics.libraries.image, pullPolicy: 'IfNotPresent' } }] : []),
      ],
    },
  }
}

/**
 * The init container of `guestUserNamespaces` (`GUEST_KERNEL_CONTAINER`): the runner's own image, root and privileged
 * inside the pod's guest kernel, with nothing of the workspace mounted: no claim, no secret, no environment. Exported
 * for the tests.
 */
export function guestKernelContainer(image: string): Record<string, unknown> {
  return {
    name: GUEST_KERNEL_CONTAINER,
    image,
    imagePullPolicy: 'IfNotPresent',
    command: [...GUEST_KERNEL_COMMAND],
    resources: { requests: { ...GUEST_KERNEL_RESOURCES }, limits: { ...GUEST_KERNEL_RESOURCES } },
    // privileged, so no profile holds it in any case; named, so the pod is the one the trial on staging ran
    securityContext: { privileged: true, runAsUser: 0, runAsGroup: 0, runAsNonRoot: false, readOnlyRootFilesystem: true, seccompProfile: { type: 'Unconfined' } },
    volumeMounts: [{ name: GUEST_PROC_VOLUME, mountPath: GUEST_PROC_MOUNT, mountPropagation: 'Bidirectional' }],
    terminationMessagePolicy: 'File',
  }
}

// ── The egress gateway (RUN-09) ─────────────────────────────────────────────────────────────────────────────────

/** The gateway pod and Service of a sandbox. */
export function gatewayNameOf(sandbox: string): string {
  return `${sandbox}${EGRESS_SUFFIX}`
}

/** The NetworkPolicy of a workspace (its claim). */
export function egressPolicyNameOf(volume: string): string {
  return `${volume}${EGRESS_SUFFIX}`
}

/** The gateway's name as its runner knows it (its Service's cluster DNS name; a host entry in the runner pod). */
export function gatewayDnsName(sandbox: string, s: Pick<PodSettings, 'namespace' | 'clusterDomain'>): string {
  return `${gatewayNameOf(sandbox)}.${s.namespace}.svc.${s.clusterDomain}`
}

/** The host names a runner reaches without its gateway (NO_PROXY): its platform, JWKS and collector URLs' (url-guard.ts `directHostEntries`). */
export function directHosts(env: Record<string, string>): string[] {
  return directHostsOf(env).map((d) => d.host)
}

/** `directHosts` with the variable each came from first (errors name the variable, not the host). */
function directHostsOf(env: Record<string, string>): Array<{ key: string; host: string }> {
  const out: Array<{ key: string; host: string }> = []
  for (const key of ['NEXGILE_PLATFORM_URL', 'NEXGILE_RUNNER_JWKS_URL', 'NEXGILE_RUNNER_OTLP_ENDPOINT']) {
    let host: string
    try {
      host = new URL(env[key] ?? '').hostname.toLowerCase().replace(/\.$/, '')
    } catch {
      continue
    }
    if (/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(host) && !out.some((d) => d.host === host)) out.push({ key, host })
  }
  return out
}

/** A runner pod's host entry: an address and the names at it. */
export interface HostAlias {
  ip: string
  hostnames: string[]
}

/**
 * A runner pod's host entries, from each name's addresses: one entry per address, holding every name at it, in the
 * order the names and addresses come. A name that is an address needs no entry. Exported for the tests.
 */
export function runnerHostAliases(names: ReadonlyArray<{ host: string; addresses: readonly string[] }>): HostAlias[] {
  const out: HostAlias[] = []
  for (const { host, addresses } of names) {
    if (isIP(host)) continue
    for (const ip of addresses) {
      const entry = out.find((a) => a.ip === ip)
      if (!entry) out.push({ ip, hostnames: [host] })
      else if (!entry.hostnames.includes(host)) entry.hostnames.push(host)
    }
  }
  return out
}

/** Why a lookup failed, without values: the resolver's error code (ENOTFOUND, EAI_AGAIN), or that it did not answer. */
function lookupFailure(err: unknown): string {
  const code = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined
  if (typeof code === 'string' && /^[A-Z_]{1,32}$/.test(code)) return code
  return err instanceof Error && err.name === 'TimeoutError' ? `no answer in ${RESOLVE_TIMEOUT_MS / 1000} s` : 'no answer'
}

/** `dns.lookup` with `all: true`, given up at the signal or after RESOLVE_TIMEOUT_MS. */
async function lookupAll(host: string, signal: AbortSignal): Promise<string[]> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(RESOLVE_TIMEOUT_MS)])
  stop.throwIfAborted()
  let onAbort = (): void => {}
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(stop.reason)
    stop.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return (await Promise.race([dnsLookup(host, { all: true, verbatim: true }), aborted])).map((a) => a.address)
  } finally {
    stop.removeEventListener('abort', onAbort)
  }
}

/** docker-egress.ts errors name variables, never values; they become `invalid` like every refused request. */
function fromModule<T>(what: string, fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    invalid(`${what}: ${err instanceof Error ? err.message : 'refused'}`)
  }
}

/** The runner pod's proxy variables: its own gateway only, and its direct hosts. */
export function runnerEgressEnv(r: HostSandboxRequest, s: Pick<PodSettings, 'namespace' | 'clusterDomain'>, egress: KubernetesEgress): Record<string, string> {
  return fromModule("the runner's proxy variables", () => ({ ...egress.module.runnerProxyEnv(gatewayDnsName(r.name, s), directHosts(r.env)) }))
}

/**
 * AGT-8: the port of the gateway's `browse` listener when the runner's environment opens it (a Specs agent workspace,
 * `NEXGILE_EGRESS_BROWSE_SECRET`), else null. Fly.io's firewalls open it (fly-machines-host.ts); Kubernetes does not
 * yet (`egressPolicyManifest`).
 */
export function gatewayBrowsePort(env: Record<string, string | undefined>, module: Pick<EgressGatewayModule, 'BROWSE_PORT'>): number | null {
  if (!env.NEXGILE_EGRESS_BROWSE_SECRET?.trim()) return null
  return Number.isInteger(module.BROWSE_PORT) ? module.BROWSE_PORT! : 3129
}

/** The gateway's variables: docker-egress.ts's `gatewayEnv` of the runner's, with the allow-list `egress.allowList` makes. */
export function gatewayEnvOf(r: HostSandboxRequest, egress: KubernetesEgress): Array<[string, string]> {
  const runnerList = r.env.NEXGILE_EGRESS_ALLOWED_DOMAINS
  const allowed = egress.allowList ? egress.allowList(runnerList) : (runnerList ?? '')
  const workspaceId = r.env.NEXGILE_WORKSPACE_ID || r.volume.name
  return fromModule("the egress gateway's variables", () => egress.module.gatewayEnv({ workspaceId, env: { ...r.env, NEXGILE_EGRESS_ALLOWED_DOMAINS: allowed } }))
}

function egressLabels(r: HostSandboxRequest): Record<string, string> {
  return { ...r.labels, [BINDING_LABELS.partOf]: PART_OF, [BINDING_LABELS.managedBy]: MANAGED_BY, [BINDING_LABELS.volume]: r.volume.name, [BINDING_LABELS.sandbox]: r.name }
}

/** A sandbox's gateway pod (the request checked first). Exported for the tests. */
export function gatewayPodManifest(r: HostSandboxRequest, s: PodSettings, egress: KubernetesEgress, owner?: { name: string; uid: string }): Record<string, unknown> {
  const sec = r.security
  const m = egress.module
  const env = gatewayEnvOf(r, egress).map(([name, value]) => ({ name, value }))
  const seccompProfile = { type: 'RuntimeDefault' }
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name: gatewayNameOf(r.name),
      namespace: s.namespace,
      labels: { ...egressLabels(r), [GATEWAY_APP_LABEL.key]: GATEWAY_APP_LABEL.value },
      ...(owner ? { ownerReferences: [ownerReference('ConfigMap', owner)] } : {}),
    },
    spec: {
      runtimeClassName: r.runtimeClass,
      // A crashed gateway comes back in place, at the same address; the runner keeps its way out.
      restartPolicy: 'Always',
      terminationGracePeriodSeconds: s.terminationGraceSeconds,
      // The gateway resolves the hosts it lets through: the cluster's DNS, which runner-hosts' gateway policy allows.
      dnsPolicy: 'ClusterFirst',
      ...(s.userNamespaces ? { hostUsers: false } : {}),
      hostNetwork: false,
      hostPID: false,
      hostIPC: false,
      automountServiceAccountToken: false,
      enableServiceLinks: false,
      ...nodesOf(s.hostPool),
      securityContext: { runAsUser: sec.runAsUser, runAsGroup: sec.runAsGroup, runAsNonRoot: true, seccompProfile },
      containers: [
        {
          name: GATEWAY_CONTAINER,
          image: r.image,
          imagePullPolicy: 'IfNotPresent',
          command: ['bun', ...m.GATEWAY_COMMAND],
          workingDir: m.GATEWAY_WORKDIR,
          ports: [{ name: 'proxy', containerPort: m.GATEWAY_PORT, protocol: 'TCP' }],
          env,
          resources: {
            requests: { cpu: GATEWAY_LIMITS.cpuRequest, memory: GATEWAY_LIMITS.memory, 'ephemeral-storage': GATEWAY_LIMITS.ephemeralStorage },
            limits: { cpu: GATEWAY_LIMITS.cpuLimit, memory: GATEWAY_LIMITS.memory, 'ephemeral-storage': GATEWAY_LIMITS.ephemeralStorage },
          },
          readinessProbe: { tcpSocket: { port: 'proxy' }, periodSeconds: 2, timeoutSeconds: 2, successThreshold: 1, failureThreshold: 3 },
          securityContext: {
            runAsUser: sec.runAsUser,
            runAsGroup: sec.runAsGroup,
            runAsNonRoot: true,
            privileged: false,
            allowPrivilegeEscalation: false,
            readOnlyRootFilesystem: true,
            capabilities: { drop: ['ALL'] },
            seccompProfile,
          },
          volumeMounts: [{ name: 'tmp', mountPath: '/tmp' }],
          terminationMessagePolicy: 'File',
        },
      ],
      volumes: [{ name: 'tmp', emptyDir: { medium: 'Memory', sizeLimit: GATEWAY_LIMITS.tmp } }],
    },
  }
}

/**
 * The ClusterIP Service that gives a sandbox's gateway its stable address (the runner's host entry for the gateway's
 * name points at it). Exported for the tests.
 */
export function gatewayServiceManifest(r: HostSandboxRequest, s: PodSettings, egress: KubernetesEgress, owner?: { name: string; uid: string }): Record<string, unknown> {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: gatewayNameOf(r.name), namespace: s.namespace, labels: egressLabels(r), ...(owner ? { ownerReferences: [ownerReference('ConfigMap', owner)] } : {}) },
    spec: {
      type: 'ClusterIP',
      publishNotReadyAddresses: true,
      selector: { [GATEWAY_APP_LABEL.key]: GATEWAY_APP_LABEL.value, [BINDING_LABELS.sandbox]: r.name },
      ports: [{ name: 'proxy', port: egress.module.GATEWAY_PORT, targetPort: 'proxy', protocol: 'TCP' }],
    },
  }
}

/**
 * A workspace's NetworkPolicy: its gateways take connections on the gateway port from its runners only. AGT-8: not on
 * the gateway's `browse` port, not even for a Specs agent workspace: the runner-hosts module's admission policy allows
 * this exact spec only, and its own policies pin the gateway port, so on Kubernetes the agent's web search answers that
 * it could not search until that module opens the port (ADR 0017). Exported for the tests.
 */
export function egressPolicyManifest(volume: string, s: Pick<PodSettings, 'namespace'>, egress: KubernetesEgress, owner: { name: string; uid: string }): Record<string, any> {
  return {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: {
      name: egressPolicyNameOf(volume),
      namespace: s.namespace,
      labels: { [BINDING_LABELS.partOf]: PART_OF, [BINDING_LABELS.managedBy]: MANAGED_BY, [BINDING_LABELS.volume]: volume },
      ownerReferences: [ownerReference('PersistentVolumeClaim', owner)],
    },
    spec: {
      podSelector: { matchLabels: { [GATEWAY_APP_LABEL.key]: GATEWAY_APP_LABEL.value, [BINDING_LABELS.volume]: volume } },
      policyTypes: ['Ingress'],
      ingress: [{ from: [{ podSelector: { matchLabels: { [RUNNER_APP_LABEL.key]: RUNNER_APP_LABEL.value, [BINDING_LABELS.volume]: volume } } }], ports: [{ protocol: 'TCP', port: egress.module.GATEWAY_PORT }] }],
    },
  }
}

/** JSON with sorted keys, to compare an object the API returns with the one the binding would create. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v !== null && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v)
}

// ── Objects as the API returns them (the fields read here) ─────────────────────────────────────────────────────

interface Meta {
  name: string
  uid?: string
  resourceVersion?: string
  labels?: Record<string, string>
  annotations?: Record<string, string>
  ownerReferences?: Array<{ kind?: string; name?: string; uid?: string }>
  creationTimestamp?: string
  deletionTimestamp?: string
}
interface Obj<Spec = Record<string, any>, Status = Record<string, any>> {
  metadata: Meta
  spec?: Spec
  status?: Status
  data?: Record<string, string>
}
interface ContainerState {
  waiting?: { reason?: string }
  running?: { startedAt?: string }
  terminated?: { reason?: string; exitCode?: number; startedAt?: string }
}
interface PodStatus {
  phase?: string
  reason?: string
  podIP?: string
  startTime?: string
  conditions?: Array<{ type: string; status: string; reason?: string }>
  containerStatuses?: Array<{ name: string; ready?: boolean; state?: ContainerState; lastState?: ContainerState }>
  initContainerStatuses?: Array<{ name: string; state?: ContainerState }>
}
type Pod = Obj<{ nodeName?: string; containers?: Array<{ name: string; ports?: Array<{ name?: string; containerPort: number }> }> }, PodStatus>
interface KubeStatus {
  kind?: string
  reason?: string
  message?: string
  details?: { causes?: Array<{ field?: string; reason?: string }> }
}

const reasonOf = (r: string | undefined, fallback: string): string => (r && REASON.test(r) ? r : fallback)
const isoOf = (t: string | undefined): string | undefined => {
  if (!t) return undefined
  const ms = Date.parse(t)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

type GatewayState = { kind: 'ready' } | { kind: 'starting' } | { kind: 'failed'; reason: string } | { kind: 'missing' }

/** Where a sandbox's gateway pod is: ready, on its way, failed for good (restartPolicy Always: only an eviction ends it), or gone. */
export function gatewayStateOf(gateway: Pod | null): GatewayState {
  if (!gateway || gateway.metadata.deletionTimestamp) return { kind: 'missing' }
  const status = gateway.status ?? {}
  const c = status.containerStatuses?.find((s) => s.name === GATEWAY_CONTAINER)
  const waiting = c?.state?.waiting?.reason
  if (waiting && FAILED_WAITING.has(waiting)) return { kind: 'failed', reason: waiting }
  if (status.phase === 'Failed' || status.phase === 'Succeeded' || status.phase === 'Unknown') return { kind: 'failed', reason: reasonOf(c?.state?.terminated?.reason ?? status.reason, status.phase) }
  const ready = status.phase === 'Running' && status.conditions?.some((x) => x.type === 'Ready' && x.status === 'True') && c?.ready === true
  return ready ? { kind: 'ready' } : { kind: 'starting' }
}

/**
 * The `HostSandbox` of a runner pod, its spec and its gateway pod (any may be absent). A runner that is up counts as
 * running only once its gateway is ready too; with its gateway gone or failed for good it has no way out, and the
 * sandbox is failed (`egress-gateway.<reason>`), which PLT-07 answers by replacing the instance.
 */
export function sandboxOf(name: string, pod: Pod | null, spec: Obj | null, gateway: Pod | null): HostSandbox | null {
  const runner = runnerSandboxOf(name, pod, spec)
  if (!runner || !pod || !['created', 'starting', 'running'].includes(runner.phase)) return runner
  const g = gatewayStateOf(gateway)
  const { healthAddress: _, ...base } = runner
  if (g.kind === 'missing') return { ...base, phase: 'failed', reason: 'egress-gateway.Missing' }
  if (g.kind === 'failed') return { ...base, phase: 'failed', reason: reasonOf(`egress-gateway.${g.reason}`, 'egress-gateway.Failed') }
  if (g.kind === 'starting' && runner.phase === 'running') return { ...base, phase: 'starting', reason: 'egress-gateway.Starting' }
  return runner
}

function runnerSandboxOf(name: string, pod: Pod | null, spec: Obj | null): HostSandbox | null {
  if (!pod && !spec) return null
  if (!pod) return { name, phase: 'stopped', labels: adapterLabels(spec?.metadata.labels) }
  const labels = adapterLabels(pod.metadata.labels)
  const status = pod.status ?? {}
  const runner = status.containerStatuses?.find((c) => c.name === CONTAINER)
  const state = runner?.state ?? {}
  const startedAt = isoOf(state.running?.startedAt ?? state.terminated?.startedAt ?? status.startTime)
  const base: HostSandbox = { name, phase: 'starting', labels, ...(startedAt ? { startedAt } : {}) }
  if (pod.metadata.deletionTimestamp) return { ...base, phase: 'stopping' }
  switch (status.phase) {
    case 'Pending': {
      const waiting = state.waiting?.reason
      if (waiting && FAILED_WAITING.has(waiting)) return { ...base, phase: 'failed', reason: waiting }
      const scheduled = status.conditions?.find((c) => c.type === 'PodScheduled')
      if (scheduled?.status === 'False' || !pod.spec?.nodeName) return { ...base, phase: 'created', ...(scheduled?.reason ? { reason: reasonOf(scheduled.reason, 'Pending') } : {}) }
      return { ...base, phase: 'starting', ...(waiting ? { reason: reasonOf(waiting, 'Pending') } : {}) }
    }
    case 'Running': {
      const ready = status.conditions?.some((c) => c.type === 'Ready' && c.status === 'True') && runner?.ready === true
      if (!ready || !status.podIP) return base
      const port = pod.spec?.containers?.find((c) => c.name === CONTAINER)?.ports?.find((p) => p.name === 'health')?.containerPort
      const host = status.podIP.includes(':') ? `[${status.podIP}]` : status.podIP
      return { ...base, phase: 'running', ...(port ? { healthAddress: `${host}:${port}` } : {}) }
    }
    case 'Succeeded':
      return { ...base, phase: 'stopped', exitCode: state.terminated?.exitCode ?? 0, ...(state.terminated?.reason ? { reason: reasonOf(state.terminated.reason, 'Completed') } : {}) }
    case 'Failed': {
      const t = state.terminated
      // an init container that failed (the guest kernel's) ends the pod before the runner ever starts
      const init = t ? undefined : status.initContainerStatuses?.find((c) => (c.state?.terminated?.exitCode ?? 0) !== 0)
      const failed = init?.state?.terminated
      if (init && failed) return { ...base, phase: 'failed', reason: reasonOf(`${init.name}.${failed.reason ?? 'Error'}`, 'Failed'), ...(failed.exitCode !== undefined ? { exitCode: failed.exitCode } : {}) }
      return { ...base, phase: 'failed', reason: reasonOf(t?.reason ?? status.reason, 'Failed'), ...(t?.exitCode !== undefined ? { exitCode: t.exitCode } : {}) }
    }
    default:
      return { ...base, phase: 'failed', reason: reasonOf(status.reason, 'Unknown') }
  }
}

// ── The API client ──────────────────────────────────────────────────────────────────────────────────────────────

/** Resolves `api` to a URL and the files of its token and CA. */
export function kubernetesConnection(api: KubernetesApiAccess, env: Record<string, string | undefined> = process.env, serviceAccountDir = SERVICE_ACCOUNT_DIR): { url: string; tokenFile: string; caFile: string } {
  if (api.inCluster) {
    const host = env.KUBERNETES_SERVICE_HOST
    const port = env.KUBERNETES_SERVICE_PORT
    if (!host || !port) throw new Error('kubernetes: in-cluster access needs KUBERNETES_SERVICE_HOST and KUBERNETES_SERVICE_PORT (platform-api must run in the cluster, or set RUNNER_K8S_API to a URL)')
    if (!/^[0-9]{1,5}$/.test(port)) throw new Error('kubernetes: KUBERNETES_SERVICE_PORT is not a port')
    return { url: `https://${host.includes(':') ? `[${host}]` : host}:${port}`, tokenFile: `${serviceAccountDir}/token`, caFile: `${serviceAccountDir}/ca.crt` }
  }
  let url: URL
  try {
    url = new URL(api.url)
  } catch {
    throw new Error('kubernetes: the API URL is not a URL')
  }
  if (url.protocol !== 'https:') throw new Error('kubernetes: the API URL must be https (TLS is always verified)')
  if (url.username || url.password || url.search || url.hash) throw new Error('kubernetes: the API URL must not carry credentials, a query or a fragment')
  return { url: url.origin + url.pathname.replace(/\/+$/, ''), tokenFile: api.tokenFile, caFile: api.caFile }
}

/** Quoted values in an API message are kept only when they look like object names. */
function scrubMessage(message: string): string {
  const scrubbed = message.replace(/"((?:[^"\\]|\\.)*)"/g, (_, inner: string) => (/^[a-z0-9]([a-z0-9:._/-]{0,61}[a-z0-9])?$/.test(inner) && !/^[0-9a-f]{16,}$/.test(inner) ? `"${inner}"` : '"…"'))
  return redactSecretsInText(scrubbed).replace(/\s+/g, ' ').trim().slice(0, 240)
}

function describeStatus(s: KubeStatus | null): string {
  if (!s) return ''
  const causes = (s.details?.causes ?? []).filter((c) => c.field || c.reason).slice(0, 5)
  if (causes.length > 0) return causes.map((c) => `${String(c.field ?? '').replace(/[^A-Za-z0-9_.[\]/-]/g, '')}: ${String(c.reason ?? '').replace(/[^A-Za-z]/g, '')}`).join('; ')
  return s.message ? scrubMessage(s.message) : ''
}

function errorOf(what: string, status: number, s: KubeStatus | null): RunnerHostError {
  const reason = s?.kind === 'Status' && s.reason && /^[A-Za-z]{1,40}$/.test(s.reason) ? ` ${s.reason}` : ''
  const detail = describeStatus(s)
  const text = (hint: string) => `kubernetes: ${what}: HTTP ${status}${reason}${hint ? `: ${hint}` : ''}`
  const message = s?.message ?? ''
  let code: RunnerHostErrorCode
  if (status === 404) {
    if (s?.kind !== 'Status' || s.reason !== 'NotFound') return new RunnerHostError('unavailable', text('the API does not serve this resource (is its API group or CRD installed?)'))
    code = 'not_found'
  } else if (status === 409) code = 'conflict'
  else if (status === 403) {
    if (/exceeded quota/i.test(message)) code = 'quota'
    else if (/violates PodSecurity|admission webhook|denied the request|maximum .* usage per|minimum .* usage per|must be less than or equal to/i.test(message)) code = 'invalid'
    else code = 'unauthorized'
  } else if (status === 401) code = 'unauthorized'
  else if (status === 400 || status === 422) code = 'invalid'
  else code = 'unavailable'
  return new RunnerHostError(code, text(detail))
}

/** The DeleteOptions of every delete: dependents go in the background. */
function deleteOptions(options: Record<string, unknown>): Record<string, unknown> {
  return { apiVersion: 'v1', kind: 'DeleteOptions', propagationPolicy: 'Background', ...options }
}

const isAbort = (err: unknown) => err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new RunnerHostError('timeout', 'kubernetes: the deadline passed'))
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new RunnerHostError('timeout', 'kubernetes: the deadline passed'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

const isNotFound = (err: unknown) => err instanceof RunnerHostError && err.code === 'not_found'

function ignoreNotFound(err: unknown): void {
  if (!isNotFound(err)) throw err
}

/** A deletion whose object is gone already, or was replaced meanwhile (a failed uid precondition), is done. */
function ignoreGone(err: unknown): void {
  if (!(err instanceof RunnerHostError && (err.code === 'not_found' || err.code === 'conflict'))) throw err
}

/** A Service's cluster address; null for a headless one (`None`) or none. */
function clusterIpOf(service: Obj): string | null {
  const ip = service.spec?.clusterIP
  return typeof ip === 'string' && isIP(ip) !== 0 ? ip : null
}

function ownedBy(obj: Obj, owner: Obj): boolean {
  return !!owner.metadata.uid && (obj.metadata.ownerReferences ?? []).some((r) => r.uid === owner.metadata.uid)
}

/** Where a pod is: none, up (or on its way up), ended, being deleted, or (with `owner`) left by an earlier owner. */
function podState(pod: Pod | null, owner?: Obj | null): 'absent' | 'live' | 'ended' | 'going' | 'stale' {
  if (!pod) return 'absent'
  if (pod.metadata.deletionTimestamp) return 'going'
  if (owner && !ownedBy(pod, owner)) return 'stale'
  return pod.status?.phase === 'Succeeded' || pod.status?.phase === 'Failed' ? 'ended' : 'live'
}

interface SendOptions {
  signal: AbortSignal
  body?: unknown
  contentType?: string
  query?: Record<string, string>
}

/** The Kubernetes REST client: bearer token (read again on rotation), the cluster's CA, no redirects. */
export class KubernetesApi {
  private token = ''
  private ca = ''
  private readAt = 0

  constructor(
    readonly baseUrl: string,
    private readonly tokenFile: string,
    private readonly caFile: string,
    private readonly refreshMs = 60_000,
  ) {
    try {
      this.ca = readFileSync(caFile, 'utf8')
    } catch {
      throw new Error(`kubernetes: cannot read the API CA file ${caFile}`)
    }
    if (!this.ca.includes('-----BEGIN CERTIFICATE-----')) throw new Error(`kubernetes: the API CA file ${caFile} holds no PEM certificate`)
    try {
      this.token = readFileSync(tokenFile, 'utf8').trim()
    } catch {
      throw new Error(`kubernetes: cannot read the API token file ${tokenFile}`)
    }
    if (!this.token) throw new Error(`kubernetes: the API token file ${tokenFile} is empty`)
    this.readAt = Date.now()
  }

  /** Reads the token and CA files again; true when the token changed. A file that cannot be read keeps the last value. */
  private refresh(force: boolean): boolean {
    if (!force && Date.now() - this.readAt < this.refreshMs) return false
    this.readAt = Date.now()
    const before = this.token
    try {
      const token = readFileSync(this.tokenFile, 'utf8').trim()
      if (token) this.token = token
    } catch {
      // The kubelet swaps a projected token's symlink atomically; a failed read is retried at the next refresh.
    }
    try {
      const ca = readFileSync(this.caFile, 'utf8')
      if (ca.includes('-----BEGIN CERTIFICATE-----')) this.ca = ca
    } catch {
      // As above.
    }
    return this.token !== before
  }

  async send<T>(what: string, method: string, path: string, o: SendOptions): Promise<T> {
    this.refresh(false)
    const url = `${this.baseUrl}${path}${o.query && Object.keys(o.query).length > 0 ? `?${new URLSearchParams(o.query).toString()}` : ''}`
    let retried = false
    for (;;) {
      if (o.signal.aborted) throw new RunnerHostError('timeout', `kubernetes: ${what}: the deadline passed`)
      let res: Response
      try {
        res = await fetch(url, {
          method,
          headers: {
            authorization: `Bearer ${this.token}`,
            accept: 'application/json',
            'user-agent': 'nexgile-platform-api',
            ...(o.body !== undefined ? { 'content-type': o.contentType ?? 'application/json' } : {}),
          },
          ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
          signal: o.signal,
          redirect: 'manual',
          tls: { ca: this.ca },
        })
      } catch (err) {
        if (o.signal.aborted || isAbort(err)) throw new RunnerHostError('timeout', `kubernetes: ${what}: the deadline passed`)
        const code = (err as { code?: unknown })?.code
        throw new RunnerHostError('unavailable', `kubernetes: ${what}: the API did not answer (${typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'network error'})`)
      }
      let text: string
      try {
        text = await res.text()
      } catch (err) {
        if (o.signal.aborted || isAbort(err)) throw new RunnerHostError('timeout', `kubernetes: ${what}: the deadline passed`)
        throw new RunnerHostError('unavailable', `kubernetes: ${what}: the answer was cut off`)
      }
      if (res.status >= 200 && res.status < 300) {
        try {
          return (text ? JSON.parse(text) : {}) as T
        } catch {
          throw new RunnerHostError('unavailable', `kubernetes: ${what}: the answer is not JSON`)
        }
      }
      if (res.status === 401 && !retried) {
        retried = true
        if (this.refresh(true)) continue
      }
      let status: KubeStatus | null = null
      try {
        const parsed = JSON.parse(text) as KubeStatus
        if (parsed && typeof parsed === 'object') status = parsed
      } catch {
        status = null
      }
      throw errorOf(what, res.status, status)
    }
  }
}

// ── The host ────────────────────────────────────────────────────────────────────────────────────────────────────

interface List<T> {
  items?: T[]
  metadata?: { continue?: string }
}

export class KubernetesRunnerHost implements RunnerHost {
  readonly name = 'kubernetes'
  readonly region: string
  readonly api: KubernetesApi
  private readonly ns: string
  readonly card: GraphicsCardKind | null
  readonly trusts = true
  private readonly settings: PodSettings
  private readonly accessMode: 'ReadWriteOncePod' | 'ReadWriteOnce'
  private readonly restartWaitMs: number
  private readonly stopMarginMs: number
  private readonly egress: KubernetesEgress
  /** RuntimeClasses read and found to sandbox their pods (`sandboxedRuntimeOnly`). */
  private readonly sandboxedClasses = new Set<string>()

  constructor(private readonly o: KubernetesRunnerHostOptions) {
    if (!DNS_LABEL.test(o.namespace)) throw new Error('kubernetes: namespace must be a DNS label')
    if (!DNS_LABEL.test(o.service)) throw new Error('kubernetes: service must be a DNS label')
    if (!DNS_SUBDOMAIN.test(o.storageClass)) throw new Error('kubernetes: storageClass must be a StorageClass name')
    if (!DNS_SUBDOMAIN.test(o.snapshotClass)) throw new Error('kubernetes: snapshotClass must be a VolumeSnapshotClass name')
    const clusterDomain = o.clusterDomain ?? 'cluster.local'
    if (!DNS_SUBDOMAIN.test(clusterDomain)) throw new Error('kubernetes: clusterDomain must be a DNS name')
    const g = o.graphics
    if (g && (!isLabelKey(g.resource) || !g.resource.includes('/'))) throw new Error('kubernetes: graphics.resource must be the name of a resource such as nvidia.com/gpu')
    if (g?.pool && (!isLabelKey(g.pool.key) || !LABEL_NAME.test(g.pool.value))) throw new Error('kubernetes: graphics.pool must be a label key and value')
    if (g?.runtimeClass && !DNS_SUBDOMAIN.test(g.runtimeClass)) throw new Error('kubernetes: graphics.runtimeClass must be a RuntimeClass name')
    this.card = g?.card ?? null
    if (o.hostPool && (!isLabelKey(o.hostPool.key) || !LABEL_NAME.test(o.hostPool.value))) throw new Error('kubernetes: hostPool must be a label key and value')
    const grace = o.terminationGraceSeconds ?? 30
    if (!Number.isInteger(grace) || grace < 1 || grace > 3600) throw new Error('kubernetes: terminationGraceSeconds must be from 1 to 3600')
    if (o.guestUserNamespaces && o.userNamespaces) throw new Error('kubernetes: guestUserNamespaces is for a runtime that refuses pod user namespaces; it does not go with userNamespaces')
    if (o.guestUserNamespaces && o.nodeProfiles === 'localhost') throw new Error("kubernetes: guestUserNamespaces runs the runner's container without a seccomp profile; it does not go with nodeProfiles localhost")
    const m = o.egress?.module
    if (!m || typeof m.gatewayEnv !== 'function' || typeof m.runnerProxyEnv !== 'function' || !Number.isInteger(m.GATEWAY_PORT) || m.GATEWAY_PORT < 1 || m.GATEWAY_PORT > 65_535 || !Array.isArray(m.GATEWAY_COMMAND) || typeof m.GATEWAY_WORKDIR !== 'string') {
      throw new Error("kubernetes: egress must hold RUN-09's docker-egress.ts (loadEgressGatewayModule): every runner sits behind its gateway")
    }
    this.egress = o.egress
    const conn = kubernetesConnection(o.api, o.env ?? process.env, o.serviceAccountDir ?? SERVICE_ACCOUNT_DIR)
    this.api = new KubernetesApi(conn.url, conn.tokenFile, conn.caFile, o.credentialRefreshMs ?? 60_000)
    this.region = o.region
    this.ns = o.namespace
    this.accessMode = o.volumeAccessMode ?? 'ReadWriteOncePod'
    this.restartWaitMs = o.restartWaitMs ?? 10_000
    this.stopMarginMs = o.stopMarginMs ?? 10_000
    this.settings = { namespace: o.namespace, service: o.service, clusterDomain, userNamespaces: o.userNamespaces, nodeProfiles: o.nodeProfiles, guestUserNamespaces: o.guestUserNamespaces === true, hostPool: o.hostPool, graphics: g ?? null, terminationGraceSeconds: grace }
  }

  /** The DNS suffix the adapter's runner domain must be: `<service>.<namespace>.svc.<cluster domain>`. */
  get runnerDomain(): string {
    return `${this.settings.service}.${this.ns}.svc.${this.settings.clusterDomain}`
  }

  // ── paths ──

  private core(kind: string, name?: string): string {
    return `/api/v1/namespaces/${this.ns}/${kind}${name ? `/${encodeURIComponent(name)}` : ''}`
  }

  private snapshots(name?: string): string {
    return `${SNAPSHOT_API}/namespaces/${this.ns}/volumesnapshots${name ? `/${encodeURIComponent(name)}` : ''}`
  }

  private networkPolicies(name?: string): string {
    return `${NETWORK_API}/namespaces/${this.ns}/networkpolicies${name ? `/${encodeURIComponent(name)}` : ''}`
  }

  private baseLabels(): Record<string, string> {
    return { [BINDING_LABELS.partOf]: PART_OF, [BINDING_LABELS.managedBy]: MANAGED_BY }
  }

  /** GET that answers null for a 404 NotFound. */
  private async find<T>(what: string, path: string, c: HostCall): Promise<T | null> {
    try {
      return await this.api.send<T>(what, 'GET', path, { signal: c.signal })
    } catch (err) {
      if (err instanceof RunnerHostError && err.code === 'not_found') return null
      throw err
    }
  }

  private async list<T>(what: string, path: string, selector: string, c: HostCall): Promise<T[]> {
    const out: T[] = []
    let next: string | undefined
    for (let page = 0; page < 1000; page++) {
      const query: Record<string, string> = { labelSelector: selector, limit: '500' }
      if (next) query.continue = next
      const list = await this.api.send<List<T>>(what, 'GET', path, { signal: c.signal, query })
      out.push(...(list.items ?? []))
      next = list.metadata?.continue
      if (!next) return out
    }
    throw new RunnerHostError('unavailable', `kubernetes: ${what}: the list did not end`)
  }

  private async remove(what: string, path: string, c: HostCall, options: Record<string, unknown> = {}): Promise<void> {
    await this.api.send(what, 'DELETE', path, { signal: c.signal, body: deleteOptions(options) })
  }

  /**
   * With `sandboxedRuntimeOnly`, refuses (`invalid`) a runtime class that is missing or whose handler runs pods on the
   * node's own kernel. With `guestUserNamespaces`, on every environment, also one whose handler is not known to keep a
   * privileged container inside the pod's own guest kernel (`GUEST_KERNEL_HANDLERS`): the pod is about to carry one. A
   * class found good is remembered (a RuntimeClass's handler cannot change); the others are read again next time. A 403
   * (no `get` on the class) is `unauthorized`, as for any call. A sandbox with a graphics card may have a class of its own, whose pods carry no such container.
   */
  private async checkRuntimeClass(request: HostSandboxRequest, what: string, c: HostCall): Promise<void> {
    const ofCard = request.hasCard ? this.settings.graphics?.runtimeClass : null
    // its gateway runs in the runners' class
    if (ofCard) await this.checkClass(ofCard, false, 'RUNNER_K8S_GPU_RUNTIME_CLASS', what, c)
    await this.checkClass(request.runtimeClass, this.settings.guestUserNamespaces === true, 'RUNNER_K8S_RUNTIME_CLASS', what, c)
  }

  private async checkClass(runtimeClass: string, guest: boolean, setting: string, what: string, c: HostCall): Promise<void> {
    if ((!this.o.sandboxedRuntimeOnly && !guest) || this.sandboxedClasses.has(`${runtimeClass} ${guest}`)) return
    const rc = await this.find<{ handler?: unknown }>(`${what}: read runtime class ${runtimeClass}`, `${NODE_API}/runtimeclasses/${encodeURIComponent(runtimeClass)}`, c)
    if (!rc) invalid(`${what}: runtime class ${runtimeClass} does not exist on the cluster (runner-hosts creates it with the runner node pool)`)
    const handler = typeof rc.handler === 'string' ? rc.handler : ''
    if (!DNS_LABEL.test(handler)) invalid(`${what}: runtime class ${runtimeClass} names no valid handler`)
    if (HOST_KERNEL_HANDLERS.includes(handler)) {
      invalid(`${what}: runtime class ${runtimeClass} runs pods with the ${handler} handler, on the node's own kernel, which staging and production do not allow; point ${setting} at the cloud's sandboxed class (runner-hosts' runtime_class_name)`)
    }
    if (guest && !GUEST_KERNEL_HANDLERS.includes(handler)) {
      invalid(`${what}: runtime class ${runtimeClass} runs pods with the ${handler} handler, which is not known to keep a privileged container inside the pod's own guest kernel; RUNNER_K8S_GUEST_USER_NAMESPACES is for ${GUEST_KERNEL_HANDLERS.join(', ')} only`)
    }
    this.sandboxedClasses.add(`${runtimeClass} ${guest}`)
  }

  // ── volumes ──

  private volumeOf(pvc: Obj): HostVolume {
    return { name: pvc.metadata.name, sizeGiB: gibOf(pvc.spec?.resources?.requests?.storage), encryptionKeyId: pvc.metadata.annotations?.[ANNOTATIONS.encryptionKeyId] ?? '', labels: adapterLabels(pvc.metadata.labels) }
  }

  private claim(volume: HostVolume, dataSource?: string): Record<string, unknown> {
    checkName('volume', volume.name)
    if (!Number.isInteger(volume.sizeGiB) || volume.sizeGiB < 1 || volume.sizeGiB > 65_536) invalid('a volume size must be a whole number of GiB from 1')
    if (typeof volume.encryptionKeyId !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(volume.encryptionKeyId)) invalid('encryptionKeyId is required (printable, no spaces)')
    return {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: { name: volume.name, namespace: this.ns, labels: { ...checkLabels(volume.labels), ...this.baseLabels() }, annotations: { [ANNOTATIONS.encryptionKeyId]: volume.encryptionKeyId } },
      spec: {
        accessModes: [this.accessMode],
        volumeMode: 'Filesystem',
        storageClassName: this.o.storageClass,
        resources: { requests: { storage: `${volume.sizeGiB}Gi` } },
        ...(dataSource ? { dataSource: { apiGroup: 'snapshot.storage.k8s.io', kind: 'VolumeSnapshot', name: dataSource } } : {}),
      },
    }
  }

  async getVolume(name: string, c: HostCall): Promise<HostVolume | null> {
    if (!isObjectName(name)) return null
    const pvc = await this.find<Obj>(`get volume ${name}`, this.core('persistentvolumeclaims', name), c)
    return pvc ? this.volumeOf(pvc) : null
  }

  async createVolume(volume: HostVolume, c: HostCall): Promise<HostVolume> {
    const body = this.claim(volume)
    const pvc = await this.api.send<Obj>(`create volume ${volume.name}`, 'POST', this.core('persistentvolumeclaims'), { signal: c.signal, body })
    return this.volumeOf(pvc)
  }

  async deleteVolume(name: string, c: HostCall): Promise<void> {
    const what = `delete volume ${name}`
    if (!isObjectName(name)) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such volume`)
    const pvc = await this.find<Obj>(what, this.core('persistentvolumeclaims', name), c)
    if (!pvc) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such volume`)
    if (pvc.metadata.deletionTimestamp) return
    // A sandbox's volume stays while the sandbox exists, running or stopped (the mock host's rule, and the claim's
    // own protection finalizer would only hold the deletion until its pods are gone): its runner pod or its spec. An
    // egress gateway carries the claim's label for the workspace's policy but never mounts the claim; one still
    // stopping after its sandbox has gone does not hold the volume.
    const selector = `${BINDING_LABELS.volume}=${name}`
    const [pods, specs] = await Promise.all([
      this.api.send<List<Obj>>(what, 'GET', this.core('pods'), { signal: c.signal, query: { labelSelector: `${selector},${RUNNER_APP_LABEL.key}=${RUNNER_APP_LABEL.value}`, limit: '1' } }),
      this.api.send<List<Obj>>(what, 'GET', this.core('configmaps'), { signal: c.signal, query: { labelSelector: selector, limit: '1' } }),
    ])
    const user = pods.items?.[0] ?? specs.items?.[0]
    if (user) throw new RunnerHostError('conflict', `kubernetes: ${what}: sandbox ${user.metadata.labels?.[BINDING_LABELS.sandbox] ?? user.metadata.name} still uses it`)
    const uid = pvc.metadata.uid ?? ''
    const pvName = pvc.spec?.volumeName as string | undefined
    if (this.o.reclaim === 'retain' && pvName) {
      const pv = await this.find<Obj>(`${what}: get its persistent volume`, `/api/v1/persistentvolumes/${encodeURIComponent(pvName)}`, c)
      if (pv && pv.spec?.persistentVolumeReclaimPolicy !== 'Delete') {
        const ref = pv.spec?.claimRef ?? {}
        if (ref.namespace !== this.ns || ref.name !== name || ref.uid !== uid) throw new RunnerHostError('conflict', `kubernetes: ${what}: its persistent volume is bound to another claim; not changing it`)
        await this.patchToDelete(`${what}: let its persistent volume go with it`, `/api/v1/persistentvolumes/${encodeURIComponent(pvName)}`, '/spec/claimRef/uid', uid, '/spec/persistentVolumeReclaimPolicy', c)
      }
    }
    await this.remove(what, this.core('persistentvolumeclaims', name), c, { preconditions: { uid } })
  }

  /** A JSON patch that sets `field` to Delete only while `refPath` still holds `uid` (a failed test is a conflict). */
  private async patchToDelete(what: string, path: string, refPath: string, uid: string, field: string, c: HostCall): Promise<void> {
    const body = [
      { op: 'test', path: refPath, value: uid },
      { op: 'replace', path: field, value: 'Delete' },
    ]
    try {
      await this.api.send(what, 'PATCH', path, { signal: c.signal, body, contentType: 'application/json-patch+json' })
    } catch (err) {
      if (err instanceof RunnerHostError && err.code === 'invalid') throw new RunnerHostError('conflict', `${err.message} (the object changed)`)
      throw err
    }
  }

  // ── secret files ──

  async putSecretFiles(secret: HostSecretFiles, c: HostCall): Promise<void> {
    checkName('secret', secret.name)
    if (secret.files === null || typeof secret.files !== 'object') invalid('secret files must be an object')
    const data: Record<string, string> = {}
    let size = 0
    for (const [file, content] of Object.entries(secret.files)) {
      if (!SECRET_KEY.test(file) || file === '.' || file === '..') invalid('a secret file name is not allowed')
      if (typeof content !== 'string') invalid(`secret file ${file} is not text`)
      data[file] = Buffer.from(content, 'utf8').toString('base64')
      size += data[file].length
    }
    if (size > 900 * 1024) invalid('the secret files are larger than Kubernetes keeps in one Secret')
    const body = { apiVersion: 'v1', kind: 'Secret', type: 'Opaque', metadata: { name: secret.name, namespace: this.ns, labels: { ...checkLabels(secret.labels), ...this.baseLabels() } }, data }
    const what = `put secret ${secret.name}`
    for (let attempt = 0; ; attempt++) {
      try {
        await this.api.send(what, 'POST', this.core('secrets'), { signal: c.signal, body })
        return
      } catch (err) {
        if (!(err instanceof RunnerHostError && err.code === 'conflict')) throw err
      }
      try {
        // An update without a resourceVersion replaces the Secret whatever its version.
        await this.api.send(what, 'PUT', this.core('secrets', secret.name), { signal: c.signal, body })
        return
      } catch (err) {
        if (!(err instanceof RunnerHostError && err.code === 'not_found') || attempt > 0) throw err
      }
    }
  }

  async deleteSecretFiles(name: string, c: HostCall): Promise<void> {
    if (!isObjectName(name)) throw new RunnerHostError('not_found', `kubernetes: delete secret ${name}: no such secret`)
    await this.remove(`delete secret ${name}`, this.core('secrets', name), c)
  }

  // ── sandboxes ──

  private specObject(r: HostSandboxRequest): Record<string, unknown> {
    return {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: r.name, namespace: this.ns, labels: { ...r.labels, ...this.baseLabels(), [BINDING_LABELS.spec]: 'true', [BINDING_LABELS.volume]: r.volume.name } },
      immutable: true,
      data: { [SPEC_KEY]: JSON.stringify({ version: SPEC_VERSION, request: r }) },
    }
  }

  private requestOf(spec: Obj): HostSandboxRequest {
    let parsed: { version?: number; request?: HostSandboxRequest }
    try {
      parsed = JSON.parse(spec.data?.[SPEC_KEY] ?? '')
    } catch {
      invalid(`the spec of sandbox ${spec.metadata.name} cannot be read`)
    }
    if (parsed.version !== SPEC_VERSION || !parsed.request) invalid(`the spec of sandbox ${spec.metadata.name} is of another version`)
    checkSandboxRequest(parsed.request, this.settings)
    return parsed.request
  }

  private specOwner(spec: Obj): { name: string; uid: string } {
    return { name: spec.metadata.name, uid: spec.metadata.uid ?? '' }
  }

  /** The runner pod, whose gateway's Service is at `gatewayIp` and whose direct hosts are at `direct` (`resolveDirectHosts`). */
  private async createPod(r: HostSandboxRequest, spec: Obj, c: HostCall, gatewayIp: string, direct: ReadonlyArray<{ host: string; addresses: string[] }>): Promise<Pod> {
    const aliases = runnerHostAliases([{ host: gatewayDnsName(r.name, this.settings), addresses: [gatewayIp] }, ...direct])
    const body = podManifest(r, this.settings, this.specOwner(spec), runnerEgressEnv(r, this.settings, this.egress), aliases)
    return this.api.send<Pod>(`create pod ${r.name}`, 'POST', this.core('pods'), { signal: c.signal, body })
  }

  /**
   * The addresses of a runner's direct hosts, for its host entries (a runner pod has no resolver): `unavailable`, naming
   * the variable, when one does not resolve, and before anything is written, so a create leaves nothing behind.
   */
  private async resolveDirectHosts(r: HostSandboxRequest, what: string, c: HostCall): Promise<Array<{ host: string; addresses: string[] }>> {
    const resolve = this.o.resolveHost ?? lookupAll
    const out: Array<{ host: string; addresses: string[] }> = []
    for (const { key, host } of directHostsOf(r.env)) {
      if (isIP(host)) continue
      let found: string[]
      try {
        found = await resolve(host, c.signal)
      } catch (err) {
        if (c.signal.aborted) throw new RunnerHostError('timeout', `kubernetes: ${what}: the deadline passed`)
        throw new RunnerHostError('unavailable', `kubernetes: ${what}: the host of ${key} does not resolve from platform-api (${lookupFailure(err)}); a runner pod has no resolver, so its host entries come from here`)
      }
      const addresses = [...new Set(found.filter((a) => typeof a === 'string' && isIP(a) !== 0))].slice(0, MAX_HOST_ADDRESSES)
      if (addresses.length === 0) throw new RunnerHostError('unavailable', `kubernetes: ${what}: the host of ${key} has no address from platform-api; a runner pod has no resolver, so its host entries come from here`)
      out.push({ host, addresses })
    }
    return out
  }

  private async createGatewayPod(r: HostSandboxRequest, spec: Obj, c: HostCall): Promise<Pod> {
    const body = gatewayPodManifest(r, this.settings, this.egress, this.specOwner(spec))
    return this.api.send<Pod>(`create egress gateway ${gatewayNameOf(r.name)}`, 'POST', this.core('pods'), { signal: c.signal, body })
  }

  /** The claim of a sandbox's volume (it owns the workspace's egress policy); not_found when it is missing or going. */
  private async claimOf(volume: string, what: string, c: HostCall): Promise<Obj> {
    const pvc = await this.find<Obj>(what, this.core('persistentvolumeclaims', volume), c)
    if (!pvc || pvc.metadata.deletionTimestamp || !pvc.metadata.uid) throw new RunnerHostError('not_found', `kubernetes: ${what}: no volume ${volume}`)
    return pvc
  }

  /**
   * The workspace's NetworkPolicy: created when missing, replaced when it is not the one the binding makes (an older
   * version's, or one owned by a claim of the same name that was deleted, which the garbage collector would remove).
   */
  private async ensureEgressPolicy(volume: string, pvc: Obj, c: HostCall): Promise<void> {
    const name = egressPolicyNameOf(volume)
    const what = `egress policy ${name}`
    const body = egressPolicyManifest(volume, this.settings, this.egress, { name: volume, uid: pvc.metadata.uid ?? '' })
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.api.send(`create ${what}`, 'POST', this.networkPolicies(), { signal: c.signal, body })
        return
      } catch (err) {
        if (!(err instanceof RunnerHostError && err.code === 'conflict')) throw err
      }
      const existing = await this.find<Obj>(`get ${what}`, this.networkPolicies(name), c)
      if (!existing) continue // collected meanwhile: create it again
      if (existing.metadata.labels?.[BINDING_LABELS.managedBy] !== MANAGED_BY) throw new RunnerHostError('conflict', `kubernetes: ${what}: a NetworkPolicy of that name is not the binding's; not changing it`)
      if (ownedBy(existing, pvc) && canonical(existing.spec) === canonical(body.spec)) return
      try {
        await this.api.send(`update ${what}`, 'PUT', this.networkPolicies(name), { signal: c.signal, body: { ...body, metadata: { ...body.metadata, resourceVersion: existing.metadata.resourceVersion } } })
        return
      } catch (err) {
        if (!(err instanceof RunnerHostError && (err.code === 'conflict' || err.code === 'not_found'))) throw err
      }
    }
    throw new RunnerHostError('conflict', `kubernetes: ${what}: it changed while being written; start again`)
  }

  /**
   * The gateway's Service and its cluster address. One an earlier spec of the same name left (the garbage collector
   * would remove it) is replaced, and so is a headless one (an earlier version's: a Service's cluster address cannot be
   * changed in place).
   */
  private async ensureGatewayService(r: HostSandboxRequest, spec: Obj, c: HostCall): Promise<string> {
    const name = gatewayNameOf(r.name)
    const what = `egress gateway service ${name}`
    const body = gatewayServiceManifest(r, this.settings, this.egress, this.specOwner(spec))
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const created = await this.api.send<Obj>(`create ${what}`, 'POST', this.core('services'), { signal: c.signal, body })
        const ip = clusterIpOf(created)
        if (ip) return ip
        throw new RunnerHostError('unavailable', `kubernetes: create ${what}: the API gave the Service no cluster address`)
      } catch (err) {
        if (!(err instanceof RunnerHostError && err.code === 'conflict')) throw err
      }
      const existing = await this.find<Obj>(`get ${what}`, this.core('services', name), c)
      if (!existing) continue
      if (existing.metadata.labels?.[BINDING_LABELS.sandbox] !== r.name || existing.metadata.labels?.[BINDING_LABELS.managedBy] !== MANAGED_BY) {
        throw new RunnerHostError('conflict', `kubernetes: ${what}: a Service of that name is not this sandbox's; not changing it`)
      }
      const ip = clusterIpOf(existing)
      if (ownedBy(existing, spec) && ip) return ip
      await this.remove(`${what}: remove the one ${ip ? 'an earlier spec left' : 'without a cluster address'}`, this.core('services', name), c, { preconditions: { uid: existing.metadata.uid } }).catch(ignoreGone)
    }
    throw new RunnerHostError('conflict', `kubernetes: ${what}: it changed while being written; start again`)
  }

  async createSandbox(request: HostSandboxRequest, c: HostCall): Promise<HostSandbox> {
    checkSandboxRequest(request, this.settings)
    // Every variable the binding adds is worked out before the first call: one docker-egress.ts refuses creates nothing.
    gatewayEnvOf(request, this.egress)
    runnerEgressEnv(request, this.settings, this.egress)
    const what = `create sandbox ${request.name}`
    await this.checkRuntimeClass(request, what, c)
    const pvc = await this.claimOf(request.volume.name, what, c)
    const direct = await this.resolveDirectHosts(request, what, c)
    const spec = await this.api.send<Obj>(what, 'POST', this.core('configmaps'), { signal: c.signal, body: this.specObject(request) })
    const created: Array<{ path: string; options: Record<string, unknown> }> = []
    let gateway: Pod
    let pod: Pod
    try {
      // The workspace's policy, the gateway's name and the gateway before the runner, whose proxy they are.
      await this.ensureEgressPolicy(request.volume.name, pvc, c)
      const gatewayIp = await this.ensureGatewayService(request, spec, c)
      created.push({ path: this.core('services', gatewayNameOf(request.name)), options: {} })
      gateway = await this.createGatewayPod(request, spec, c)
      created.push({ path: this.core('pods', gatewayNameOf(request.name)), options: { gracePeriodSeconds: 1, preconditions: { uid: gateway.metadata.uid } } })
      pod = await this.createPod(request, spec, c, gatewayIp, direct)
    } catch (err) {
      // A refused policy, Service, gateway or pod leaves nothing of the sandbox behind (a later create starts clean;
      // the workspace's policy stays with its claim). So does a conflict: this create made the spec, so an object in
      // the way (a NetworkPolicy, Service or pod of that name that is not the binding's) means the sandbox cannot be
      // finished, and a spec left behind would read as a stopped sandbox to the adapter, which would keep its secrets.
      // After a timeout or an outage the objects may exist, so the spec stays: the adapter's getSandbox sees the
      // sandbox, and startSandbox creates whatever is missing.
      if (err instanceof RunnerHostError && ['quota', 'invalid', 'unauthorized', 'conflict'].includes(err.code)) {
        const cleanup = { signal: AbortSignal.timeout(5_000) }
        for (const o of created.reverse()) await this.remove(`${what}: undo`, o.path, cleanup, o.options).catch(() => {})
        await this.remove(`${what}: remove the spec`, this.core('configmaps', request.name), cleanup, { preconditions: { uid: spec.metadata.uid } }).catch(() => {})
      }
      throw err
    }
    return sandboxOf(request.name, pod, spec, gateway) as HostSandbox
  }

  /**
   * The runner pod, the spec and the gateway pod of a sandbox (each null when absent or not the binding's), and
   * whether a pod of the gateway's name is there that is not this sandbox's gateway (it is in the way).
   */
  private async parts(name: string, c: HostCall): Promise<[Pod | null, Obj | null, Pod | null, boolean]> {
    const what = `get sandbox ${name}`
    const [pod, found, gateway] = await Promise.all([
      this.find<Pod>(what, this.core('pods', name), c),
      this.find<Obj>(what, this.core('configmaps', name), c),
      this.find<Pod>(what, this.core('pods', gatewayNameOf(name)), c),
    ])
    const own = gateway && gateway.metadata.labels?.[BINDING_LABELS.sandbox] === name ? gateway : null
    return [pod, found && found.metadata.labels?.[BINDING_LABELS.spec] === 'true' ? found : null, own, gateway !== null && own === null]
  }

  async getSandbox(name: string, c: HostCall): Promise<HostSandbox | null> {
    if (!isObjectName(name)) return null
    const [pod, spec, gateway] = await this.parts(name, c)
    return sandboxOf(name, pod, spec, gateway)
  }

  /** Deletes an ended or left-behind pod (nothing runs in it, or nothing should: a short grace); gone already is fine. */
  private async removePod(what: string, pod: Pod, c: HostCall): Promise<void> {
    await this.remove(what, this.core('pods', pod.metadata.name), c, { gracePeriodSeconds: 1, preconditions: { uid: pod.metadata.uid } }).catch(ignoreGone)
  }

  async startSandbox(name: string, c: HostCall): Promise<void> {
    const what = `start sandbox ${name}`
    if (!isObjectName(name)) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such sandbox`)
    const deadline = Date.now() + this.restartWaitMs
    let gatewayIp: string | null = null
    let direct: Array<{ host: string; addresses: string[] }> | null = null
    for (;;) {
      const [pod, spec, gatewayPod, foreignGateway] = await this.parts(name, c)
      if (!pod && !spec) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such sandbox`)
      if (foreignGateway) throw new RunnerHostError('conflict', `kubernetes: ${what}: a pod named ${gatewayNameOf(name)} is not this sandbox's egress gateway; not changing it`)
      const runner = podState(pod)
      const gateway = podState(gatewayPod, spec)
      if (!spec) {
        if (runner === 'live' && gateway === 'live') return
        throw new RunnerHostError('conflict', `kubernetes: ${what}: ${runner === 'live' ? 'its egress gateway is gone' : 'the pod ended'} and there is no spec to start it from`)
      }
      const request = this.requestOf(spec)
      if (gatewayIp === null) {
        await this.checkRuntimeClass(request, what, c)
        // The workspace's policy and the gateway's Service on every start: one someone removed comes back.
        await this.ensureEgressPolicy(request.volume.name, await this.claimOf(request.volume.name, what, c), c)
        gatewayIp = await this.ensureGatewayService(request, spec, c)
      }
      // The gateway first: the runner's proxy variables name it.
      let gatewayUp = gateway === 'live'
      if (gateway === 'absent') {
        try {
          await this.createGatewayPod(request, spec, c)
          gatewayUp = true
        } catch (err) {
          // Created meanwhile (another start): look again, after the pause below.
          if (!(err instanceof RunnerHostError && err.code === 'conflict')) throw err
        }
      } else if ((gateway === 'ended' || gateway === 'stale') && gatewayPod) {
        await this.removePod(`${what}: remove the ${gateway} egress gateway`, gatewayPod, c)
      }
      if (runner === 'live' && gatewayUp) return
      if (runner === 'absent' && gatewayUp) {
        // The direct hosts' addresses as they are now: a wake picks up a Service made again since.
        direct ??= await this.resolveDirectHosts(request, what, c)
        try {
          await this.createPod(request, spec, c, gatewayIp, direct)
          return
        } catch (err) {
          // Created meanwhile: look again, after the pause below.
          if (!(err instanceof RunnerHostError && err.code === 'conflict')) throw err
        }
      }
      if (runner === 'ended' && pod) await this.removePod(`${what}: remove the ended pod`, pod, c)
      // A stopping pod (runner or gateway), or one another start is creating, is waited for, briefly.
      if (Date.now() >= deadline) throw new RunnerHostError('conflict', `kubernetes: ${what}: the previous pod is still stopping (or another start is under way); start again once it has stopped`)
      await pause(250, c.signal)
    }
  }

  async stopSandbox(name: string, graceSeconds: number, c: HostCall): Promise<void> {
    const what = `stop sandbox ${name}`
    if (!isObjectName(name)) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such sandbox`)
    // Never 0: a zero grace force-deletes the pod object while its containers may still run (and hold the volume).
    const grace = Math.max(1, Math.min(3600, Math.floor(Number.isFinite(graceSeconds) ? graceSeconds : 30)))
    let runner: Pod | null = null
    try {
      runner = await this.api.send<Pod>(what, 'DELETE', this.core('pods', name), { signal: c.signal, body: deleteOptions({ gracePeriodSeconds: grace }) })
    } catch (err) {
      if (!(err instanceof RunnerHostError && err.code === 'not_found')) throw err
      const spec = await this.find<Obj>(what, this.core('configmaps', name), c)
      if (!spec || spec.metadata.labels?.[BINDING_LABELS.spec] !== 'true') throw err
    }
    // The gateway carries the runner's egress until the runner has stopped (a push it finishes in its grace): wait
    // until the runner pod is gone, at most the grace and a margin, then stop the gateway the same way. The claim, the
    // spec, the gateway's Service and the workspace's policy stay. A failed look while waiting stops the gateway now
    // rather than leaving it behind (only the caller's deadline ends the stop).
    if (runner?.metadata?.uid) {
      await this.waitPodGone(`${what}: wait for it to stop`, name, runner.metadata.uid, grace * 1000 + this.stopMarginMs, c).catch((err: unknown) => {
        if (c.signal.aborted) throw err
      })
    }
    await this.remove(`${what}: its egress gateway`, this.core('pods', gatewayNameOf(name)), c, { gracePeriodSeconds: grace }).catch(ignoreNotFound)
  }

  /** Returns once pod `name` of `uid` is gone (or replaced by another of that name), or after `ms` whatever its state. */
  private async waitPodGone(what: string, name: string, uid: string, ms: number, c: HostCall): Promise<void> {
    const deadline = Date.now() + ms
    for (;;) {
      const pod = await this.find<Pod>(what, this.core('pods', name), c)
      if (!pod || pod.metadata.uid !== uid) return
      const left = deadline - Date.now()
      if (left <= 0) return
      await pause(Math.min(500, left), c.signal)
    }
  }

  async deleteSandbox(name: string, c: HostCall): Promise<void> {
    const what = `delete sandbox ${name}`
    if (!isObjectName(name)) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such sandbox`)
    const gateway = gatewayNameOf(name)
    const [runner, spec, ...egress] = await Promise.allSettled([
      this.remove(what, this.core('pods', name), c),
      this.remove(what, this.core('configmaps', name), c),
      this.remove(`${what}: its egress gateway`, this.core('pods', gateway), c),
      this.remove(`${what}: its egress gateway service`, this.core('services', gateway), c),
    ])
    const other = [runner, spec, ...egress].flatMap((r) => (r.status === 'rejected' && !isNotFound(r.reason) ? [r.reason as unknown] : []))
    if (other.length > 0) throw other[0]
    // The sandbox is its runner pod or its spec: with neither there was none.
    if (runner.status === 'rejected' && spec.status === 'rejected') throw runner.reason
  }

  async listSandboxes(labels: Record<string, string>, c: HostCall): Promise<HostSandbox[]> {
    const selector = labelSelector(labels)
    const join = (extra: string) => (selector ? `${selector},${extra}` : extra)
    const [pods, specs, gateways] = await Promise.all([
      this.list<Pod>('list sandboxes', this.core('pods'), join(`${RUNNER_APP_LABEL.key}=${RUNNER_APP_LABEL.value}`), c),
      this.list<Obj>('list sandboxes', this.core('configmaps'), join(`${BINDING_LABELS.spec}=true`), c),
      this.list<Pod>('list sandboxes', this.core('pods'), join(`${GATEWAY_APP_LABEL.key}=${GATEWAY_APP_LABEL.value}`), c),
    ])
    const gatewayOf = new Map<string, Pod>()
    for (const g of gateways) {
      const sandbox = g.metadata.labels?.[BINDING_LABELS.sandbox]
      if (sandbox && g.metadata.name === gatewayNameOf(sandbox)) gatewayOf.set(sandbox, g)
    }
    const byName = new Map<string, { pod: Pod | null; spec: Obj | null }>()
    for (const p of pods) byName.set(p.metadata.name, { pod: p, spec: null })
    for (const s of specs) byName.set(s.metadata.name, { pod: byName.get(s.metadata.name)?.pod ?? null, spec: s })
    const out: HostSandbox[] = []
    for (const [name, { pod, spec }] of byName) {
      const sandbox = sandboxOf(name, pod, spec, gatewayOf.get(name) ?? null)
      if (sandbox) out.push(sandbox)
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  // ── snapshots ──

  private snapshotOf(vs: Obj): HostSnapshot {
    let tags: Record<string, string> = {}
    try {
      const parsed = JSON.parse(vs.metadata.annotations?.[ANNOTATIONS.snapshotTags] ?? '{}') as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) tags = Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'string')) as Record<string, string>
    } catch {
      tags = {}
    }
    return {
      name: vs.metadata.name,
      volumeName: (vs.spec?.source?.persistentVolumeClaimName as string | undefined) ?? vs.metadata.labels?.[BINDING_LABELS.volume] ?? '',
      region: this.region,
      createdAt: isoOf(vs.metadata.creationTimestamp) ?? new Date(0).toISOString(),
      tags,
    }
  }

  async createSnapshot(snapshot: { name: string; volumeName: string; tags: Record<string, string> }, c: HostCall): Promise<HostSnapshot> {
    checkName('snapshot', snapshot.name)
    const what = `create snapshot ${snapshot.name}`
    if (!isObjectName(snapshot.volumeName)) throw new RunnerHostError('not_found', `kubernetes: ${what}: no volume ${snapshot.volumeName}`)
    const tags = snapshot.tags ?? {}
    if (typeof tags !== 'object' || Object.values(tags).some((v) => typeof v !== 'string')) invalid('snapshot tags must be strings')
    const annotation = JSON.stringify(tags)
    if (annotation.length > 16 * 1024) invalid('snapshot tags are too large')
    const claim = await this.find<Obj>(what, this.core('persistentvolumeclaims', snapshot.volumeName), c)
    if (!claim) throw new RunnerHostError('not_found', `kubernetes: ${what}: no volume ${snapshot.volumeName}`)
    // The runner classes bind on first use (WaitForFirstConsumer): a claim no pod has mounted has no disk yet, and the
    // snapshot controller would accept the object and then fail it ("not yet bound"), leaving a snapshot that restores nothing.
    if (claim.status?.phase !== 'Bound') invalid(`${what}: volume ${snapshot.volumeName} is ${claim.status?.phase ?? 'Pending'}, not Bound; no runner has used it yet, so there is nothing to snapshot`)
    const body = {
      apiVersion: 'snapshot.storage.k8s.io/v1',
      kind: 'VolumeSnapshot',
      metadata: { name: snapshot.name, namespace: this.ns, labels: { ...this.baseLabels(), [BINDING_LABELS.volume]: snapshot.volumeName }, annotations: { [ANNOTATIONS.snapshotTags]: annotation } },
      spec: { volumeSnapshotClassName: this.o.snapshotClass, source: { persistentVolumeClaimName: snapshot.volumeName } },
    }
    return this.snapshotOf(await this.api.send<Obj>(what, 'POST', this.snapshots(), { signal: c.signal, body }))
  }

  async getSnapshot(name: string, c: HostCall): Promise<HostSnapshot | null> {
    if (!isObjectName(name)) return null
    const vs = await this.find<Obj>(`get snapshot ${name}`, this.snapshots(name), c)
    return vs ? this.snapshotOf(vs) : null
  }

  async listSnapshots(volumeName: string, c: HostCall): Promise<HostSnapshot[]> {
    if (!isObjectName(volumeName)) return []
    const items = await this.list<Obj>(`list snapshots of ${volumeName}`, this.snapshots(), `${BINDING_LABELS.volume}=${volumeName},${BINDING_LABELS.managedBy}=${MANAGED_BY}`, c)
    return items.map((vs) => this.snapshotOf(vs)).filter((s) => s.volumeName === volumeName)
  }

  async deleteSnapshot(name: string, c: HostCall): Promise<void> {
    const what = `delete snapshot ${name}`
    if (!isObjectName(name)) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such snapshot`)
    const vs = await this.find<Obj>(what, this.snapshots(name), c)
    if (!vs) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such snapshot`)
    if (vs.metadata.deletionTimestamp) return
    const uid = vs.metadata.uid ?? ''
    if (this.o.reclaim === 'retain') {
      const contentName = vs.status?.boundVolumeSnapshotContentName as string | undefined
      if (!contentName) {
        // Not cut yet: its content (and the cloud snapshot) would be created after the object is gone, and retained.
        if (!vs.status?.error) throw new RunnerHostError('unavailable', `kubernetes: ${what}: the snapshot is still being taken; delete it once it is bound`)
      } else {
        const path = `${SNAPSHOT_API}/volumesnapshotcontents/${encodeURIComponent(contentName)}`
        const content = await this.find<Obj>(`${what}: get its content`, path, c)
        if (content && content.spec?.deletionPolicy !== 'Delete') {
          const ref = content.spec?.volumeSnapshotRef ?? {}
          if (ref.namespace !== this.ns || ref.name !== name || ref.uid !== uid) throw new RunnerHostError('conflict', `kubernetes: ${what}: its content is bound to another snapshot; not changing it`)
          await this.patchToDelete(`${what}: let its content go with it`, path, '/spec/volumeSnapshotRef/uid', uid, '/spec/deletionPolicy', c)
        }
      }
    }
    await this.remove(what, this.snapshots(name), c, { preconditions: { uid } })
  }

  async restoreSnapshot(restore: { snapshotName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume> {
    const what = `restore snapshot ${restore.snapshotName}`
    if (!isObjectName(restore.snapshotName)) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such snapshot`)
    const vs = await this.find<Obj>(what, this.snapshots(restore.snapshotName), c)
    if (!vs || vs.metadata.deletionTimestamp) throw new RunnerHostError('not_found', `kubernetes: ${what}: no such snapshot`)
    if (vs.status?.error) invalid(`${what}: the snapshot failed and cannot be restored`)
    const size = Math.max(restore.volume.sizeGiB, gibOf(vs.status?.restoreSize as string | undefined))
    const body = this.claim({ ...restore.volume, sizeGiB: size }, restore.snapshotName)
    const pvc = await this.api.send<Obj>(`${what} into ${restore.volume.name}`, 'POST', this.core('persistentvolumeclaims'), { signal: c.signal, body })
    return this.volumeOf(pvc)
  }

  async copySnapshot(copy: { snapshotName: string; region: string; name: string }, _c: HostCall): Promise<HostSnapshot> {
    throw new RunnerHostError(
      'invalid',
      `kubernetes: copy snapshot ${copy.snapshotName} to ${copy.region}: a cluster's VolumeSnapshots stay in its region (${this.region}) and this provider makes no cross-region copies, so BACKUP_REGION is not used with RUNNER_PROVIDER=kubernetes`,
    )
  }

  // ── copies for threads (MCH-1) ──

  /**
   * A CSI driver cuts a snapshot in a second or a few. The controller writes `status.creationTime` once the driver has, and
   * `readyToUse` once a volume can be made from it, which may be later.
   */
  readonly copyHoldMaxMs = 10_000

  private copyOf(vs: Obj): HostCopy {
    const message = vs.status?.error?.message as string | undefined
    const isReady = vs.status?.readyToUse === true
    return {
      name: vs.metadata.name,
      createdAt: isoOf(vs.metadata.creationTimestamp) ?? new Date(0).toISOString(),
      isCut: isReady || typeof vs.status?.creationTime === 'string',
      isReady,
      ...(vs.status?.error && !isReady ? { failed: message ?? 'the snapshot failed' } : {}),
    }
  }

  async createCopy(copy: { name: string; volumeName: string }, c: HostCall): Promise<HostCopy> {
    checkName('copy', copy.name)
    const what = `create copy ${copy.name}`
    const claim = isObjectName(copy.volumeName) ? await this.find<Obj>(what, this.core('persistentvolumeclaims', copy.volumeName), c) : null
    if (!claim) throw new RunnerHostError('not_found', `kubernetes: ${what}: no volume ${copy.volumeName}`)
    if (claim.status?.phase !== 'Bound') invalid(`${what}: volume ${copy.volumeName} is ${claim.status?.phase ?? 'Pending'}, not Bound; no runner has used it yet, so there is nothing to copy`)
    const body = {
      apiVersion: 'snapshot.storage.k8s.io/v1',
      kind: 'VolumeSnapshot',
      metadata: { name: copy.name, namespace: this.ns, labels: { ...this.baseLabels(), [BINDING_LABELS.copy]: 'thread' } },
      spec: { volumeSnapshotClassName: this.o.snapshotClass, source: { persistentVolumeClaimName: copy.volumeName } },
    }
    return this.copyOf(await this.api.send<Obj>(what, 'POST', this.snapshots(), { signal: c.signal, body }))
  }

  private async copy(what: string, name: string, c: HostCall): Promise<Obj | null> {
    const vs = isObjectName(name) ? await this.find<Obj>(what, this.snapshots(name), c) : null
    return vs?.metadata.labels?.[BINDING_LABELS.copy] ? vs : null
  }

  async getCopy(name: string, c: HostCall): Promise<HostCopy | null> {
    const vs = await this.copy(`get copy ${name}`, name, c)
    return vs ? this.copyOf(vs) : null
  }

  async listCopies(c: HostCall): Promise<HostCopy[]> {
    const items = await this.list<Obj>('list copies', this.snapshots(), `${BINDING_LABELS.copy}=thread,${BINDING_LABELS.managedBy}=${MANAGED_BY}`, c)
    return items.map((vs) => this.copyOf(vs))
  }

  async deleteCopy(name: string, c: HostCall): Promise<void> {
    if (!(await this.copy(`delete copy ${name}`, name, c))) throw new RunnerHostError('not_found', `kubernetes: delete copy ${name}: no such copy`)
    await this.deleteSnapshot(name, c)
  }

  createVolumeFromCopy(from: { copyName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume> {
    return this.restoreSnapshot({ snapshotName: from.copyName, volume: from.volume }, c)
  }
}
