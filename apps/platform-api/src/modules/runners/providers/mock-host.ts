/**
 * `MockRunnerHost` (OPS-11 M1): an in-memory `RunnerHost` for the hosted adapter's tests while D2 has named no
 * service. It behaves as the rules of `runner-host.ts` ask (conflict on an existing name, not_found on a missing one,
 * snapshots copied by value, sandboxes that start after `startDelayMs`) and lets a test break it:
 *
 * - `failNext(op, code, times)` makes the next calls of `op` fail with a `RunnerHostError` of that code;
 * - `hang(op)` makes calls of `op` wait until the caller's deadline aborts them (a host that never answers);
 * - `isFull`: no machine of the cluster has room for a new sandbox, which stays `created` and says so, as in Kubernetes;
 * - `crash(name, exitCode)` ends a running sandbox as an OOM kill or a lost host would;
 * - `maxSandboxes` and `maxVolumes` give `quota` errors;
 * - `lateDeletes` keeps deleted objects listed for that many more reads (a host that deletes asynchronously).
 *
 * `requests` records every call with its payload (JSON copies), so a test can search everything the adapter sent.
 * A running sandbox answers `GET /health` on its own 127.0.0.1 port, which `healthAddress` names; with `program`, something else runs in it.
 * Volumes hold files (`writeFile`, `readFile`), so the provider and snapshot contract suites check real bytes.
 */
import type { HostCall, HostCopy, HostSandbox, HostSandboxRequest, HostSecretFiles, HostSnapshot, HostVolume, RunnerHost } from './runner-host.ts'
import { RunnerHostError, type RunnerHostErrorCode } from './runner-host.ts'

export type MockHostOp =
  | 'getVolume'
  | 'createVolume'
  | 'deleteVolume'
  | 'putSecretFiles'
  | 'deleteSecretFiles'
  | 'createSandbox'
  | 'getSandbox'
  | 'startSandbox'
  | 'stopSandbox'
  | 'deleteSandbox'
  | 'listSandboxes'
  | 'createSnapshot'
  | 'getSnapshot'
  | 'listSnapshots'
  | 'deleteSnapshot'
  | 'restoreSnapshot'
  | 'copySnapshot'
  | 'createCopy'
  | 'getCopy'
  | 'listCopies'
  | 'deleteCopy'
  | 'createVolumeFromCopy'

interface MockVolume extends HostVolume {
  files: Map<string, Uint8Array>
}

interface MockSandbox {
  request: HostSandboxRequest
  phase: HostSandbox['phase']
  startedAt?: string
  exitCode?: number
  reason?: string
  server?: MockProgram
  startTimer?: ReturnType<typeof setTimeout>
}

interface MockSnapshot extends HostSnapshot {
  files: Map<string, Uint8Array>
}

interface MockCopy extends HostCopy {
  sizeGiB: number
  files: Map<string, Uint8Array>
  volumeName: string
  reads: number
}

/** What runs in a sandbox. Its port is that of `healthAddress`. */
export interface MockProgram {
  port?: number
  stop(closeActiveConnections?: boolean): unknown
}

export interface MockRunnerHostOptions {
  card?: RunnerHost['card']
  region?: string
  /** Milliseconds from `startSandbox` to `running` (default 20). */
  startDelayMs?: number
  maxSandboxes?: number
  maxVolumes?: number
  /** Reads that still list an object after its deletion was accepted (default 0). */
  lateDeletes?: number
  /** Starts what runs in a sandbox, with the secret files that it reads. */
  program?(request: HostSandboxRequest, secrets: Record<string, string>): MockProgram
}

