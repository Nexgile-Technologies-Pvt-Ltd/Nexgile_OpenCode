/**
 * OPS-11 M1: the production adapter `HostedRunnerProvider` on the mock host (D2 has named no service yet). It passes
 * PLT-07's provider contract and the `VolumeSnapshots` contract, and these unit tests (OPS-11 "How to evaluate"):
 * idempotency, error mapping, deadlines, digest-only images, RUN-09's security on every runner, TLS files, and no
 * secret in any request the adapter sends other than the secret store's own payloads.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { contractSpec, runProviderContract } from '../provider-contract.ts'
import { runVolumeCopiesContract, type CopiesHarness } from '../volume-copies-contract.ts'
import { RESOURCE_CLASSES, volumeSpec, type ResourceClass, type RunnerSpec } from '../provider.ts'
import { runSnapshotContract } from '../volume-snapshots-contract.ts'
import { snapshotTags } from '../volume-snapshots.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from './hosted-security.ts'
import { HostedProviderError, HostedRunnerProvider, sandboxNameOf, secretNameOf, tlsSecretNameOf, TRUSTED_FILE, TRUSTED_MOUNT, volumeNameOf, type HostedRunnerProviderOptions, type RunnerTlsIssuer } from './hosted.ts'
import { MockRunnerHost, type MockRunnerHostOptions } from './mock-host.ts'

const REPO = 'registry.stub.invalid/nexgile-test/cloud-runner'
const IMAGE = `${REPO}@sha256:${'ab'.repeat(32)}`
const profile = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../../infra/runner/security/profile.json'), 'utf-8')) as RunnerProfileShape
const security = podSecurityFromProfile(profile)

/** A TLS issuer that records what it issued; the "key" is a random marker the tests look for. */
function fakeTls(): RunnerTlsIssuer & { issued: Array<{ dnsName: string; keyPem: string }> } {
  const issued: Array<{ dnsName: string; keyPem: string }> = []
  return {
    issued,
    async issue(req) {
      const keyPem = `test-private-key-${crypto.randomUUID()}`
      issued.push({ dnsName: req.dnsName, keyPem })
      return { certPem: `test-certificate-for-${req.dnsName}`, keyPem, caPem: 'test-runner-ca' }
    },
  }
}

const hosts: MockRunnerHost[] = []
afterAll(() => {
  for (const h of hosts) h.close()
})

function make(over: Partial<HostedRunnerProviderOptions> = {}, hostOptions: MockRunnerHostOptions = {}) {
  const host = new MockRunnerHost(hostOptions)
  hosts.push(host)
  const tls = fakeTls()
  const captured = createCapturingLogger()
  const provider = new HostedRunnerProvider({
    host,
    env: 'test',
    runnerPlatformUrl: 'http://127.0.0.1:8081',
    imageRepository: REPO,
    encryptionKeyId: 'stub-test-key-data',
    runtimeClass: 'nexgile-runner',
    security,
    tls,
    runnerDomain: 'runners.test.internal',
    callTimeoutMs: 400,
    deleteConfirmMs: 3_000,
    pollMs: 10,
    logger: captured.logger,
    ...over,
  })
  return { host, provider, tls, lines: captured.lines }
}

const spec = (over: Partial<RunnerSpec> = {}, workspace?: { orgId: string; workspaceId: string }): RunnerSpec => ({ ...contractSpec(IMAGE, workspace), ...over })

/** Everything the adapter sent to the host except the secret store's payloads, as one string. */
const nonSecretRequests = (host: MockRunnerHost) => JSON.stringify(host.requests.filter((r) => r.op !== 'putSecretFiles'))

async function rejection(p: Promise<unknown>): Promise<HostedProviderError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(HostedProviderError)
  return err as HostedProviderError
}

// ── The shared suites ─────────────────────────────────────────────────────────────────────────────────────────

const contractHarness = async (): Promise<CopiesHarness | { skip: string }> => {
  const { host, provider } = make()
  return {
    provider,
    image: IMAGE,
    runningWithinMs: 5_000,
    volume: {
      write: async (ref, path, text) => host.writeFile(host.sandboxes.get(ref)!.request.volume.name, `workspace/${path}`, new TextEncoder().encode(text)),
      read: async (ref, path) => {
        const bytes = host.readFile(host.sandboxes.get(ref)!.request.volume.name, `workspace/${path}`)
        return bytes ? new TextDecoder().decode(bytes) : null
      },
    },
  }
}

