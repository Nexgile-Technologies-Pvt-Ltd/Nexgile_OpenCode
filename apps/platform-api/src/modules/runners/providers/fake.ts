/**
 * `FakeRunnerProvider` (PLT-07 step 3): runners in memory, for tests and for development without Docker. It passes
 * `provider-contract.ts`, counts calls per method, reports `phase: 'running'` right after `start`, and lets a test
 * break it: `failNext(method, times)` and `failAlways(method)` make calls throw, `hang('stop')` makes stops never
 * return, `kill(ref)` ends a runner as a crash would, `setHealthy(ref, false)` makes its health URL answer 503, and
 * `unhealthyNext(times)` makes the next runners created or woken start that way.
 *
 * Endpoints: `{ endpoint: (spec) => RunnerEndpoint }` points a runner's `rpcUrl` and `healthUrl` at a test's own
 * servers (PLT-08's and PLT-15's test runners); without it the endpoint is a health server the fake starts on
 * 127.0.0.1 port 0 that answers 200 for a running, healthy runner. `runnerPlatformUrl` is the internal listener's URL
 * and `reachableFromRunner` returns its input.
 */
import type { GraphicsCardKind } from '@nexgile/platform-client'
import { checkCopyRef, VolumeCopyError, type CopySource, type VolumeCopies } from '../volume-copies.ts'
import type { ManagedRunner, RunnerEndpoint, RunnerPhase, RunnerProvider, RunnerSpec, RunnerStatus } from '../provider.ts'

export type FakeProviderMethod = 'ensureVolume' | 'create' | 'start' | 'wake' | 'stop' | 'delete' | 'deleteVolume' | 'status' | 'listManaged' | 'onRunning' | 'beginCopy' | 'cutCopy' | 'settleCopy' | 'deleteCopy'

const METHODS: readonly FakeProviderMethod[] = ['ensureVolume', 'create', 'start', 'wake', 'stop', 'delete', 'deleteVolume', 'status', 'listManaged', 'onRunning', 'beginCopy', 'cutCopy', 'settleCopy', 'deleteCopy']

export interface FakeRunner {
  providerRef: string
  spec: RunnerSpec
  phase: RunnerPhase
  healthy: boolean
  startedAt: string | null
  exitCode: number | null
  /** Files written to the volume through `writeFile` (the volume outlives the runner). */
  volumeRef: string
}

export interface FakeRunnerProviderOptions {
  /** The internal listener as a runner reaches it (default http://127.0.0.1:8081). */
  runnerPlatformUrl?: string
  endpoint?: (spec: RunnerSpec) => RunnerEndpoint
  /** Milliseconds each call waits before it acts (concurrency tests). */
  delayMs?: number
  /**
   * The fake's runners register with PLT-15's `register` (a test does it with `bootstrapTokenOf`), so the readiness
   * check `registered` waits for them (default false: they count as registered).
   */
  registers?: boolean
  /** False: a provider that makes no copies of volumes (MCH-1). */
  copies?: boolean
  /** The graphics card of its size `gpu` (MCH-10). Default: it has none. */
  card?: GraphicsCardKind
  copiesNeededUntil?: VolumeCopies['neededUntil']
}

export class FakeProviderError extends Error {
  constructor(
    readonly method: FakeProviderMethod,
    message = `fake provider: ${method} failed`,
  ) {
    super(message)
    this.name = 'FakeProviderError'
  }
}

export class FakeRunnerProvider implements RunnerProvider {
  readonly name = 'fake'
  readonly runnerPlatformUrl: string
  readonly registers: boolean
  readonly card: GraphicsCardKind | null
  /** Calls per method. */
  readonly calls: Record<FakeProviderMethod, number> = Object.fromEntries(METHODS.map((m) => [m, 0])) as Record<FakeProviderMethod, number>
  readonly runners = new Map<string, FakeRunner>()
  /** Volume ref → files written to it. */
  readonly volumes = new Map<string, Map<string, string>>()
  /** Runners the provider lists without a runner of the platform (orphan tests). */
  readonly strays = new Map<string, ManagedRunner>()
  /** Workspaces with resources besides their runner (an egress gateway on Docker; orphan tests add them). */
  readonly workspaceResources = new Set<string>()