export class MockRunnerHost implements RunnerHost {
  readonly name = 'mock'
  readonly region: string
  readonly card: RunnerHost['card']
  readonly requests: Array<{ op: MockHostOp; payload: unknown }> = []
  readonly volumes = new Map<string, MockVolume>()
  readonly secrets = new Map<string, HostSecretFiles>()
  readonly sandboxes = new Map<string, MockSandbox>()
  readonly snapshots = new Map<string, MockSnapshot>()
  readonly copies = new Map<string, MockCopy>()
  readonly copyHoldMaxMs = 1_000
  /** Reads until a new copy is cut, and until it can be used after that: what the workspace writes before the cut is in it. */
  copyReads = { untilCut: 0, untilReady: 0 }

  private readonly failures = new Map<MockHostOp, Array<RunnerHostErrorCode>>()
  private readonly hanging = new Set<MockHostOp>()
  private readonly pendingDeletes = new Map<string, number>()
  private readonly startDelayMs: number

  constructor(private readonly o: MockRunnerHostOptions = {}) {
    this.region = o.region ?? 'mock-region-1'
    this.card = o.card
    this.startDelayMs = o.startDelayMs ?? 20
  }

  isFull = false

  failNext(op: MockHostOp, code: RunnerHostErrorCode, times = 1): this {
    this.failures.set(op, [...(this.failures.get(op) ?? []), ...Array<RunnerHostErrorCode>(times).fill(code)])
    return this
  }

  hang(op: MockHostOp, on = true): this {
    if (on) this.hanging.add(op)
    else this.hanging.delete(op)
    return this
  }

  crash(name: string, exitCode = 137, reason = 'OOMKilled'): void {
    const s = this.sandboxes.get(name)
    if (!s) return
    this.stopServer(s)
    s.phase = 'failed'
    s.exitCode = exitCode
    s.reason = reason
  }

  writeFile(volumeName: string, path: string, bytes: Uint8Array): void {
    const v = this.volumes.get(volumeName)
    if (!v) throw new Error(`mock host: no volume ${volumeName}`)
    v.files.set(path, new Uint8Array(bytes))
  }

  readFile(volumeName: string, path: string): Uint8Array | null {
    return this.volumes.get(volumeName)?.files.get(path) ?? null
  }

  /** Stops every health server (afterAll). */
  close(): void {
    for (const s of this.sandboxes.values()) this.stopServer(s)
  }

  // ---------------------------------------------------------------------------------------------------------------

  async getVolume(name: string, c: HostCall): Promise<HostVolume | null> {
    await this.enter('getVolume', { name }, c)
    if (this.stillListed(`volume:${name}`)) return { name, sizeGiB: 0, encryptionKeyId: '', labels: {} }
    const v = this.volumes.get(name)
    return v ? volumeOut(v) : null
  }

  async createVolume(volume: HostVolume, c: HostCall): Promise<HostVolume> {
    await this.enter('createVolume', volume, c)
    if (this.volumes.has(volume.name)) throw new RunnerHostError('conflict', 'volume exists')
    if (this.o.maxVolumes !== undefined && this.volumes.size >= this.o.maxVolumes) throw new RunnerHostError('quota', 'volume quota reached')
    if (!volume.encryptionKeyId) throw new RunnerHostError('invalid', 'a volume needs an encryption key')
    const v: MockVolume = { ...structuredClone(volume), files: new Map() }
    this.volumes.set(volume.name, v)
    return volumeOut(v)
  }

  async deleteVolume(name: string, c: HostCall): Promise<void> {
    await this.enter('deleteVolume', { name }, c)
    if (!this.volumes.has(name)) throw new RunnerHostError('not_found', 'no such volume')
    if ([...this.sandboxes.values()].some((s) => s.request.volume.name === name)) throw new RunnerHostError('conflict', 'the volume is attached to a sandbox')
    this.volumes.delete(name)
    this.markDeleted(`volume:${name}`)
  }

  async putSecretFiles(secret: HostSecretFiles, c: HostCall): Promise<void> {
    await this.enter('putSecretFiles', secret, c)
    this.secrets.set(secret.name, structuredClone(secret))
  }

  async deleteSecretFiles(name: string, c: HostCall): Promise<void> {
    await this.enter('deleteSecretFiles', { name }, c)
    if (!this.secrets.delete(name)) throw new RunnerHostError('not_found', 'no such secret')
  }

