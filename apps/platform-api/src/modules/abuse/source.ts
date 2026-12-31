/**
 * Where the abuse detector reads its inputs (OPS-13 step 6): one interface, so the rules (detector.ts) are tested
 * without any host.
 *
 * - `fake`: recorded samples, for the unit and integration tests (and the `test` environment); `fail()` makes every
 *   read throw, to check that a failing source stops nothing.
 * - `docker` (development, with PLT-07's Docker provider): the CPU of the runner containers PLT-07 labels
 *   (`nexgile.instance`), from `docker stats --no-stream` against each container's `--cpus` limit, and the
 *   `egress.decision` lines RUN-09's egress gateway containers (`nexgile.egress.workspace`) write, from `docker logs
 *   --since`. `docker stats` answers for now only, so the source keeps its own samples for `historyMinutes` (90 by
 *   default): the detector's 30- and 60-minute rules need the history, which a worker restart loses (development only).
 * - The hosted source (decision D2: OPS-11's provider metrics, and RUN-09's egress lines read back through OPS-04's log
 *   backend with a read-only key) adds its name to `ABUSE_SOURCES` with OPS-11's adapter; until then `config.ts`
 *   refuses any other name, and staging and production run no detector.
 *
 * Whether an agent turn is running is not the source's: the detector reads PLT-07's runner state and PLT-15's events.
 * A source returns ids, times, host names, ports and numbers only, never command text or file content.
 */
import { EGRESS_LABEL } from '../runners/providers/docker.ts'
import { normalizeHost } from './blocklist.ts'

export const ABUSE_SOURCES = ['docker', 'fake'] as const
export type AbuseSourceKind = (typeof ABUSE_SOURCES)[number]

export interface CpuSample {
  /** Null when the source cannot tell; the detector reads the workspace's organisation from the database. */
  orgId: string | null
  workspaceId: string
  at: Date
  /** Share of the runner's CPU limit (1 = all of it). */
  cpuRatio: number
}

export interface EgressEvent {
  orgId: string | null
  workspaceId: string
  at: Date
  host: string
  port: number
  /** Whether RUN-09's gateway let it through; a refused attempt is a signal too. */
  allowed: boolean
}

export interface AbuseSource {
  readonly kind: AbuseSourceKind
  /** CPU samples of the running runners taken at or after `since`, oldest first. */
  runnerCpu(since: Date): Promise<CpuSample[]>
  /** Connection decisions of the egress gateways at or after `since`. */
  egressEvents(since: Date): Promise<EgressEvent[]>
}

// --- fake ------------------------------------------------------------------------------------------------------------

/** Recorded samples; `fail()` makes both reads throw (or one, with `only`). */
export class FakeAbuseSource implements AbuseSource {
  readonly kind = 'fake' as const
  cpu: CpuSample[] = []
  egress: EgressEvent[] = []
  private failure: { error: Error; only: 'cpu' | 'egress' | null } | null = null

  constructor(samples: { cpu?: CpuSample[]; egress?: EgressEvent[] } = {}) {
    this.cpu = [...(samples.cpu ?? [])]
    this.egress = [...(samples.egress ?? [])]
  }

  /** Make the reads throw `error` until `recover()`: both, or only `cpu` or `egress`. */
  fail(error: Error = new Error('the fake abuse source was set to fail'), only: 'cpu' | 'egress' | null = null): void {
    this.failure = { error, only }
  }

  recover(): void {
    this.failure = null
  }

  async runnerCpu(since: Date): Promise<CpuSample[]> {
    if (this.failure && this.failure.only !== 'egress') throw this.failure.error
    return this.cpu.filter((s) => s.at >= since).sort((a, b) => a.at.getTime() - b.at.getTime())
  }

  async egressEvents(since: Date): Promise<EgressEvent[]> {
    if (this.failure && this.failure.only !== 'cpu') throw this.failure.error
    return this.egress.filter((e) => e.at >= since)
  }
}

// --- RUN-09's egress.decision lines -----------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One `egress.decision` of a gateway's output: its time, workspace, destination and whether it was allowed. */
export interface EgressDecision {
  at: Date
  workspaceId: string
  host: string
  port: number
  allowed: boolean
}

