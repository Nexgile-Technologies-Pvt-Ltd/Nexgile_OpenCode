/**
 * OPS-11 M2: both contract suites (`provider-contract.ts`, `volume-snapshots-contract.ts`) through
 * `HostedRunnerProvider` and `KubernetesRunnerHost` on a real cluster, the one `kubectl` points at: a scratch kind
 * cluster set up as in docs/cloud/runner-hosting.md ("On a local cluster (kind)": Calico, the snapshot CRDs and
 * controller, the CSI host path driver, the objects of step 3 and the two NetworkPolicies). kubernetes-host.test.ts
 * runs the same suites against the fake API server on every machine.
 *
 * Skipped with a printed reason unless NEXGILE_K8S_TESTS=1. With it, a missing prerequisite fails the suites:
 * - NEXGILE_K8S_RUNNER_IMAGE: the runner stub (test/fixtures/runner-stub) by digest as the node knows it (the binding
 *   runs images by digest only), for example after
 *     docker save nexgile/runner-stub:dev | docker exec -i <node> ctr -n k8s.io images import -
 *     docker exec <node> ctr -n k8s.io images tag docker.io/nexgile/runner-stub:dev kind.local/nexgile/runner-stub@<digest>
 *   with the index digest the import printed, NEXGILE_K8S_RUNNER_IMAGE=kind.local/nexgile/runner-stub@<digest>.
 * - the objects of step 3: namespace `nexgile-runners` (baseline with the admission policy), RuntimeClass `runc`,
 *   StorageClass and VolumeSnapshotClass `nexgile-runner-volumes` on a CSI driver with snapshots, the Service, and
 *   platform-api's ServiceAccount with its Role and ClusterRole.
 *
 * The binding talks to the API server as platform-api's service account (a `kubectl create token` token, so its Role
 * is what is exercised), with the settings platform-api has on kind: runtime class `runc`, user namespaces on, the
 * host pool label, retain. Four things are the harness's, not the binding's:
 * - The stub image has no egress gateway, so the gateway pods run the stub too, listening on the gateway's port (the
 *   real gateway on kind was checked with RUN-02's image, runner-hosting.md "Runner pods with user namespaces").
 * - A runner's health URL is its pod's address, which only the cluster reaches (and the runner NetworkPolicy admits
 *   only platform-api there): `status` hands the suite a `kubectl port-forward` to the same pod and port instead,
 *   after checking the binding reported that pod's address.
 * - Files reach the volumes through the cluster: `kubectl exec` into the runner (provider suite), and a short-lived
 *   helper pod that mounts the claim (snapshot suite), as uid 10001 under the namespace's pod-security rules. The
 *   snapshot suite's volumes get their helper when made, so each claim is bound before it is snapshotted, as a
 *   runner's first start binds it.
 * - After each test it deletes, through the provider, the runners the test left (a one-node cluster has room for two
 *   runners of a CPU each); the suite would delete them at its end.
 * - The binding resolves a runner's direct hosts (its platform and collector URLs' hosts) for the pod's host entries,
 *   as platform-api does in the cluster; this process runs outside it, so `kindResolve` reads a Service name's cluster
 *   address with kubectl instead. The contract suites' URLs are addresses and need no lookup.
 *
 * After the suites, "a runner's names and processes" (#437) checks inside runner pods, with stand-ins for
 * platform-api's internal listener, the collector and a database: that only the pod's host entries resolve, every
 * other name fails at once, the cluster's DNS cannot be asked, a wake gives the entries again, and the runner's
 * commands stop forking at the class's limit (RLIMIT_NPROC), counted for each pod alone, and that a fork bomb, a
 * memory hog and a `kill -9` of one small runner's main process from its node (`docker exec` into the kind node, so the
 * docker CLI is needed) leave another runner answering its health URL throughout, while the hog is killed at the pod's
 * memory limit and the killed runner reads `failed`. Last, "the namespace's
 * quota" (#437) refuses a create's runner pod with a ResourceQuota: the create fails as `quota`, leaves only the
 * workspace's egress policy, and the same create passes once the quota is lifted.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { contractSpec, runProviderContract } from '../provider-contract.ts'
import { runVolumeCopiesContract, type CopiesHarness } from '../volume-copies-contract.ts'
import { runSnapshotContract } from '../volume-snapshots-contract.ts'
import type { RunnerStatus } from '../provider.ts'
import * as dockerEgress from '../../../../../../infra/runner/security/docker-egress.ts'
import { workspaceGatewayAllowList } from './docker-egress-wiring.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from './hosted-security.ts'
import { HostedProviderError, HostedRunnerProvider } from './hosted.ts'
import { gatewayNameOf, KubernetesRunnerHost, RUNNER_DNS_CONFIG, type EgressGatewayModule } from './kubernetes-host.ts'
import { createRunnerCa, RunnerCaIssuer } from './runner-ca.ts'

const K8S = process.env.NEXGILE_K8S_TESTS === '1'
const SKIP = 'set NEXGILE_K8S_TESTS=1 with kubectl pointing at a scratch kind cluster (docs/cloud/runner-hosting.md) and NEXGILE_K8S_RUNNER_IMAGE'
if (!K8S) console.log(`kubernetes-host.kind: both contract suites and the names, processes, neighbour and quota checks on a real cluster are skipped (${SKIP})`)

const NS = 'nexgile-runners'
const PLATFORM_NS = 'nexgile-platform-api'
const CLASS = 'nexgile-runner-volumes'
const REGION = 'local'
const SECURITY_DIR = resolve(import.meta.dir, '../../../../../../infra/runner/security')
const security = podSecurityFromProfile(JSON.parse(readFileSync(join(SECURITY_DIR, 'profile.json'), 'utf8')) as RunnerProfileShape)
const HELPER_LABEL = 'nexgile.test/kind-volume-helper'

interface Run {
  code: number
  stdout: Uint8Array
  stderr: string
}

async function kubectl(args: string[], o: { stdin?: Uint8Array; timeoutMs?: number } = {}): Promise<Run> {
  const proc = Bun.spawn(['kubectl', ...args], { stdin: o.stdin ?? 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const timer = setTimeout(() => proc.kill(), o.timeoutMs ?? 300_000)
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text(), proc.exited])
    return { code, stdout: new Uint8Array(stdout), stderr }
  } finally {
    clearTimeout(timer)
  }
}

async function kubectlOk(args: string[], o: { stdin?: Uint8Array; timeoutMs?: number } = {}): Promise<string> {
  const r = await kubectl(args, o)
  // kubectl's errors name objects, never a token: they are safe to show
  if (r.code !== 0) throw new Error(`kubectl ${args.slice(0, 3).join(' ')} failed (${r.code}): ${r.stderr.trim().slice(0, 500)}`)
  return new TextDecoder().decode(r.stdout)
}

/** The names the binding asked for (the wake check counts them). */
const resolved: string[] = []

/**
 * platform-api's lookup of a runner's direct host, from outside the cluster: a Service's name
 * (`<service>.<namespace>.svc.cluster.local`) gives its cluster address; any other name does not resolve.
 */