  async createSandbox(request: HostSandboxRequest, c: HostCall): Promise<HostSandbox> {
    await this.enter('createSandbox', request, c)
    if (this.sandboxes.has(request.name)) throw new RunnerHostError('conflict', 'sandbox exists')
    if (this.o.maxSandboxes !== undefined && this.sandboxes.size >= this.o.maxSandboxes) throw new RunnerHostError('quota', 'sandbox quota reached')
    if (!this.volumes.has(request.volume.name)) throw new RunnerHostError('invalid', 'the volume does not exist')
    for (const s of request.secrets.names) if (!this.secrets.has(s)) throw new RunnerHostError('invalid', 'a secret does not exist')
    if (!/@sha256:[0-9a-f]{64}$/.test(request.image)) throw new RunnerHostError('invalid', 'images are pulled by digest only')
    const s: MockSandbox = { request: structuredClone(request), phase: 'created' }
    this.sandboxes.set(request.name, s)
    return this.sandboxOut(s)
  }

  async getSandbox(name: string, c: HostCall): Promise<HostSandbox | null> {
    await this.enter('getSandbox', { name }, c)
    if (this.stillListed(`sandbox:${name}`)) return { name, phase: 'stopping', labels: {} }
    const s = this.sandboxes.get(name)
    return s ? this.sandboxOut(s) : null
  }