runProviderContract('hosted (mock host)', contractHarness)
runVolumeCopiesContract('hosted (mock host)', contractHarness)

runSnapshotContract('hosted (mock host)', async () => {
  const { host, provider } = make()
  return {
    snapshots: provider,
    region: host.region,
    otherRegion: 'mock-region-2',
    createVolume: async (workspace) => (await provider.ensureVolume(spec({}, workspace))).volumeRef,
    deleteVolume: (ref) => provider.deleteVolume(ref),
    writeFile: async (ref, path, bytes) => host.writeFile(ref, path, bytes),
    readFile: async (ref, path) => host.readFile(ref, path),
  }
})

// ── What every sandbox gets ───────────────────────────────────────────────────────────────────────────────────

const CARD = { name: 'NVIDIA L4', memoryMiB: 24_576 }

describe('HostedRunnerProvider: the sandbox request', () => {
  for (const resourceClass of Object.keys(RESOURCE_CLASSES) as ResourceClass[]) {
    test(`a ${resourceClass} runner gets exactly that class's limits, RUN-09's security, its volume, its secrets and TLS`, async () => {
      const { host, provider, tls } = make({}, resourceClass === 'gpu' ? { card: CARD } : {})
      const s = spec({ resourceClass, volume: volumeSpec(resourceClass) })
      await provider.ensureVolume(s)
      const { providerRef } = await provider.create(s)
      expect(providerRef).toBe(sandboxNameOf(s.runnerInstanceId))
      const req = host.sandboxes.get(providerRef)!.request
      const limits = RESOURCE_CLASSES[resourceClass]
      expect(req.resources).toEqual({ cpus: limits.cpus, memoryMiB: limits.memoryMiB, pids: limits.pids, ephemeralGiB: 1 })
      expect(req.hasCard).toBe(resourceClass === 'gpu' ? true : undefined)
      expect(req.security).toEqual(security)
      expect(req.image).toBe(IMAGE)
      expect(req.runtimeClass).toBe('nexgile-runner')
      expect(req.volume).toEqual({ name: volumeNameOf(s.workspaceId), mountPath: '/data' })
      expect(req.secrets).toEqual({ names: [secretNameOf(s.runnerInstanceId), tlsSecretNameOf(s.runnerInstanceId)], mountPath: '/run/nexgile-bootstrap' })
      expect(req.dnsName).toBe(`${providerRef}.runners.test.internal`)
      expect(req.ports).toEqual({ rpc: 9100, health: 9101 })
      expect(req.labels).toEqual(s.labels)
      expect(req.env).toMatchObject({
        ...s.env,
        NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-bootstrap/runner-credential',
        NEXGILE_RPC_TLS_CERT: '/run/nexgile-bootstrap/rpc-tls.crt',
        NEXGILE_RPC_TLS_KEY: '/run/nexgile-bootstrap/rpc-tls.key',
        NEXGILE_RPC_TLS_CA: '/run/nexgile-bootstrap/rpc-ca.crt',
      })
      expect(tls.issued.map((i) => i.dnsName)).toEqual([req.dnsName])
      expect(host.secrets.get(tlsSecretNameOf(s.runnerInstanceId))!.files).toEqual({ 'rpc-tls.crt': `test-certificate-for-${req.dnsName}`, 'rpc-tls.key': tls.issued[0]!.keyPem, 'rpc-ca.crt': 'test-runner-ca' })
      expect(host.secrets.get(secretNameOf(s.runnerInstanceId))!.files).toEqual({ 'runner-credential': s.bootstrapToken })
      const volume = host.volumes.get(volumeNameOf(s.workspaceId))!
      expect({ size: volume.sizeGiB, key: volume.encryptionKeyId, labels: volume.labels }).toEqual({ size: limits.diskGiB, key: 'stub-test-key-data', labels: { 'nexgile.managed': '1', 'nexgile.org': s.orgId, 'nexgile.workspace': s.workspaceId } })
    })
  }

  test("RUN-09's security applies whatever spec.security says, and Docker arguments never reach the host", async () => {
    const { host, provider } = make()
    const s = spec({ security: { profile: 'runner', dockerArgs: ['--privileged', '--cap-add=SYS_ADMIN', '--network=host'] } })
    await provider.ensureVolume(s)
    await provider.create(s)
    expect(host.sandboxes.get(sandboxNameOf(s.runnerInstanceId))!.request.security).toEqual(security)
    expect(JSON.stringify(host.requests)).not.toMatch(/--privileged|SYS_ADMIN|--network/)
  })

  test('the bootstrap token and the private key are only ever in the secret store, and leave it once the runner runs', async () => {
    const { host, provider, tls, lines } = make()
    const s = spec()
    await provider.ensureVolume(s)
    const { providerRef } = await provider.create(s)
    await provider.start(providerRef)
    const key = tls.issued[0]!.keyPem
    const others = nonSecretRequests(host)
    expect(others).not.toContain(s.bootstrapToken)
    expect(others).not.toContain(key)
    expect(lines.join('\n')).not.toContain(s.bootstrapToken)

    await provider.onRunning(providerRef)
    expect(host.secrets.has(secretNameOf(s.runnerInstanceId))).toBe(false)
    expect(host.secrets.has(tlsSecretNameOf(s.runnerInstanceId))).toBe(true)
    await provider.onRunning(providerRef)

    await provider.delete(providerRef)
    expect(host.secrets.has(tlsSecretNameOf(s.runnerInstanceId))).toBe(false)
    expect(JSON.stringify([...host.secrets.values()])).not.toContain(s.bootstrapToken)
  })

  test('stop also takes the token out of the store, and the volume stays', async () => {
    const { host, provider } = make()
    const s = spec()
    await provider.ensureVolume(s)
    const { providerRef } = await provider.create(s)
    await provider.start(providerRef)
    await provider.stop(providerRef, { graceSeconds: 5 })
    expect(host.secrets.has(secretNameOf(s.runnerInstanceId))).toBe(false)
    expect(host.volumes.has(volumeNameOf(s.workspaceId))).toBe(true)
    expect(host.requests.find((r) => r.op === 'stopSandbox')!.payload).toEqual({ name: providerRef, graceSeconds: 5 })
  })
})