  /** Copies for threads (MCH-1): ref → the files at the cut (null before it). */
  readonly copied = new Map<string, { createdAt: string; files: Map<string, string> | null }>()
  /** What each copy was asked to be of, one after the other. */
  readonly copySources: CopySource[] = []
  readonly copies: VolumeCopies | undefined

  private readonly failures = new Map<FakeProviderMethod, number>()
  private unhealthy = 0
  private readonly hangs = new Map<FakeProviderMethod, Array<() => void>>()
  private readonly hanging = new Set<FakeProviderMethod>()
  private readonly endpointOf: ((spec: RunnerSpec) => RunnerEndpoint) | undefined
  private readonly delayMs: number
  private health: ReturnType<typeof Bun.serve> | null = null

  constructor(options: FakeRunnerProviderOptions = {}) {
    this.runnerPlatformUrl = options.runnerPlatformUrl ?? 'http://127.0.0.1:8081'
    this.registers = options.registers ?? false
    this.endpointOf = options.endpoint
    this.delayMs = options.delayMs ?? 0
    this.card = options.card ?? null
    this.copies = options.copies === false ? undefined : this.volumeCopies(options.copiesNeededUntil ?? 'started')
  }

  private volumeCopies(neededUntil: VolumeCopies['neededUntil']): VolumeCopies {
    return {
      holdMaxMs: 2_000,
      neededUntil,
      copiesBlocks: neededUntil === 'started',
      begin: async (copyRef, source) => {
        this.copySources.push(source)
        await this.enter('beginCopy')
        checkCopyRef(copyRef)
        if (!this.volumes.has(volumeRefOf(source.workspaceId))) throw new VolumeCopyError('no_source', 'fake provider: the workspace has no volume')
        this.copied.set(copyRef, { createdAt: new Date().toISOString(), files: null })
        return {
          cut: async () => {
            await this.enter('cutCopy')
            const copy = this.copied.get(copyRef)
            if (copy) copy.files = new Map(this.volumes.get(volumeRefOf(source.workspaceId)))
          },
          settled: () => this.enter('settleCopy'),
          abandon: async () => {},
        }
      },
      deleteCopy: async (copyRef) => {
        await this.enter('deleteCopy')
        checkCopyRef(copyRef)
        if (neededUntil === 'volume_deleted' && [...this.madeFrom].some(([volumeRef, from]) => from === copyRef && this.volumes.has(volumeRef))) throw new VolumeCopyError('in_use', 'fake provider: a volume needs the copy')
        this.copied.delete(copyRef)
      },
      listCopies: async () => [...this.copied].map(([copyRef, copy]) => ({ copyRef, createdAt: copy.createdAt })),
    }
  }

  private readonly madeFrom = new Map<string, string>()

  /** The workspace's volume when it is missing: empty, or from the copy that the spec names. */
  private makeVolume(spec: RunnerSpec): string {
    const volumeRef = volumeRefOf(spec.workspaceId)
    if (this.volumes.has(volumeRef)) return volumeRef
    const { from } = spec.volume
    const files = from ? this.copied.get(from.copyRef)?.files : new Map<string, string>()
    if (!files) throw new VolumeCopyError('copy_missing', 'fake provider: there is no such copy')
    if (from) this.madeFrom.set(volumeRef, from.copyRef)
    this.volumes.set(volumeRef, new Map(files))
    return volumeRef
  }

  reachableFromRunner(url: string): string {
    return url
  }

  /** The next `times` calls of `method` throw. */
  failNext(method: FakeProviderMethod, times = 1): this {
    this.failures.set(method, (this.failures.get(method) ?? 0) + times)
    return this
  }

  /** Every call of `method` throws until `heal(method)`. */
  failAlways(method: FakeProviderMethod): this {
    this.failures.set(method, Number.POSITIVE_INFINITY)
    return this
  }

