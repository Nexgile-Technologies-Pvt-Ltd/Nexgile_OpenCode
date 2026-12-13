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
 */
import { afterAll, afterEach } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { contractSpec, runProviderContract } from '../provider-contract.ts'
import { runSnapshotContract } from '../volume-snapshots-contract.ts'
import type { RunnerStatus } from '../provider.ts'
import * as dockerEgress from '../../../../../../infra/runner/security/docker-egress.ts'
import { workspaceGatewayAllowList } from './docker-egress-wiring.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from './hosted-security.ts'
import { HostedRunnerProvider } from './hosted.ts'
import { KubernetesRunnerHost, type EgressGatewayModule } from './kubernetes-host.ts'
import { createRunnerCa, RunnerCaIssuer } from './runner-ca.ts'

const K8S = process.env.NEXGILE_K8S_TESTS === '1'
const SKIP = 'set NEXGILE_K8S_TESTS=1 with kubectl pointing at a scratch kind cluster (docs/cloud/runner-hosting.md) and NEXGILE_K8S_RUNNER_IMAGE'
if (!K8S) console.log(`kubernetes-host.kind: both contract suites on a real cluster are skipped (${SKIP})`)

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

runProviderContract(
  'hosted (kubernetes binding, kind)',
  skipOrSetup((s) => ({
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
  })),
  { timeoutMs: 600_000 },
)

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
})