function decisionFrom(at: unknown, fields: unknown, fallbackWorkspace: string | null): EgressDecision | null {
  if (!fields || typeof fields !== 'object') return null
  const f = fields as Record<string, unknown>
  const time = typeof at === 'string' ? new Date(at) : null
  const workspaceId = typeof f.workspaceId === 'string' ? f.workspaceId : fallbackWorkspace
  const port = typeof f.port === 'number' ? f.port : typeof f.port === 'string' && /^\d{1,5}$/.test(f.port) ? Number(f.port) : NaN
  if (!time || Number.isNaN(time.getTime()) || !workspaceId || !UUID.test(workspaceId)) return null
  if (typeof f.host !== 'string' || !f.host || f.host.length > 300 || !(port >= 1 && port <= 65_535) || typeof f.allowed !== 'boolean') return null
  return { at: time, workspaceId: workspaceId.toLowerCase(), host: normalizeHost(f.host), port, allowed: f.allowed }
}

/**
 * An `egress.decision` from one line of an egress gateway's output, or null for any other line. Reads RUN-12's JSON
 * lines (`{"ts","msg":"egress.decision","workspace_id",…,"fields":{"host","port","allowed",…,"workspaceId"}}`, the
 * gateway's stdout) and the earlier text layout (`<time> <LEVEL> egress.decision {"host",…}`), which RUN-09's tests
 * write. Only the time, workspace, host, port and decision are kept.
 */
export function parseEgressLine(line: string): EgressDecision | null {
  const text = line.trim()
  if (!text.includes('egress.decision')) return null
  if (text.startsWith('{')) {
    try {
      const json = JSON.parse(text) as Record<string, unknown>
      if (json.event !== 'egress.decision' && json.msg !== 'egress.decision') return null
      return decisionFrom(json.ts, json.fields, typeof json.workspace_id === 'string' ? json.workspace_id : null)
    } catch {
      return null
    }
  }
  const m = /^(\S+)\s+[A-Z]+\s+egress\.decision\s+(\{.*\})$/.exec(text)
  if (!m) return null
  try {
    return decisionFrom(m[1], JSON.parse(m[2]!), null)
  } catch {
    return null
  }
}

// --- docker ----------------------------------------------------------------------------------------------------------

export interface DockerExecResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs `docker <args>` (an argument array, never a shell). */
export type DockerExec = (args: string[], timeoutMs: number) => Promise<DockerExecResult>

export const runDocker: DockerExec = async (args, timeoutMs) => {
  const proc = Bun.spawn(['docker', ...args], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const timer = setTimeout(() => proc.kill(), timeoutMs)
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { code, stdout, stderr }
  } finally {
    clearTimeout(timer)
  }
}

export class AbuseSourceError extends Error {
  override readonly name = 'AbuseSourceError'
}

export interface DockerAbuseSourceOptions {
  exec?: DockerExec
  now?: () => number
  /** How long the source keeps its CPU samples (minutes); default 90. */
  historyMinutes?: number
  /** CPUs of the host, for a runner without a `--cpus` limit; default the machine's. */
  hostCpus?: number
  /** `docker logs` calls run at once; default 8. */
  concurrency?: number
}

/** `docker stats` prints `12.34%`; Docker counts 100 % per CPU of the host. */
function percent(text: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(text)
  return m ? Number(m[1]) : null
}

/** Runs `fn` over `items`, `limit` at a time. */
async function eachLimited<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++] as T)
  })
  await Promise.all(lanes)
}

/** The Docker source (development): see the header. */
export class DockerAbuseSource implements AbuseSource {
  readonly kind = 'docker' as const
  private readonly exec: DockerExec
  private readonly now: () => number
  private readonly historyMs: number
  private readonly hostCpus: number
  private readonly concurrency: number
  private samples: CpuSample[] = []

  constructor(options: DockerAbuseSourceOptions = {}) {
    this.exec = options.exec ?? runDocker
    this.now = options.now ?? Date.now
    this.historyMs = (options.historyMinutes ?? 90) * 60_000
    this.hostCpus = options.hostCpus ?? Math.max(1, navigator.hardwareConcurrency || 1)
    this.concurrency = options.concurrency ?? 8
  }

  private async docker(args: string[], timeoutMs = 30_000): Promise<string> {
    const r = await this.exec(args, timeoutMs)
    if (r.code !== 0) throw new AbuseSourceError(`docker ${args[0]} ${args[1] ?? ''} failed (exit ${r.code}): ${r.stderr.trim().slice(0, 200)}`)
    return r.stdout
  }