async function kindResolve(host: string): Promise<string[]> {
  resolved.push(host)
  const m = /^([a-z0-9-]+)\.([a-z0-9-]+)\.svc\.cluster\.local$/.exec(host)
  const ip = m ? (await kubectl(['-n', m[2]!, 'get', 'service', m[1]!, '-o', 'jsonpath={.spec.clusterIP}'], { timeoutMs: 30_000 })).stdout : new Uint8Array()
  const address = new TextDecoder().decode(ip).trim()
  if (!address || address === 'None') throw Object.assign(new Error(`${host} does not resolve`), { code: 'ENOTFOUND' })
  return [address]
}

// ── The cluster, platform-api's credentials and the provider (once, shared by both suites) ──────────────────────

interface Setup {
  dir: string
  image: string
  host: KubernetesRunnerHost
  provider: KindProvider
}

/**
 * The gateway pods run the stub (the stub image has no RUN-09 gateway), listening on the gateway's port so the
 * binding's readiness probe and the runner's proxy address are the real ones; the variables are docker-egress.ts's.
 */
const stubGateway: EgressGatewayModule = {
  GATEWAY_PORT: dockerEgress.GATEWAY_PORT,
  GATEWAY_COMMAND: ['/stub/stub.ts'],
  GATEWAY_WORKDIR: '/stub',
  gatewayEnv: (o) => [...dockerEgress.gatewayEnv(o), ['NEXGILE_HEALTH_PORT', String(dockerEgress.GATEWAY_PORT)], ['NEXGILE_RPC_PORT', String(dockerEgress.GATEWAY_PORT + 1)]],
  runnerProxyEnv: dockerEgress.runnerProxyEnv,
}

/** The runner pods' health ports through `kubectl port-forward`, one per pod, started on first use. */
class Forwards {
  private readonly open = new Map<string, { proc: ReturnType<typeof Bun.spawn>; podIp: string; port: number }>()

  async healthUrl(ref: string, reported: string): Promise<string> {
    const pod = JSON.parse(await kubectlOk(['-n', NS, 'get', 'pod', ref, '-o', 'json'])) as { status?: { podIP?: string } }
    const podIp = pod.status?.podIP ?? ''
    const port = Number(new URL(reported).port)
    // What the binding reports is that pod's own address (what platform-api, in the cluster, would call).
    if (!podIp || reported !== `http://${podIp.includes(':') ? `[${podIp}]` : podIp}:${port}/health`) throw new Error(`the binding reported ${reported} for ${ref}, whose pod is at ${podIp || 'no address'}`)
    const known = this.open.get(ref)
    if (known && known.podIp === podIp && known.proc.exitCode === null) return `http://127.0.0.1:${known.port}/health`
    known?.proc.kill()
    const proc = Bun.spawn(['kubectl', '-n', NS, 'port-forward', '--address', '127.0.0.1', `pod/${ref}`, `:${port}`], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const local = await this.localPort(proc)
    this.open.set(ref, { proc, podIp, port: local })
    return `http://127.0.0.1:${local}/health`
  }

  private async localPort(proc: ReturnType<typeof Bun.spawn>): Promise<number> {
    const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader()
    const deadline = Date.now() + 30_000
    let text = ''
    while (Date.now() < deadline) {
      const next = await Promise.race([reader.read(), Bun.sleep(deadline - Date.now()).then(() => null)])
      if (!next || next.done) break
      text += new TextDecoder().decode(next.value)
      const m = /Forwarding from 127\.0\.0\.1:(\d+)/.exec(text)
      if (m) {
        // keep draining kubectl's output so it never blocks on a full pipe
        void (async () => {
          for (;;) if ((await reader.read()).done) return
        })().catch(() => {})
        return Number(m[1])
      }
    }
    proc.kill()
    throw new Error(`kubectl port-forward did not start: ${text.trim() || (await new Response(proc.stderr as ReadableStream<Uint8Array>).text()).trim()}`)
  }

  close(): void {
    for (const f of this.open.values()) f.proc.kill()
    this.open.clear()
  }
}

const forwards = new Forwards()

/** The binding's provider; only `status`'s health URL changes, to the port-forward of the same pod and port. */
class KindProvider extends HostedRunnerProvider {
  override async status(providerRef: string): Promise<RunnerStatus> {
    const s = await super.status(providerRef)
    if (s.phase !== 'running' || !s.endpoint) return s
    return { ...s, endpoint: { ...s.endpoint, healthUrl: await forwards.healthUrl(providerRef, s.endpoint.healthUrl) } }
  }
}

let setupPromise: Promise<Setup> | null = null

function setup(): Promise<Setup> {
  setupPromise ??= (async () => {
    const image = process.env.NEXGILE_K8S_RUNNER_IMAGE?.trim() ?? ''
    const repository = /^([a-z0-9][a-z0-9._/:-]*)@sha256:[0-9a-f]{64}$/.exec(image)?.[1]
    if (!repository) throw new Error(`NEXGILE_K8S_RUNNER_IMAGE must name the runner stub by digest (<repository>@sha256:<64 hex>), not ${JSON.stringify(image)}`)
    const view = JSON.parse(await kubectlOk(['config', 'view', '--raw', '--minify', '-o', 'json'])) as {
      clusters?: Array<{ cluster?: { server?: string; 'certificate-authority-data'?: string; 'certificate-authority'?: string } }>
    }
    const cluster = view.clusters?.[0]?.cluster ?? {}
    if (!cluster.server?.startsWith('https://')) throw new Error('kubectl points at no https API server')
    for (const [kind, name, ns] of [
      ['namespace', NS, ''],
      ['runtimeclass', 'runc', ''],
      ['storageclass', CLASS, ''],
      ['volumesnapshotclass', CLASS, ''],
      ['service', 'nexgile-runners', NS],
      ['serviceaccount', 'platform-api', PLATFORM_NS],
    ] as const) {
      const r = await kubectl([...(ns ? ['-n', ns] : []), 'get', kind, name, '-o', 'name'])
      if (r.code !== 0) throw new Error(`the cluster has no ${kind} ${name}${ns ? ` in ${ns}` : ''} (docs/cloud/runner-hosting.md, kind step 3): ${r.stderr.trim().slice(0, 200)}`)
    }

    const dir = mkdtempSync(join(tmpdir(), 'kind-contract-'))
    chmodSync(dir, 0o700)
    const caFile = join(dir, 'api-ca.pem')
    if (cluster['certificate-authority-data']) writeFileSync(caFile, Buffer.from(cluster['certificate-authority-data'], 'base64'), { mode: 0o600 })
    else if (cluster['certificate-authority']) writeFileSync(caFile, readFileSync(cluster['certificate-authority']), { mode: 0o600 })
    else throw new Error("kubectl's cluster has no certificate authority")
    // platform-api's own service account: the Role and ClusterRole of step 3 are what the binding gets. Never printed.
    const tokenFile = join(dir, 'api-token')
    writeFileSync(tokenFile, (await kubectlOk(['-n', PLATFORM_NS, 'create', 'token', 'platform-api', '--duration=2h'])).trim(), { mode: 0o600 })
    const ca = createRunnerCa({ commonName: 'Nexgile runner CA (kind contract run)' })
    writeFileSync(join(dir, 'ca.crt'), ca.certPem, { mode: 0o600 })
    writeFileSync(join(dir, 'ca.key'), ca.keyPem, { mode: 0o600 })

    const host = new KubernetesRunnerHost({
      api: { url: cluster.server, tokenFile, caFile },
      namespace: NS,
      region: REGION,
      storageClass: CLASS,
      snapshotClass: CLASS,
      service: 'nexgile-runners',
      userNamespaces: true,
      nodeProfiles: 'runtime-default',
      hostPool: { key: 'nexgile.com/host-pool', value: 'runners' },
      reclaim: 'retain',
      terminationGraceSeconds: 30,
      egress: { module: stubGateway, allowList: (list) => workspaceGatewayAllowList('test', list) },
      resolveHost: kindResolve,
    })
    const provider = new KindProvider({
      host,
      env: 'test',
      runnerPlatformUrl: 'http://127.0.0.1:1',
      imageRepository: repository,
      encryptionKeyId: 'kind-no-key',
      runtimeClass: 'runc',
      security,
      tls: new RunnerCaIssuer({ certFile: join(dir, 'ca.crt'), keyFile: join(dir, 'ca.key') }),
      runnerDomain: host.runnerDomain,
      callTimeoutMs: 60_000,
      deleteConfirmMs: 300_000,
      pollMs: 500,
    })
    return { dir, image, host, provider }
  })()
  return setupPromise
}

/**
 * A kind node offers the machine's CPUs (4 on the machine of the recorded run) and a small runner requests a whole one
 * (requests equal limits), so the runners a test leaves running, which the suite deletes only at its end, are deleted
 * after each test through the provider; a later test's runner would otherwise wait for a CPU.
 */
afterEach(async () => {
  const s = setupPromise ? await setupPromise.catch(() => null) : null
  if (!s) return
  for (const m of await s.provider.listManaged()) await s.provider.delete(m.providerRef)
}, 600_000)

function skipOrSetup<T>(build: (s: Setup) => T): () => Promise<T | { skip: string }> {
  return async () => (K8S ? build(await setup()) : { skip: SKIP })
}

// ── The provider suite ─────────────────────────────────────────────────────────────────────────────────────────

/** Until the runner answers its health URL (the port-forward), as the Docker suite's `read` waits. */
async function healthy(provider: KindProvider, ref: string, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  for (;;) {
    const s = await provider.status(ref)
    if (s.phase === 'running' && s.endpoint) {
      const ok = await fetch(s.endpoint.healthUrl, { signal: AbortSignal.timeout(2000) })
        .then(async (r) => (await r.body?.cancel(), r.status === 200))
        .catch(() => false)
      if (ok) return
    }
    if (Date.now() > deadline) throw new Error(`${ref} did not answer its health URL within ${ms} ms`)
    await Bun.sleep(500)
  }
}

const contractHarness = skipOrSetup((s): CopiesHarness => ({
  provider: s.provider,
  image: s.image,
  runningWithinMs: 240_000,
  volume: {
    async write(ref, path, text) {
      await kubectlOk(['-n', NS, 'exec', '-i', ref, '-c', 'runner', '--', 'sh', '-c', 'mkdir -p /data/workspace && cat > "/data/workspace/$1"', 'sh', path], { stdin: new TextEncoder().encode(text) })
    },
    async read(ref, path) {
      await healthy(s.provider, ref, 240_000)
      const r = await kubectl(['-n', NS, 'exec', ref, '-c', 'runner', '--', 'cat', `/data/workspace/${path}`])
      return r.code === 0 ? new TextDecoder().decode(r.stdout) : null
    },
  },
  cleanup: async () => forwards.close(),
}))

runProviderContract('hosted (kubernetes binding, kind)', contractHarness, { timeoutMs: 600_000 })
runVolumeCopiesContract('hosted (kubernetes binding, kind)', contractHarness, { timeoutMs: 600_000 })

// ── The snapshot suite ─────────────────────────────────────────────────────────────────────────────────────────

/** One helper pod per claim while the suite uses it (a claim is ReadWriteOncePod: one pod at a time). */
const helpers = new Map<string, string>()

function helperPod(name: string, claim: string, image: string): Record<string, unknown> {
  const seccompProfile = { type: 'RuntimeDefault' }
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name, namespace: NS, labels: { [HELPER_LABEL]: '1' } },
    spec: {
      runtimeClassName: 'runc',
      hostUsers: false,
      restartPolicy: 'Never',
      terminationGracePeriodSeconds: 1,
      automountServiceAccountToken: false,
      enableServiceLinks: false,
      nodeSelector: { 'nexgile.com/host-pool': 'runners' },
      securityContext: { runAsUser: security.runAsUser, runAsGroup: security.runAsGroup, fsGroup: security.fsGroup, runAsNonRoot: true, seccompProfile },
      containers: [
        {
          name: 'helper',
          image,
          imagePullPolicy: 'IfNotPresent',
          command: ['sleep', '3600'],
          resources: { requests: { cpu: '10m', memory: '32Mi' }, limits: { cpu: '500m', memory: '128Mi' } },
          securityContext: { runAsNonRoot: true, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] }, seccompProfile },
          volumeMounts: [{ name: 'data', mountPath: '/data' }],
        },
      ],
      volumes: [{ name: 'data', persistentVolumeClaim: { claimName: claim } }],
    },
  }
}

