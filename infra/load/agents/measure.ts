/** What a load run of the Runtime took (SHP-5): times from the record, memory and processor of the programs, and the size of the database. */
import type { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ToldCase } from './compare.ts'
import type { Books } from './company.ts'

export interface GatewayCall {
  invoiceId: string
  kind: 'read' | 'action'
  /** When the request came and when it was answered, in milliseconds since 1970. */
  from: number
  to: number
}

/**
 * What the gateway added to each call: from the request to the answer, without the time in which the business system worked for this case. That
 * is more than one call of it: before an action the gateway reads again what the action rests on.
 */
export function gatewayTimes(calls: Iterable<GatewayCall>, worked: Books['worked']): Record<GatewayCall['kind'], number[]> {
  const times = { read: [] as number[], action: [] as number[] }
  for (const { invoiceId, kind, from, to } of calls) {
    const others = (worked[invoiceId] ?? []).reduce((sum, [began, ended]) => sum + Math.max(0, Math.min(to, ended) - Math.max(from, began)), 0)
    times[kind].push(Math.max(0, to - from - others))
  }
  return times
}

/** The calls of one workflow through the gateway that ended between two moments, without those that a person was asked about. */
export async function gatewayCalls(owner: SQL, workflow: string, from: Date, to: Date): Promise<GatewayCall[]> {
  return owner<GatewayCall[]>`
    select c.key as "invoiceId", a.details->'tool'->>'kind' as kind, (extract(epoch from a.at) * 1000)::float8 as "from", (extract(epoch from d.at) * 1000)::float8 as "to"
    from run_events d
    join run_events a on a.area_id = d.area_id and a.run_id = d.run_id and a.type = 'action.asked' and a.details->>'requestKey' = d.details->>'requestKey'
    join runs r on r.area_id = d.area_id and r.id = d.run_id
    join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.workflow = ${workflow} and d.type = 'action.done' and d.at >= ${from} and d.at < ${to}
      and not exists (select 1 from run_events p where p.area_id = d.area_id and p.run_id = d.run_id and p.type = 'approval.asked')`
}

export interface FinishedCases {
  count: number
  /** From the start to the end, in seconds, without the cases that waited for a person. */
  seconds: number[]
}

export async function finishedCases(owner: SQL, workflow: string, from: Date, to: Date): Promise<FinishedCases> {
  const rows = await owner<Array<{ seconds: number; waited: boolean }>>`
    select extract(epoch from r.ended_at - r.created_at)::float8 as seconds, exists (select 1 from approvals p where p.area_id = r.area_id and p.run_id = r.id) as waited
    from runs r where r.workflow = ${workflow} and r.ended_at >= ${from} and r.ended_at < ${to}`
  return { count: rows.length, seconds: rows.filter(({ waited }) => !waited).map(({ seconds }) => seconds) }
}

export async function toldCases(owner: SQL): Promise<ToldCase[]> {
  return owner<ToldCase[]>`
    select c.key as "invoiceId", r.state, (select a.state from action_attempts a where a.area_id = r.area_id and a.run_id = r.id and a.action = 'book-refund' order by a.claimed_at desc limit 1) as payment
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id`
}

export async function openRuns(owner: SQL): Promise<number> {
  const [row] = await owner<Array<{ count: number }>>`select count(*)::int as count from runs where ended_at is null`
  return row!.count
}

export async function databaseBytes(owner: SQL): Promise<number> {
  const [row] = await owner<Array<{ bytes: string }>>`select pg_database_size(current_database())::text as bytes`
  return Number(row!.bytes)
}

export function folderBytes(folder: string): number {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).reduce((sum, path) => {
    const found = statSync(join(folder, path), { throwIfNoEntry: false })
    return sum + (found?.isFile() ? found.size : 0)
  }, 0)
}

export interface Usage {
  memoryBytes: number
  /** Seconds of a processor since the program began. */
  processorSeconds: number
}