// ── Refused before any host call ──────────────────────────────────────────────────────────────────────────────

describe("HostedRunnerProvider: a company's own authorities (CTL-10)", () => {
  const OWN = '-----BEGIN CERTIFICATE-----\nbWFkZSB1cA==\n-----END CERTIFICATE-----'

  test('every program in the workspace finds them beside the public ones and the one of the platform, in place of the list of the image', async () => {
    const host = Object.assign(new MockRunnerHost(), { trusts: true as const })
    hosts.push(host)
    const { provider } = make({ host, authorities: OWN })
    const s = spec()
    await provider.ensureVolume(s)
    const req = host.sandboxes.get((await provider.create(s)).providerRef)!.request
    expect(req.trusted).toEqual({ secret: tlsSecretNameOf(s.runnerInstanceId), file: TRUSTED_FILE, mountPath: '/etc/ssl/certs/ca-certificates.crt' })
    for (const name of ['SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE', 'PIP_CERT']) expect([name, req.env[name]]).toEqual([name, TRUSTED_MOUNT])
    const files = host.requests.filter((r) => r.op === 'putSecretFiles').map((r) => JSON.stringify(r)).find((r) => r.includes(TRUSTED_FILE))!
    const trusted = JSON.stringify([OWN]).slice(2, -2)
    expect([files.includes(trusted), files.includes('test-runner-ca\\n-----BEGIN'), files.split('-----BEGIN CERTIFICATE-----').length > 100]).toEqual([true, true, true])
  })

  test('without them nothing of it is there, and a host that cannot mount them is refused', async () => {
    const { host, provider } = make()
    const s = spec()
    await provider.ensureVolume(s)
    const req = host.sandboxes.get((await provider.create(s)).providerRef)!.request
    expect([req.trusted, req.env.SSL_CERT_FILE, JSON.stringify(host.requests).includes(TRUSTED_FILE)]).toEqual([undefined, undefined, false])
    expect(() => make({ authorities: OWN })).toThrow('authorities of its own')
  })
})