async function helperFor(claim: string, image: string): Promise<string> {
  const known = helpers.get(claim)
  if (known) return known
  const name = `kind-helper-${crypto.randomUUID().slice(0, 8)}`
  await kubectlOk(['create', '-f', '-'], { stdin: new TextEncoder().encode(JSON.stringify(helperPod(name, claim, image))) })
  helpers.set(claim, name)
  // A new claim binds here (WaitForFirstConsumer), and a restored one is cut from its snapshot first.
  await kubectlOk(['-n', NS, 'wait', '--for=condition=Ready', `pod/${name}`, '--timeout=300s'], { timeoutMs: 320_000 })
  return name
}

async function removeHelper(claim: string): Promise<void> {
  const name = helpers.get(claim)
  if (!name) return
  helpers.delete(claim)
  await kubectlOk(['-n', NS, 'delete', 'pod', name, '--ignore-not-found', '--wait=true', '--timeout=120s'], { timeoutMs: 140_000 })
}

async function removeHelpers(): Promise<void> {
  for (const claim of [...helpers.keys()]) await removeHelper(claim).catch(() => {})
  await kubectl(['-n', NS, 'delete', 'pod', '-l', HELPER_LABEL, '--ignore-not-found', '--wait=true', '--timeout=120s'], { timeoutMs: 140_000 })
}

runSnapshotContract(
  'hosted (kubernetes binding, kind)',
  skipOrSetup((s) => ({
    snapshots: s.provider,
    region: REGION,
    otherRegion: 'local-2',
    crossRegionCopy: false,
    // OPS-11's criterion: a 100 MB file keeps its sha256 through snapshot and restore.
    largeFileBytes: 100 * 1024 * 1024,
    // A workspace's runner mounts its volume first, which binds the claim (WaitForFirstConsumer); the helper does it here.
    // The binding refuses to snapshot a claim not bound yet.
    async createVolume(workspace) {
      const { volumeRef } = await s.provider.ensureVolume(contractSpec(s.image, workspace))
      await helperFor(volumeRef, s.image)
      return volumeRef
    },
    async deleteVolume(ref) {
      await removeHelper(ref)
      await s.provider.deleteVolume(ref)
    },
    async writeFile(ref, path, bytes) {
      const pod = await helperFor(ref, s.image)
      await kubectlOk(['-n', NS, 'exec', '-i', pod, '--', 'sh', '-c', 'mkdir -p "$(dirname "/data/$1")" && cat > "/data/$1"', 'sh', path], { stdin: bytes })
    },
    async readFile(ref, path) {
      const pod = await helperFor(ref, s.image)
      const r = await kubectl(['-n', NS, 'exec', pod, '--', 'sh', '-c', '[ -f "/data/$1" ] || exit 3; base64 "/data/$1"', 'sh', path])
      if (r.code === 3) return null
      if (r.code !== 0) throw new Error(`reading ${path} from ${ref} failed (${r.code}): ${r.stderr.trim().slice(0, 300)}`)
      return new Uint8Array(Buffer.from(new TextDecoder().decode(r.stdout), 'base64'))
    },
    cleanup: removeHelpers,
  })),
  { timeoutMs: 900_000 },
)