  async startSandbox(name: string, c: HostCall): Promise<void> {
    await this.enter('startSandbox', { name }, c)
    const s = this.sandboxes.get(name)
    if (!s) throw new RunnerHostError('not_found', 'no such sandbox')
    if (s.phase === 'running' || s.phase === 'starting') return
    if (this.isFull) {
      s.reason = 'Unschedulable'
      return
    }
    s.phase = 'starting'
    s.exitCode = undefined
    s.reason = undefined
    s.startTimer = setTimeout(() => {
      if (s.phase !== 'starting') return
      s.server = this.o.program?.(s.request, Object.assign({}, ...s.request.secrets.names.map((one) => this.secrets.get(one)?.files))) ?? Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => (new URL(req.url).pathname === '/health' ? new Response('ok') : new Response('not found', { status: 404 })) })
      s.phase = 'running'
      s.startedAt = new Date().toISOString()
    }, this.startDelayMs)
  }

  async stopSandbox(name: string, graceSeconds: number, c: HostCall): Promise<void> {
    await this.enter('stopSandbox', { name, graceSeconds }, c)
    const s = this.sandboxes.get(name)
    if (!s) throw new RunnerHostError('not_found', 'no such sandbox')
    this.stopServer(s)
    if (s.phase !== 'failed') {
      s.phase = 'stopped'
      s.exitCode = 0
    }
  }

  async deleteSandbox(name: string, c: HostCall): Promise<void> {
    await this.enter('deleteSandbox', { name }, c)
    const s = this.sandboxes.get(name)
    if (!s) throw new RunnerHostError('not_found', 'no such sandbox')
    this.stopServer(s)
    this.sandboxes.delete(name)
    this.markDeleted(`sandbox:${name}`)
  }

  async listSandboxes(labels: Record<string, string>, c: HostCall): Promise<HostSandbox[]> {
    await this.enter('listSandboxes', { labels }, c)
    return [...this.sandboxes.values()].filter((s) => Object.entries(labels).every(([k, v]) => s.request.labels[k] === v)).map((s) => this.sandboxOut(s))
  }

  async createSnapshot(snapshot: { name: string; volumeName: string; tags: Record<string, string> }, c: HostCall): Promise<HostSnapshot> {
    await this.enter('createSnapshot', snapshot, c)
    const v = this.volumes.get(snapshot.volumeName)
    if (!v) throw new RunnerHostError('not_found', 'no such volume')
    if (this.snapshots.has(snapshot.name)) throw new RunnerHostError('conflict', 'snapshot exists')
    const s: MockSnapshot = { name: snapshot.name, volumeName: snapshot.volumeName, region: this.region, createdAt: new Date().toISOString(), tags: { ...snapshot.tags }, files: copyFiles(v.files) }
    this.snapshots.set(s.name, s)
    return snapshotOut(s)
  }

  async getSnapshot(name: string, c: HostCall): Promise<HostSnapshot | null> {
    await this.enter('getSnapshot', { name }, c)
    if (this.stillListed(`snapshot:${name}`)) return { name, volumeName: '', region: this.region, createdAt: new Date(0).toISOString(), tags: {} }
    const s = this.snapshots.get(name)
    return s ? snapshotOut(s) : null
  }

  async listSnapshots(volumeName: string, c: HostCall): Promise<HostSnapshot[]> {
    await this.enter('listSnapshots', { volumeName }, c)
    return [...this.snapshots.values()].filter((s) => s.volumeName === volumeName).map(snapshotOut)
  }

  async deleteSnapshot(name: string, c: HostCall): Promise<void> {
    await this.enter('deleteSnapshot', { name }, c)
    if (!this.snapshots.delete(name)) throw new RunnerHostError('not_found', 'no such snapshot')
    this.markDeleted(`snapshot:${name}`)
  }

  async restoreSnapshot(restore: { snapshotName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume> {
    await this.enter('restoreSnapshot', restore, c)
    const s = this.snapshots.get(restore.snapshotName)
    if (!s) throw new RunnerHostError('not_found', 'no such snapshot')
    if (this.volumes.has(restore.volume.name)) throw new RunnerHostError('conflict', 'volume exists')
    const v: MockVolume = { ...structuredClone(restore.volume), files: copyFiles(s.files) }
    this.volumes.set(v.name, v)
    return volumeOut(v)
  }

  async copySnapshot(copy: { snapshotName: string; region: string; name: string }, c: HostCall): Promise<HostSnapshot> {
    await this.enter('copySnapshot', copy, c)
    const s = this.snapshots.get(copy.snapshotName)
    if (!s) throw new RunnerHostError('not_found', 'no such snapshot')
    if (this.snapshots.has(copy.name)) throw new RunnerHostError('conflict', 'snapshot exists')
    const out: MockSnapshot = { ...s, name: copy.name, region: copy.region, tags: { ...s.tags }, files: copyFiles(s.files) }
    this.snapshots.set(out.name, out)
    return snapshotOut(out)
  }

  async createCopy(copy: { name: string; volumeName: string }, c: HostCall): Promise<HostCopy> {
    await this.enter('createCopy', copy, c)
    const v = this.volumes.get(copy.volumeName)
    if (!v) throw new RunnerHostError('not_found', 'no such volume')
    if (this.copies.has(copy.name)) throw new RunnerHostError('conflict', 'copy exists')
    if (this.o.maxVolumes !== undefined && this.volumes.size + this.copies.size >= this.o.maxVolumes) throw new RunnerHostError('quota', 'volume quota reached')
    const made: MockCopy = { name: copy.name, createdAt: new Date().toISOString(), isCut: false, isReady: false, sizeGiB: v.sizeGiB, files: new Map(), volumeName: copy.volumeName, reads: 0 }
    this.copies.set(made.name, made)
    return this.copyOut(made)
  }

  async getCopy(name: string, c: HostCall): Promise<HostCopy | null> {
    await this.enter('getCopy', { name }, c)
    const copy = this.copies.get(name)
    return copy ? this.copyOut(copy) : null
  }

  async listCopies(c: HostCall): Promise<HostCopy[]> {
    await this.enter('listCopies', null, c)
    return [...this.copies.values()].map((copy) => this.copyOut(copy))
  }

  async deleteCopy(name: string, c: HostCall): Promise<void> {
    await this.enter('deleteCopy', { name }, c)
    if (!this.copies.delete(name)) throw new RunnerHostError('not_found', 'no such copy')
  }

  async createVolumeFromCopy(from: { copyName: string; volume: HostVolume }, c: HostCall): Promise<HostVolume> {
    await this.enter('createVolumeFromCopy', from, c)
    const copy = this.copies.get(from.copyName)
    if (!copy) throw new RunnerHostError('not_found', 'no such copy')
    if (!copy.isReady) throw new RunnerHostError('unavailable', 'the copy is not ready')
    if (this.volumes.has(from.volume.name)) throw new RunnerHostError('conflict', 'volume exists')
    if (this.o.maxVolumes !== undefined && this.volumes.size + this.copies.size >= this.o.maxVolumes) throw new RunnerHostError('quota', 'volume quota reached')
    const v: MockVolume = { ...structuredClone(from.volume), sizeGiB: Math.max(from.volume.sizeGiB, copy.sizeGiB), files: copyFiles(copy.files) }
    this.volumes.set(v.name, v)
    return volumeOut(v)
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** A read of a copy moves it on: cut first, with the files of that moment, then ready. */
  private copyOut(copy: MockCopy): HostCopy {
    copy.reads++
    if (!copy.isCut && !copy.failed && copy.reads > this.copyReads.untilCut) {
      copy.isCut = true
      copy.files = copyFiles(this.volumes.get(copy.volumeName)?.files ?? new Map())
    }
    if (copy.isCut && copy.reads > this.copyReads.untilCut + this.copyReads.untilReady) copy.isReady = true
    return { name: copy.name, createdAt: copy.createdAt, isCut: copy.isCut, isReady: copy.isReady, ...(copy.failed ? { failed: copy.failed } : {}) }
  }

  /** Records the call, then fails, hangs or lets it through. */
  private async enter(op: MockHostOp, payload: unknown, c: HostCall): Promise<void> {
    this.requests.push({ op, payload: JSON.parse(JSON.stringify(payload ?? null)) })
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'aborted')
    if (this.hanging.has(op)) {
      await new Promise<never>((_, reject) => c.signal.addEventListener('abort', () => reject(new RunnerHostError('timeout', 'aborted')), { once: true }))
    }
    const queued = this.failures.get(op)
    const code = queued?.shift()
    if (code) throw new RunnerHostError(code, `mock host: ${op} failed with ${code}`)
  }

  private markDeleted(key: string): void {
    if (this.o.lateDeletes) this.pendingDeletes.set(key, this.o.lateDeletes)
  }

  private stillListed(key: string): boolean {
    const left = this.pendingDeletes.get(key)
    if (!left) return false
    if (left <= 1) this.pendingDeletes.delete(key)
    else this.pendingDeletes.set(key, left - 1)
    return true
  }

  private stopServer(s: MockSandbox): void {
    clearTimeout(s.startTimer)
    s.server?.stop(true)
    s.server = undefined
  }

  private sandboxOut(s: MockSandbox): HostSandbox {
    const out: HostSandbox = { name: s.request.name, phase: s.phase, labels: { ...s.request.labels } }
    if (s.startedAt) out.startedAt = s.startedAt
    if (s.exitCode !== undefined) out.exitCode = s.exitCode
    if (s.reason) out.reason = s.reason
    if (s.phase === 'running' && s.server) out.healthAddress = `127.0.0.1:${s.server.port}`
    return out
  }
}

function volumeOut(v: MockVolume): HostVolume {
  return { name: v.name, sizeGiB: v.sizeGiB, encryptionKeyId: v.encryptionKeyId, labels: { ...v.labels } }
}

function snapshotOut(s: MockSnapshot): HostSnapshot {
  return { name: s.name, volumeName: s.volumeName, region: s.region, createdAt: s.createdAt, tags: { ...s.tags } }
}

function copyFiles(files: Map<string, Uint8Array>): Map<string, Uint8Array> {
  return new Map([...files].map(([k, v]) => [k, new Uint8Array(v)]))
}