  heal(method: FakeProviderMethod): this {
    this.failures.delete(method)
    return this
  }

  /** Calls of `method` never return until `release(method)`. */
  hang(method: FakeProviderMethod): this {
    this.hanging.add(method)
    return this
  }

  /** Whether a call of `method` hangs now. */
  waitsAt(method: FakeProviderMethod): boolean {
    return (this.hangs.get(method)?.length ?? 0) > 0
  }

  release(method: FakeProviderMethod): void {
    this.hanging.delete(method)
    for (const resolve of this.hangs.get(method) ?? []) resolve()
    this.hangs.delete(method)
  }

  /** The runner exits as a crash would (`docker kill`). */
  kill(providerRef: string, exitCode = 137): void {
    const r = this.runners.get(providerRef)
    if (!r) throw new Error(`fake provider: no runner ${providerRef}`)
    r.phase = 'failed'
    r.exitCode = exitCode
  }

  /** The next `times` runners created or woken report running but never answer their health URL with 200. */
  unhealthyNext(times = 1): this {
    this.unhealthy += times
    return this
  }

  private nextHealthy(): boolean {
    if (this.unhealthy <= 0) return true
    this.unhealthy -= 1
    return false
  }

  setHealthy(providerRef: string, healthy: boolean): void {
    const r = this.runners.get(providerRef)
    if (!r) throw new Error(`fake provider: no runner ${providerRef}`)
    r.healthy = healthy
  }

  /** The runner of a workspace that is not stopped or deleted, if any. */
  activeRunnerOf(workspaceId: string): FakeRunner | undefined {
    return [...this.runners.values()].find((r) => r.spec.workspaceId === workspaceId && r.phase !== 'stopped')
  }

  /** The bootstrap token the workspace's active runner was given (a test registers with it as RUN-01 would). */
  bootstrapTokenOf(workspaceId: string): string {
    const r = this.activeRunnerOf(workspaceId)
    if (!r) throw new Error(`fake provider: no active runner for ${workspaceId}`)
    return r.spec.bootstrapToken
  }

  runnersOf(workspaceId: string): FakeRunner[] {
    return [...this.runners.values()].filter((r) => r.spec.workspaceId === workspaceId)
  }

  /** A file on a workspace's volume (what `docker exec … > /data/workspace/x` does). */
  writeFile(workspaceId: string, path: string, text: string): void {
    const volume = this.volumes.get(volumeRefOf(workspaceId))
    if (!volume) throw new Error(`fake provider: no volume for ${workspaceId}`)
    volume.set(path, text)
  }

  readFile(workspaceId: string, path: string): string | undefined {
    return this.volumes.get(volumeRefOf(workspaceId))?.get(path)
  }

  private async enter(method: FakeProviderMethod): Promise<void> {
    this.calls[method] += 1
    if (this.delayMs > 0) await Bun.sleep(this.delayMs)
    if (this.hanging.has(method)) {
      await new Promise<void>((resolve) => {
        const list = this.hangs.get(method) ?? []
        list.push(resolve)
        this.hangs.set(method, list)
      })
    }
    const left = this.failures.get(method) ?? 0
    if (left > 0) {
      if (Number.isFinite(left)) this.failures.set(method, left - 1)
      throw new FakeProviderError(method)
    }
  }