describe('HostedRunnerProvider: specs it refuses before calling the host', () => {
  const refused: Array<[string, Partial<RunnerSpec>, string]> = [
    ['a tag instead of a digest', { image: `${REPO}:latest` }, 'sha256'],
    ['a tag and a digest', { image: `${REPO}:v1@sha256:${'ab'.repeat(32)}` }, 'sha256'],
    ['another repository', { image: `registry.stub.invalid/someone-else/cloud-runner@sha256:${'ab'.repeat(32)}` }, 'sha256'],
    ['an upper-case digest', { image: `${REPO}@sha256:${'AB'.repeat(32)}` }, 'sha256'],
    ['a short digest', { image: `${REPO}@sha256:${'ab'.repeat(31)}` }, 'sha256'],
    ['a workspace id that is not an id', { workspaceId: 'acme; rm -rf /' }, 'workspaceId'],
    ['a label value a person typed', { labels: { ...contractSpec(IMAGE).labels, 'nexgile.name': 'Acme "prod" workspace' } }, 'labels'],
    ['an environment value with a password in a URL', { env: { DATABASE: 'postgres://app:hunter2-secret@db.internal/x' } }, 'DATABASE looks like a secret'],
    ['an environment value with a bearer token', { env: { HEADER: 'Authorization: Bearer abcdef0123456789' } }, 'HEADER looks like a secret'],
    ['the TLS variables set by the spec', { env: { NEXGILE_RPC_TLS_CERT: '/tmp/x' } }, 'set by the provider'],
    ['an environment name that is not allowed', { env: { 'lower-case': 'x' } }, 'name is not allowed'],
    ['a volume larger than the maximum', { volume: { name: 'data', sizeGiB: 51, mountPath: '/data' } }, 'volume size'],
    ['a graphics card that the host has not', { resourceClass: 'gpu' }, 'no graphics cards'],
    ['an unknown resource class', { resourceClass: 'huge' as ResourceClass }, 'resource class'],
    ['no bootstrap token', { bootstrapToken: '' }, 'bootstrap token'],
  ]
  for (const [what, change, message] of refused) {
    test(`refuses ${what}`, async () => {
      const { host, provider } = make()
      const s = spec(change)
      if (change.workspaceId) s.labels = { ...s.labels, 'nexgile.workspace': change.workspaceId }
      const err = await rejection(provider.create(s))
      expect(err.code).toBe('invalid_spec')
      expect(err.message).toContain(message)
      expect(err.message).not.toContain('hunter2-secret')
      expect(err.message).not.toContain('abcdef0123456789')
      expect(host.requests).toEqual([])
    })
  }

  test('refuses refs it did not make, without calling the host for status or delete', async () => {
    const { host, provider } = make()
    expect(await provider.status('nexgile-runner-../../etc')).toEqual({ phase: 'absent' })
    expect(await provider.status('some-other-container')).toEqual({ phase: 'absent' })
    await provider.delete('-rf')
    await provider.deleteVolume('nexgile-ws-; rm -rf /')
    expect(host.requests).toEqual([])
    expect((await rejection(provider.start('not-a-runner'))).code).toBe('invalid_spec')
  })
})

// ── Idempotency, errors and deadlines ─────────────────────────────────────────────────────────────────────────