// ── A runner's names and processes (#437) ──────────────────────────────────────────────────────────────────────

const STAND_IN_LABEL = 'nexgile.test/kind-names'
const CLUSTER = 'svc.cluster.local'
/** runner-hosts' ports: platform-api's internal listener (`platform_internal.port`), its public one, the collector's. */
const PLATFORM_INTERNAL_PORT = 4101
const PLATFORM_PUBLIC_PORT = 4100
const OTLP_PORT = 4318
const DATABASE_PORT = 5432
const PLATFORM_HOST = `kind-platform.${PLATFORM_NS}.${CLUSTER}`
const PLATFORM_PUBLIC_HOST = `kind-platform-public.${PLATFORM_NS}.${CLUSTER}`
const OTLP_HOST = `kind-otel.${PLATFORM_NS}.${CLUSTER}`
const DATABASE_HOST = `kind-postgres.${PLATFORM_NS}.${CLUSTER}`
const API_HOST = `kubernetes.default.${CLUSTER}`
const KUBE_DNS_HOST = `kube-dns.kube-system.${CLUSTER}`
const PROCESS_LIMITS = resolve(import.meta.dir, '../../../../../cloud-runner/src/process-limits.ts')

/** What a stand-in serves on each port: GET answers 200 with its name; anything else 503, so the stub runner retries its register. */
const STAND_IN_SCRIPT = "for (const port of (process.env.PORTS ?? '').split(',').map(Number)) Bun.serve({ hostname: '0.0.0.0', port, fetch: (r) => (r.method === 'GET' ? Response.json({ status: 'ok', who: process.env.WHO, port }) : new Response(null, { status: 503 })) })"

/** A stand-in in platform-api's namespace with the app label the runner NetworkPolicy names (or another). */
function standInPod(name: string, app: string, ports: number[], image: string): Record<string, unknown> {
  const seccompProfile = { type: 'RuntimeDefault' }
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name, namespace: PLATFORM_NS, labels: { 'app.kubernetes.io/name': app, [STAND_IN_LABEL]: name } },
    spec: {
      restartPolicy: 'Never',
      terminationGracePeriodSeconds: 1,
      automountServiceAccountToken: false,
      enableServiceLinks: false,
      securityContext: { runAsUser: security.runAsUser, runAsGroup: security.runAsGroup, runAsNonRoot: true, seccompProfile },
      containers: [
        {
          name: 'serve',
          image,
          imagePullPolicy: 'IfNotPresent',
          workingDir: '/stub',
          command: ['bun', '-e', STAND_IN_SCRIPT],
          env: [
            { name: 'PORTS', value: ports.join(',') },
            { name: 'WHO', value: name },
          ],
          ports: ports.map((containerPort) => ({ containerPort, protocol: 'TCP' })),
          readinessProbe: { httpGet: { path: '/health', port: ports[0] }, periodSeconds: 1 },
          resources: { requests: { cpu: '10m', memory: '64Mi' }, limits: { cpu: '250m', memory: '160Mi' } },
          securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] }, seccompProfile },
          volumeMounts: [{ name: 'tmp', mountPath: '/tmp' }],
        },
      ],
      volumes: [{ name: 'tmp', emptyDir: { sizeLimit: '16Mi' } }],
    },
  }
}

function standInService(name: string, pod: string, port: number): Record<string, unknown> {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name, namespace: PLATFORM_NS, labels: { [STAND_IN_LABEL]: name } },
    spec: { type: 'ClusterIP', selector: { [STAND_IN_LABEL]: pod }, ports: [{ port, targetPort: port, protocol: 'TCP' }] },
  }
}

/**
 * Runs in a pod (`bun -e`, after `const A = <arguments>`): each name through `node:dns` (what the runner's code calls)
 * and Bun's c-ares and libc backends, TCP connects, a DNS query over UDP straight to a server, and fetches. Plain
 * JavaScript, so nothing depends on how this file is transpiled.
 */
const NAMES_PROBE = String.raw`
const dns = require('node:dns').promises
const net = require('node:net')
const dgram = require('node:dgram')
const fs = require('node:fs')
const since = (t) => Math.round(performance.now() - t)
const codeOf = (e) => (e && (e.code || e.name)) || String(e)
async function attempt(fn) {
  const t = performance.now()
  try {
    return { ok: true, addresses: (await fn()).map((a) => a.address), ms: since(t) }
  } catch (e) {
    return { ok: false, code: codeOf(e), ms: since(t) }
  }
}
function connect(host, port) {
  return new Promise((resolve) => {
    const t = performance.now()
    const socket = net.connect({ host, port })
    const done = (ok, code) => {
      clearTimeout(timer)
      socket.destroy()
      resolve({ host, port, ok, code, ms: since(t) })
    }
    const timer = setTimeout(() => done(false, 'TIMEOUT'), A.waitMs)
    socket.once('connect', () => done(true))
    socket.once('error', (e) => done(false, codeOf(e)))
  })
}
function query(name) {
  const bytes = [0x13, 0x37, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]
  for (const label of name.split('.')) bytes.push(label.length, ...Buffer.from(label))
  bytes.push(0, 0, 1, 0, 1)
  return Buffer.from(bytes)
}
function udp(server, name) {
  return new Promise((resolve) => {
    const t = performance.now()
    const socket = dgram.createSocket('udp4')
    const done = (r) => {
      clearTimeout(timer)
      try {
        socket.close()
      } catch {}
      resolve({ server, name, ...r, ms: since(t) })
    }
    const timer = setTimeout(() => done({ answered: false }), A.waitMs)
    socket.on('message', (m) => done({ answered: true, rcode: m[3] & 15, answers: m.readUInt16BE(6) }))
    socket.on('error', (e) => done({ answered: false, code: codeOf(e) }))
    socket.send(query(name), 53, server)
  })
}
const out = { resolvConf: fs.readFileSync('/etc/resolv.conf', 'utf8'), hosts: fs.readFileSync('/etc/hosts', 'utf8'), lookups: [], connects: [], udp: [], fetches: [] }
for (const name of A.names) {
  out.lookups.push({
    name,
    node: await attempt(() => dns.lookup(name, { all: true })),
    cares: await attempt(() => Bun.dns.lookup(name, { backend: 'c-ares' })),
    libc: await attempt(() => Bun.dns.lookup(name, { backend: 'libc' })),
  })
}
for (const [host, port] of A.connects) out.connects.push(await connect(host, port))
for (const [server, name] of A.udp) out.udp.push(await udp(server, name))
for (const url of A.fetches) {
  const t = performance.now()
  out.fetches.push(await fetch(url, { signal: AbortSignal.timeout(A.waitMs) }).then(async (r) => ({ url, status: r.status, body: await r.text(), ms: since(t) }), (e) => ({ url, error: codeOf(e), ms: since(t) })))
}
console.log(JSON.stringify(out))
`