  private healthBase(): string {
    if (!this.health) {
      this.health = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: (req) => {
          const url = new URL(req.url)
          const r = this.runners.get(url.searchParams.get('ref') ?? '')
          const ok = r !== undefined && r.phase === 'running' && r.healthy
          return Response.json({ status: ok ? 'ok' : 'unavailable' }, { status: ok ? 200 : 503 })
        },
      })
    }
    return `http://127.0.0.1:${this.health.port}`
  }

  private endpointFor(r: FakeRunner): RunnerEndpoint {
    if (this.endpointOf) return this.endpointOf(r.spec)
    const base = this.healthBase()
    const ref = encodeURIComponent(r.providerRef)
    return { rpcUrl: `${base.replace('http:', 'ws:')}/rpc?ref=${ref}`, healthUrl: `${base}/health?ref=${ref}` }
  }

  async ensureVolume(spec: RunnerSpec): Promise<{ volumeRef: string }> {
    await this.enter('ensureVolume')
    return { volumeRef: this.makeVolume(spec) }
  }

  async create(spec: RunnerSpec): Promise<{ providerRef: string }> {
    await this.enter('create')
    const providerRef = refOf(spec.runnerInstanceId)
    if (!this.runners.has(providerRef)) {
      const volumeRef = this.makeVolume(spec)
      this.runners.set(providerRef, { providerRef, spec, phase: 'created', healthy: this.nextHealthy(), startedAt: null, exitCode: null, volumeRef })
    }
    return { providerRef }
  }

  async start(providerRef: string): Promise<void> {
    await this.enter('start')
    const r = this.runners.get(providerRef)
    if (!r) throw new FakeProviderError('start', `fake provider: no runner ${providerRef}`)
    if (r.phase !== 'running') {
      r.phase = 'running'
      r.exitCode = null
      r.startedAt = new Date().toISOString()
    }
  }

  async wake(providerRef: string, spec: RunnerSpec): Promise<{ providerRef: string }> {
    await this.enter('wake')
    const next = refOf(spec.runnerInstanceId)
    if (next !== providerRef) this.runners.delete(providerRef)
    const volumeRef = this.makeVolume(spec)
    const existing = this.runners.get(next)
    if (!existing) this.runners.set(next, { providerRef: next, spec, phase: 'running', healthy: this.nextHealthy(), startedAt: new Date().toISOString(), exitCode: null, volumeRef })
    else if (existing.phase !== 'running') {
      existing.phase = 'running'
      existing.startedAt = new Date().toISOString()
    }
    return { providerRef: next }
  }

  async stop(providerRef: string, _opts: { graceSeconds: number }): Promise<void> {
    await this.enter('stop')
    const r = this.runners.get(providerRef)
    if (r && r.phase !== 'stopped') {
      r.phase = 'stopped'
      r.exitCode ??= 0
    }
  }

  async delete(providerRef: string): Promise<void> {
    await this.enter('delete')
    this.runners.delete(providerRef)
    this.strays.delete(providerRef)
  }

  volumeRefOf(workspaceId: string): string {
    return volumeRefOf(workspaceId)
  }

  async deleteVolume(volumeRef: string): Promise<void> {
    await this.enter('deleteVolume')
    this.volumes.delete(volumeRef)
  }

  async status(providerRef: string): Promise<RunnerStatus> {
    await this.enter('status')
    const r = this.runners.get(providerRef)
    if (!r) return { phase: 'absent' }
    return {
      phase: r.phase,
      ...(r.startedAt ? { startedAt: r.startedAt } : {}),
      ...(r.exitCode !== null ? { exitCode: r.exitCode } : {}),
      ...(r.phase === 'running' ? { endpoint: this.endpointFor(r) } : {}),
    }
  }

  async listManaged(): Promise<ManagedRunner[]> {
    await this.enter('listManaged')
    return [
      ...[...this.runners.values()].map((r) => ({ providerRef: r.providerRef, workspaceId: r.spec.workspaceId, runnerInstanceId: r.spec.runnerInstanceId })),
      ...this.strays.values(),
    ]
  }

  async listWorkspaceResources(): Promise<string[]> {
    return [...this.workspaceResources]
  }

  async deleteWorkspaceResources(workspaceId: string): Promise<void> {
    this.workspaceResources.delete(workspaceId)
  }

  async onRunning(_providerRef: string): Promise<void> {
    await this.enter('onRunning')
  }

  /** Stop the health server. */
  close(): void {
    this.health?.stop(true)
    this.health = null
    for (const method of [...this.hangs.keys()]) this.release(method)
  }
}

function refOf(runnerInstanceId: string): string {
  return `fake-${runnerInstanceId}`
}

function volumeRefOf(workspaceId: string): string {
  return `fake-ws-${workspaceId}`
}