describe('HostedRunnerProvider: idempotency, errors and deadlines', () => {
  test('create and ensureVolume twice, or five at once, make one sandbox and one volume', async () => {
    const { host, provider } = make()
    const s = spec()
    await Promise.all([provider.ensureVolume(s), provider.ensureVolume(s), provider.ensureVolume(s)])
    const refs = await Promise.all(Array.from({ length: 5 }, () => provider.create(s)))
    expect(new Set(refs.map((r) => r.providerRef)).size).toBe(1)
    expect(host.sandboxes.size).toBe(1)
    expect(host.volumes.size).toBe(1)
    await provider.create(s)
    expect(host.requests.filter((r) => r.op === 'createSandbox' && (r.payload as { name: string }).name === refs[0]!.providerRef).length).toBeLessThanOrEqual(5)
    expect(host.sandboxes.size).toBe(1)
  })

  test('a sandbox or volume of the same name that belongs to someone else is a conflict, never adopted', async () => {
    const { host, provider } = make()
    const s = spec()
    await provider.ensureVolume(s)
    host.volumes.get(volumeNameOf(s.workspaceId))!.labels['nexgile.workspace'] = Bun.randomUUIDv7()
    expect((await rejection(provider.ensureVolume(s))).code).toBe('conflict')

    const t = spec()
    await provider.ensureVolume(t)
    await provider.create(t)
    host.sandboxes.get(sandboxNameOf(t.runnerInstanceId))!.request.labels['nexgile.instance'] = Bun.randomUUIDv7()
    expect((await rejection(provider.create(t))).code).toBe('conflict')
  })

  for (const code of ['quota', 'unauthorized', 'unavailable', 'invalid'] as const) {
    test(`a host ${code} error on create is a provider error with that code, and leaves no secret behind`, async () => {
      const { host, provider, lines } = make()
      const s = spec()
      await provider.ensureVolume(s)
      host.failNext('createSandbox', code)
      const err = await rejection(provider.create(s))
      expect({ method: err.method, code: err.code }).toEqual({ method: 'create', code })
      expect(err.message).not.toContain(s.bootstrapToken)
      expect(host.secrets.size).toBe(0)
      expect(host.sandboxes.size).toBe(0)
      expect(lines.some((l) => l.includes('"event":"runner_host_error"') && l.includes(`"code":"${code}"`))).toBe(true)
      expect(lines.join('\n')).not.toContain(s.bootstrapToken)
      // The next attempt succeeds (the reconciler retries with backoff).
      await provider.create(s)
      expect(host.sandboxes.size).toBe(1)
    })
  }

  test('a host that never answers create fails at the deadline, and the secrets are removed again', async () => {
    const { host, provider } = make({ callTimeoutMs: 150 })
    const s = spec()
    await provider.ensureVolume(s)
    host.hang('createSandbox')
    const started = Date.now()
    const err = await rejection(provider.create(s))
    const took = Date.now() - started
    expect(err.code).toBe('timeout')
    expect(took).toBeGreaterThanOrEqual(140)
    expect(took).toBeLessThan(1_000)
    expect(host.secrets.size).toBe(0)
  })

  for (const op of ['getSandbox', 'stopSandbox', 'deleteSandbox', 'listSandboxes', 'getVolume'] as const) {
    test(`a hung ${op} ends at the deadline with timeout`, async () => {
      const { host, provider } = make({ callTimeoutMs: 100 })
      const s = spec()
      await provider.ensureVolume(s)
      const { providerRef } = await provider.create(s)
      host.hang(op)
      const call = { getSandbox: () => provider.status(providerRef), stopSandbox: () => provider.stop(providerRef, { graceSeconds: 1 }), deleteSandbox: () => provider.delete(providerRef), listSandboxes: () => provider.listManaged(), getVolume: () => provider.ensureVolume(s) }[op]
      expect((await rejection(call())).code).toBe('timeout')
      host.hang(op, false)
    })
  }

  test('stop, delete and deleteVolume of what is gone succeed; deletions return only once the host stops listing them', async () => {
    const { host, provider } = make({}, { lateDeletes: 3 })
    const s = spec()
    const { volumeRef } = await provider.ensureVolume(s)
    const { providerRef } = await provider.create(s)
    await provider.delete(providerRef)
    expect(host.requests.filter((r) => r.op === 'getSandbox' && (r.payload as { name: string }).name === providerRef).length).toBeGreaterThanOrEqual(4)
    await provider.stop(providerRef, { graceSeconds: 1 })
    await provider.delete(providerRef)
    const before = host.requests.length
    await provider.deleteVolume(volumeRef)
    expect(host.requests.slice(before).filter((r) => r.op === 'getVolume').length).toBeGreaterThanOrEqual(4)
    expect(host.volumes.has(volumeRef)).toBe(false)
    await provider.deleteVolume(volumeRef)
  })

  test('a deletion the host never confirms fails with timeout instead of reporting done', async () => {
    const { provider } = make({ deleteConfirmMs: 200 }, { lateDeletes: 1_000_000 })
    const s = spec()
    const { volumeRef } = await provider.ensureVolume(s)
    expect((await rejection(provider.deleteVolume(volumeRef))).code).toBe('timeout')
  })
})

