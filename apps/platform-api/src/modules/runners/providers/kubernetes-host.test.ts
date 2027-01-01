/**
 * OPS-11 M2: the Kubernetes binding of `RunnerHost`, against an in-process Kubernetes API server
 * (`kubernetes-fake-api.ts`: real status codes and Status bodies, a kubelet, claims, volumes and snapshots), and
 * through `HostedRunnerProvider` with the real runner CA: PLT-07's provider contract, the `VolumeSnapshots` contract,
 * the full lifecycle, every error the API answers, deadlines, token rotation, TLS, label selectors, and the pod
 * manifest field by field against `RunnerPodSecurity` and RUN-09's `pod-security.yaml`; RUN-09's egress gateway of
 * every sandbox (its pod, Service and the workspace's NetworkPolicy, their lifecycle and rollback) with RUN-09's own
 * docker-egress.ts. No cluster, no Docker.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { contractSpec, runProviderContract } from '../provider-contract.ts'
import { runVolumeCopiesContract, type CopiesHarness } from '../volume-copies-contract.ts'
import { RESOURCE_CLASSES } from '../provider.ts'
import { runSnapshotContract } from '../volume-snapshots-contract.ts'
import { snapshotTags } from '../volume-snapshots.ts'
import { podSecurityFromProfile, type RunnerPodSecurity, type RunnerProfileShape } from './hosted-security.ts'
import { HostedRunnerProvider, sandboxNameOf, secretNameOf, tlsSecretNameOf, volumeNameOf } from './hosted.ts'
import { FakeKubernetesApi, type FakeKubernetesApiOptions } from './kubernetes-fake-api.ts'
import * as dockerEgress from '../../../../../../infra/runner/security/docker-egress.ts'
import { workspaceGatewayAllowList } from './docker-egress-wiring.ts'
import {
  ANNOTATIONS,
  checkSandboxRequest,
  directHosts,
  egressPolicyManifest,
  gatewayBrowsePort,
  GATEWAY_LIMITS,
  gatewayDnsName,
  gatewayEnvOf,
  gatewayNameOf,
  gatewayPodManifest,
  gatewayServiceManifest,
  GUEST_KERNEL_COMMAND,
  GUEST_KERNEL_HANDLERS,
  guestKernelContainer,
  KubernetesRunnerHost,
  kubernetesConnection,
  labelSelector,
  loadEgressGatewayModule,
  parseQuantity,
  PIDS_LIMIT_ENV,
  podManifest,
  RUNNER_DNS_CONFIG,
  runnerEgressEnv,
  runnerHostAliases,
  sandboxOf,
  type KubernetesEgress,
  type KubernetesGraphics,
  type KubernetesRunnerHostOptions,
  type PodSettings,
} from './kubernetes-host.ts'
import { createRunnerCa, RunnerCaIssuer } from './runner-ca.ts'
import { RunnerHostError, type HostSandboxRequest } from './runner-host.ts'

const SECURITY_DIR = resolve(import.meta.dir, '../../../../../../infra/runner/security')
const security: RunnerPodSecurity = podSecurityFromProfile(JSON.parse(readFileSync(resolve(SECURITY_DIR, 'profile.json'), 'utf-8')) as RunnerProfileShape)
const podYaml = (Bun.YAML.parse(readFileSync(resolve(SECURITY_DIR, 'pod-security.yaml'), 'utf-8')) as Array<Record<string, any>>)[0]!
const REPO = 'registry.stub.invalid/nexgile-test/cloud-runner'
const IMAGE = `${REPO}@sha256:${'ab'.repeat(32)}`
const NS = 'nexgile-runners'
const SERVICE = 'nexgile-runners'
const DOMAIN = `${SERVICE}.${NS}.svc.cluster.local`
const HOST_POOL = { key: 'nexgile.com/host-pool', value: 'runners' }
const PLATFORM_HOST = 'nexgile-platform-api-internal.nexgile-platform-api.svc.cluster.local'
/** RUN-09's own module, as index.ts loads it from RUNNER_DOCKER_SECURITY_DIR. */
const EGRESS: KubernetesEgress = { module: dockerEgress }
const OTLP_HOST = 'otel.nexgile-observability.svc.cluster.local'
/** The cluster's names as platform-api resolves them (its Services' addresses); runner pods get them as host entries. */
const CLUSTER_NAMES: Record<string, string[]> = { [PLATFORM_HOST]: ['10.96.200.10'], [OTLP_HOST]: ['10.96.200.20'] }
async function clusterLookup(host: string): Promise<string[]> {
  const found = CLUSTER_NAMES[host]
  if (found) return found
  throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
}
const call = () => ({ signal: AbortSignal.timeout(5_000) })