  /** Runner containers PLT-07 made: name, running, organisation and workspace (labels hold ids only). */
  private async runners(): Promise<Array<{ name: string; running: boolean; orgId: string; workspaceId: string }>> {
    const out = await this.docker(['container', 'ls', '--all', '--no-trunc', '--filter', 'label=nexgile.instance', '--format', '{{.Names}}\t{{.State}}\t{{.Label "nexgile.org"}}\t{{.Label "nexgile.workspace"}}'])
    return out
      .split('\n')
      .map((l) => l.trim().split('\t'))
      .filter((p) => p.length === 4 && UUID.test(p[2]!) && UUID.test(p[3]!))
      .map(([name, state, orgId, workspaceId]) => ({ name: name!, running: state === 'running', orgId: orgId!.toLowerCase(), workspaceId: workspaceId!.toLowerCase() }))
  }

  async runnerCpu(since: Date): Promise<CpuSample[]> {
    const at = new Date(this.now())
    // A container removed while Docker looks at the others makes the whole answer fail: once more, with those that are left
    await this.sampleCpu(at).catch(() => this.sampleCpu(at))
    const keepFrom = at.getTime() - this.historyMs
    this.samples = this.samples.filter((s) => s.at.getTime() >= keepFrom)
    return this.samples.filter((s) => s.at >= since)
  }

  /** What each running runner uses at this moment, kept as one sample of each. */
  private async sampleCpu(at: Date): Promise<void> {
    const running = (await this.runners()).filter((r) => r.running)
    if (running.length > 0) {
      const names = running.map((r) => r.name)
      const limits = new Map<string, number>()
      for (const line of (await this.docker(['container', 'inspect', '--format', '{{.Name}}\t{{.HostConfig.NanoCpus}}', ...names])).split('\n')) {
        const [name, nano] = line.trim().split('\t')
        if (name && nano && /^\d+$/.test(nano)) limits.set(name.replace(/^\//, ''), Number(nano) / 1e9)
      }
      const usage = new Map<string, number>()
      for (const line of (await this.docker(['stats', '--no-stream', '--format', '{{.Name}}\t{{.CPUPerc}}', ...names], 60_000)).split('\n')) {
        const [name, cpu] = line.trim().split('\t')
        const p = cpu === undefined ? null : percent(cpu)
        if (name && p !== null) usage.set(name, p)
      }
      for (const r of running) {
        const used = usage.get(r.name)
        if (used === undefined) continue
        const limit = limits.get(r.name) || this.hostCpus
        this.samples.push({ orgId: r.orgId, workspaceId: r.workspaceId, at, cpuRatio: used / 100 / limit })
      }
    }
  }

  async egressEvents(since: Date): Promise<EgressEvent[]> {
    const orgOf = new Map((await this.runners()).map((r) => [r.workspaceId, r.orgId]))
    const out = await this.docker(['container', 'ls', '--all', '--no-trunc', '--filter', `label=${EGRESS_LABEL}`, '--format', `{{.Names}}\t{{.Label "${EGRESS_LABEL}"}}`])
    const gateways = out
      .split('\n')
      .map((l) => l.trim().split('\t'))
      .filter((p) => p.length === 2 && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/.test(p[0]!) && UUID.test(p[1]!))
      .map(([name, workspaceId]) => ({ name: name!, workspaceId: workspaceId!.toLowerCase() }))
    const events: EgressEvent[] = []
    await eachLimited(gateways, this.concurrency, async (g) => {
      const r = await this.exec(['logs', '--since', since.toISOString(), g.name], 60_000)
      // A gateway removed between the list and its logs, or being removed, has nothing more to say
      if (r.code !== 0) {
        if (/no such container|dead or marked for removal/i.test(r.stderr)) return
        throw new AbuseSourceError(`docker logs failed (exit ${r.code}): ${r.stderr.trim().slice(0, 200)}`)
      }
      for (const line of `${r.stdout}\n${r.stderr}`.split('\n')) {
        const d = parseEgressLine(line)
        // A gateway speaks for its own workspace only
        if (!d || d.workspaceId !== g.workspaceId || d.at < since) continue
        events.push({ orgId: orgOf.get(d.workspaceId) ?? null, workspaceId: d.workspaceId, at: d.at, host: d.host, port: d.port, allowed: d.allowed })
      }
    })
    return events
  }
}

export function createAbuseSource(kind: AbuseSourceKind, options: DockerAbuseSourceOptions = {}): AbuseSource {
  return kind === 'docker' ? new DockerAbuseSource(options) : new FakeAbuseSource()
}