// ── Status, listing and wake ──────────────────────────────────────────────────────────────────────────────────

describe('HostedRunnerProvider: status, listManaged and wake', () => {
  test('a running runner reports wss on its certificate name and a health URL that answers', async () => {
    const { provider } = make()
    const s = spec()
    await provider.ensureVolume(s)
    const { providerRef } = await provider.create(s)
    expect((await provider.status(providerRef)).phase).toBe('created')
    await provider.start(providerRef)
    let status = await provider.status(providerRef)
    for (let i = 0; i < 100 && status.phase !== 'running'; i++) {
      await Bun.sleep(10)
      status = await provider.status(providerRef)
    }
    expect(status.endpoint?.rpcUrl).toBe(`wss://${providerRef}.runners.test.internal:9100`)
    expect((await fetch(status.endpoint!.healthUrl)).status).toBe(200)
  })

  test('a crashed runner reports failed with its exit code and reason, and no endpoint', async () => {
    const { host, provider } = make()
    const s = spec()
    await provider.ensureVolume(s)
    const { providerRef } = await provider.create(s)
    await provider.start(providerRef)
    await Bun.sleep(60)
    host.crash(providerRef, 137, 'OOMKilled')
    expect(await provider.status(providerRef)).toMatchObject({ phase: 'failed', exitCode: 137, message: 'OOMKilled' })
    expect((await provider.status(providerRef)).endpoint).toBeUndefined()
  })

  test('listManaged names only managed runners with valid ids', async () => {
    const { host, provider } = make()
    const s = spec()
    await provider.ensureVolume(s)
    const { providerRef } = await provider.create(s)
    // A sandbox someone else made in the same pool, and one of ours whose labels were edited.
    host.sandboxes.set('other-thing', { request: { ...host.sandboxes.get(providerRef)!.request, name: 'other-thing', labels: { 'nexgile.managed': '1' } }, phase: 'running' })
    expect(await provider.listManaged()).toEqual([{ providerRef, workspaceId: s.workspaceId, runnerInstanceId: s.runnerInstanceId }])
  })

  test('wake replaces the stopped instance with the new one on the same volume, and removes the old secrets', async () => {
    const { host, provider } = make()
    const first = spec()
    await provider.ensureVolume(first)
    const { providerRef } = await provider.create(first)
    await provider.start(providerRef)
    host.writeFile(volumeNameOf(first.workspaceId), 'workspace/kept.txt', new TextEncoder().encode('kept'))
    await provider.stop(providerRef, { graceSeconds: 1 })
    const next = spec({}, { orgId: first.orgId, workspaceId: first.workspaceId })
    const woke = await provider.wake(providerRef, next)
    expect(woke.providerRef).toBe(sandboxNameOf(next.runnerInstanceId))
    expect(host.sandboxes.has(providerRef)).toBe(false)
    expect(host.secrets.has(tlsSecretNameOf(first.runnerInstanceId))).toBe(false)
    expect(host.secrets.get(secretNameOf(next.runnerInstanceId))!.files['runner-credential']).toBe(next.bootstrapToken)
    expect(new TextDecoder().decode(host.readFile(volumeNameOf(first.workspaceId), 'workspace/kept.txt')!)).toBe('kept')
    expect(host.volumes.size).toBe(1)
  })
})

// ── Snapshots on the hosted adapter ───────────────────────────────────────────────────────────────────────────