/** Linux: from `/proc`. Elsewhere from `ps`. Null: the program is gone. */
export function usageOf(pid: number): Usage | null {
  if (process.platform === 'linux') {
    try {
      const after = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' ')
      const memory = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))
      // the fields 14 to 17 of the page proc(5), in ticks of 10 ms: its own, and those of the processes that it started and that have ended
      return { memoryBytes: Number(memory?.[1] ?? 0) * 1024, processorSeconds: after.slice(11, 15).reduce((sum, ticks) => sum + Number(ticks), 0) / 100 }
    } catch {
      return null
    }
  }
  const { status, stdout } = spawnSync('ps', ['-o', 'rss=,time=', '-p', String(pid)], { encoding: 'utf8' })
  const [, memory, minutes, seconds] = /(\d+)\s+(?:\d+:)?(\d+):([\d.]+)/.exec(stdout ?? '') ?? []
  return status === 0 && memory ? { memoryBytes: Number(memory) * 1024, processorSeconds: Number(minutes) * 60 + Number(seconds) } : null
}

/** The processes of PostgreSQL that work for one database, on Linux, by their numbers: each connection is one, and names its database. */
export function postgresUsage(database: string): Map<number, Usage> | null {
  if (process.platform !== 'linux') return null
  const processes = new Map<number, Usage>()
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith('postgres: ') || !readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(` ${database} `)) continue
    } catch {
      continue
    }
    const usage = usageOf(Number(pid))
    if (usage) processes.set(Number(pid), usage)
  }
  return processes
}

/** The seconds of processors that some processes used between the first look and the last one, also those that came or went in between. */
export class ProcessorSeconds {
  private readonly from = new Map<number, number>()
  private readonly to = new Map<number, number>()
  private looks = 0

  look(processes: Iterable<readonly [number, Usage | null]>): void {
    for (const [pid, usage] of processes) {
      if (!usage) continue
      // what it did before the first look was not asked for, and one that came later did all of it since
      if (!this.from.has(pid)) this.from.set(pid, this.looks === 0 ? usage.processorSeconds : 0)
      this.to.set(pid, usage.processorSeconds)
    }
    this.looks++
  }

  each(): number[] {
    return [...this.to].map(([pid, seconds]) => seconds - this.from.get(pid)!)
  }
  sum(): number {
    return this.each().reduce((sum, seconds) => sum + seconds, 0)
  }
}

/** Looks at the programs again and again, and says at the end what they used on average and at most. */
export class Watch {
  private readonly samples: Array<{ at: number; programs: Array<Usage | null> }> = []
  private readonly programs = new ProcessorSeconds()
  private readonly postgres = new ProcessorSeconds()
  private hasPostgres = false
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly pids: () => number[],
    private readonly database: string,
  ) {}

  start(everyMs = 5_000): this {
    this.look()
    this.timer = setInterval(() => this.look(), everyMs)
    return this
  }

  look(): void {
    const pids = this.pids()
    const programs = pids.map(usageOf)
    this.samples.push({ at: performance.now(), programs })
    this.programs.look(programs.map((usage, at) => [pids[at]!, usage] as const))
    const postgres = postgresUsage(this.database)
    if (postgres) this.postgres.look(postgres)
    this.hasPostgres = postgres !== null
  }

  /** The memory of the largest program at each look. */
  memory(): Array<{ at: number; bytes: number }> {
    return this.samples.map(({ at, programs }) => ({ at, bytes: Math.max(...programs.map((one) => one?.memoryBytes ?? 0)) }))
  }

  /** `processors`: of all programs, with the processes that they started. A program that was ended counts, and so does the one in its place. */
  stop(): { memoryBytes: number; processors: number; busiestProcessors: number; postgresProcessors: number | null } {
    if (this.timer) clearInterval(this.timer)
    this.look()
    const seconds = Math.max(0.001, (this.samples.at(-1)!.at - this.samples[0]!.at) / 1000)
    return {
      memoryBytes: Math.max(...this.memory().map(({ bytes }) => bytes)),
      processors: this.programs.sum() / seconds,
      busiestProcessors: Math.max(...this.programs.each()) / seconds,
      postgresProcessors: this.hasPostgres ? this.postgres.sum() / seconds : null,
    }
  }
}