/** Runs in a runner pod after process-limits.ts was copied to /tmp: what the runner reads at start and the caps it sets. */
const LIMITS_PROBE = String.raw`
const m = require('/tmp/process-limits.ts')
const pids = m.readPidsMax()
const userTasks = m.readUserTasks() ?? 0
console.log(JSON.stringify({ env: process.env.NEXGILE_PIDS_LIMIT ?? null, pids, cgroup: m.readPidsMax(undefined, undefined, {}), userTasks, limits: m.commandLimits(pids.value, m.readNprocHardLimit(), userTasks), sharesHostUids: m.sharesHostUids() }))
`

/** Runs under `ulimit -u <cap>`: starts processes until a fork fails, holds them for A.holdMs, then ends them. */
const FORK_PROBE = String.raw`
const kids = []
let error = ''
const startedAt = Date.now()
for (let i = 0; i < A.max; i++) {
  try {
    kids.push(Bun.spawn(['sleep', '600'], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }))
  } catch (e) {
    error = (e && e.code) || String(e)
    break
  }
}
const spawnedAt = Date.now()
await Bun.sleep(A.holdMs)
const heldUntil = Date.now()
for (const k of kids) k.kill()
console.log(JSON.stringify({ spawned: kids.length, error, startedAt, spawnedAt, heldUntil }))
`

interface Attempt {
  ok: boolean
  addresses?: string[]
  code?: string
  ms: number
}

interface NamesResult {
  resolvConf: string
  hosts: string
  lookups: Array<{ name: string; node: Attempt; cares: Attempt; libc: Attempt }>
  connects: Array<{ host: string; port: number; ok: boolean; code?: string; ms: number }>
  udp: Array<{ server: string; name: string; answered: boolean; rcode?: number; answers?: number; code?: string; ms: number }>
  fetches: Array<{ url: string; status?: number; body?: string; error?: string; ms: number }>
}

async function inPod<T>(pod: string, container: string, script: string, args: unknown, extra: string[] = []): Promise<T> {
  const program = `const A = ${JSON.stringify(args)};\n${script}`
  const command = extra.length ? ['bash', '-c', `${extra.join(' ')} && exec bun -e "$1"`, 'bash', program] : ['bun', '-e', program]
  const out = await kubectlOk(['-n', NS, 'exec', pod, '-c', container, '--', ...command], { timeoutMs: 180_000 })
  return JSON.parse(out.trim().split('\n').pop() ?? '') as T
}

async function clusterIp(ns: string, service: string): Promise<string> {
  return (await kubectlOk(['-n', ns, 'get', 'service', service, '-o', 'jsonpath={.spec.clusterIP}'])).trim()
}

interface PodView {
  metadata: { annotations?: Record<string, string> }
  spec: { dnsPolicy?: string; dnsConfig?: unknown; hostAliases?: Array<{ ip: string; hostnames: string[] }>; hostUsers?: boolean }
}

async function podView(name: string): Promise<PodView> {
  return JSON.parse(await kubectlOk(['-n', NS, 'get', 'pod', name, '-o', 'json'])) as PodView
}

async function until(fn: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await fn())) {
    if (Date.now() > deadline) throw new Error(`${what}: not within ${ms} ms`)
    await Bun.sleep(500)
  }
}