describe('HostedRunnerProvider: snapshots', () => {
  test('a snapshot is tagged with the workspace, organisation and reason, and its restore is encrypted with the key', async () => {
    const { host, provider } = make()
    const s = spec()
    const { volumeRef } = await provider.ensureVolume(s)
    const snap = await provider.snapshotVolume(volumeRef, 'scheduled', snapshotTags(s, 'scheduled'))
    expect(host.snapshots.get(snap.id)!.tags).toEqual({ 'nexgile:workspace-id': s.workspaceId, 'nexgile:org-id': s.orgId, 'nexgile:reason': 'scheduled' })
    const target = Bun.randomUUIDv7()
    const { volumeRef: restored } = await provider.restoreVolume(snap, { workspaceId: target })
    expect(host.volumes.get(restored)).toMatchObject({ encryptionKeyId: 'stub-test-key-data', sizeGiB: RESOURCE_CLASSES.small.diskGiB, labels: { 'nexgile.workspace': target, 'nexgile.restored-from': snap.id } })
    // A workspace of a larger size that starts from the same snapshot gets its own size (MCH-3)
    const { volumeRef: larger } = await provider.restoreVolume(snap, { workspaceId: Bun.randomUUIDv7(), sizeGiB: RESOURCE_CLASSES.large.diskGiB })
    expect(host.volumes.get(larger)).toMatchObject({ sizeGiB: RESOURCE_CLASSES.large.diskGiB })
  })

  test('a host failure while snapshotting is a SnapshotError, and deleting a snapshot waits for the host', async () => {
    const { host, provider } = make({}, { lateDeletes: 2 })
    const s = spec()
    const { volumeRef } = await provider.ensureVolume(s)
    host.failNext('createSnapshot', 'quota')
    await expect(provider.snapshotVolume(volumeRef, 'manual', snapshotTags(s, 'manual'))).rejects.toMatchObject({ name: 'SnapshotError', code: 'failed' })
    const snap = await provider.snapshotVolume(volumeRef, 'manual', snapshotTags(s, 'manual'))
    await provider.deleteSnapshot(snap.id)
    expect(host.requests.filter((r) => r.op === 'getSnapshot').length).toBeGreaterThanOrEqual(3)
  })
})

// ── Construction ──────────────────────────────────────────────────────────────────────────────────────────────

describe('HostedRunnerProvider: what it refuses to be built with', () => {
  const host = new MockRunnerHost()
  const base: HostedRunnerProviderOptions = { host, env: 'staging', runnerPlatformUrl: 'https://platform-api.staging.internal:8081', imageRepository: REPO, encryptionKeyId: 'k', runtimeClass: 'nexgile-runner', security, tls: fakeTls(), runnerDomain: 'runners.staging.internal' }
  const refused: Array<[string, Partial<HostedRunnerProviderOptions>, string]> = [
    ['an unknown environment', { env: 'qa' as never }, 'development, test, staging or production'],
    ['a plain http platform URL in staging', { runnerPlatformUrl: 'http://platform-api.staging.internal:8081' }, 'https'],
    ['an image repository with a tag', { imageRepository: `${REPO}:latest` }, 'imageRepository'],
    ['no encryption key', { encryptionKeyId: ' ' }, 'encryptionKeyId'],
    ['a weakened security setting', { security: { ...security, hostUsers: true as never } }, 'hostUsers'],
    ['a volume maximum below the large class', { volumeMaxGiB: 30 }, 'volumeMaxGiB'],
    ['a runner domain that is not a DNS suffix', { runnerDomain: 'Runners Domain' }, 'runnerDomain'],
  ]
  for (const [what, change, message] of refused) {
    test(`refuses ${what}`, () => {
      expect(() => new HostedRunnerProvider({ ...base, ...change })).toThrow(message)
    })
  }

  test('has graphics cards where the host has, and then holds the larger disk', () => {
    const withCard = new MockRunnerHost({ card: CARD })
    expect(new HostedRunnerProvider(base).card).toBeNull()
    expect(new HostedRunnerProvider({ ...base, host: withCard }).card).toEqual(CARD)
    expect(() => new HostedRunnerProvider({ ...base, host: withCard, volumeMaxGiB: 50 })).toThrow('volumeMaxGiB must hold the largest resource class (80 GiB)')
  })

  test('builds with staging settings and names itself after the host', () => {
    expect(new HostedRunnerProvider(base).name).toBe('hosted:mock')
  })

  test("builds with a runner domain whose labels hold `_` (Fly.io's <key>.kv._metadata.<app>.internal)", () => {
    expect(new HostedRunnerProvider({ ...base, runnerDomain: 'nexgile_sandbox.kv._metadata.nexgile-staging-runners.internal' }).name).toBe('hosted:mock')
  })

  test('builds in development (a local cluster) with a plain http platform URL', () => {
    expect(new HostedRunnerProvider({ ...base, env: 'development', runnerPlatformUrl: 'http://host.kind.internal:8081' }).runnerPlatformUrl).toBe('http://host.kind.internal:8081')
  })
})