const fakes: FakeKubernetesApi[] = []
const dirs: string[] = []
afterAll(() => {
  for (const f of fakes) f.close()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

function make(fakeOptions: FakeKubernetesApiOptions = {}, over: Partial<KubernetesRunnerHostOptions> = {}) {
  const fake = new FakeKubernetesApi(fakeOptions)
  fakes.push(fake)
  return { fake, host: hostOn(fake, over) }
}

/** A binding on `fake` (a second one on the same API server: another platform-api instance). */
function hostOn(fake: FakeKubernetesApi, over: Partial<KubernetesRunnerHostOptions> = {}): KubernetesRunnerHost {
  return new KubernetesRunnerHost({
    api: { url: fake.url, tokenFile: fake.tokenFile, caFile: fake.caFile },
    namespace: NS,
    region: 'test-region-1',
    storageClass: 'nexgile-runner-volumes',
    snapshotClass: 'nexgile-runner-volumes',
    service: SERVICE,
    userNamespaces: true,
    nodeProfiles: 'localhost',
    hostPool: HOST_POOL,
    reclaim: 'retain',
    restartWaitMs: 3_000,
    egress: EGRESS,
    resolveHost: clusterLookup,
    ...over,
  })
}

const ids = () => ({ ws: Bun.randomUUIDv7(), instance: Bun.randomUUIDv7(), org: Bun.randomUUIDv7() })

function sandboxRequest(over: Partial<HostSandboxRequest> = {}, id = ids()): HostSandboxRequest {
  const name = sandboxNameOf(id.instance)
  return {
    name,
    image: IMAGE,
    runtimeClass: 'nexgile-runner',
    resources: { cpus: 1, memoryMiB: 2048, pids: 1024, ephemeralGiB: 1 },
    env: { NEXGILE_ENV: 'test', TZ: 'UTC', NEXGILE_RPC_TLS_CA: '/run/nexgile-bootstrap/rpc-ca.crt', NEXGILE_WORKSPACE_ID: id.ws, NEXGILE_PLATFORM_URL: `https://${PLATFORM_HOST}:8081`, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,registry.npmjs.org' },
    labels: { 'nexgile.managed': '1', 'nexgile.org': id.org, 'nexgile.workspace': id.ws, 'nexgile.instance': id.instance },
    dnsName: `${name}.${DOMAIN}`,
    ports: { rpc: 9100, health: 9101 },
    volume: { name: volumeNameOf(id.ws), mountPath: '/data' },
    secrets: { names: [secretNameOf(id.instance), tlsSecretNameOf(id.instance)], mountPath: '/run/nexgile-bootstrap' },
    security,
    ...over,
  }
}

async function until(fn: () => Promise<boolean> | boolean, what: string, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms
  for (;;) {
    if (await fn()) return
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`)
    await Bun.sleep(10)
  }
}

async function rejection(p: Promise<unknown>): Promise<RunnerHostError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(RunnerHostError)
  return err as RunnerHostError
}

/** The claim a request's sandbox mounts (once per workspace). */
async function volumeFor(host: KubernetesRunnerHost, req: HostSandboxRequest): Promise<void> {
  if (await host.getVolume(req.volume.name, call())) return
  await host.createVolume({ name: req.volume.name, sizeGiB: 10, encryptionKeyId: 'test-key', labels: { 'nexgile.managed': '1', 'nexgile.workspace': req.labels['nexgile.workspace'] ?? '' } }, call())
}

/** A volume and a running sandbox on it. */
async function runningSandbox(host: KubernetesRunnerHost, id = ids()) {
  const req = sandboxRequest({}, id)
  await volumeFor(host, req)
  await host.createSandbox(req, call())
  await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'the sandbox runs')
  return { req, id }
}

// ── The shared suites, through the adapter ─────────────────────────────────────────────────────────────────────

function hosted(fakeOptions: FakeKubernetesApiOptions = {}) {
  const { fake, host } = make(fakeOptions)
  const dir = mkdtempSync(join(tmpdir(), 'runner-ca-files-'))
  dirs.push(dir)
  const ca = createRunnerCa({ commonName: 'test runner CA' })
  writeFileSync(join(dir, 'ca.crt'), ca.certPem)
  writeFileSync(join(dir, 'ca.key'), ca.keyPem)
  const provider = new HostedRunnerProvider({
    host,
    env: 'test',
    runnerPlatformUrl: 'http://127.0.0.1:8081',
    imageRepository: REPO,
    encryptionKeyId: 'test-volume-key',
    runtimeClass: 'nexgile-runner',
    security,
    tls: new RunnerCaIssuer({ certFile: join(dir, 'ca.crt'), keyFile: join(dir, 'ca.key') }),
    runnerDomain: host.runnerDomain,
    callTimeoutMs: 3_000,
    deleteConfirmMs: 5_000,
    pollMs: 20,
  })
  return { fake, host, provider, caPem: ca.certPem }
}

const contractHarness = async (): Promise<CopiesHarness | { skip: string }> => {
  if (process.platform !== 'linux') return { skip: 'the fake kubelet gives each pod a 127.x.y.z address (Linux loopback)' }
  const { fake, provider } = hosted()
  return {
    provider,
    image: IMAGE,
    runningWithinMs: 5_000,
    volume: {
      write: async (ref, path, text) => fake.writeFile(fake.claimOf(ref)!, `workspace/${path}`, new TextEncoder().encode(text)),
      read: async (ref, path) => {
        const bytes = fake.readFile(fake.claimOf(ref)!, `workspace/${path}`)
        return bytes ? new TextDecoder().decode(bytes) : null
      },
    },
  }
}

runProviderContract('hosted (kubernetes binding, fake API server)', contractHarness)
runVolumeCopiesContract('hosted (kubernetes binding, fake API server)', contractHarness)

runSnapshotContract('hosted (kubernetes binding, fake API server)', async () => {
  const { fake, host, provider } = hosted()
  return {
    snapshots: provider,
    region: host.region,
    otherRegion: 'test-region-2',
    crossRegionCopy: false,
    largeFileBytes: 1024 * 1024,
    createVolume: async (workspace) => (await provider.ensureVolume(contractSpec(IMAGE, workspace))).volumeRef,
    deleteVolume: (ref) => provider.deleteVolume(ref),
    writeFile: async (ref, path, bytes) => fake.writeFile(ref, path, bytes),
    readFile: async (ref, path) => fake.readFile(ref, path),
  }
})

describe.skipIf(process.platform !== 'linux')('HostedRunnerProvider on the Kubernetes binding', () => {
  test('create, running, stop keeps the volume, start again, delete, snapshot and restore; nothing retained after', async () => {
    const { fake, host, provider, caPem } = hosted()
    const spec = contractSpec(IMAGE)
    const { volumeRef } = await provider.ensureVolume(spec)
    const { providerRef } = await provider.create(spec)
    await provider.start(providerRef)
    await until(async () => (await provider.status(providerRef)).phase === 'running', 'running')
    const status = await provider.status(providerRef)
    expect(status.endpoint?.rpcUrl).toBe(`wss://${providerRef}.${DOMAIN}:9100`)
    expect((await fetch(status.endpoint!.healthUrl)).status).toBe(200)

    // The TLS secret holds a certificate from the runner CA for the pod's cluster name, and the CA bundle.
    const tls = fake.get('secrets', tlsSecretNameOf(spec.runnerInstanceId))!
    const cert = new (await import('node:crypto')).X509Certificate(Buffer.from(tls.data['rpc-tls.crt'], 'base64').toString())
    expect(cert.checkHost(`${providerRef}.${DOMAIN}`)).toBe(`${providerRef}.${DOMAIN}`)
    expect(Buffer.from(tls.data['rpc-ca.crt'], 'base64').toString()).toBe(caPem)
    const pod = fake.get('pods', providerRef)!
    expect(pod.spec.containers[0].env).toContainEqual({ name: 'NODE_EXTRA_CA_CERTS', value: '/run/nexgile-bootstrap/rpc-ca.crt' })

    // The bootstrap token leaves the cluster once the runner runs.
    await provider.onRunning(providerRef)
    expect(fake.get('secrets', secretNameOf(spec.runnerInstanceId))).toBeUndefined()
    // No request other than the Secrets' own carried the token or the private key.
    const others = fake.requests.filter((r) => !r.path.includes('/secrets')).map((r) => r.body)
    expect(others.join('\n')).not.toContain(spec.bootstrapToken)
    expect(others.join('\n')).not.toContain('PRIVATE KEY')

    fake.writeFile(volumeRef, 'workspace/kept.txt', new TextEncoder().encode('kept'))
    await provider.stop(providerRef, { graceSeconds: 5 })
    await until(async () => (await provider.status(providerRef)).phase === 'stopped', 'stopped')
    expect(fake.get('pods', providerRef)).toBeUndefined()
    expect(fake.get('configmaps', providerRef)).toBeDefined()
    // Stop removes both pods; the gateway's Service and the workspace's policy stay with the spec and the claim.
    await until(() => fake.get('pods', gatewayNameOf(providerRef)) === undefined, 'the gateway pod goes')
    expect(fake.get('services', gatewayNameOf(providerRef))).toBeDefined()
    expect(fake.get('networkpolicies', `${volumeRef}-egress`)).toBeDefined()
    expect(await host.getVolume(volumeRef, call())).toMatchObject({ name: volumeRef, sizeGiB: 10, encryptionKeyId: 'test-volume-key' })

    await provider.start(providerRef)
    await until(async () => (await provider.status(providerRef)).phase === 'running', 'running again')
    expect(fake.readFile(fake.claimOf(providerRef)!, 'workspace/kept.txt')).toEqual(new TextEncoder().encode('kept'))
    expect(fake.get('pods', gatewayNameOf(providerRef))!.status.phase).toBe('Running')

    const snap = await provider.snapshotVolume(volumeRef, 'manual', snapshotTags({ orgId: spec.orgId, workspaceId: spec.workspaceId }, 'manual'))
    await provider.delete(providerRef)
    expect((await provider.status(providerRef)).phase).toBe('absent')
    expect(fake.get('configmaps', providerRef)).toBeUndefined()
    expect(fake.get('secrets', tlsSecretNameOf(spec.runnerInstanceId))).toBeUndefined()
    expect(await host.getVolume(volumeRef, call())).not.toBeNull()
    expect(fake.get('services', gatewayNameOf(providerRef))).toBeUndefined()
    await until(() => fake.get('pods', gatewayNameOf(providerRef)) === undefined, 'the gateway pod goes with the sandbox')

    const target = Bun.randomUUIDv7()
    const restored = await provider.restoreVolume(snap, { workspaceId: target })
    expect(fake.readFile(restored.volumeRef, 'workspace/kept.txt')).toEqual(new TextEncoder().encode('kept'))
    expect(fake.get('persistentvolumeclaims', restored.volumeRef)!.metadata.labels['nexgile.restored-from']).toBe(snap.id)

    await provider.deleteSnapshot(snap.id)
    await provider.deleteVolume(volumeRef)
    await provider.deleteVolume(restored.volumeRef)
    // The workspace's policy goes with its claim (the garbage collector), so nothing of the workspace is left.
    expect(fake.all('networkpolicies')).toEqual([])
    expect(fake.retainedVolumes()).toEqual([])
    expect(fake.retainedContents()).toEqual([])
    expect(fake.disks.size).toBe(0)
  })

  test('a crashed runner reports failed with the reason, and a cross-region copy is refused as invalid', async () => {
    const { fake, provider } = hosted()
    const spec = contractSpec(IMAGE)
    const { volumeRef } = await provider.ensureVolume(spec)
    const { providerRef } = await provider.create(spec)
    await until(async () => (await provider.status(providerRef)).phase === 'running', 'running')
    fake.crash(providerRef)
    expect(await provider.status(providerRef)).toMatchObject({ phase: 'failed', exitCode: 137, message: 'OOMKilled' })
    const snap = await provider.snapshotVolume(volumeRef, 'scheduled', snapshotTags({ orgId: spec.orgId, workspaceId: spec.workspaceId }, 'scheduled'))
    const err = await provider.copySnapshotToRegion(snap.id, 'test-region-2').catch((e) => e)
    expect(err.code).toBe('invalid')
    expect(err.message).toContain('this provider makes no cross-region copies')
  })
})

// ── Connection, TLS and tokens ─────────────────────────────────────────────────────────────────────────────────

describe('KubernetesRunnerHost: reaching the API', () => {
  test('in-cluster: KUBERNETES_SERVICE_HOST and _PORT, and the service account folder', async () => {
    const fake = new FakeKubernetesApi()
    fakes.push(fake)
    const port = new URL(fake.url).port
    const host = new KubernetesRunnerHost({
      api: { inCluster: true },
      env: { KUBERNETES_SERVICE_HOST: 'localhost', KUBERNETES_SERVICE_PORT: port },
      serviceAccountDir: fake.dir,
      namespace: NS,
      region: 'r1',
      storageClass: 'c',
      snapshotClass: 'c',
      service: SERVICE,
      userNamespaces: false,
      nodeProfiles: 'runtime-default',
      hostPool: null,
      reclaim: 'delete',
      egress: EGRESS,
    })
    expect(host.api.baseUrl).toBe(`https://localhost:${port}`)
    expect(await host.getVolume('nexgile-ws-none', call())).toBeNull()
    expect(fake.requests.at(-1)).toMatchObject({ method: 'GET', path: `/api/v1/namespaces/${NS}/persistentvolumeclaims/nexgile-ws-none`, authorized: true })
  })

  test('in-cluster outside a cluster, an http or credentialed URL, and missing files are refused at construction', () => {
    expect(() => kubernetesConnection({ inCluster: true }, {})).toThrow(/KUBERNETES_SERVICE_HOST/)
    expect(kubernetesConnection({ inCluster: true }, { KUBERNETES_SERVICE_HOST: 'fd00::1', KUBERNETES_SERVICE_PORT: '443' }).url).toBe('https://[fd00::1]:443')
    expect(() => kubernetesConnection({ url: 'http://api.example:6443', tokenFile: 't', caFile: 'c' })).toThrow(/https/)
    expect(() => kubernetesConnection({ url: 'https://user:pw@api.example:6443', tokenFile: 't', caFile: 'c' })).toThrow(/credentials/)
    expect(kubernetesConnection({ url: 'https://api.example:6443/', tokenFile: 't', caFile: 'c' }).url).toBe('https://api.example:6443')
    expect(() => make({}, { api: { url: 'https://localhost:1', tokenFile: '/nonexistent/token', caFile: fakes[0]!.caFile } })).toThrow(/cannot read the API token file/)
    expect(() => make({}, { api: { url: 'https://localhost:1', tokenFile: fakes[0]!.tokenFile, caFile: '/nonexistent/ca' } })).toThrow(/cannot read the API CA file/)
  })

  test('TLS is verified: an API server whose certificate the CA did not issue is unavailable, never trusted', async () => {
    const { fake } = make()
    const other = createRunnerCa({ commonName: 'someone else' })
    const dir = mkdtempSync(join(tmpdir(), 'other-ca-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'ca.crt'), other.certPem)
    const { host } = make({}, { api: { url: fake.url, tokenFile: fake.tokenFile, caFile: join(dir, 'ca.crt') } })
    const err = await rejection(host.getVolume('nexgile-ws-x', call()))
    expect(err.code).toBe('unavailable')
    expect(err.message).toMatch(/the API did not answer \([A-Z_]+\)/)
    expect(fake.requests.filter((r) => r.path.endsWith('nexgile-ws-x'))).toHaveLength(0)
  })

  test('a rotated token is read again and the call retried; a revoked one is unauthorized, and never in the error', async () => {
    const { fake, host } = make()
    await host.getVolume('nexgile-ws-a', call())
    const old = fake.currentToken
    fake.rotateToken()
    expect(await host.getVolume('nexgile-ws-b', call())).toBeNull()
    const tries = fake.requests.filter((r) => r.path.endsWith('nexgile-ws-b'))
    expect(tries.map((r) => r.authorized)).toEqual([false, true])
    fake.revokeToken()
    const err = await rejection(host.getVolume('nexgile-ws-c', call()))
    expect(err.code).toBe('unauthorized')
    for (const t of [old, fake.currentToken, readFileSync(fake.tokenFile, 'utf8').trim()]) expect(err.message).not.toContain(t)
  })

  test('the deadline: a slow answer is abandoned as timeout when the signal fires', async () => {
    const { fake, host } = make()
    fake.slow({ path: /persistentvolumeclaims\/nexgile-ws-slow$/ }, 2_000)
    const started = Date.now()
    const err = await rejection(host.getVolume('nexgile-ws-slow', { signal: AbortSignal.timeout(150) }))
    expect(err.code).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(1_500)
    const aborted = new AbortController()
    aborted.abort()
    expect((await rejection(host.createVolume({ name: 'nexgile-ws-y', sizeGiB: 1, encryptionKeyId: 'k', labels: {} }, { signal: aborted.signal }))).code).toBe('timeout')
  })

  test('an API server that is gone is unavailable', async () => {
    const { fake, host } = make()
    fake.close()
    fakes.splice(fakes.indexOf(fake), 1)
    const err = await rejection(host.getVolume('nexgile-ws-z', call()))
    expect(err.code).toBe('unavailable')
  })
})

// ── Error mapping ─────────────────────────────────────────────────────────────────────────────────────────────

describe('KubernetesRunnerHost: errors', () => {
  const volume = (name = `nexgile-ws-${Bun.randomUUIDv7()}`) => ({ name, sizeGiB: 10, encryptionKeyId: 'test-key', labels: { 'nexgile.managed': '1' } })

  test('404 NotFound, 409 AlreadyExists, 422 Invalid, 403 quota, 403 RBAC, 403 admission, 500, 429, 410, and a 404 page', async () => {
    const { fake, host } = make()
    const v = volume()
    await host.createVolume(v, call())
    expect((await rejection(host.createVolume(v, call()))).code).toBe('conflict')
    expect((await rejection(host.deleteVolume('nexgile-ws-missing', call()))).code).toBe('not_found')
    const cases: Array<[number, Record<string, unknown> | string, string]> = [
      [422, { kind: 'Status', reason: 'Invalid', message: 'PersistentVolumeClaim "x" is invalid', details: { causes: [{ field: 'spec.resources.requests.storage', reason: 'FieldValueInvalid' }] } }, 'invalid'],
      [400, { kind: 'Status', reason: 'BadRequest', message: 'bad' }, 'invalid'],
      [403, { kind: 'Status', reason: 'Forbidden', message: 'persistentvolumeclaims "x" is forbidden: exceeded quota: runners, requested: requests.storage=10Gi' }, 'quota'],
      [403, { kind: 'Status', reason: 'Forbidden', message: 'persistentvolumeclaims is forbidden: User "system:serviceaccount:a:b" cannot create resource "persistentvolumeclaims"' }, 'unauthorized'],
      [403, { kind: 'Status', reason: 'Forbidden', message: 'admission webhook "policy.example" denied the request: no' }, 'invalid'],
      // runner-hosts' pod security policy, which keeps "restricted" where the namespace enforces "baseline" (OPS-11 M2)
      [403, { kind: 'Status', reason: 'Forbidden', message: `pods "x" is forbidden: ValidatingAdmissionPolicy 'nexgile-runner-pod-security' with binding 'nexgile-runner-pod-security' denied request: violates PodSecurity "restricted": every container sets allowPrivilegeEscalation to false.` }, 'invalid'],
      // runner-hosts' provider policy, which narrows platform-api's own writes: its refusal reads as unauthorized
      [403, { kind: 'Status', reason: 'Forbidden', message: `networkpolicies.networking.k8s.io "x" is forbidden: ValidatingAdmissionPolicy 'nexgile-runner-provider' with binding 'nexgile-runner-provider' denied request: platform-api deletes no NetworkPolicy: a workspace's goes with its claim.` }, 'unauthorized'],
      [401, { kind: 'Status', reason: 'Unauthorized', message: 'Unauthorized' }, 'unauthorized'],
      [500, { kind: 'Status', reason: 'InternalError', message: 'etcdserver: request timed out' }, 'unavailable'],
      [503, 'upstream connect error', 'unavailable'],
      [429, { kind: 'Status', reason: 'TooManyRequests', message: 'slow down' }, 'unavailable'],
      [410, { kind: 'Status', reason: 'Expired', message: 'too old' }, 'unavailable'],
      [404, '404 page not found', 'unavailable'],
      [409, { kind: 'Status', reason: 'Conflict', message: 'the object has been modified' }, 'conflict'],
    ]
    for (const [statusCode, body, code] of cases) {
      fake.failNext({ method: 'POST', path: /persistentvolumeclaims$/ }, { status: statusCode, body })
      const err = await rejection(host.createVolume(volume(), call()))
      expect(`${statusCode} ${err.code}`).toBe(`${statusCode} ${code}`)
      expect(err.message).toContain(`HTTP ${statusCode}`)
    }
  })

  test('no token, secret content or environment value reaches an error', async () => {
    const { fake, host } = make()
    const secretValue = 'sk-live-' + 'Zq9'.repeat(12)
    const token = fake.currentToken
    fake.failNext(
      { method: 'POST', path: /configmaps$/ },
      { status: 422, body: { kind: 'Status', reason: 'Invalid', message: `ConfigMap "x" is invalid: data[sandbox.json]: Invalid value: "${secretValue}": and "${token}" and "${'a1'.repeat(20)}"` } },
    )
    const req = sandboxRequest({ env: { NEXGILE_ENV: 'test', SOMETHING: secretValue, NEXGILE_RPC_TLS_CA: '/run/nexgile-bootstrap/rpc-ca.crt' } })
    await volumeFor(host, req)
    const err = await rejection(host.createSandbox(req, call()))
    expect(err.code).toBe('invalid')
    for (const s of [secretValue, token, 'a1'.repeat(20)]) expect(err.message).not.toContain(s)
    expect(err.message).toContain('"x"')

    const files = { 'runner-credential': `nexgile_rbt_${'Q'.repeat(40)}` }
    fake.failNext({ method: 'POST', path: /secrets$/ }, { status: 500, body: { kind: 'Status', reason: 'InternalError', message: `could not store "${files['runner-credential']}"` } })
    const err2 = await rejection(host.putSecretFiles({ name: 'nexgile-boot-x', files, labels: {} }, call()))
    expect(err2.message).not.toContain(files['runner-credential'])
    const err3 = await rejection(host.putSecretFiles({ name: 'nexgile-boot-y', files: { 'bad/name': 'secret-content-here' }, labels: {} }, call()))
    expect(err3.code).toBe('invalid')
    expect(err3.message).not.toContain('secret-content-here')
  })

  test('a snapshot API the cluster does not serve is unavailable, not a missing snapshot', async () => {
    const { host } = make({ snapshotApi: false })
    expect((await rejection(host.getSnapshot('nexgile-snap-x', call()))).code).toBe('unavailable')
    expect((await rejection(host.listSnapshots('nexgile-ws-x', call()))).code).toBe('unavailable')
  })
})

// ── Volumes and secrets ───────────────────────────────────────────────────────────────────────────────────────

describe('KubernetesRunnerHost: volumes and secret files', () => {
  test('a volume is a claim of the class, ReadWriteOncePod, the size, the key annotation and the labels', async () => {
    const { fake, host } = make()
    const got = await host.createVolume({ name: 'nexgile-ws-a1', sizeGiB: 20, encryptionKeyId: 'arn:aws:kms:us-east-2:111:key/abc', labels: { 'nexgile.managed': '1', 'nexgile.workspace': 'a1' } }, call())
    expect(got).toEqual({ name: 'nexgile-ws-a1', sizeGiB: 20, encryptionKeyId: 'arn:aws:kms:us-east-2:111:key/abc', labels: { 'nexgile.managed': '1', 'nexgile.workspace': 'a1' } })
    const pvc = fake.get('persistentvolumeclaims', 'nexgile-ws-a1')!
    expect(pvc.spec).toMatchObject({ accessModes: ['ReadWriteOncePod'], volumeMode: 'Filesystem', storageClassName: 'nexgile-runner-volumes', resources: { requests: { storage: '20Gi' } } })
    expect(pvc.metadata.annotations).toEqual({ [ANNOTATIONS.encryptionKeyId]: 'arn:aws:kms:us-east-2:111:key/abc' })
    expect(pvc.metadata.labels).toEqual({ 'nexgile.managed': '1', 'nexgile.workspace': 'a1', 'app.kubernetes.io/part-of': 'nexgile-cloud', 'app.kubernetes.io/managed-by': 'nexgile-platform-api' })
    expect(await host.getVolume('nexgile-ws-a1', call())).toEqual(got)
    expect(await host.getVolume('Not-A-Name', call())).toBeNull()
    expect((await rejection(host.createVolume({ name: 'nexgile-ws-b', sizeGiB: 1, encryptionKeyId: '', labels: {} }, call()))).code).toBe('invalid')
    expect((await rejection(host.createVolume({ name: 'nexgile-ws-c', sizeGiB: 1, encryptionKeyId: 'k', labels: { 'app.kubernetes.io/name': 'x' } }, call()))).code).toBe('invalid')
  })

  test('deleting a volume in retain mode lets its retained persistent volume go with it, after checking the binding', async () => {
    const { fake, host } = make()
    await host.createVolume({ name: 'nexgile-ws-r1', sizeGiB: 1, encryptionKeyId: 'k', labels: {} }, call())
    const pvName = fake.get('persistentvolumeclaims', 'nexgile-ws-r1')!.spec.volumeName
    expect(fake.get('persistentvolumes', pvName)!.spec.persistentVolumeReclaimPolicy).toBe('Retain')
    await host.deleteVolume('nexgile-ws-r1', call())
    expect(fake.get('persistentvolumeclaims', 'nexgile-ws-r1')).toBeUndefined()
    expect(fake.get('persistentvolumes', pvName)).toBeUndefined()
    expect(fake.retainedVolumes()).toEqual([])
    const patch = fake.requests.find((r) => r.method === 'PATCH')!
    expect(JSON.parse(patch.body)).toEqual([
      { op: 'test', path: '/spec/claimRef/uid', value: expect.any(String) },
      { op: 'replace', path: '/spec/persistentVolumeReclaimPolicy', value: 'Delete' },
    ])

    // A persistent volume bound to another claim is never changed.
    await host.createVolume({ name: 'nexgile-ws-r2', sizeGiB: 1, encryptionKeyId: 'k', labels: {} }, call())
    const pv2 = fake.get('persistentvolumes', fake.get('persistentvolumeclaims', 'nexgile-ws-r2')!.spec.volumeName)!
    pv2.spec.claimRef.uid = 'someone-else'
    expect((await rejection(host.deleteVolume('nexgile-ws-r2', call()))).code).toBe('conflict')
    expect(fake.get('persistentvolumeclaims', 'nexgile-ws-r2')).toBeDefined()
    expect(pv2.spec.persistentVolumeReclaimPolicy).toBe('Retain')
  })

  test('in delete mode the binding never touches persistent volumes (the class deletes)', async () => {
    const { fake, host } = make({ reclaimPolicy: 'Delete' }, { reclaim: 'delete' })
    await host.createVolume({ name: 'nexgile-ws-d1', sizeGiB: 1, encryptionKeyId: 'k', labels: {} }, call())
    await host.deleteVolume('nexgile-ws-d1', call())
    expect(fake.requests.some((r) => r.path.startsWith('/api/v1/persistentvolumes/'))).toBe(false)
    expect(fake.disks.size).toBe(0)
  })

  test.skipIf(process.platform !== 'linux')('a volume a sandbox uses, running or stopped, is not deleted', async () => {
    const { host } = make()
    const { req } = await runningSandbox(host)
    expect((await rejection(host.deleteVolume(req.volume.name, call()))).message).toContain(`sandbox ${req.name} still uses it`)
    await host.stopSandbox(req.name, 1, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'stopped', 'stopped')
    expect((await rejection(host.deleteVolume(req.volume.name, call()))).code).toBe('conflict')
    await host.deleteSandbox(req.name, call())
    await until(async () => (await host.getSandbox(req.name, call())) === null, 'gone')
    await host.deleteVolume(req.volume.name, call())
  })

  test('secret files: created as an Opaque Secret, replaced on a second put, deleted', async () => {
    const { fake, host } = make()
    await host.putSecretFiles({ name: 'nexgile-tls-1', files: { 'rpc-tls.crt': 'one', 'rpc-tls.key': 'key-one' }, labels: { 'nexgile.instance': '1' } }, call())
    const s = fake.get('secrets', 'nexgile-tls-1')!
    expect(s.type).toBe('Opaque')
    expect(s.data).toEqual({ 'rpc-tls.crt': btoa('one'), 'rpc-tls.key': btoa('key-one') })
    expect(s.metadata.labels['nexgile.instance']).toBe('1')
    await host.putSecretFiles({ name: 'nexgile-tls-1', files: { 'rpc-tls.crt': 'two' }, labels: {} }, call())
    expect(fake.get('secrets', 'nexgile-tls-1')!.data).toEqual({ 'rpc-tls.crt': btoa('two') })
    expect(fake.requests.filter((r) => r.path.includes('/secrets')).map((r) => r.method)).toEqual(['POST', 'POST', 'PUT'])
    await host.deleteSecretFiles('nexgile-tls-1', call())
    expect((await rejection(host.deleteSecretFiles('nexgile-tls-1', call()))).code).toBe('not_found')
  })
})

// ── Sandboxes ─────────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(process.platform !== 'linux')('KubernetesRunnerHost: sandboxes', () => {
  test('create runs the pod; stop keeps the claim and the spec (stopped); start runs it again; delete removes both', async () => {
    const { fake, host } = make()
    const { req } = await runningSandbox(host)
    const sandbox = (await host.getSandbox(req.name, call()))!
    expect(sandbox.labels).toEqual(req.labels)
    expect(sandbox.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect((await fetch(`http://${sandbox.healthAddress}/health`)).status).toBe(200)
    const spec = fake.get('configmaps', req.name)!
    expect(spec.immutable).toBe(true)
    expect(JSON.parse(spec.data['sandbox.json'])).toEqual({ version: 1, request: req })
    expect(fake.get('pods', req.name)!.metadata.ownerReferences).toEqual([{ apiVersion: 'v1', kind: 'ConfigMap', name: req.name, uid: spec.metadata.uid, controller: false, blockOwnerDeletion: false }])
    expect((await rejection(host.createSandbox(req, call()))).code).toBe('conflict')

    await host.startSandbox(req.name, call()) // running: no pod to create (the gateway's and the runner's are there)
    expect(fake.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/pods'))).toHaveLength(2)

    await host.stopSandbox(req.name, 0, call())
    const del = fake.requests.find((r) => r.method === 'DELETE' && r.path.endsWith(`/pods/${req.name}`))!
    expect(JSON.parse(del.body)).toMatchObject({ gracePeriodSeconds: 1, propagationPolicy: 'Background' })
    // A stop returns once the runner pod has gone (then it stops the gateway): stopped at once.
    expect(fake.get('pods', req.name)).toBeUndefined()
    expect(await host.getSandbox(req.name, call())).toEqual({ name: req.name, phase: 'stopped', labels: req.labels })
    await host.stopSandbox(req.name, 5, call()) // stopped already: fine
    expect(await host.getVolume(req.volume.name, call())).not.toBeNull()

    await host.startSandbox(req.name, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'running again')

    await host.deleteSandbox(req.name, call())
    await until(async () => (await host.getSandbox(req.name, call())) === null, 'gone')
    expect(fake.get('configmaps', req.name)).toBeUndefined()
    expect((await rejection(host.deleteSandbox(req.name, call()))).code).toBe('not_found')
    expect((await rejection(host.startSandbox(req.name, call()))).code).toBe('not_found')
    expect((await rejection(host.stopSandbox(req.name, 1, call()))).code).toBe('not_found')
  })

  test('a start right after a stop waits for the old pod; a start of an ended pod replaces it', async () => {
    const { fake, host } = make({ maxGraceMs: 300 })
    const { req } = await runningSandbox(host)
    await host.stopSandbox(req.name, 10, call())
    await host.startSandbox(req.name, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'running after restart')
    fake.crash(req.name, 'Error', 1)
    expect(await host.getSandbox(req.name, call())).toMatchObject({ phase: 'failed', reason: 'Error', exitCode: 1 })
    await host.startSandbox(req.name, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'running after a crash')
  })

  test('the host reports OOM kills, evictions, image pull failures and no room', async () => {
    const { fake, host } = make()
    const { req } = await runningSandbox(host)
    fake.crash(req.name)
    expect(await host.getSandbox(req.name, call())).toMatchObject({ phase: 'failed', reason: 'OOMKilled', exitCode: 137 })
    const b = await runningSandbox(host)
    fake.evict(b.req.name)
    expect(await host.getSandbox(b.req.name, call())).toMatchObject({ phase: 'failed', reason: 'Evicted' })

    const bad = make({ badImages: [`${REPO}@sha256:${'cd'.repeat(32)}`] })
    const r = sandboxRequest({ image: `${REPO}@sha256:${'cd'.repeat(32)}` })
    await volumeFor(bad.host, r)
    await bad.host.createSandbox(r, call())
    // The gateway pod runs the same image and is created first, so it can fail first: the sandbox is then failed with
    // egress-gateway.ImagePullBackOff until the runner's own pull fails too (Tests run 49434652600 saw that state)
    await until(async () => (await bad.host.getSandbox(r.name, call()))?.reason === 'ImagePullBackOff', 'image pull fails')
    expect(await bad.host.getSandbox(r.name, call())).toMatchObject({ phase: 'failed', reason: 'ImagePullBackOff' })

    const full = make({ unschedulable: true })
    const u = sandboxRequest()
    await volumeFor(full.host, u)
    await full.host.createSandbox(u, call())
    await until(async () => (await full.host.getSandbox(u.name, call()))?.reason === 'Unschedulable', 'unschedulable')
    expect((await full.host.getSandbox(u.name, call()))?.phase).toBe('created')
  })

  test('quota and refused pods leave no spec behind; a timeout leaves it for the adapter to find', async () => {
    // Two pods a sandbox: its gateway and its runner.
    const { fake, host } = make({ maxPods: 2 })
    await runningSandbox(host)
    const req = sandboxRequest()
    await volumeFor(host, req)
    const err = await rejection(host.createSandbox(req, call()))
    expect(err.code).toBe('quota')
    expect(err.message).toContain('exceeded quota')
    expect(fake.get('configmaps', req.name)).toBeUndefined()
    expect(fake.get('services', gatewayNameOf(req.name))).toBeUndefined()

    const strict = make()
    const loose = sandboxRequest()
    await volumeFor(strict.host, loose)
    strict.fake.failNext({ method: 'POST', path: /\/pods$/ }, { status: 403, body: { kind: 'Status', reason: 'Forbidden', message: `pods "${loose.name}" is forbidden: violates PodSecurity "restricted:latest": seccompProfile` } })
    expect((await rejection(strict.host.createSandbox(loose, call()))).code).toBe('invalid')
    expect(strict.fake.get('configmaps', loose.name)).toBeUndefined()

    // A timeout after the spec: the spec stays, the adapter's getSandbox finds the sandbox, and a start completes it.
    const slow = make()
    const late = sandboxRequest()
    await volumeFor(slow.host, late)
    slow.fake.slow({ method: 'POST', path: /\/pods$/ }, 1_000)
    expect((await rejection(slow.host.createSandbox(late, { signal: AbortSignal.timeout(200) }))).code).toBe('timeout')
    expect(slow.fake.get('configmaps', late.name)).toBeDefined()
    await until(() => slow.fake.get('pods', gatewayNameOf(late.name)) !== undefined, 'the late gateway lands')
    expect((await slow.host.getSandbox(late.name, call()))?.phase).toBe('stopped')
    await slow.host.startSandbox(late.name, call())
    await until(async () => (await slow.host.getSandbox(late.name, call()))?.phase === 'running', 'started after the timeout')
    expect(slow.fake.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/pods')).map((r) => JSON.parse(r.body).metadata.name)).toEqual([gatewayNameOf(late.name), late.name])
  })

  test('listSandboxes matches every label, escapes nothing it cannot, and lists stopped sandboxes', async () => {
    const { fake, host } = make()
    const a = await runningSandbox(host)
    const b = await runningSandbox(host)
    await host.stopSandbox(b.req.name, 1, call())
    await until(async () => (await host.getSandbox(b.req.name, call()))?.phase === 'stopped', 'b stopped')
    const all = await host.listSandboxes({ 'nexgile.managed': '1' }, call())
    expect(all.map((s) => [s.name, s.phase]).sort()).toEqual([[a.req.name, 'running'], [b.req.name, 'stopped']].sort() as Array<[string, string]>)
    expect((await host.listSandboxes({ 'nexgile.workspace': a.id.ws }, call())).map((s) => s.name)).toEqual([a.req.name])
    expect(await host.listSandboxes({ 'nexgile.workspace': 'nobody' }, call())).toEqual([])
    const selectors = fake.requests.filter((r) => r.method === 'GET' && r.query.includes('labelSelector')).map((r) => new URLSearchParams(r.query).get('labelSelector'))
    expect(selectors.slice(-3).sort()).toEqual(['nexgile.workspace=nobody,app.kubernetes.io/name=nexgile-egress-gateway', 'nexgile.workspace=nobody,app.kubernetes.io/name=nexgile-runner', 'nexgile.workspace=nobody,nexgile.com/sandbox-spec=true'])
    const before = fake.requests.length
    const refused: Array<Record<string, string>> = [{ 'nexgile.workspace': 'a,nexgile.managed!=1' }, { 'nexgile.workspace': 'x=y' }, { 'nexgile.workspace': 'a b' }, { 'bad key': 'v' }, { 'nexgile.workspace': '!x' }, { 'nexgile.workspace': 'x)' }]
    for (const labels of refused) {
      expect((await rejection(host.listSandboxes(labels, call()))).code).toBe('invalid')
    }
    expect(fake.requests.length).toBe(before)
  })

  test('listSandboxes follows continue tokens', async () => {
    const { fake, host } = make()
    for (let i = 0; i < 1_201; i++) {
      const name = `nexgile-runner-${String(i).padStart(8, '0')}`
      fake.objects.set(`configmaps/${name}`, { kind: 'configmaps', obj: { metadata: { name, labels: { 'nexgile.managed': '1', 'nexgile.com/sandbox-spec': 'true' } } } })
    }
    const listed = await host.listSandboxes({ 'nexgile.managed': '1' }, call())
    expect(listed).toHaveLength(1_201)
    expect(listed.every((s) => s.phase === 'stopped')).toBe(true)
    expect(fake.requests.filter((r) => r.path.endsWith('/configmaps')).length).toBe(3)
  })
})

describe('labelSelector', () => {
  test('joins checked pairs; refuses anything a selector could read as an operator', () => {
    expect(labelSelector({ 'nexgile.managed': '1', 'nexgile.workspace': '0190-ab' })).toBe('nexgile.managed=1,nexgile.workspace=0190-ab')
    expect(labelSelector({ 'example.com/team': '' })).toBe('example.com/team=')
    expect(labelSelector({})).toBe('')
    const refused: Array<Record<string, string>> = [{ a: 'x,y' }, { a: 'x=y' }, { a: 'in (x)' }, { 'a!': 'x' }, { a: '-x' }, { a: 'x'.repeat(64) }, { 'app.kubernetes.io/name': 'x' }, { 'nexgile.com/volume': 'x' }, { 'kubernetes.io/hostname': 'x' }]
    for (const labels of refused) {
      expect(() => labelSelector(labels)).toThrow(RunnerHostError)
    }
  })
})

// ── The pod ───────────────────────────────────────────────────────────────────────────────────────────────────

const SETTINGS: PodSettings = { namespace: NS, service: SERVICE, clusterDomain: 'cluster.local', userNamespaces: true, nodeProfiles: 'localhost', hostPool: HOST_POOL, terminationGraceSeconds: 30 }

/** Every field of `expected` is in `actual` with the same value (arrays element by element). */
function expectSubset(actual: unknown, expected: unknown, path = '$'): void {
  if (expected !== null && typeof expected === 'object') {
    expect([path, typeof actual]).toEqual([path, 'object'])
    if (Array.isArray(expected)) {
      expect([path, Array.isArray(actual) ? (actual as unknown[]).length >= expected.length : false]).toEqual([path, true])
      expected.forEach((e, i) => expectSubset((actual as unknown[])[i], e, `${path}[${i}]`))
    } else for (const [k, v] of Object.entries(expected)) expectSubset((actual as Record<string, unknown>)[k], v, `${path}.${k}`)
  } else expect([path, actual]).toEqual([path, expected])
}

describe('podManifest', () => {
  const req = sandboxRequest()
  const pod = podManifest(req, SETTINGS, { name: req.name, uid: 'u-1' }) as Record<string, any>
  const c = pod.spec.containers[0]

  test("holds every field of RUN-09's pod-security.yaml with the same value", () => {
    expectSubset(pod.metadata.labels, podYaml.metadata.labels)
    const { containers: yamlContainers, volumes: yamlVolumes, ...yamlSpec } = podYaml.spec
    expectSubset(pod.spec, yamlSpec)
    const { volumeMounts: yamlMounts, ...yamlContainer } = yamlContainers[0]
    expectSubset(c, yamlContainer)
    expectSubset(c.volumeMounts, yamlMounts)
    expectSubset(pod.spec.volumes, yamlVolumes)
  })

  test('copies RunnerPodSecurity field by field', () => {
    expect(pod.spec).toMatchObject({ hostUsers: security.hostUsers, hostNetwork: false, hostPID: false, hostIPC: false, automountServiceAccountToken: false, enableServiceLinks: false })
    expect(pod.spec.securityContext).toEqual({
      runAsUser: security.runAsUser,
      runAsGroup: security.runAsGroup,
      runAsNonRoot: true,
      fsGroup: security.fsGroup,
      fsGroupChangePolicy: 'OnRootMismatch',
      seccompProfile: { type: 'Localhost', localhostProfile: security.seccompLocalhostProfile },
      appArmorProfile: { type: 'Localhost', localhostProfile: security.appArmorLocalhostProfile },
    })
    expect(c.securityContext).toEqual({
      runAsUser: security.runAsUser,
      runAsGroup: security.runAsGroup,
      runAsNonRoot: true,
      privileged: false,
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
      procMount: 'Unmasked',
      capabilities: { drop: ['ALL'] },
      seccompProfile: { type: 'Localhost', localhostProfile: security.seccompLocalhostProfile },
      appArmorProfile: { type: 'Localhost', localhostProfile: security.appArmorLocalhostProfile },
    })
    for (const t of security.tmpfs) {
      const mount = c.volumeMounts.find((m: { mountPath: string }) => m.mountPath === t.path)
      const vol = pod.spec.volumes.find((v: { name: string }) => v.name === mount.name)
      expect(parseQuantity(vol.emptyDir.sizeLimit)).toBe(t.sizeBytes)
      expect(vol.emptyDir.medium).toBe('Memory')
    }
  })

  test('the rest: runtime class, DNS name, Never, host pool, limits, ports, probe, env, mounts, image, labels', () => {
    expect(pod.metadata).toMatchObject({ name: req.name, namespace: NS, annotations: { [ANNOTATIONS.pidsLimit]: '1024' } })
    expect(pod.metadata.labels).toEqual({ ...req.labels, 'app.kubernetes.io/name': 'nexgile-runner', 'app.kubernetes.io/part-of': 'nexgile-cloud', 'app.kubernetes.io/managed-by': 'nexgile-platform-api', 'nexgile.com/volume': req.volume.name })
    expect(pod.spec).toMatchObject({ runtimeClassName: 'nexgile-runner', hostname: req.name, subdomain: SERVICE, restartPolicy: 'Never', terminationGracePeriodSeconds: 30 })
    // No resolver: a nameserver on the pod's own loopback, where nothing answers, and host entries only (none given here).
    expect(pod.spec.dnsPolicy).toBe('None')
    expect(pod.spec.dnsConfig).toEqual({ nameservers: ['127.0.0.1'], options: [{ name: 'attempts', value: '1' }, { name: 'timeout', value: '1' }, { name: 'use-vc' }] })
    expect(RUNNER_DNS_CONFIG.nameservers).toEqual(['127.0.0.1'])
    expect('hostAliases' in pod.spec).toBe(false)
    expect(pod.spec.nodeSelector).toEqual({ 'nexgile.com/host-pool': 'runners' })
    expect(pod.spec.tolerations).toEqual([{ key: 'nexgile.com/host-pool', operator: 'Equal', value: 'runners', effect: 'NoSchedule' }])
    expect(c.image).toBe(IMAGE)
    expect(c.resources).toEqual({ requests: { cpu: '1', memory: '2048Mi', 'ephemeral-storage': '1Gi' }, limits: { cpu: '1', memory: '2048Mi', 'ephemeral-storage': '1Gi' } })
    expect(c.ports).toEqual([
      { name: 'rpc', containerPort: 9100, protocol: 'TCP' },
      { name: 'health', containerPort: 9101, protocol: 'TCP' },
    ])
    expect(c.readinessProbe.httpGet).toEqual({ path: '/health', port: 'health', scheme: 'HTTP' })
    // The class's PID limit, which the container's cgroup does not show: the runner caps its commands below it.
    expect(c.env).toEqual([...Object.entries(req.env).map(([name, value]) => ({ name, value })), { name: 'NODE_EXTRA_CA_CERTS', value: '/run/nexgile-bootstrap/rpc-ca.crt' }, { name: PIDS_LIMIT_ENV, value: '1024' }])
    expect(PIDS_LIMIT_ENV).toBe('NEXGILE_PIDS_LIMIT')
    expect(c.volumeMounts.slice(-2)).toEqual([
      { name: 'data', mountPath: '/data' },
      { name: 'bootstrap', mountPath: '/run/nexgile-bootstrap', readOnly: true },
    ])
    expect(pod.spec.volumes.slice(-2)).toEqual([
      { name: 'data', persistentVolumeClaim: { claimName: req.volume.name } },
      { name: 'bootstrap', projected: { defaultMode: 0o440, sources: req.secrets.names.map((name) => ({ secret: { name, optional: true } })) } },
    ])
    const half = podManifest({ ...req, resources: { ...req.resources, cpus: 0.5 } }, SETTINGS) as Record<string, any>
    expect(half.spec.containers[0].resources.limits.cpu).toBe('500m')
    expect(half.metadata.ownerReferences).toBeUndefined()
  })

  test('on a microVM runtime without pod user namespaces or node profiles: no hostUsers, no procMount, RuntimeDefault, no AppArmor', () => {
    const vm = podManifest(req, { ...SETTINGS, userNamespaces: false, nodeProfiles: 'runtime-default', hostPool: null }) as Record<string, any>
    expect('hostUsers' in vm.spec).toBe(false)
    expect('procMount' in vm.spec.containers[0].securityContext).toBe(false)
    expect(vm.spec.securityContext.seccompProfile).toEqual({ type: 'RuntimeDefault' })
    expect(vm.spec.containers[0].securityContext.seccompProfile).toEqual({ type: 'RuntimeDefault' })
    expect('appArmorProfile' in vm.spec.securityContext).toBe(false)
    expect('appArmorProfile' in vm.spec.containers[0].securityContext).toBe(false)
    expect('nodeSelector' in vm.spec).toBe(false)
    expect('tolerations' in vm.spec).toBe(false)
    // No guest kernel's init container unless asked for (guestUserNamespaces).
    expect('initContainers' in vm.spec).toBe(false)
    expect(vm.spec.volumes.map((v: { name: string }) => v.name)).not.toContain('guest-proc')
    // Everything else is as strict.
    expect(vm.spec.containers[0].securityContext).toMatchObject({ runAsNonRoot: true, privileged: false, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } })
    expect(vm.spec).toMatchObject({ automountServiceAccountToken: false, enableServiceLinks: false, hostNetwork: false, hostPID: false, hostIPC: false })
  })

  test('requests the binding refuses before any call', async () => {
    const { fake, host } = make()
    const bad: Array<[string, Partial<HostSandboxRequest>]> = [
      ['a tag', { image: `${REPO}:latest` }],
      ['a digest of another length', { image: `${REPO}@sha256:abc` }],
      ['an upper-case name', { name: 'nexgile-runner-ABC' }],
      ['a name over 63 characters', { name: `nexgile-runner-${'a'.repeat(60)}` }],
      ['another DNS name', { dnsName: 'x.runners.example.internal' }],
      ['NODE_EXTRA_CA_CERTS', { env: { NEXGILE_ENV: 'test', NODE_EXTRA_CA_CERTS: '/tmp/x' } }],
      ['a proxy of its own', { env: { NEXGILE_ENV: 'test', HTTPS_PROXY: 'http://elsewhere:3128' } }],
      ['a NO_PROXY of its own', { env: { NEXGILE_ENV: 'test', no_proxy: '*' } }],
      ['a PID limit of its own', { env: { NEXGILE_ENV: 'test', NEXGILE_PIDS_LIMIT: '4194304' } }],
      ['no NEXGILE_ENV (its gateway would run as development)', { env: { TZ: 'UTC' } }],
      ['an unknown NEXGILE_ENV', { env: { NEXGILE_ENV: 'prod' } }],
      ['a name ending in -egress', { name: 'nexgile-runner-a-egress' }],
      ['a name with no room for -egress', { name: `nexgile-runner-${'a'.repeat(42)}` }],
      ['a name starting with a digit', { name: '0nexgile-runner' }],
      ['a volume with no room for -egress', { volume: { name: `nexgile-ws-${'b'.repeat(46)}`, mountPath: '/data' } }],
      ['a binding label', { labels: { 'app.kubernetes.io/name': 'x' } }],
      ['weaker security', { security: { ...security, readOnlyRootFilesystem: false as true } }],
      ['the same port twice', { ports: { rpc: 9100, health: 9100 } }],
      ['a secrets folder over /data', { secrets: { names: ['nexgile-boot-1'], mountPath: '/data/x' } }],
      ['fractions of a MiB', { resources: { cpus: 1, memoryMiB: 1.5, pids: 1024, ephemeralGiB: 1 } }],
    ]
    for (const [what, over] of bad) {
      const r = sandboxRequest(over)
      if (over.name) r.dnsName = `${over.name}.${DOMAIN}`
      const err = await rejection(host.createSandbox(r, call()))
      expect([what, err.code]).toEqual([what, 'invalid'])
    }
    expect(fake.requests).toHaveLength(0)
  })
})

describe("podManifest: a company's own authorities (CTL-10)", () => {
  const req = sandboxRequest()
  const trusted = { secret: req.secrets.names[1]!, file: 'authorities.pem', mountPath: '/etc/ssl/certs/ca-certificates.crt' }
  const bodyOf = (r: HostSandboxRequest) => (podManifest(r, SETTINGS) as Record<string, any>).spec

  test('one file of the secret stands in place of the list of the image, for every program to read, and the key beside it stays away', () => {
    const spec = bodyOf({ ...req, trusted })
    expect(spec.containers[0].volumeMounts).toContainEqual({ name: 'authorities', mountPath: trusted.mountPath, subPath: 'authorities.pem', readOnly: true })
    expect(spec.volumes).toContainEqual({ name: 'authorities', secret: { secretName: trusted.secret, defaultMode: 0o444, items: [{ key: 'authorities.pem', path: 'authorities.pem' }] } })
    expect(spec.containers[0].env.filter((one: { name: string }) => one.name === 'NODE_EXTRA_CA_CERTS')).toEqual([{ name: 'NODE_EXTRA_CA_CERTS', value: trusted.mountPath }])
    expect(JSON.stringify(bodyOf(req))).not.toContain('authorities')
  })

  test('only a file of its own secrets, and only below /etc/ssl', () => {
    expect(() => checkSandboxRequest({ ...req, trusted }, SETTINGS)).not.toThrow()
    for (const change of [{ secret: 'another' }, { file: '../key' }, { mountPath: '/usr/bin/git' }, { mountPath: '/etc/ssl/../passwd' }]) expect(() => checkSandboxRequest({ ...req, trusted: { ...trusted, ...change } }, SETTINGS)).toThrow('/etc/ssl')
  })
})

describe('sandboxOf', () => {
  const pod = (status: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    metadata: { name: 'p', labels: { 'nexgile.managed': '1', 'app.kubernetes.io/name': 'nexgile-runner' }, ...extra },
    spec: { nodeName: 'n1', containers: [{ name: 'runner', ports: [{ name: 'health', containerPort: 9101 }] }] },
    status,
  })
  const running = (ip: string) => pod({ phase: 'Running', podIP: ip, conditions: [{ type: 'Ready', status: 'True' }], containerStatuses: [{ name: 'runner', ready: true, state: { running: { startedAt: '2026-12-10T08:00:00Z' } } }] })
  const gateway = (status: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ metadata: { name: 'p-egress', labels: { 'nexgile.com/sandbox': 'p' }, ...extra }, spec: { nodeName: 'n1', containers: [{ name: 'gateway' }] }, status })
  const ready = gateway({ phase: 'Running', podIP: '10.1.2.4', conditions: [{ type: 'Ready', status: 'True' }], containerStatuses: [{ name: 'gateway', ready: true, state: { running: {} } }] })

  test('maps phases, readiness, exit codes and short reasons', () => {
    expect(sandboxOf('p', null, null, ready)).toBeNull()
    expect(sandboxOf('p', null, { metadata: { name: 'p', labels: { 'nexgile.managed': '1', 'nexgile.com/sandbox-spec': 'true' } } }, null)).toEqual({ name: 'p', phase: 'stopped', labels: { 'nexgile.managed': '1' } })
    expect(sandboxOf('p', running('10.1.2.3'), null, ready)).toEqual({ name: 'p', phase: 'running', labels: { 'nexgile.managed': '1' }, startedAt: '2026-12-10T08:00:00.000Z', healthAddress: '10.1.2.3:9101' })
    expect(sandboxOf('p', running('fd00::5'), null, ready)?.healthAddress).toBe('[fd00::5]:9101')
    expect(sandboxOf('p', pod({ phase: 'Running', podIP: '10.1.2.3', conditions: [{ type: 'Ready', status: 'False' }] }), null, ready)?.phase).toBe('starting')
    expect(sandboxOf('p', { ...pod({ phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable' }] }), spec: { containers: [] } }, null, ready)).toMatchObject({ phase: 'created', reason: 'Unschedulable' })
    expect(sandboxOf('p', pod({ phase: 'Pending', containerStatuses: [{ name: 'runner', state: { waiting: { reason: 'ContainerCreating' } } }] }), null, ready)).toMatchObject({ phase: 'starting', reason: 'ContainerCreating' })
    expect(sandboxOf('p', pod({ phase: 'Pending', containerStatuses: [{ name: 'runner', state: { waiting: { reason: 'ImagePullBackOff' } } }] }), null, ready)).toMatchObject({ phase: 'failed', reason: 'ImagePullBackOff' })
    expect(sandboxOf('p', pod({ phase: 'Succeeded', containerStatuses: [{ name: 'runner', state: { terminated: { exitCode: 0, reason: 'Completed' } } }] }), null, ready)).toMatchObject({ phase: 'stopped', exitCode: 0 })
    expect(sandboxOf('p', pod({ phase: 'Failed', containerStatuses: [{ name: 'runner', state: { terminated: { exitCode: 137, reason: 'OOMKilled' } } }] }), null, ready)).toMatchObject({ phase: 'failed', exitCode: 137, reason: 'OOMKilled' })
    expect(sandboxOf('p', pod({ phase: 'Failed', reason: 'Evicted', message: 'The node was low on resource: memory. secret=abc' }), null, ready)).toEqual(expect.objectContaining({ phase: 'failed', reason: 'Evicted' }))
    expect(sandboxOf('p', pod({ phase: 'Unknown' }), null, ready)).toMatchObject({ phase: 'failed', reason: 'Unknown' })
    expect(sandboxOf('p', pod({ phase: 'Failed', reason: 'this is a long message with spaces and secret=abc' }), null, ready)?.reason).toBe('Failed')
    expect(sandboxOf('p', pod({ phase: 'Running' }, { deletionTimestamp: '2026-12-10T08:00:00Z' }), null, ready)?.phase).toBe('stopping')
  })

  test('the gateway: running only once it is ready too; gone or failed for good fails the sandbox; a stopped sandbox needs none', () => {
    const up = running('10.1.2.3')
    const starting = gateway({ phase: 'Pending', containerStatuses: [{ name: 'gateway', ready: false, state: { waiting: { reason: 'ContainerCreating' } } }] })
    expect(sandboxOf('p', up, null, starting)).toEqual({ name: 'p', phase: 'starting', labels: { 'nexgile.managed': '1' }, startedAt: '2026-12-10T08:00:00.000Z', reason: 'egress-gateway.Starting' })
    expect(sandboxOf('p', up, null, null)).toMatchObject({ phase: 'failed', reason: 'egress-gateway.Missing' })
    expect(sandboxOf('p', up, null, null)).not.toHaveProperty('healthAddress')
    expect(sandboxOf('p', up, null, gateway({ phase: 'Running' }, { deletionTimestamp: '2026-12-10T08:00:00Z' }))).toMatchObject({ phase: 'failed', reason: 'egress-gateway.Missing' })
    expect(sandboxOf('p', up, null, gateway({ phase: 'Running', containerStatuses: [{ name: 'gateway', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } }] }))).toMatchObject({ phase: 'failed', reason: 'egress-gateway.CrashLoopBackOff' })
    expect(sandboxOf('p', up, null, gateway({ phase: 'Failed', reason: 'Evicted' }))).toMatchObject({ phase: 'failed', reason: 'egress-gateway.Evicted' })
    expect(sandboxOf('p', up, null, gateway({ phase: 'Pending', containerStatuses: [{ name: 'gateway', state: { waiting: { reason: 'ImagePullBackOff' } } }] }))).toMatchObject({ phase: 'failed', reason: 'egress-gateway.ImagePullBackOff' })
    // The runner's own state comes first: stopping, stopped and failed whatever the gateway does.
    expect(sandboxOf('p', pod({ phase: 'Running' }, { deletionTimestamp: '2026-12-10T08:00:00Z' }), null, null)?.phase).toBe('stopping')
    expect(sandboxOf('p', pod({ phase: 'Failed', containerStatuses: [{ name: 'runner', state: { terminated: { exitCode: 137, reason: 'OOMKilled' } } }] }), null, null)).toMatchObject({ phase: 'failed', reason: 'OOMKilled' })
    expect(sandboxOf('p', null, { metadata: { name: 'p', labels: { 'nexgile.com/sandbox-spec': 'true' } } }, ready)?.phase).toBe('stopped')
    // A runner still being scheduled with its gateway on its way stays created.
    expect(sandboxOf('p', { ...pod({ phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable' }] }), spec: { containers: [] } }, null, starting)).toMatchObject({ phase: 'created', reason: 'Unschedulable' })
  })
})

// ── The egress gateway (RUN-09) ─────────────────────────────────────────────────────────────────────────────────

describe("docker-egress.ts's gatewayEnv and runnerProxyEnv (shared by the Docker provider and this binding)", () => {
  test('the gateway runs in the runner environment, never a missing one; the Docker form is unchanged', () => {
    expect(dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com' }, extraAllowed: ['extra.example'] })).toEqual([
      ['NEXGILE_ENV', 'production'],
      ['NEXGILE_EGRESS_ALLOWED_DOMAINS', 'github.com,extra.example'],
      ['NEXGILE_EGRESS_WORKSPACE_ID', 'w1'],
      ['NEXGILE_EGRESS_PORT', '3128'],
    ])
    expect(dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'staging', NEXGILE_EGRESS_PRIVATE_ALLOW: 'test-git.internal:443' } }).at(-1)).toEqual(['NEXGILE_EGRESS_PRIVATE_ALLOW', 'test-git.internal:443'])
    expect(dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'production', NEXGILE_EGRESS_ONLY_LISTED: '1' } }).at(-1)).toEqual(['NEXGILE_EGRESS_ONLY_LISTED', '1'])
    expect(dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'production', NEXGILE_EGRESS_ONLY_LISTED: '1', NEXGILE_EGRESS_LIST_URL: 'https://app.example.test/list', NEXGILE_EGRESS_LIST_KEY: 'k' } }).slice(-2)).toEqual([
      ['NEXGILE_EGRESS_LIST_URL', 'https://app.example.test/list'],
      ['NEXGILE_EGRESS_LIST_KEY', 'k'],
    ])
    // CTL-10: where the proxy of the company is the only way out
    expect(dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'production', NEXGILE_EGRESS_UPSTREAM: 'http://proxy.acme.test:3128', NEXGILE_EGRESS_UPSTREAM_DIRECT: '.acme.test' } }).slice(-2)).toEqual([
      ['NEXGILE_EGRESS_UPSTREAM', 'http://proxy.acme.test:3128'],
      ['NEXGILE_EGRESS_UPSTREAM_DIRECT', '.acme.test'],
    ])
    expect(() => dockerEgress.gatewayEnv({ workspaceId: 'w1', env: {} })).toThrow(/would run as development/)
    expect(() => dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'prod' } })).toThrow(dockerEgress.DockerEgressError)
    expect(() => dockerEgress.gatewayEnv({ workspaceId: 'bad id', env: { NEXGILE_ENV: 'test' } })).toThrow(/an id/)
    expect(dockerEgress.runnerProxyEnv('nexgile-egress-w1')).toEqual({ HTTPS_PROXY: 'http://nexgile-egress-w1:3128', HTTP_PROXY: 'http://nexgile-egress-w1:3128', NO_PROXY: '', https_proxy: 'http://nexgile-egress-w1:3128', http_proxy: 'http://nexgile-egress-w1:3128', no_proxy: '' })
    expect(dockerEgress.runnerProxyEnv('g.ns.svc.cluster.local', ['a.internal', 'b.internal', 'a.internal'])).toMatchObject({ NO_PROXY: 'a.internal,b.internal', no_proxy: 'a.internal,b.internal' })
    for (const bad of ['evil:1/x', 'a b', 'a,b', '']) expect(() => dockerEgress.runnerProxyEnv(bad)).toThrow(dockerEgress.DockerEgressError)
    expect(() => dockerEgress.runnerProxyEnv('g', ['a,b'])).toThrow(/NO_PROXY/)
  })

  test("AGT-8: a Specs agent workspace's gateway gets the runner's browse secret and port; no other gateway does", () => {
    const secret = 'a'.repeat(20) + 'bcdefghij0123456789'
    const env = dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'test', NEXGILE_EGRESS_BROWSE_SECRET: ` ${secret} ` } })
    expect(env.slice(-2)).toEqual([['NEXGILE_EGRESS_BROWSE_SECRET', secret], ['NEXGILE_EGRESS_BROWSE_PORT', String(dockerEgress.BROWSE_PORT)]])
    expect(dockerEgress.BROWSE_PORT).toBe(3129)
    for (const none of [undefined, '', '   ']) {
      const plain = dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'test', NEXGILE_EGRESS_BROWSE_SECRET: none } })
      expect(plain.map(([name]) => name)).not.toContain('NEXGILE_EGRESS_BROWSE_SECRET')
      expect(plain.map(([name]) => name)).not.toContain('NEXGILE_EGRESS_BROWSE_PORT')
    }
    expect(dockerEgress.gatewayBrowses({ NEXGILE_EGRESS_BROWSE_SECRET: secret })).toBe(true)
    expect(dockerEgress.gatewayBrowses({})).toBe(false)
  })
})