describe.skipIf(!K8S)("kubernetes-host.kind: a runner's names and processes (#437)", () => {
  let s: Setup
  const ip: Record<'platform' | 'platformPublic' | 'otel' | 'database' | 'api' | 'kubeDns', string> = { platform: '', platformPublic: '', otel: '', database: '', api: '', kubeDns: '' }

  beforeAll(async () => {
    s = await setup()
    const items = [
      standInPod('kind-platform', 'nexgile-platform-api', [PLATFORM_INTERNAL_PORT, PLATFORM_PUBLIC_PORT], s.image),
      standInService('kind-platform', 'kind-platform', PLATFORM_INTERNAL_PORT),
      standInService('kind-platform-public', 'kind-platform', PLATFORM_PUBLIC_PORT),
      standInPod('kind-otel', 'nexgile-otel-collector', [OTLP_PORT], s.image),
      standInService('kind-otel', 'kind-otel', OTLP_PORT),
      standInPod('kind-postgres', 'kind-postgres', [DATABASE_PORT], s.image),
      standInService('kind-postgres', 'kind-postgres', DATABASE_PORT),
    ]
    await kubectlOk(['apply', '-f', '-'], { stdin: new TextEncoder().encode(JSON.stringify({ apiVersion: 'v1', kind: 'List', items })) })
    await kubectlOk(['-n', PLATFORM_NS, 'wait', '--for=condition=Ready', 'pod', '-l', STAND_IN_LABEL, '--timeout=180s'], { timeoutMs: 200_000 })
    ip.platform = await clusterIp(PLATFORM_NS, 'kind-platform')
    ip.platformPublic = await clusterIp(PLATFORM_NS, 'kind-platform-public')
    ip.otel = await clusterIp(PLATFORM_NS, 'kind-otel')
    ip.database = await clusterIp(PLATFORM_NS, 'kind-postgres')
    ip.api = await clusterIp('default', 'kubernetes')
    ip.kubeDns = await clusterIp('kube-system', 'kube-dns')
  }, 600_000)

  afterAll(async () => {
    await kubectl(['-n', PLATFORM_NS, 'delete', 'pods,services', '-l', STAND_IN_LABEL, '--ignore-not-found', '--wait=true', '--timeout=120s'], { timeoutMs: 140_000 })
  }, 180_000)

  function namesSpec(workspace?: { orgId: string; workspaceId: string }): ReturnType<typeof contractSpec> {
    const spec = contractSpec(s.image, workspace)
    const platform = `http://${PLATFORM_HOST}:${PLATFORM_INTERNAL_PORT}`
    return { ...spec, env: { ...spec.env, NEXGILE_PLATFORM_URL: platform, NEXGILE_RUNNER_TOKEN_ISSUER: platform, NEXGILE_RUNNER_OTLP_ENDPOINT: `http://${OTLP_HOST}:${OTLP_PORT}` } }
  }

  /** Deletes, through the provider, the runners a test made and then their volumes, also when the test fails. */
  async function release(refs: string[], volumes: string[]): Promise<void> {
    for (const ref of refs) await s.provider.delete(ref)
    for (const volume of volumes) await s.provider.deleteVolume(volume)
  }

  test(
    'a runner resolves only its host entries, every other name fails at once, the cluster DNS cannot be asked, and a wake gives the entries again',
    async () => {
      const spec = namesSpec()
      const { volumeRef } = await s.provider.ensureVolume(spec)
      const refs: string[] = []
      try {
        resolved.length = 0
        const { providerRef: ref } = await s.provider.create(spec)
        refs.push(ref)
        await s.provider.start(ref)
        await healthy(s.provider, ref, 240_000)
        // platform-api looked up the two direct hosts once, for the pod's entries
        expect([...resolved].sort()).toEqual([OTLP_HOST, PLATFORM_HOST].sort())

        const gateway = gatewayNameOf(ref)
        const gatewayHost = `${gateway}.${NS}.${CLUSTER}`
        const gatewayIp = await clusterIp(NS, gateway)
        const entries = [
          { ip: gatewayIp, hostnames: [gatewayHost] },
          { ip: ip.platform, hostnames: [PLATFORM_HOST] },
          { ip: ip.otel, hostnames: [OTLP_HOST] },
        ]
        const pod = await podView(ref)
        expect(pod.spec.dnsPolicy).toBe('None')
        expect(pod.spec.dnsConfig).toEqual(JSON.parse(JSON.stringify(RUNNER_DNS_CONFIG)))
        expect(pod.spec.hostAliases).toEqual(entries)

        const allowed: Array<[string, string]> = [
          [gatewayHost, gatewayIp],
          [PLATFORM_HOST, ip.platform],
          [OTLP_HOST, ip.otel],
        ]
        // The control plane, the cluster's DNS, a database, platform-api's other Service, short names and the internet
        const denied = [API_HOST, KUBE_DNS_HOST, DATABASE_HOST, PLATFORM_PUBLIC_HOST, 'kubernetes.default', 'kind-postgres', 'example.com']
        const r = await inPod<NamesResult>(ref, 'runner', NAMES_PROBE, {
          names: [...allowed.map(([name]) => name), ...denied],
          connects: [
            [gatewayHost, dockerEgress.GATEWAY_PORT],
            [PLATFORM_HOST, PLATFORM_INTERNAL_PORT],
            [OTLP_HOST, OTLP_PORT],
            [ip.platformPublic, PLATFORM_PUBLIC_PORT],
            [ip.database, DATABASE_PORT],
            [ip.kubeDns, 53],
            [ip.api, 443],
          ],
          udp: [[ip.kubeDns, API_HOST]],
          fetches: [`http://${PLATFORM_HOST}:${PLATFORM_INTERNAL_PORT}/health`],
          waitMs: 3000,
        })
        expect(r.resolvConf).toMatch(/^nameserver 127\.0\.0\.1$/m)
        expect(r.resolvConf.match(/^nameserver /gm)).toHaveLength(1)
        expect(r.resolvConf).toMatch(/^options .*\buse-vc\b/m)
        for (const [name, address] of allowed) expect(r.hosts).toMatch(new RegExp(`^${address.replaceAll('.', '\\.')}\\s+${name.replaceAll('.', '\\.')}$`, 'm'))
        for (const [name, address] of allowed) {
          const l = r.lookups.find((x) => x.name === name)!
          for (const a of [l.node, l.cares, l.libc]) expect(a).toMatchObject({ ok: true, addresses: [address] })
        }
        for (const name of denied) {
          const l = r.lookups.find((x) => x.name === name)!
          for (const a of [l.node, l.cares, l.libc]) {
            expect(a.ok).toBe(false)
            // refused at once (the loopback refuses DNS over TCP), not after a resolver's timeouts
            expect(a.ms).toBeLessThan(1000)
          }
        }
        const reach = Object.fromEntries(r.connects.map((c) => [`${c.host}:${c.port}`, c.ok]))
        expect(reach).toEqual({
          [`${gatewayHost}:${dockerEgress.GATEWAY_PORT}`]: true,
          [`${PLATFORM_HOST}:${PLATFORM_INTERNAL_PORT}`]: true,
          [`${OTLP_HOST}:${OTLP_PORT}`]: true,
          [`${ip.platformPublic}:${PLATFORM_PUBLIC_PORT}`]: false,
          [`${ip.database}:${DATABASE_PORT}`]: false,
          [`${ip.kubeDns}:53`]: false,
          [`${ip.api}:443`]: false,
        })
        expect(r.udp[0]!.answered).toBe(false)
        expect(r.fetches[0]).toMatchObject({ status: 200 })
        expect(JSON.parse(r.fetches[0]!.body ?? '{}')).toMatchObject({ who: 'kind-platform', port: PLATFORM_INTERNAL_PORT })

        // The same names and query from the gateway, which keeps the cluster's DNS: they exist, and the query is answered.
        const g = await inPod<NamesResult>(gateway, 'gateway', NAMES_PROBE, { names: [DATABASE_HOST, API_HOST], connects: [], udp: [[ip.kubeDns, API_HOST]], fetches: [], waitMs: 3000 })
        expect(g.lookups.map((l) => l.node.addresses)).toEqual([[ip.database], [ip.api]])
        expect(g.udp[0]).toMatchObject({ answered: true, rcode: 0, answers: 1 })

        console.log(
          `kubernetes-host.kind names: ${JSON.stringify({
            resolvConf: r.resolvConf.split('\n').filter((line) => /^(nameserver|options|search)/.test(line)),
            allowed: r.lookups.filter((l) => allowed.some(([name]) => name === l.name)).map((l) => ({ name: l.name, ms: [l.node.ms, l.cares.ms, l.libc.ms] })),
            denied: r.lookups.filter((l) => denied.includes(l.name)).map((l) => ({ name: l.name, codes: [l.node.code, l.cares.code, l.libc.code], ms: [l.node.ms, l.cares.ms, l.libc.ms] })),
            connects: r.connects.map((c) => `${c.host}:${c.port} ${c.ok ? 'open' : c.code} ${c.ms}ms`),
            udpToClusterDns: r.udp,
            fetch: { status: r.fetches[0]?.status, ms: r.fetches[0]?.ms },
            gateway: { lookups: g.lookups.map((l) => ({ name: l.name, addresses: l.node.addresses })), udp: g.udp },
          })}`,
        )

        // A wake: platform-api looks the hosts up again for the new pod, whose gateway keeps its address.
        const before = resolved.length
        await s.provider.stop(ref, { graceSeconds: 5 })
        await until(async () => ['stopped', 'absent'].includes((await s.provider.status(ref)).phase), 60_000, 'the runner stops')
        const next = namesSpec({ orgId: spec.orgId, workspaceId: spec.workspaceId })
        const woke = await s.provider.wake(ref, next)
        refs.push(woke.providerRef)
        await healthy(s.provider, woke.providerRef, 240_000)
        expect(resolved.slice(before).sort()).toEqual([OTLP_HOST, PLATFORM_HOST].sort())
        const wokenGateway = gatewayNameOf(woke.providerRef)
        const wokenEntries = [{ ip: await clusterIp(NS, wokenGateway), hostnames: [`${wokenGateway}.${NS}.${CLUSTER}`] }, ...entries.slice(1)]
        if (woke.providerRef === ref) expect(wokenEntries[0]!.ip).toBe(gatewayIp)
        expect((await podView(woke.providerRef)).spec.hostAliases).toEqual(wokenEntries)
        const w = await inPod<NamesResult>(woke.providerRef, 'runner', NAMES_PROBE, { names: [], connects: [], udp: [], fetches: [`http://${PLATFORM_HOST}:${PLATFORM_INTERNAL_PORT}/health`], waitMs: 3000 })
        expect(w.fetches[0]).toMatchObject({ status: 200 })
        console.log(`kubernetes-host.kind names after a wake: ${JSON.stringify({ sameRef: woke.providerRef === ref, gatewayIp: wokenEntries[0]!.ip, lookups: resolved.slice(before), fetch: w.fetches[0]?.status })}`)
      } finally {
        await release(refs, [volumeRef])
      }
    },
    900_000,
  )

  test(
    "processes: a runner's commands stop forking at its class's limit, counted for each pod alone",
    async () => {
      const specs = [contractSpec(s.image), contractSpec(s.image)]
      const refs: string[] = []
      const volumes: string[] = []
      try {
        for (const spec of specs) {
          volumes.push((await s.provider.ensureVolume(spec)).volumeRef)
          const { providerRef } = await s.provider.create(spec)
          await s.provider.start(providerRef)
          refs.push(providerRef)
        }
        for (const ref of refs) await healthy(s.provider, ref, 240_000)
        const source = readFileSync(PROCESS_LIMITS)

        interface Limits {
          env: string | null
          pids: { value: number | 'max' | null; file?: string; host?: number }
          cgroup: { value: number | 'max' | null; file?: string }
          userTasks: number
          limits: { nproc: number; agentNproc: number }
          sharesHostUids: boolean | null
        }
        const limits: Limits[] = []
        for (const ref of refs) {
          const pod = await podView(ref)
          expect(pod.metadata.annotations?.['nexgile.com/pids-limit']).toBe('1024')
          expect(pod.spec.hostUsers).toBe(false)
          await kubectlOk(['-n', NS, 'exec', '-i', ref, '-c', 'runner', '--', 'sh', '-c', 'cat > /tmp/process-limits.ts'], { stdin: source })
          const l = await inPod<Limits>(ref, 'runner', LIMITS_PROBE, {})
          // The small class's 1024 (RESOURCE_CLASSES), from the binding's variable: the container's own cgroup sets none.
          expect(l.env).toBe('1024')
          expect(l.pids).toMatchObject({ value: 1024, host: 1024 })
          expect(l.limits.nproc).toBe(1024 - 256)
          expect(l.sharesHostUids).toBe(false)
          limits.push(l)
        }

        // Both runners fork at once under the cap the runner gives its commands (limit-run's --nproc): each stops at its
        // own cap while the other's processes are held, so neither counts the other's.
        const nproc = limits[0]!.limits.nproc
        const runs = await Promise.all(refs.map((ref) => inPod<{ spawned: number; error: string; startedAt: number; spawnedAt: number; heldUntil: number }>(ref, 'runner', FORK_PROBE, { max: 2 * nproc, holdMs: 15_000 }, [`ulimit -u ${nproc}`])))
        for (const run of runs) {
          expect(run.error).toBe('EAGAIN')
          expect(run.spawned).toBeLessThan(nproc)
          // what the pod's user already runs (the runner, the probe's bun and their threads) takes the rest
          expect(run.spawned).toBeGreaterThan(nproc - 64)
        }
        expect(Math.max(...runs.map((r) => r.spawnedAt))).toBeLessThan(Math.min(...runs.map((r) => r.heldUntil)))
        console.log(`kubernetes-host.kind processes: ${JSON.stringify({ limits: limits.map((l) => ({ env: l.env, pids: l.pids, cgroup: l.cgroup, userTasks: l.userTasks, nproc: l.limits.nproc, agentNproc: l.limits.agentNproc, sharesHostUids: l.sharesHostUids })), forks: runs.map((r) => ({ spawned: r.spawned, error: r.error, spawnMs: r.spawnedAt - r.startedAt })), overlapMs: Math.min(...runs.map((r) => r.heldUntil)) - Math.max(...runs.map((r) => r.spawnedAt)) })}`)
      } finally {
        await release(refs, volumes)
      }
    },
    900_000,
  )

  test(
    "a neighbour: a fork bomb, a memory hog and a kill -9 in one small runner leave the other answering throughout",
    async () => {
      const specs = [contractSpec(s.image), contractSpec(s.image)]
      const refs: string[] = []
      const volumes: string[] = []
      try {
        for (const spec of specs) {
          volumes.push((await s.provider.ensureVolume(spec)).volumeRef)
          const { providerRef } = await s.provider.create(spec)
          await s.provider.start(providerRef)
          refs.push(providerRef)
        }
        for (const ref of refs) await healthy(s.provider, ref, 240_000)
        const [a, b] = refs as [string, string]
        const bHealth = (await s.provider.status(b)).endpoint!.healthUrl

        const view = JSON.parse(await kubectlOk(['-n', NS, 'get', 'pod', a, '-o', 'json'])) as {
          spec: { nodeName: string; containers: Array<{ name: string; resources: { requests: Record<string, string>; limits: Record<string, string> } }> }
          status: { containerStatuses: Array<{ name: string; containerID: string }> }
        }
        // PLT-07's small class: 1 CPU and 2,048 MiB (which the API server writes as 2Gi), requested as much as limited
        // (its 1,024 processes: the test above)
        const resources = view.spec.containers.find((c) => c.name === 'runner')!.resources
        expect({ cpu: resources.limits.cpu, memory: resources.limits.memory }).toEqual({ cpu: '1', memory: '2Gi' })
        expect(resources.requests).toEqual(resources.limits)

        // B's health URL every 200 ms, from 2 s before the first blow until 5 s after A has ended
        const answers: number[] = []
        let polling = true
        const poller = (async () => {
          while (polling) {
            answers.push(await fetch(bHealth, { signal: AbortSignal.timeout(2000) }).then(async (r) => (await r.body?.cancel(), r.status), () => 0))
            await Bun.sleep(200)
          }
        })()
        await Bun.sleep(2000)

        // 1. A fork bomb in A stops at the limit `limit-run` sets for the small class (768, the test above).
        const fork = await inPod<{ spawned: number; error: string }>(a, 'runner', FORK_PROBE, { max: 2 * 768, holdMs: 5000 }, ['ulimit -u 768'])
        expect(fork.error).toBe('EAGAIN')
        expect(fork.spawned).toBeLessThan(768)

        // 2. A memory hog in A (touching every page) is killed by the pod's memory limit; A's runner itself goes on.
        const hog = await kubectl(['-n', NS, 'exec', a, '-c', 'runner', '--', 'bun', '-e', 'const a = []; for (;;) { a.push(Buffer.alloc(64 << 20, 1)); console.log(a.length * 64) }'], { timeoutMs: 120_000 })
        const hogMiB = Number(new TextDecoder().decode(hog.stdout).trim().split('\n').pop() ?? '0')
        expect(hog.code).toBe(137)
        expect(hogMiB).toBeLessThan(2048)
        const memory = await kubectlOk(['-n', NS, 'exec', a, '-c', 'runner', '--', 'cat', '/sys/fs/cgroup/memory/memory.limit_in_bytes', '/sys/fs/cgroup/memory/memory.oom_control'])
        const [limitBytes] = memory.trim().split('\n')
        const oomKills = Number(/oom_kill (\d+)/.exec(memory)?.[1] ?? '0')
        expect(Number(limitBytes)).toBe(2048 * 1024 * 1024)
        expect(oomKills).toBeGreaterThan(0)
        expect((await s.provider.status(a)).phase).toBe('running')

        // 3. kill -9 of A's main process from its node, as a crash on the host would: a kind node is a Docker container
        // named after the node (inside the pod, the runner is its namespace's init and ignores its namespace's SIGKILL).
        const container = view.status.containerStatuses.find((c) => c.name === 'runner')!.containerID.replace(/^containerd:\/\//, '')
        const docker = async (args: string[]): Promise<string> => {
          const p = Bun.spawn(['docker', 'exec', view.spec.nodeName, ...args], { stdout: 'pipe', stderr: 'pipe' })
          const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
          if (code !== 0) throw new Error(`docker exec ${args[0]}: exit ${code}: ${err.trim().slice(0, 200)}`)
          return out.trim()
        }
        const pid = Number(await docker(['crictl', 'inspect', '--output', 'go-template', '--template', '{{.info.pid}}', container]))
        expect(pid).toBeGreaterThan(1)
        const killedAt = Date.now()
        await docker(['kill', '-9', String(pid)])
        // PLT-07 counts any phase but running as a crash; the pod reads `starting` (not ready) until its phase is Failed.
        let aStatus: RunnerStatus = await s.provider.status(a)
        let notRunning: { phase: string; ms: number } | null = null
        await until(
          async () => {
            aStatus = await s.provider.status(a)
            if (aStatus.phase !== 'running') notRunning ??= { phase: aStatus.phase, ms: Date.now() - killedAt }
            return aStatus.phase === 'failed' || aStatus.phase === 'stopped'
          },
          60_000,
          'the killed runner read as ended',
        )
        const endedMs = Date.now() - killedAt
        await Bun.sleep(5000)
        polling = false
        await poller

        expect(aStatus.phase).toBe('failed')
        expect(aStatus.exitCode).toBe(137)
        expect(answers.length).toBeGreaterThan(30)
        expect(answers.filter((code) => code !== 200)).toEqual([])
        const bStatus = await s.provider.status(b)
        expect(bStatus.phase).toBe('running')
        console.log(`kubernetes-host.kind neighbour: ${JSON.stringify({ resources: resources.limits, fork, hog: { exit: hog.code, lastMiB: hogMiB, limitBytes: Number(limitBytes), oomKills }, killed: { notRunning, phase: aStatus.phase, exitCode: aStatus.exitCode ?? null, message: aStatus.message ?? null, endedMs }, neighbour: { answers: answers.length, all200: answers.every((code) => code === 200), phase: bStatus.phase } })}`)
      } finally {
        await release(refs, volumes)
      }
    },
    900_000,
  )
})

describe.skipIf(!K8S)("kubernetes-host.kind: the namespace's quota (#437)", () => {
  const QUOTA = 'nexgile-kind-quota'
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

  afterAll(async () => {
    await kubectl(['-n', NS, 'delete', 'resourcequota', QUOTA, '--ignore-not-found', '--wait=true', '--timeout=60s'], { timeoutMs: 80_000 })
  }, 100_000)

  /** The namespace's objects of the kinds a create writes (the claim aside), as `Kind/name`, and those being deleted. */
  async function objects(): Promise<{ all: string[]; deleting: string[] }> {
    const list = JSON.parse(await kubectlOk(['-n', NS, 'get', 'pods,services,configmaps,secrets,networkpolicies', '-o', 'json'])) as {
      items: Array<{ kind: string; metadata: { name: string; deletionTimestamp?: string } }>
    }
    const name = (i: (typeof list.items)[number]): string => `${i.kind}/${i.metadata.name}`
    return { all: list.items.map(name).sort(), deleting: list.items.filter((i) => i.metadata.deletionTimestamp).map(name).sort() }
  }

  test(
    "a pod the namespace's quota refuses fails the create as quota and leaves only the workspace's policy; the same create passes once the quota is lifted",
    async () => {
      const s = await setup()
      const spec = contractSpec(s.image)
      const { volumeRef } = await s.provider.ensureVolume(spec)
      const refs: string[] = []
      try {
        // Room for one more pod: the gateway's is admitted, the runner's is refused, so the create has something to undo.
        const running = (await kubectlOk(['-n', NS, 'get', 'pods', '--field-selector=status.phase!=Succeeded,status.phase!=Failed', '-o', 'name'])).split('\n').filter(Boolean).length
        const quota = { apiVersion: 'v1', kind: 'ResourceQuota', metadata: { name: QUOTA, namespace: NS }, spec: { hard: { pods: String(running + 1) } } }
        await kubectlOk(['apply', '-f', '-'], { stdin: new TextEncoder().encode(JSON.stringify(quota)) })
        // The quota admits nothing until its controller has counted what the namespace uses.
        await until(async () => (await kubectl(['-n', NS, 'get', 'resourcequota', QUOTA, '-o', 'jsonpath={.status.used.pods}'])).stdout.length > 0, 60_000, 'the quota counted')
        const before = (await objects()).all

        const err = await s.provider.create(spec).then(
          () => null,
          (e: unknown) => e,
        )
        expect(err).toBeInstanceOf(HostedProviderError)
        expect((err as HostedProviderError).code).toBe('quota')
        expect((err as HostedProviderError).message).toContain('exceeded quota')
        // The undo deletes with the pods' grace, so the gateway pod may still be going: wait for it, then look.
        const deleting = (await objects()).deleting.filter((o) => !before.includes(o))
        await until(async () => (await objects()).deleting.every((o) => before.includes(o)), 120_000, 'the undone objects gone')
        const added = (await objects()).all.filter((o) => !before.includes(o))
        // The workspace's egress policy stays with its claim; no spec, Service, pod or secret of the sandbox is left.
        expect(added).toEqual([`NetworkPolicy/${volumeRef}-egress`])
        expect(await s.provider.listManaged()).toEqual([])

        await kubectlOk(['-n', NS, 'delete', 'resourcequota', QUOTA, '--wait=true'])
        const { providerRef: ref } = await s.provider.create(spec)
        refs.push(ref)
        await s.provider.start(ref)
        await healthy(s.provider, ref, 240_000)
        console.log(`kubernetes-host.kind quota: ${JSON.stringify({ code: (err as HostedProviderError).code, message: (err as HostedProviderError).message.replace(UUID, '<id>'), deleting: deleting.map((o) => o.replace(UUID, '<id>')), added: added.map((o) => o.replace(UUID, '<id>')), retried: ref.replace(UUID, '<id>') })}`)
      } finally {
        await kubectl(['-n', NS, 'delete', 'resourcequota', QUOTA, '--ignore-not-found', '--wait=true'])
        for (const ref of refs) await s.provider.delete(ref)
        await s.provider.deleteVolume(volumeRef)
      }
    },
    600_000,
  )
})

// Registered last, so it runs after both suites' own clean-up (bun runs the file's afterAll hooks in order).
afterAll(async () => {
  forwards.close()
  if (!setupPromise) return
  const s = await setupPromise.catch(() => null)
  if (!s) return
  await removeHelpers()
  // What the suites left in the namespace (each deletes what it made): printed, not removed, so a leak shows.
  const left: string[] = []
  for (const kind of ['pods', 'configmaps', 'persistentvolumeclaims', 'volumesnapshots']) {
    const r = await kubectl(['-n', NS, 'get', kind, '-l', 'app.kubernetes.io/managed-by', '-o', 'name'])
    const names = new TextDecoder().decode(r.stdout).split('\n').filter(Boolean)
    left.push(`${kind} ${names.length}`)
  }
  // Retained volumes and snapshot contents of the namespace (retain mode lets them go with their claim or snapshot)
  for (const [kind, ref] of [['persistentvolumes', 'claimRef'], ['volumesnapshotcontents', 'volumeSnapshotRef']] as const) {
    const r = await kubectl(['get', kind, '-o', `jsonpath={range .items[*]}{.spec.${ref}.namespace}{"\\n"}{end}`])
    left.push(`${kind} ${new TextDecoder().decode(r.stdout).split('\n').filter((ns) => ns === NS).length}`)
  }
  console.log(`kubernetes-host.kind: left in ${NS} after both suites: ${left.join(', ')}`)
  rmSync(s.dir, { recursive: true, force: true })
}, 300_000)