describe('KubernetesRunnerHost: the egress gateway (RUN-09)', () => {
  test('loadEgressGatewayModule loads RUN-09\'s file; a folder without it, or an older copy, stops the start', () => {
    const m = loadEgressGatewayModule(SECURITY_DIR)
    expect(m.GATEWAY_PORT).toBe(dockerEgress.GATEWAY_PORT)
    expect([...m.GATEWAY_COMMAND]).toEqual([...dockerEgress.GATEWAY_COMMAND])
    expect(m.GATEWAY_WORKDIR).toBe(dockerEgress.GATEWAY_WORKDIR)
    expect(m.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'test' } })).toEqual(dockerEgress.gatewayEnv({ workspaceId: 'w1', env: { NEXGILE_ENV: 'test' } }))
    const empty = mkdtempSync(join(tmpdir(), 'no-egress-'))
    dirs.push(empty)
    expect(() => loadEgressGatewayModule(empty)).toThrow(/has no docker-egress\.ts/)
    writeFileSync(join(empty, 'docker-egress.ts'), 'export const GATEWAY_PORT = 3128\n')
    expect(() => loadEgressGatewayModule(empty)).toThrow(/does not export gatewayEnv, runnerProxyEnv, GATEWAY_COMMAND, GATEWAY_WORKDIR/)
    expect(() => loadEgressGatewayModule(empty, () => {
      throw new Error('SyntaxError: unexpected token')
    })).toThrow(/could not load RUN-09's egress gateway/)
    expect(() => make({}, { egress: { module: {} as KubernetesEgress['module'] } })).toThrow(/every runner sits behind its gateway/)
  })

  test("AGT-8: the browse port is the agent workspace's alone; on Kubernetes its pod, Service and policy keep the gateway port only (the runner-hosts module's admission policy allows that spec alone)", () => {
    const plain = sandboxRequest()
    const browsing = { ...plain, env: { ...plain.env, NEXGILE_EGRESS_BROWSE_SECRET: 'q'.repeat(10) + 'rstuvwxyz0123456789abcdef' } }
    expect(gatewayBrowsePort(plain.env, EGRESS.module)).toBeNull()
    expect(gatewayBrowsePort({ ...plain.env, NEXGILE_EGRESS_BROWSE_SECRET: '  ' }, EGRESS.module)).toBeNull()
    expect(gatewayBrowsePort(browsing.env, EGRESS.module)).toBe(3129)
    // An older docker-egress.ts without BROWSE_PORT: the listener's default
    expect(gatewayBrowsePort(browsing.env, {})).toBe(3129)
    const owner = { name: plain.volume.name, uid: 'u-1' }
    for (const r of [plain, browsing]) {
      expect((gatewayPodManifest(r, SETTINGS, EGRESS) as Record<string, any>).spec.containers[0].ports).toEqual([{ name: 'proxy', containerPort: 3128, protocol: 'TCP' }])
      expect((gatewayServiceManifest(r, SETTINGS, EGRESS) as Record<string, any>).spec.ports).toEqual([{ name: 'proxy', port: 3128, targetPort: 'proxy', protocol: 'TCP' }])
    }
    expect(egressPolicyManifest(plain.volume.name, SETTINGS, EGRESS, owner).spec.ingress[0].ports).toEqual([{ protocol: 'TCP', port: 3128 }])
  })

  test("the gateway pod: RUN-09's gateway mode of the runner's image, as strict as docker-egress.ts's GATEWAY_RUN_ARGS", () => {
    const req = sandboxRequest()
    const g = gatewayPodManifest(req, SETTINGS, EGRESS, { name: req.name, uid: 'u-1' }) as Record<string, any>
    const c = g.spec.containers[0]
    const arg = (flag: string) => dockerEgress.GATEWAY_RUN_ARGS[dockerEgress.GATEWAY_RUN_ARGS.indexOf(flag) + 1]!
    const [uid, gid] = arg('--user').split(':').map(Number)
    expect(g.metadata.name).toBe(`${req.name}-egress`)
    expect(g.metadata.labels).toEqual({ ...req.labels, 'app.kubernetes.io/name': 'nexgile-egress-gateway', 'app.kubernetes.io/part-of': 'nexgile-cloud', 'app.kubernetes.io/managed-by': 'nexgile-platform-api', 'nexgile.com/volume': req.volume.name, 'nexgile.com/sandbox': req.name })
    expect(g.metadata.ownerReferences).toEqual([{ apiVersion: 'v1', kind: 'ConfigMap', name: req.name, uid: 'u-1', controller: false, blockOwnerDeletion: false }])
    expect(c.image).toBe(req.image)
    expect(c.command).toEqual(['bun', ...dockerEgress.GATEWAY_COMMAND])
    expect(c.workingDir).toBe(dockerEgress.GATEWAY_WORKDIR)
    expect(c.ports).toEqual([{ name: 'proxy', containerPort: dockerEgress.GATEWAY_PORT, protocol: 'TCP' }])
    expect(c.readinessProbe.tcpSocket).toEqual({ port: 'proxy' })
    expect(g.spec).toMatchObject({ runtimeClassName: req.runtimeClass, restartPolicy: 'Always', hostUsers: false, hostNetwork: false, hostPID: false, hostIPC: false, automountServiceAccountToken: false, enableServiceLinks: false, nodeSelector: { 'nexgile.com/host-pool': 'runners' } })
    expect(g.spec.tolerations).toEqual([{ key: 'nexgile.com/host-pool', operator: 'Equal', value: 'runners', effect: 'NoSchedule' }])
    expect([uid, gid]).toEqual([security.runAsUser, security.runAsGroup])
    expect(g.spec.securityContext).toEqual({ runAsUser: uid, runAsGroup: gid, runAsNonRoot: true, seccompProfile: { type: 'RuntimeDefault' } })
    expect(c.securityContext).toEqual({ runAsUser: uid, runAsGroup: gid, runAsNonRoot: true, privileged: false, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } })
    expect(dockerEgress.GATEWAY_RUN_ARGS).toContain('--read-only')
    expect(arg('--cap-drop')).toBe('ALL')
    // --memory 256m, --cpus 1, --tmpfs /tmp:...size=16m
    expect(parseQuantity(GATEWAY_LIMITS.memory)).toBe(parseQuantity(arg('--memory').replace(/m$/, 'Mi')))
    expect(c.resources.limits).toEqual({ cpu: arg('--cpus'), memory: GATEWAY_LIMITS.memory, 'ephemeral-storage': GATEWAY_LIMITS.ephemeralStorage })
    expect(c.resources.requests.memory).toBe(c.resources.limits.memory)
    expect(parseQuantity(g.spec.volumes[0].emptyDir.sizeLimit)).toBe(parseQuantity(/size=(\d+)m/.exec(arg('--tmpfs'))![1] + 'Mi'))
    expect(g.spec.volumes).toEqual([{ name: 'tmp', emptyDir: { medium: 'Memory', sizeLimit: '16Mi' } }])
    expect(c.volumeMounts).toEqual([{ name: 'tmp', mountPath: '/tmp' }])
    // Its variables are docker-egress.ts's gatewayEnv of the runner's: no runner secret or token reaches it.
    expect(c.env).toEqual(dockerEgress.gatewayEnv({ workspaceId: req.env.NEXGILE_WORKSPACE_ID!, env: req.env }).map(([name, value]) => ({ name, value })))
    expect(c.env.map((e: { name: string }) => e.name)).toEqual(['NEXGILE_ENV', 'NEXGILE_EGRESS_ALLOWED_DOMAINS', 'NEXGILE_EGRESS_WORKSPACE_ID', 'NEXGILE_EGRESS_PORT'])
    // On a microVM runtime: no hostUsers, no host pool when none.
    const vm = gatewayPodManifest(req, { ...SETTINGS, userNamespaces: false, hostPool: null }, EGRESS) as Record<string, any>
    expect('hostUsers' in vm.spec).toBe(false)
    expect('nodeSelector' in vm.spec || 'tolerations' in vm.spec || 'ownerReferences' in vm.metadata).toBe(false)
  })

  test('the gateway allow-list: the runner\'s, with the local stack\'s hosts in development only (workspaceGatewayAllowList)', () => {
    const list = 'github.com,host.docker.internal'
    const req = sandboxRequest({ env: { ...sandboxRequest().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: list, NEXGILE_EGRESS_PRIVATE_ALLOW: 'git.test.internal:443' } })
    const allowed = (env: 'development' | 'staging' | 'production') => new Map(gatewayEnvOf(req, { module: dockerEgress, allowList: (l) => workspaceGatewayAllowList(env, l) })).get('NEXGILE_EGRESS_ALLOWED_DOMAINS')!
    expect(allowed('production')).toBe(list)
    expect(allowed('staging')).toBe(list)
    expect(allowed('development').split(',')).toEqual(expect.arrayContaining(['github.com', 'host.docker.internal', 'host.docker.internal:4120', 'host.docker.internal:4130', 'host.docker.internal:4146']))
    expect(new Map(gatewayEnvOf(req, EGRESS)).get('NEXGILE_EGRESS_PRIVATE_ALLOW')).toBe('git.test.internal:443')
    expect(new Map(gatewayEnvOf(req, EGRESS)).get('NEXGILE_ENV')).toBe('test')
  })

  test("the runner's proxy names its own gateway only; NO_PROXY holds its platform, JWKS and collector hosts", () => {
    const req = sandboxRequest({ env: { ...sandboxRequest().env, NEXGILE_RUNNER_JWKS_URL: `https://${PLATFORM_HOST}:8081/.well-known/jwks.json`, NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://otel.nexgile-observability.svc.cluster.local:4318' } })
    const env = runnerEgressEnv(req, SETTINGS, EGRESS)
    const proxy = `http://${req.name}-egress.${NS}.svc.cluster.local:3128`
    expect(gatewayDnsName(req.name, SETTINGS)).toBe(`${req.name}-egress.${NS}.svc.cluster.local`)
    expect(env).toEqual({ HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, NO_PROXY: `${PLATFORM_HOST},otel.nexgile-observability.svc.cluster.local`, no_proxy: `${PLATFORM_HOST},otel.nexgile-observability.svc.cluster.local` })
    const pod = podManifest(req, SETTINGS, undefined, env) as Record<string, any>
    expect(pod.spec.containers[0].env.slice(-6)).toEqual(Object.entries(env).map(([name, value]) => ({ name, value })))
    expect(directHosts({ NEXGILE_PLATFORM_URL: 'http://127.0.0.1:1', NEXGILE_RUNNER_OTLP_ENDPOINT: 'not a url', NEXGILE_RUNNER_JWKS_URL: 'https://[fd00::1]:443/jwks' })).toEqual(['127.0.0.1'])
    expect(directHosts({ NEXGILE_PLATFORM_URL: 'https://Platform.Internal.:8081' })).toEqual(['platform.internal'])
  })

  test.skipIf(process.platform !== 'linux')('two workspaces: each gets a gateway pod, a Service and a policy of its own; no runner names another gateway', async () => {
    const { fake, host } = make()
    const a = await runningSandbox(host)
    const b = await runningSandbox(host)
    for (const { req } of [a, b]) {
      const spec = fake.get('configmaps', req.name)!
      const pvc = fake.get('persistentvolumeclaims', req.volume.name)!
      const gw = fake.get('pods', `${req.name}-egress`)!
      expect(gw.metadata.labels).toMatchObject({ 'app.kubernetes.io/name': 'nexgile-egress-gateway', 'nexgile.com/volume': req.volume.name, 'nexgile.com/sandbox': req.name, 'nexgile.workspace': req.labels['nexgile.workspace'] })
      expect(gw.metadata.ownerReferences).toEqual([{ apiVersion: 'v1', kind: 'ConfigMap', name: req.name, uid: spec.metadata.uid, controller: false, blockOwnerDeletion: false }])
      const svc = fake.get('services', `${req.name}-egress`)!
      expect(svc).toEqual(expect.objectContaining({ kind: 'Service' }))
      const ip = svc.spec.clusterIP
      expect(ip).toMatch(/^10\.96\.\d+\.\d+$/)
      expect(svc.spec).toEqual({ type: 'ClusterIP', clusterIP: ip, clusterIPs: [ip], sessionAffinity: 'None', publishNotReadyAddresses: true, selector: { 'app.kubernetes.io/name': 'nexgile-egress-gateway', 'nexgile.com/sandbox': req.name }, ports: [{ name: 'proxy', port: 3128, targetPort: 'proxy', protocol: 'TCP' }] })
      expect(gatewayServiceManifest(req, SETTINGS, EGRESS).spec).toEqual({ type: 'ClusterIP', publishNotReadyAddresses: true, selector: svc.spec.selector, ports: svc.spec.ports })
      // The runner's names: its gateway's at that address and its platform host's; no resolver.
      const runner = fake.get('pods', req.name)!
      expect(runner.spec.dnsPolicy).toBe('None')
      expect(runner.spec.hostAliases).toEqual([
        { ip, hostnames: [`${req.name}-egress.${NS}.svc.cluster.local`] },
        { ip: '10.96.200.10', hostnames: [PLATFORM_HOST] },
      ])
      expect(svc.metadata.ownerReferences).toEqual(gw.metadata.ownerReferences)
      expect(svc).toEqual(expect.objectContaining({ metadata: expect.objectContaining(gatewayServiceManifest(req, SETTINGS, EGRESS, { name: req.name, uid: spec.metadata.uid }).metadata as object) }))
      const policy = fake.get('networkpolicies', `${req.volume.name}-egress`)!
      expect(policy.spec).toEqual({
        podSelector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-egress-gateway', 'nexgile.com/volume': req.volume.name } },
        policyTypes: ['Ingress'],
        ingress: [{ from: [{ podSelector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-runner', 'nexgile.com/volume': req.volume.name } } }], ports: [{ protocol: 'TCP', port: 3128 }] }],
      })
      expect(policy.metadata.ownerReferences).toEqual([{ apiVersion: 'v1', kind: 'PersistentVolumeClaim', name: req.volume.name, uid: pvc.metadata.uid, controller: false, blockOwnerDeletion: false }])
      // The runner pod carries the claim label the policy admits, and the gateway pod the one it selects.
      expect(fake.get('pods', req.name)!.metadata.labels['nexgile.com/volume']).toBe(req.volume.name)
    }
    // Each runner's proxy variables name its own gateway, and nothing in its environment names the other's.
    for (const [self, other] of [[a, b], [b, a]] as const) {
      const env = Object.fromEntries((fake.get('pods', self.req.name)!.spec.containers[0].env as Array<{ name: string; value: string }>).map((e) => [e.name, e.value]))
      for (const key of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy']) expect(env[key]).toBe(`http://${self.req.name}-egress.${NS}.svc.cluster.local:3128`)
      expect(env.NO_PROXY).toBe(PLATFORM_HOST)
      expect(JSON.stringify(env)).not.toContain(other.req.name)
      expect(JSON.stringify(env)).not.toContain(other.req.volume.name)
    }
    // Each runner's host entry for its gateway is its own Service's address, not the other's.
    expect(fake.get('services', `${a.req.name}-egress`)!.spec.clusterIP).not.toBe(fake.get('services', `${b.req.name}-egress`)!.spec.clusterIP)
    expect(JSON.stringify(fake.get('pods', a.req.name)!.spec.hostAliases)).not.toContain(fake.get('services', `${b.req.name}-egress`)!.spec.clusterIP)
    // Each policy admits its own workspace's runners: another workspace's runner matches neither selector.
    const policyA = fake.get('networkpolicies', `${a.req.volume.name}-egress`)!
    expect(policyA.spec.ingress[0].from[0].podSelector.matchLabels['nexgile.com/volume']).not.toBe(b.req.volume.name)
    expect(fake.all('networkpolicies')).toHaveLength(2)
  })

  test.skipIf(process.platform !== 'linux')('the policy is per workspace: a second sandbox shares it, and it goes with the claim, after every sandbox', async () => {
    const { fake, host } = make()
    const ws = ids()
    const first = await runningSandbox(host, ws)
    const second = await runningSandbox(host, { ...ws, instance: Bun.randomUUIDv7() })
    expect(fake.all('networkpolicies').map((p) => p.metadata.name)).toEqual([`${first.req.volume.name}-egress`])
    expect(fake.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/networkpolicies'))).toHaveLength(2) // the second: 409, and it was already right
    expect(fake.requests.filter((r) => r.method === 'PUT' && r.path.includes('/networkpolicies/'))).toHaveLength(0)
    for (const { req } of [first, second]) {
      await host.deleteSandbox(req.name, call())
      await until(async () => (await host.getSandbox(req.name, call())) === null, 'gone')
    }
    expect(fake.all('services')).toEqual([])
    await until(() => fake.all('pods').length === 0, 'every pod gone')
    expect(fake.all('networkpolicies')).toHaveLength(1)
    await host.deleteVolume(first.req.volume.name, call())
    expect(fake.all('networkpolicies')).toEqual([])
  })

  test.skipIf(process.platform !== 'linux')('stop removes both pods and keeps the claim, spec, Service and policy; start creates both again, the gateway first', async () => {
    const { fake, host } = make()
    const { req } = await runningSandbox(host)
    fake.writeFile(req.volume.name, 'workspace/kept.txt', new TextEncoder().encode('kept'))
    await host.stopSandbox(req.name, 7, call())
    const deletes = fake.requests.filter((r) => r.method === 'DELETE' && r.path.includes('/pods/'))
    expect(deletes.map((r) => [r.path.split('/').at(-1), JSON.parse(r.body).gracePeriodSeconds])).toEqual([
      [req.name, 7],
      [`${req.name}-egress`, 7],
    ])
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'stopped', 'stopped')
    await until(() => fake.get('pods', `${req.name}-egress`) === undefined, 'the gateway gone')
    for (const [kind, name] of [['configmaps', req.name], ['services', `${req.name}-egress`], ['networkpolicies', `${req.volume.name}-egress`], ['persistentvolumeclaims', req.volume.name]] as const) {
      expect([kind, fake.get(kind, name) !== undefined]).toEqual([kind, true])
    }
    const before = fake.requests.length
    await host.startSandbox(req.name, call())
    const created = fake.requests.slice(before).filter((r) => r.method === 'POST' && r.path.endsWith('/pods')).map((r) => JSON.parse(r.body).metadata.name)
    expect(created).toEqual([`${req.name}-egress`, req.name])
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'running again')
    expect(new TextDecoder().decode(fake.readFile(fake.claimOf(req.name)!, 'workspace/kept.txt')!)).toBe('kept')
    await host.stopSandbox(req.name, 1, call())
    await host.stopSandbox(req.name, 1, call()) // stopping or stopped: fine, the gateway already gone too
  })

  test('host entries: one per address with every name at it; a name that is an address gets none', () => {
    expect(runnerHostAliases([
      { host: 'gw.ns.svc.cluster.local', addresses: ['10.96.0.5'] },
      { host: 'platform.ns.svc.cluster.local', addresses: ['10.96.0.9', 'fd00::9'] },
      { host: 'otel.obs.svc.cluster.local', addresses: ['10.96.0.9'] },
      { host: '10.0.0.7', addresses: ['10.0.0.7'] },
      { host: 'platform.ns.svc.cluster.local', addresses: ['10.96.0.9'] },
    ])).toEqual([
      { ip: '10.96.0.5', hostnames: ['gw.ns.svc.cluster.local'] },
      { ip: '10.96.0.9', hostnames: ['platform.ns.svc.cluster.local', 'otel.obs.svc.cluster.local'] },
      { ip: 'fd00::9', hostnames: ['platform.ns.svc.cluster.local'] },
    ])
    expect(runnerHostAliases([])).toEqual([])
  })

  test.skipIf(process.platform !== 'linux')("the runner's direct hosts: each resolved once, from platform-api, into host entries; an address needs no lookup", async () => {
    const asked: string[] = []
    const { fake, host } = make({}, {
      resolveHost: async (name) => {
        asked.push(name)
        return name === OTLP_HOST ? ['10.96.200.20', '10.96.200.21', '10.96.200.20', 'not an address'] : clusterLookup(name)
      },
    })
    const req = sandboxRequest()
    req.env = { ...req.env, NEXGILE_RUNNER_JWKS_URL: `https://${PLATFORM_HOST}:8081/internal/v1/jwks.json`, NEXGILE_RUNNER_OTLP_ENDPOINT: `http://${OTLP_HOST}:4318` }
    await volumeFor(host, req)
    await host.createSandbox(req, call())
    expect(asked).toEqual([PLATFORM_HOST, OTLP_HOST])
    const gatewayIp = fake.get('services', `${req.name}-egress`)!.spec.clusterIP
    expect(fake.get('pods', req.name)!.spec.hostAliases).toEqual([
      { ip: gatewayIp, hostnames: [gatewayDnsName(req.name, SETTINGS)] },
      { ip: '10.96.200.10', hostnames: [PLATFORM_HOST] },
      { ip: '10.96.200.20', hostnames: [OTLP_HOST] },
      { ip: '10.96.200.21', hostnames: [OTLP_HOST] },
    ])
    // The gateway keeps the cluster's DNS: it resolves the hosts it lets through.
    expect(fake.get('pods', `${req.name}-egress`)!.spec.dnsPolicy).toBe('ClusterFirst')

    const byAddress = make({}, { resolveHost: async () => { throw new Error('no lookup for an address') } })
    const r2 = sandboxRequest()
    r2.env = { ...r2.env, NEXGILE_PLATFORM_URL: 'https://10.96.200.10:8081' }
    await volumeFor(byAddress.host, r2)
    await byAddress.host.createSandbox(r2, call())
    expect(byAddress.fake.get('pods', r2.name)!.spec.hostAliases).toEqual([{ ip: byAddress.fake.get('services', `${r2.name}-egress`)!.spec.clusterIP, hostnames: [gatewayDnsName(r2.name, SETTINGS)] }])
  })

  test.skipIf(process.platform !== 'linux')('a direct host that does not resolve: unavailable, naming the variable and not the host, before anything is written', async () => {
    const cases: Array<[string, KubernetesRunnerHostOptions['resolveHost'], string]> = [
      ['not found', clusterLookup, 'ENOTFOUND'],
      ['no address', async () => [], 'has no address'],
      ['only things that are not addresses', async () => ['', 'example', '999.1.1.1'], 'has no address'],
      ['a resolver that throws without a code', async () => { throw new Error('boom') }, 'no answer'],
    ]
    for (const [what, resolveHost, expected] of cases) {
      const { fake, host } = make({}, { resolveHost })
      const req = sandboxRequest()
      req.env = { ...req.env, NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://otel.unknown.svc.cluster.local:4318' }
      if (what !== 'not found') req.env.NEXGILE_PLATFORM_URL = 'https://10.96.200.10:8081'
      await volumeFor(host, req)
      const before = fake.requests.length
      const err = await rejection(host.createSandbox(req, call()))
      expect([what, err.code]).toEqual([what, 'unavailable'])
      expect(err.message).toContain('NEXGILE_RUNNER_OTLP_ENDPOINT')
      expect(err.message).toContain(expected)
      expect(err.message).not.toContain('otel.unknown')
      expect(fake.requests.slice(before).filter((r) => r.method !== 'GET')).toEqual([])
      expect(fake.all('configmaps')).toEqual([])
    }
    // The caller's deadline: timeout, as every other call.
    const { host } = make({}, { resolveHost: (_name, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) })
    const req = sandboxRequest()
    await volumeFor(host, req)
    const err = await rejection(host.createSandbox(req, { signal: AbortSignal.timeout(300) }))
    expect(err.code).toBe('timeout')
  })

  test.skipIf(process.platform !== 'linux')("a wake resolves the direct hosts again; the gateway's address stays with its Service", async () => {
    const names: Record<string, string[]> = { [PLATFORM_HOST]: ['10.96.200.10'] }
    const { fake, host } = make({}, { resolveHost: async (name) => names[name] ?? [] })
    const { req } = await runningSandbox(host)
    const gatewayIp = fake.get('services', `${req.name}-egress`)!.spec.clusterIP
    await host.stopSandbox(req.name, 1, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'stopped', 'stopped')
    names[PLATFORM_HOST] = ['10.96.200.99'] // platform-api's Service made again meanwhile
    await host.startSandbox(req.name, call())
    expect(fake.get('services', `${req.name}-egress`)!.spec.clusterIP).toBe(gatewayIp)
    expect(fake.get('pods', req.name)!.spec.hostAliases).toEqual([
      { ip: gatewayIp, hostnames: [gatewayDnsName(req.name, SETTINGS)] },
      { ip: '10.96.200.99', hostnames: [PLATFORM_HOST] },
    ])
    // A start of a sandbox whose runner runs resolves nothing: a resolver outage does not fail it.
    names[PLATFORM_HOST] = []
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'running')
    await host.startSandbox(req.name, call())
  })

  test.skipIf(process.platform !== 'linux')("a headless gateway Service an earlier version left is replaced on start: a Service's address cannot be changed in place", async () => {
    const { fake, host } = make()
    const { req } = await runningSandbox(host)
    await host.stopSandbox(req.name, 1, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'stopped', 'stopped')
    const name = `${req.name}-egress`
    const old = fake.get('services', name)!
    fake.objects.set(`services/${name}`, { kind: 'services', obj: { ...old, metadata: { ...old.metadata, uid: 'headless-1' }, spec: { ...old.spec, clusterIP: 'None', clusterIPs: ['None'] } } })
    await host.startSandbox(req.name, call())
    const now = fake.get('services', name)!
    expect(now.metadata.uid).not.toBe('headless-1')
    expect(now.spec.clusterIP).toMatch(/^10\.96\./)
    expect(fake.requests.some((r) => r.method === 'DELETE' && r.path.endsWith(`/services/${name}`) && JSON.parse(r.body).preconditions?.uid === 'headless-1')).toBe(true)
    expect(fake.get('pods', req.name)!.spec.hostAliases[0]).toEqual({ ip: now.spec.clusterIP, hostnames: [gatewayDnsName(req.name, SETTINGS)] })
  })

  test.skipIf(process.platform !== 'linux')('a gateway that will not run fails the sandbox; an evicted or deleted gateway is replaced by a start', async () => {
    const crashing = make({ crashingContainers: ['gateway'] })
    const r = sandboxRequest()
    await volumeFor(crashing.host, r)
    await crashing.host.createSandbox(r, call())
    await until(async () => (await crashing.host.getSandbox(r.name, call()))?.phase === 'failed', 'the gateway crashes')
    expect(await crashing.host.getSandbox(r.name, call())).toMatchObject({ phase: 'failed', reason: 'egress-gateway.CrashLoopBackOff' })
    expect((await crashing.host.listSandboxes({ 'nexgile.instance': r.labels['nexgile.instance']! }, call()))[0]).toMatchObject({ phase: 'failed', reason: 'egress-gateway.CrashLoopBackOff' })

    const { fake, host } = make()
    const { req } = await runningSandbox(host)
    fake.evict(`${req.name}-egress`)
    expect(await host.getSandbox(req.name, call())).toMatchObject({ phase: 'failed', reason: 'egress-gateway.Evicted' })
    const runnerUid = fake.get('pods', req.name)!.metadata.uid
    await host.startSandbox(req.name, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'a new gateway, the same runner')
    expect(fake.get('pods', req.name)!.metadata.uid).toBe(runnerUid)
    fake.objects.delete(`pods/${req.name}-egress`)
    expect(await host.getSandbox(req.name, call())).toMatchObject({ phase: 'failed', reason: 'egress-gateway.Missing' })
    await host.startSandbox(req.name, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'the gateway back')
    // A policy someone removed comes back with the next start.
    fake.objects.delete(`networkpolicies/${req.volume.name}-egress`)
    await host.startSandbox(req.name, call())
    expect(fake.get('networkpolicies', `${req.volume.name}-egress`)).toBeDefined()
  })

  test.skipIf(process.platform !== 'linux')('rollback: a refused policy, Service, gateway or runner leaves nothing of the sandbox; a missing volume creates nothing', async () => {
    const leftovers = (fake: FakeKubernetesApi, req: HostSandboxRequest) =>
      [fake.get('configmaps', req.name), fake.get('services', `${req.name}-egress`), fake.get('pods', `${req.name}-egress`), fake.get('pods', req.name)].filter((o) => o !== undefined && !o.metadata.deletionTimestamp)
    const cases: Array<[string, (fake: FakeKubernetesApi) => void, string, boolean]> = [
      ['the policy, no RBAC', (f) => f.failNext({ method: 'POST', path: /\/networkpolicies$/ }, { status: 403, body: { kind: 'Status', reason: 'Forbidden', message: 'networkpolicies.networking.k8s.io is forbidden: User "system:serviceaccount:nexgile-platform-api:platform-api" cannot create resource "networkpolicies"' } }), 'unauthorized', false],
      ['the policy, invalid', (f) => f.failNext({ method: 'POST', path: /\/networkpolicies$/ }, { status: 422, body: { kind: 'Status', reason: 'Invalid', message: 'NetworkPolicy.networking.k8s.io "x" is invalid' } }), 'invalid', false],
      ['the Service, over quota', (f) => f.failNext({ method: 'POST', path: /\/services$/ }, { status: 403, body: { kind: 'Status', reason: 'Forbidden', message: 'services "x" is forbidden: exceeded quota: runners, requested: services=1' } }), 'quota', true],
      ['the gateway, PodSecurity', (f) => f.failNext({ method: 'POST', path: /\/pods$/ }, { status: 403, body: { kind: 'Status', reason: 'Forbidden', message: 'pods "x" is forbidden: violates PodSecurity "restricted:latest": seccompProfile' } }), 'invalid', true],
    ]
    for (const [what, fault, code, policyKept] of cases) {
      const { fake, host } = make()
      const req = sandboxRequest()
      await volumeFor(host, req)
      fault(fake)
      expect([what, (await rejection(host.createSandbox(req, call()))).code]).toEqual([what, code])
      expect([what, leftovers(fake, req)]).toEqual([what, []])
      // The workspace's policy stays with its claim once made (it admits that workspace's runners only).
      expect([what, fake.get('networkpolicies', `${req.volume.name}-egress`) !== undefined]).toEqual([what, policyKept])
      // And a later create starts clean.
      await host.createSandbox(req, call())
      await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', `${what}: running after`)
    }

    // The runner refused after its gateway: the gateway and its Service go too.
    const full = make({ maxPods: 1 })
    const req = sandboxRequest()
    await volumeFor(full.host, req)
    expect((await rejection(full.host.createSandbox(req, call()))).code).toBe('quota')
    await until(() => leftovers(full.fake, req).length === 0, 'the gateway goes')
    const undo = full.fake.requests.filter((r) => r.method === 'DELETE').map((r) => r.path.split('/').slice(-2).join('/'))
    expect(undo).toEqual([`pods/${req.name}-egress`, `services/${req.name}-egress`, `configmaps/${req.name}`])

    // No claim: nothing is created at all.
    const bare = make()
    const lost = sandboxRequest()
    expect((await rejection(bare.host.createSandbox(lost, call()))).message).toContain(`no volume ${lost.volume.name}`)
    expect(bare.fake.requests.filter((r) => r.method !== 'GET')).toEqual([])
  })

  test.skipIf(process.platform !== 'linux')("an outdated policy of the binding's is replaced; one that is not the binding's, and a Service of another sandbox, are never changed", async () => {
    const { fake, host } = make()
    const req = sandboxRequest()
    await volumeFor(host, req)
    const policyName = `${req.volume.name}-egress`
    const stale = egressPolicyManifest(req.volume.name, SETTINGS, EGRESS, { name: req.volume.name, uid: 'an-earlier-claim' })
    stale.spec.ingress[0].ports[0].port = 8080
    fake.objects.set(`networkpolicies/${policyName}`, { kind: 'networkpolicies', obj: { ...stale, metadata: { ...stale.metadata, uid: 'np-1', resourceVersion: '7' } } })
    await host.createSandbox(req, call())
    const replaced = fake.get('networkpolicies', policyName)!
    expect(replaced.spec.ingress[0].ports[0].port).toBe(3128)
    expect(replaced.metadata.ownerReferences[0].uid).toBe(fake.get('persistentvolumeclaims', req.volume.name)!.metadata.uid)
    expect(fake.requests.filter((r) => r.method === 'PUT').map((r) => JSON.parse(r.body).metadata.resourceVersion)).toEqual(['7'])

    const other = make()
    const r2 = sandboxRequest()
    await volumeFor(other.host, r2)
    other.fake.objects.set(`networkpolicies/${r2.volume.name}-egress`, { kind: 'networkpolicies', obj: { metadata: { name: `${r2.volume.name}-egress`, uid: 'np-2', resourceVersion: '1', labels: {} }, spec: { podSelector: {}, policyTypes: ['Ingress'] } } })
    const err = await rejection(other.host.createSandbox(r2, call()))
    expect([err.code, err.message]).toEqual(['conflict', expect.stringContaining('is not the binding\'s; not changing it')])
    expect(other.fake.get('networkpolicies', `${r2.volume.name}-egress`)!.spec).toEqual({ podSelector: {}, policyTypes: ['Ingress'] })
    expect(other.fake.requests.filter((r) => r.method === 'PUT')).toEqual([])

    const third = make()
    const r3 = sandboxRequest()
    await volumeFor(third.host, r3)
    third.fake.objects.set(`services/${r3.name}-egress`, { kind: 'services', obj: { metadata: { name: `${r3.name}-egress`, uid: 's-1', labels: { 'nexgile.com/sandbox': 'someone-else', 'app.kubernetes.io/managed-by': 'nexgile-platform-api' } }, spec: { clusterIP: 'None' } } })
    expect((await rejection(third.host.createSandbox(r3, call()))).message).toContain("is not this sandbox's")
    expect(third.fake.get('services', `${r3.name}-egress`)!.metadata.uid).toBe('s-1')
  })
})

// ── Stop order, conflicts and the runtime class (OPS-11 review) ──────────────────────────────────────────────────

/** A pod of the gateway's name that is not the binding's (another tool's, or left by hand). */
function foreignPod(fake: FakeKubernetesApi, name: string): void {
  fake.objects.set(`pods/${name}`, { kind: 'pods', obj: { apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: NS, uid: 'someone-elses-pod', resourceVersion: '1', labels: { app: 'something-else' } }, spec: { containers: [{ name: 'other' }] }, status: { phase: 'Running' } } })
}

describe.skipIf(process.platform !== 'linux')('KubernetesRunnerHost: stop order, conflicts and the runtime class', () => {
  test("stop: the gateway stops only once the runner pod has gone (it carries the runner's egress to the end), at most the grace and a margin later", async () => {
    const { fake, host } = make({ maxGraceMs: 400 })
    const { req } = await runningSandbox(host)
    const before = fake.requests.length
    const started = Date.now()
    await host.stopSandbox(req.name, 7, call())
    expect(Date.now() - started).toBeGreaterThanOrEqual(350)
    // The runner pod is gone; the gateway is stopping now, with the same grace.
    expect(fake.get('pods', req.name)).toBeUndefined()
    expect(typeof fake.get('pods', gatewayNameOf(req.name))?.metadata.deletionTimestamp).toBe('string')
    const calls = fake.requests.slice(before).map((r) => `${r.method} ${r.path.split('/').at(-1)}${r.method === 'DELETE' ? ` ${JSON.parse(r.body).gracePeriodSeconds}` : ''}`)
    expect(calls[0]).toBe(`DELETE ${req.name} 7`)
    expect(calls.at(-1)).toBe(`DELETE ${gatewayNameOf(req.name)} 7`)
    expect(calls.length).toBeGreaterThanOrEqual(3)
    expect(calls.slice(1, -1).every((c) => c === `GET ${req.name}`)).toBe(true)
    await until(() => fake.get('pods', gatewayNameOf(req.name)) === undefined, 'the gateway goes')
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('stopped')

    // A runner pod that does not go (its node stopped answering): the gateway is stopped anyway, after the grace and
    // the margin, so a stop always ends.
    const stuck = make({}, { stopMarginMs: 300 })
    const s = await runningSandbox(stuck.host)
    const pod = stuck.fake.get('pods', s.req.name)!
    stuck.fake.failNext({ method: 'DELETE', path: new RegExp(`/pods/${s.req.name}$`) }, { status: 200, body: { ...pod, metadata: { ...pod.metadata, deletionTimestamp: new Date().toISOString() } } })
    const t0 = Date.now()
    await stuck.host.stopSandbox(s.req.name, 1, call())
    const took = Date.now() - t0
    expect(took).toBeGreaterThanOrEqual(1_250)
    expect(took).toBeLessThan(3_000)
    expect(stuck.fake.get('pods', s.req.name)).toBeDefined()
    expect(stuck.fake.requests.filter((r) => r.method === 'DELETE').map((r) => r.path.split('/').at(-1))).toEqual([s.req.name, gatewayNameOf(s.req.name)])

    // A look that fails while waiting (an API server restarting) stops the gateway at once rather than leaving it.
    const flaky = make({ maxGraceMs: 2_000 })
    const f = await runningSandbox(flaky.host)
    flaky.fake.failNext({ method: 'GET', path: new RegExp(`/pods/${f.req.name}$`) }, { status: 503, body: { kind: 'Status', reason: 'ServiceUnavailable', message: 'the server is currently unable to handle the request' } })
    const t1 = Date.now()
    await flaky.host.stopSandbox(f.req.name, 30, call())
    expect(Date.now() - t1).toBeLessThan(1_500)
    expect(flaky.fake.requests.filter((r) => r.method === 'DELETE').map((r) => r.path.split('/').at(-1))).toEqual([f.req.name, gatewayNameOf(f.req.name)])
  })

  test('the adapter: a create stopped by a NetworkPolicy or a pod in the way leaves no spec and no secret behind', async () => {
    const cases: Array<[string, (fake: FakeKubernetesApi, volume: string, sandbox: string) => void, string]> = [
      ['a NetworkPolicy of the workspace policy\'s name that is not the binding\'s', (f, volume) => f.objects.set(`networkpolicies/${volume}-egress`, { kind: 'networkpolicies', obj: { metadata: { name: `${volume}-egress`, uid: 'np-foreign', resourceVersion: '1', labels: {} }, spec: { podSelector: {}, policyTypes: ['Ingress'] } } }), `networkpolicies/`],
      ["a pod of the gateway's name that is not the binding's", (f, _volume, sandbox) => foreignPod(f, gatewayNameOf(sandbox)), 'pods/'],
    ]
    for (const [what, inTheWay, kept] of cases) {
      const { fake, provider } = hosted()
      const spec = contractSpec(IMAGE)
      const { volumeRef } = await provider.ensureVolume(spec)
      const name = sandboxNameOf(spec.runnerInstanceId)
      inTheWay(fake, volumeRef, name)
      const err = (await provider.create(spec).catch((e: unknown) => e)) as { code?: string }
      expect([what, err.code]).toEqual([what, 'conflict'])
      // Nothing of the sandbox: no spec (which the adapter would read as a stopped sandbox), no Service, and neither
      // the bootstrap token nor the TLS key.
      expect([what, fake.all('secrets'), fake.all('configmaps'), fake.all('services')]).toEqual([what, [], [], []])
      expect([what, (await provider.status(name)).phase]).toEqual([what, 'absent'])
      // The object in the way is not touched.
      expect([what, [...fake.objects.keys()].filter((k) => k.startsWith(kept)).length]).toEqual([what, 1])
    }
  })

  test("start: a pod of the gateway's name that is not the binding's is a conflict at once, not a loop; conflicting creates pause until the deadline", async () => {
    const { fake, host } = make()
    const { req } = await runningSandbox(host)
    await host.stopSandbox(req.name, 1, call())
    await until(() => fake.get('pods', gatewayNameOf(req.name)) === undefined, 'the gateway goes')
    foreignPod(fake, gatewayNameOf(req.name))
    const before = fake.requests.length
    const started = Date.now()
    const err = await rejection(host.startSandbox(req.name, call()))
    expect([err.code, err.message]).toEqual(['conflict', expect.stringContaining(`a pod named ${gatewayNameOf(req.name)} is not this sandbox's egress gateway; not changing it`)])
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(fake.requests.slice(before).filter((r) => r.method !== 'GET')).toEqual([])
    expect(fake.get('pods', gatewayNameOf(req.name))!.metadata.uid).toBe('someone-elses-pod')
    expect(fake.get('pods', req.name)).toBeUndefined()

    // Creates that keep answering AlreadyExists (another start, or a pod still going): one try per pause, then the
    // deadline, never a hot loop.
    const racing = make({}, { restartWaitMs: 1_000 })
    const r = await runningSandbox(racing.host)
    await racing.host.stopSandbox(r.req.name, 1, call())
    await until(() => racing.fake.get('pods', gatewayNameOf(r.req.name)) === undefined, 'the gateway goes')
    racing.fake.failNext({ method: 'POST', path: /\/pods$/ }, { status: 409, body: { kind: 'Status', reason: 'AlreadyExists', message: `pods "${gatewayNameOf(r.req.name)}" already exists` } }, 1_000)
    const from = racing.fake.requests.length
    const late = await rejection(racing.host.startSandbox(r.req.name, call()))
    expect([late.code, late.message]).toEqual(['conflict', expect.stringContaining('the previous pod is still stopping (or another start is under way)')])
    const tries = racing.fake.requests.slice(from).filter((q) => q.method === 'POST' && q.path.endsWith('/pods')).length
    expect(tries).toBeGreaterThanOrEqual(2)
    expect(tries).toBeLessThanOrEqual(8)
  })

  test("staging and production: the runtime class's handler is read once, and one that runs pods on the node's kernel is refused before anything is written", async () => {
    const classCalls = (fake: FakeKubernetesApi) => fake.requests.filter((r) => r.path.startsWith('/apis/node.k8s.io/')).map((r) => `${r.method} ${r.path}`)
    // A sandboxed handler: read once, then remembered (a RuntimeClass's handler cannot change).
    const ok = make({ runtimeClasses: { 'nexgile-runner': 'kata-qemu' } }, { sandboxedRuntimeOnly: true })
    for (let i = 0; i < 2; i++) {
      const req = sandboxRequest()
      await volumeFor(ok.host, req)
      await ok.host.createSandbox(req, call())
    }
    expect(classCalls(ok.fake)).toEqual(['GET /apis/node.k8s.io/v1/runtimeclasses/nexgile-runner'])

    // runc, crun and youki run the pod on the node's own kernel, whatever the class is called.
    for (const handler of ['runc', 'crun', 'youki']) {
      const { fake, host } = make({ runtimeClasses: { 'nexgile-runner': handler } }, { sandboxedRuntimeOnly: true })
      const req = sandboxRequest()
      await volumeFor(host, req)
      const from = fake.requests.length
      const err = await rejection(host.createSandbox(req, call()))
      expect([handler, err.code]).toEqual([handler, 'invalid'])
      expect(err.message).toContain(`runtime class nexgile-runner runs pods with the ${handler} handler, on the node's own kernel, which staging and production do not allow`)
      expect(fake.requests.slice(from).filter((r) => r.method !== 'GET')).toEqual([])
      // A refusal is not remembered: the class is read again (it may have been fixed meanwhile).
      await rejection(host.createSandbox(req, call()))
      expect([handler, classCalls(fake).length]).toEqual([handler, 2])
    }

    // A missing class is invalid; no `get` on it (runner-hosts' ClusterRole names that one class) is unauthorized.
    const missing = make({}, { sandboxedRuntimeOnly: true })
    const m = sandboxRequest()
    await volumeFor(missing.host, m)
    const gone = await rejection(missing.host.createSandbox(m, call()))
    expect([gone.code, gone.message]).toEqual(['invalid', expect.stringContaining('runtime class nexgile-runner does not exist on the cluster')])
    const forbidden = make({ runtimeClasses: { 'nexgile-runner': 'kata-qemu' } }, { sandboxedRuntimeOnly: true })
    const f = sandboxRequest()
    await volumeFor(forbidden.host, f)
    forbidden.fake.failNext({ method: 'GET', path: /\/runtimeclasses\// }, { status: 403, body: { kind: 'Status', reason: 'Forbidden', message: 'runtimeclasses.node.k8s.io "nexgile-runner" is forbidden: User "system:serviceaccount:nexgile-platform-api:platform-api" cannot get resource "runtimeclasses" in API group "node.k8s.io" at the cluster scope' } })
    expect((await rejection(forbidden.host.createSandbox(f, call()))).code).toBe('unauthorized')
    expect(forbidden.fake.get('configmaps', f.name)).toBeUndefined()

    // A start checks too: a spec an instance without the check made is not started on runc.
    const { fake, host } = make({ runtimeClasses: { 'nexgile-runner': 'runc' } })
    const { req } = await runningSandbox(host)
    expect(classCalls(fake)).toEqual([]) // development and test: never read
    await host.stopSandbox(req.name, 1, call())
    await until(() => fake.get('pods', gatewayNameOf(req.name)) === undefined, 'the gateway goes')
    const strict = hostOn(fake, { sandboxedRuntimeOnly: true })
    expect((await rejection(strict.startSandbox(req.name, call()))).code).toBe('invalid')
    expect(fake.get('pods', req.name)).toBeUndefined()
    expect(fake.get('pods', gatewayNameOf(req.name))).toBeUndefined()
  })
})

// ── A guest kernel's user namespaces (AWS's Nitro Sandbox, #437) ───────────────────────────────────────────

describe('KubernetesRunnerHost: a graphics card (MCH-10)', () => {
  const GRAPHICS: KubernetesGraphics = { card: { name: 'NVIDIA L4', memoryMiB: 24_576 }, resource: 'nvidia.com/gpu', pool: { key: 'nexgile.com/host-pool', value: 'runners-gpu' }, runtimeClass: null, libraries: null }
  const pod = (settings: PodSettings, over: Partial<HostSandboxRequest> = {}) => podManifest(sandboxRequest({ hasCard: true, ...over }, fixed), settings) as Record<string, any>
  const fixed = ids()

  test('the pod has one, on the nodes that have them, and is a runner like every other one besides', () => {
    const plain = podManifest(sandboxRequest({}, fixed), SETTINGS) as Record<string, any>
    const made = pod({ ...SETTINGS, graphics: GRAPHICS })
    expect(made.spec.nodeSelector).toEqual({ 'nexgile.com/host-pool': 'runners-gpu' })
    expect(made.spec.tolerations).toEqual([{ key: 'nexgile.com/host-pool', operator: 'Equal', value: 'runners-gpu', effect: 'NoSchedule' }, { key: 'nvidia.com/gpu', operator: 'Exists', effect: 'NoSchedule' }])
    const { resources } = made.spec.containers[0]
    expect(resources.limits).toEqual({ cpu: '1', memory: '2048Mi', 'ephemeral-storage': '1Gi', 'nvidia.com/gpu': '1' })
    expect(resources.requests).toEqual(resources.limits)
    const { nodeSelector, tolerations } = plain.spec
    expect({ ...made, spec: { ...made.spec, nodeSelector, tolerations, containers: [{ ...made.spec.containers[0], resources: plain.spec.containers[0].resources }] } } as Record<string, any>).toEqual(plain)
    // a workspace without one stays where it was
    expect(podManifest(sandboxRequest({}, fixed), { ...SETTINGS, graphics: GRAPHICS }) as Record<string, any>).toEqual(plain)
    expect(pod({ ...SETTINGS, graphics: { ...GRAPHICS, pool: null } }).spec.nodeSelector).toBeUndefined()
  })

  test('with a runtime of its own it goes without the guest kernel that belongs to the other', () => {
    const settings: PodSettings = { ...SETTINGS, userNamespaces: false, nodeProfiles: 'runtime-default', guestUserNamespaces: true, graphics: { ...GRAPHICS, runtimeClass: 'gvisor' } }
    const made = pod(settings)
    expect(made.spec.runtimeClassName).toBe('gvisor')
    expect(made.spec.initContainers).toBeUndefined()
    expect(made.spec.containers[0].securityContext.seccompProfile).toEqual({ type: 'RuntimeDefault' })
    expect(JSON.stringify(made)).not.toContain('guest-proc')
    // in the runners' own runtime it has that container, too
    expect(pod({ ...settings, graphics: GRAPHICS }).spec).toMatchObject({ runtimeClassName: 'nexgile-runner', initContainers: [{ name: 'guest-kernel' }] })
    // its gateway needs no card, and stays on the runners' nodes
    const gateway = gatewayPodManifest(sandboxRequest({ hasCard: true }, fixed), settings, EGRESS) as Record<string, any>
    expect(gateway).toEqual(gatewayPodManifest(sandboxRequest({}, fixed), { ...settings, graphics: null }, EGRESS))
  })

  test('more libraries come from an image, read-only', () => {
    const image = `registry.example/cuda@sha256:${'cd'.repeat(32)}`
    const made = pod({ ...SETTINGS, graphics: { ...GRAPHICS, libraries: { image, folder: 'usr/local/cuda' } } })
    expect(made.spec.volumes.at(-1)).toEqual({ name: 'graphics-libraries', image: { reference: image, pullPolicy: 'IfNotPresent' } })
    expect(made.spec.containers[0].volumeMounts.at(-1)).toEqual({ name: 'graphics-libraries', mountPath: '/opt/graphics', readOnly: true, subPath: 'usr/local/cuda' })
    expect(pod({ ...SETTINGS, graphics: { ...GRAPHICS, libraries: { image, folder: null } } }).spec.containers[0].volumeMounts.at(-1)).toEqual({ name: 'graphics-libraries', mountPath: '/opt/graphics', readOnly: true })
  })

  test('a cluster without such nodes makes none', () => {
    expect(() => checkSandboxRequest(sandboxRequest({ hasCard: true }), SETTINGS)).toThrow('no nodes with graphics cards')
    expect(() => hostOn(fakeOf(), { graphics: { ...GRAPHICS, resource: 'gpu' } })).toThrow('graphics.resource')
    expect(() => hostOn(fakeOf(), { graphics: { ...GRAPHICS, pool: { key: 'a b', value: 'x' } } })).toThrow('graphics.pool')
    expect(hostOn(fakeOf()).card).toBeNull()
  })
  const fakeOf = () => {
    const fake = new FakeKubernetesApi()
    fakes.push(fake)
    return fake
  }

  test.skipIf(process.platform !== 'linux')("its own runtime is read too, and one that is the node's own kernel is refused where that counts", async () => {
    const strict = (handlers: Record<string, string>) => make({ runtimeClasses: { 'nexgile-runner': 'kata', ...handlers } }, { sandboxedRuntimeOnly: true, graphics: { ...GRAPHICS, runtimeClass: 'with-card' } })
    const made = strict({ 'with-card': 'gvisor' })
    const req = sandboxRequest({ hasCard: true })
    await volumeFor(made.host, req)
    await made.host.createSandbox(req, call())
    await until(async () => (await made.host.getSandbox(req.name, call()))?.phase === 'running', 'the sandbox runs')
    expect((made.fake.get('pods', req.name) as Record<string, any>).spec.runtimeClassName).toBe('with-card')
    // what a stopped one starts from says that it has a card
    await made.host.stopSandbox(req.name, 1, call())
    await made.host.startSandbox(req.name, call())
    expect((made.fake.get('pods', req.name) as Record<string, any>).spec.containers[0].resources.limits['nvidia.com/gpu']).toBe('1')
    const bad = strict({ 'with-card': 'runc' })
    const other = sandboxRequest({ hasCard: true })
    await volumeFor(bad.host, other)
    expect(await rejection(bad.host.createSandbox(other, call()))).toMatchObject({ code: 'invalid', message: expect.stringContaining('RUNNER_K8S_GPU_RUNTIME_CLASS') })
    // the others do not need it
    const plain = sandboxRequest()
    await volumeFor(bad.host, plain)
    await bad.host.createSandbox(plain, call())
  })
})

describe('KubernetesRunnerHost: guestUserNamespaces (a microVM whose guest kernel gives bubblewrap no user namespace)', () => {
  const GUEST: Partial<KubernetesRunnerHostOptions> = { userNamespaces: false, nodeProfiles: 'runtime-default', guestUserNamespaces: true }
  const GUEST_SETTINGS: PodSettings = { ...SETTINGS, userNamespaces: false, nodeProfiles: 'runtime-default', guestUserNamespaces: true }
  /** The cluster as runner-hosts makes it on AWS with runtime.guest_user_namespaces: the class, and the namespace's admission. */
  const CLUSTER: FakeKubernetesApiOptions = { runtimeClasses: { 'isolated-sandbox': 'isolated-sandbox' }, guestKernelClasses: ['isolated-sandbox'] }
  const guestRequest = (over: Partial<HostSandboxRequest> = {}, id = ids()) => sandboxRequest({ runtimeClass: 'isolated-sandbox', ...over }, id)
  const COMMAND = ['sh', '-c', 'echo 10000 > /proc/sys/user/max_user_namespaces && mkdir -p /run/nexgile-guest/proc && mount -t proc proc /run/nexgile-guest/proc']

  test("podManifest: the init container the trial on staging ran, one shared /proc, and no seccomp profile on the runner's container alone", () => {
    const req = guestRequest()
    const pod = podManifest(req, GUEST_SETTINGS) as Record<string, any>
    // The init container, whole: nothing of the workspace is mounted in it, and it has no environment.
    expect(pod.spec.initContainers).toEqual([
      {
        name: 'guest-kernel',
        image: req.image,
        imagePullPolicy: 'IfNotPresent',
        command: COMMAND,
        resources: { requests: { cpu: '100m', memory: '128Mi', 'ephemeral-storage': '64Mi' }, limits: { cpu: '100m', memory: '128Mi', 'ephemeral-storage': '64Mi' } },
        securityContext: { privileged: true, runAsUser: 0, runAsGroup: 0, runAsNonRoot: false, readOnlyRootFilesystem: true, seccompProfile: { type: 'Unconfined' } },
        volumeMounts: [{ name: 'guest-proc', mountPath: '/run/nexgile-guest', mountPropagation: 'Bidirectional' }],
        terminationMessagePolicy: 'File',
      },
    ])
    expect(pod.spec.initContainers[0]).toEqual(guestKernelContainer(req.image))
    expect([...GUEST_KERNEL_COMMAND]).toEqual(COMMAND)
    // The shared /proc: a 1 MiB volume in memory, read-only in the runner's container, which sees the init container's mount.
    expect(pod.spec.volumes.at(-1)).toEqual({ name: 'guest-proc', emptyDir: { medium: 'Memory', sizeLimit: '1Mi' } })
    const runner = pod.spec.containers[0]
    expect(runner.volumeMounts.at(-1)).toEqual({ name: 'guest-proc', mountPath: '/run/nexgile-guest', readOnly: true, mountPropagation: 'HostToContainer' })
    // Seccomp: none on the runner's container; the pod's level keeps the runtime's default.
    expect(runner.securityContext.seccompProfile).toEqual({ type: 'Unconfined' })
    expect(pod.spec.securityContext.seccompProfile).toEqual({ type: 'RuntimeDefault' })
    // The runner's container is otherwise RUN-09's: not root, no capability, no privilege escalation, a read-only root.
    expect(runner.securityContext).toMatchObject({ runAsUser: security.runAsUser, runAsNonRoot: true, privileged: false, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } })
    expect('procMount' in runner.securityContext).toBe(false)
    expect('hostUsers' in pod.spec).toBe(false)
    expect(pod.spec).toMatchObject({ runtimeClassName: 'isolated-sandbox', automountServiceAccountToken: false, hostNetwork: false, hostPID: false, hostIPC: false })
    expect(pod.spec.containers).toHaveLength(1)
    // Nothing else differs from the pod without the setting.
    const plain = podManifest(req, { ...GUEST_SETTINGS, guestUserNamespaces: false }) as Record<string, any>
    const { initContainers: _i, ...specWithout } = pod.spec
    specWithout.volumes = specWithout.volumes.slice(0, -1)
    specWithout.containers = [{ ...runner, volumeMounts: runner.volumeMounts.slice(0, -1), securityContext: { ...runner.securityContext, seccompProfile: { type: 'RuntimeDefault' } } }]
    expect({ ...pod, spec: specWithout } as Record<string, any>).toEqual(plain)
  })

  test("the egress gateway's pod is unchanged: no init container, the runtime's default seccomp profile", () => {
    const req = guestRequest()
    const gateway = gatewayPodManifest(req, GUEST_SETTINGS, EGRESS) as Record<string, any>
    expect(gateway).toEqual(gatewayPodManifest(req, { ...GUEST_SETTINGS, guestUserNamespaces: false }, EGRESS))
    expect('initContainers' in gateway.spec).toBe(false)
    expect(gateway.spec.securityContext.seccompProfile).toEqual({ type: 'RuntimeDefault' })
  })

  test.skipIf(process.platform !== 'linux')("a sandbox runs where runner-hosts admits the init container, and is refused whole in a namespace still at 'restricted'", async () => {
    const { fake, host } = make(CLUSTER, GUEST)
    const req = guestRequest()
    await volumeFor(host, req)
    await host.createSandbox(req, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'the sandbox runs')
    const stored = fake.get('pods', req.name) as Record<string, any>
    expect(stored.spec.initContainers.map((c: { name: string }) => c.name)).toEqual(['guest-kernel'])
    expect(stored.status.initContainerStatuses).toEqual([expect.objectContaining({ name: 'guest-kernel', state: { terminated: { reason: 'Completed', exitCode: 0 } } })])
    // its gateway runs under "restricted" as before
    expect((fake.get('pods', gatewayNameOf(req.name)) as Record<string, any>).spec.initContainers).toBeUndefined()

    // The same binding on a cluster whose namespace was not opened for it: PodSecurity refuses the pod, which is invalid.
    const closed = make({ runtimeClasses: { 'isolated-sandbox': 'isolated-sandbox' } }, GUEST)
    const r = guestRequest()
    await volumeFor(closed.host, r)
    const err = await rejection(closed.host.createSandbox(r, call()))
    expect([err.code, err.message]).toEqual(['invalid', expect.stringContaining('violates PodSecurity')])
    expect(closed.fake.get('pods', r.name)).toBeUndefined()
  })

  test.skipIf(process.platform !== 'linux')('the admission the fake models pins the init container: another command, image, mount or class is refused', async () => {
    const { fake } = make(CLUSTER, GUEST)
    const req = guestRequest()
    const post = async (change: (pod: Record<string, any>) => void) => {
      const pod = structuredClone(podManifest(req, GUEST_SETTINGS)) as Record<string, any>
      pod.spec.volumes = pod.spec.volumes.filter((v: Record<string, unknown>) => !v.persistentVolumeClaim && !v.projected)
      for (const c of pod.spec.containers) c.volumeMounts = c.volumeMounts.filter((m: { name: string }) => pod.spec.volumes.some((v: { name: string }) => v.name === m.name))
      pod.metadata.name = `nexgile-runner-${Bun.randomUUIDv7()}`
      change(pod)
      const res = await fetch(`${fake.url}/api/v1/namespaces/${NS}/pods`, { method: 'POST', headers: { authorization: `Bearer ${readFileSync(fake.tokenFile, 'utf-8').trim()}`, 'content-type': 'application/json' }, body: JSON.stringify(pod), tls: { ca: readFileSync(fake.caFile, 'utf-8') } })
      return res.status
    }
    expect(await post(() => {})).toBe(201)
    const refused: Array<[string, (pod: Record<string, any>) => void]> = [
      ['another command', (p) => (p.spec.initContainers[0].command = ['sh', '-c', 'mount -t proc proc /run/nexgile-guest/proc; cat /dev/kmsg'])],
      ['arguments', (p) => (p.spec.initContainers[0].args = ['-x'])],
      ['another image', (p) => (p.spec.initContainers[0].image = `registry.example/other@sha256:${'cd'.repeat(32)}`)],
      ['an environment', (p) => (p.spec.initContainers[0].env = [{ name: 'A', value: 'b' }])],
      ['another name', (p) => (p.spec.initContainers[0].name = 'setup')],
      ['a second init container', (p) => p.spec.initContainers.push({ ...p.spec.initContainers[0], name: 'guest-kernel-2' })],
      ['a mount of the workspace', (p) => p.spec.initContainers[0].volumeMounts.push({ name: 'tmp', mountPath: '/tmp' })],
      ['a writable root', (p) => (p.spec.initContainers[0].securityContext.readOnlyRootFilesystem = false)],
      ['another runtime class', (p) => (p.spec.runtimeClassName = 'nexgile-runner')],
      ['no runtime class', (p) => delete p.spec.runtimeClassName],
      ["a privileged runner's container", (p) => Object.assign(p.spec.containers[0].securityContext, { privileged: true, allowPrivilegeEscalation: true })],
      ["the runner's container as root", (p) => Object.assign(p.spec.containers[0].securityContext, { runAsUser: 0, runAsNonRoot: false })],
      ['a second container without a seccomp profile', (p) => p.spec.containers.push({ ...p.spec.containers[0], name: 'side' })],
      ['a host namespace', (p) => (p.spec.hostPID = true)],
    ]
    for (const [what, change] of refused) expect([what, await post(change)]).toEqual([what, 403])
    // Without the init container nothing is exempt: an unconfined runner alone is refused.
    expect(await post((p) => delete p.spec.initContainers)).toBe(403)
  })

  test.skipIf(process.platform !== 'linux')("the class's handler is read on every environment, and only a handler known to keep a privileged container in the guest is taken", async () => {
    const classCalls = (fake: FakeKubernetesApi) => fake.requests.filter((r) => r.path.startsWith('/apis/node.k8s.io/')).length
    expect([...GUEST_KERNEL_HANDLERS]).toEqual(['isolated-sandbox'])
    // development and test read it too (no sandboxedRuntimeOnly here), once
    const ok = make(CLUSTER, GUEST)
    for (let i = 0; i < 2; i++) {
      const req = guestRequest()
      await volumeFor(ok.host, req)
      await ok.host.createSandbox(req, call())
    }
    expect(classCalls(ok.fake)).toBe(1)
    // A class of that name with another handler, another microVM handler, the node's own kernel, or no class at all.
    for (const [handler, why] of [
      ['kata-qemu', 'which is not known to keep a privileged container inside the pod\'s own guest kernel'],
      ['gvisor', 'which is not known to keep a privileged container inside the pod\'s own guest kernel'],
      ['runc', "on the node's own kernel"],
      [null, 'does not exist on the cluster'],
    ] as const) {
      const { fake, host } = make({ runtimeClasses: handler ? { 'isolated-sandbox': handler } : {}, guestKernelClasses: ['isolated-sandbox'] }, GUEST)
      const req = guestRequest()
      await volumeFor(host, req)
      const from = fake.requests.length
      const err = await rejection(host.createSandbox(req, call()))
      expect([handler, err.code, err.message]).toEqual([handler, 'invalid', expect.stringContaining(why)])
      expect(fake.requests.slice(from).filter((r) => r.method !== 'GET')).toEqual([])
      expect(fake.get('pods', req.name)).toBeUndefined()
    }
    // A start checks too: a spec another instance made is not started with the init container on another handler.
    const { fake, host } = make({ runtimeClasses: { 'isolated-sandbox': 'kata-qemu' } }, { userNamespaces: false, nodeProfiles: 'runtime-default' })
    const req = guestRequest()
    await volumeFor(host, req)
    await host.createSandbox(req, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'running', 'the sandbox runs')
    await host.stopSandbox(req.name, 1, call())
    await until(() => fake.get('pods', gatewayNameOf(req.name)) === undefined, 'the gateway goes')
    const guest = hostOn(fake, GUEST)
    expect((await rejection(guest.startSandbox(req.name, call()))).code).toBe('invalid')
    expect(fake.get('pods', req.name)).toBeUndefined()
  })

  test('not with pod user namespaces, and not with profiles on the nodes', () => {
    const fake = new FakeKubernetesApi()
    fakes.push(fake)
    expect(() => hostOn(fake, { ...GUEST, userNamespaces: true })).toThrow(/guestUserNamespaces is for a runtime that refuses pod user namespaces/)
    expect(() => hostOn(fake, { ...GUEST, nodeProfiles: 'localhost' })).toThrow(/does not go with nodeProfiles localhost/)
  })

  test.skipIf(process.platform !== 'linux')('an init container that fails ends the sandbox as failed, named', async () => {
    const { host } = make({ ...CLUSTER, crashingContainers: ['guest-kernel'] }, GUEST)
    const req = guestRequest()
    await volumeFor(host, req)
    await host.createSandbox(req, call())
    await until(async () => (await host.getSandbox(req.name, call()))?.phase === 'failed', 'the sandbox fails')
    expect(await host.getSandbox(req.name, call())).toMatchObject({ phase: 'failed', reason: 'guest-kernel.Error', exitCode: 1 })
    // read from the pod's status alone
    const pod = (status: Record<string, unknown>) => ({ metadata: { name: 'p', labels: {} }, spec: { nodeName: 'n1', containers: [{ name: 'runner' }] }, status })
    const waiting = [{ name: 'runner', ready: false, state: { waiting: { reason: 'PodInitializing' } } }]
    expect(sandboxOf('p', pod({ phase: 'Failed', containerStatuses: waiting, initContainerStatuses: [{ name: 'guest-kernel', state: { terminated: { exitCode: 32, reason: 'Error' } } }] }), null, null)).toMatchObject({ phase: 'failed', reason: 'guest-kernel.Error', exitCode: 32 })
    // the runner's own end comes first, and an init container that ended well says nothing
    expect(sandboxOf('p', pod({ phase: 'Failed', containerStatuses: [{ name: 'runner', state: { terminated: { exitCode: 137, reason: 'OOMKilled' } } }], initContainerStatuses: [{ name: 'guest-kernel', state: { terminated: { exitCode: 0, reason: 'Completed' } } }] }), null, null)).toMatchObject({ phase: 'failed', reason: 'OOMKilled', exitCode: 137 })
    expect(sandboxOf('p', pod({ phase: 'Failed', reason: 'Evicted', initContainerStatuses: [{ name: 'guest-kernel', state: { terminated: { exitCode: 0, reason: 'Completed' } } }] }), null, null)).toMatchObject({ phase: 'failed', reason: 'Evicted' })
  })
})

// ── Snapshots ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('KubernetesRunnerHost: snapshots', () => {
  test('a VolumeSnapshot of the class, labelled with its claim, its tags as an annotation, its creation time', async () => {
    const { fake, host } = make()
    await host.createVolume({ name: 'nexgile-ws-s1', sizeGiB: 10, encryptionKeyId: 'k', labels: {} }, call())
    const tags = { 'nexgile:workspace-id': 's1', 'nexgile:org-id': 'o1', 'nexgile:reason': 'manual' }
    const snap = await host.createSnapshot({ name: 'nexgile-snap-1', volumeName: 'nexgile-ws-s1', tags }, call())
    const vs = fake.get('volumesnapshots', 'nexgile-snap-1')!
    expect(vs.spec).toEqual({ volumeSnapshotClassName: 'nexgile-runner-volumes', source: { persistentVolumeClaimName: 'nexgile-ws-s1' } })
    expect(vs.metadata.labels['nexgile.com/volume']).toBe('nexgile-ws-s1')
    expect(JSON.parse(vs.metadata.annotations[ANNOTATIONS.snapshotTags])).toEqual(tags)
    expect(snap).toEqual({ name: 'nexgile-snap-1', volumeName: 'nexgile-ws-s1', region: 'test-region-1', createdAt: new Date(vs.metadata.creationTimestamp).toISOString(), tags })
    expect(await host.getSnapshot('nexgile-snap-1', call())).toEqual(snap)
    expect(await host.listSnapshots('nexgile-ws-s1', call())).toEqual([snap])
    expect(await host.listSnapshots('nexgile-ws-other', call())).toEqual([])
    expect((await rejection(host.createSnapshot({ name: 'nexgile-snap-2', volumeName: 'nexgile-ws-missing', tags }, call()))).code).toBe('not_found')
    expect((await rejection(host.createSnapshot({ name: 'nexgile-snap-1', volumeName: 'nexgile-ws-s1', tags }, call()))).code).toBe('conflict')
  })

  test('a claim not bound yet (no pod has mounted it) is refused, and no VolumeSnapshot is made', async () => {
    const { fake, host } = make()
    await host.createVolume({ name: 'nexgile-ws-u1', sizeGiB: 10, encryptionKeyId: 'k', labels: {} }, call())
    // As WaitForFirstConsumer leaves it until a pod is scheduled.
    fake.get('persistentvolumeclaims', 'nexgile-ws-u1')!.status = { phase: 'Pending' }
    const err = await rejection(host.createSnapshot({ name: 'nexgile-snap-u', volumeName: 'nexgile-ws-u1', tags: {} }, call()))
    expect(err.code).toBe('invalid')
    expect(err.message).toContain('nexgile-ws-u1 is Pending, not Bound')
    expect(fake.get('volumesnapshots', 'nexgile-snap-u')).toBeUndefined()
    fake.get('persistentvolumeclaims', 'nexgile-ws-u1')!.status = { phase: 'Lost' }
    expect((await rejection(host.createSnapshot({ name: 'nexgile-snap-u', volumeName: 'nexgile-ws-u1', tags: {} }, call()))).code).toBe('invalid')
  })

  test('deleting in retain mode lets the content go; a snapshot still being taken is not deleted yet', async () => {
    const { fake, host } = make({ holdSnapshots: true })
    await host.createVolume({ name: 'nexgile-ws-s2', sizeGiB: 1, encryptionKeyId: 'k', labels: {} }, call())
    await host.createSnapshot({ name: 'nexgile-snap-a', volumeName: 'nexgile-ws-s2', tags: {} }, call())
    expect((await rejection(host.deleteSnapshot('nexgile-snap-a', call()))).code).toBe('unavailable')
    fake.cutSnapshots()
    await host.deleteSnapshot('nexgile-snap-a', call())
    expect(fake.get('volumesnapshots', 'nexgile-snap-a')).toBeUndefined()
    expect(fake.all('volumesnapshotcontents')).toEqual([])
    expect((await rejection(host.deleteSnapshot('nexgile-snap-a', call()))).code).toBe('not_found')
  })

  test('restore: a new claim from the snapshot, at least its size; a failed snapshot or an existing volume is refused; no copies', async () => {
    const { fake, host } = make()
    await host.createVolume({ name: 'nexgile-ws-s3', sizeGiB: 20, encryptionKeyId: 'k', labels: {} }, call())
    fake.writeFile('nexgile-ws-s3', 'workspace/a.txt', new TextEncoder().encode('a'))
    await host.createSnapshot({ name: 'nexgile-snap-r', volumeName: 'nexgile-ws-s3', tags: {} }, call())
    const restored = await host.restoreSnapshot({ snapshotName: 'nexgile-snap-r', volume: { name: 'nexgile-ws-s4', sizeGiB: 10, encryptionKeyId: 'k', labels: { 'nexgile.restored-from': 'nexgile-snap-r' } } }, call())
    expect(restored.sizeGiB).toBe(20)
    expect(fake.get('persistentvolumeclaims', 'nexgile-ws-s4')!.spec.dataSource).toEqual({ apiGroup: 'snapshot.storage.k8s.io', kind: 'VolumeSnapshot', name: 'nexgile-snap-r' })
    expect(new TextDecoder().decode(fake.readFile('nexgile-ws-s4', 'workspace/a.txt')!)).toBe('a')
    expect((await rejection(host.restoreSnapshot({ snapshotName: 'nexgile-snap-r', volume: { name: 'nexgile-ws-s4', sizeGiB: 10, encryptionKeyId: 'k', labels: {} } }, call()))).code).toBe('conflict')
    expect((await rejection(host.restoreSnapshot({ snapshotName: 'nexgile-snap-none', volume: { name: 'nexgile-ws-s5', sizeGiB: 10, encryptionKeyId: 'k', labels: {} } }, call()))).code).toBe('not_found')
    fake.get('volumesnapshots', 'nexgile-snap-r')!.status.error = { message: 'cloud said no' }
    expect((await rejection(host.restoreSnapshot({ snapshotName: 'nexgile-snap-r', volume: { name: 'nexgile-ws-s6', sizeGiB: 10, encryptionKeyId: 'k', labels: {} } }, call()))).code).toBe('invalid')
    const copy = await rejection(host.copySnapshot({ snapshotName: 'nexgile-snap-r', region: 'test-region-2', name: 'nexgile-snap-c' }, call()))
    expect(copy.code).toBe('invalid')
    expect(copy.message).toContain('this provider makes no cross-region copies, so BACKUP_REGION is not used')
  })
})

describe('parseQuantity', () => {
  test('binary and decimal suffixes, milli and exponents', () => {
    expect(parseQuantity('10Gi')).toBe(10 * 2 ** 30)
    expect(parseQuantity('1Mi')).toBe(2 ** 20)
    expect(parseQuantity('1G')).toBe(1e9)
    expect(parseQuantity('500m')).toBe(0.5)
    expect(parseQuantity('1e3')).toBe(1000)
    expect(parseQuantity('1073741824')).toBe(2 ** 30)
    expect(() => parseQuantity('ten')).toThrow()
  })
})

// Keeps RESOURCE_CLASSES' limits honest for the binding: every class fits the checks above.
test('every resource class is a valid sandbox request', () => {
  for (const cls of Object.values(RESOURCE_CLASSES)) {
    const r = sandboxRequest({ resources: { cpus: cls.cpus, memoryMiB: cls.memoryMiB, pids: cls.pids, ephemeralGiB: 1 } })
    expect(() => checkSandboxRequest(r, SETTINGS)).not.toThrow()
  }
})
