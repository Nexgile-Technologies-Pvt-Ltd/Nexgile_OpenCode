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
  /** From the request to the answer, in milliseconds. */
  ms: number
}

/**
 * The time of the gateway for each case and kind: from the request to the answer, without what the business system took. The two reads of a
 * case count as one value with their mean, because the company knows only the sum. Calls that waited for a person are not in `calls`.
 */
export function gatewayTimes(calls: Iterable<GatewayCall>, tookMs: Books['tookMs']): number[] {
  const sums = new Map<string, { ms: number; count: number; kind: 'reads' | 'action'; invoiceId: string }>()
  for (const { invoiceId, kind, ms } of calls) {
    const of = kind === 'read' ? 'reads' : 'action'
    const sum = sums.get(`${of} ${invoiceId}`) ?? { ms: 0, count: 0, kind: of, invoiceId }
    sum.ms += ms
    sum.count++
    sums.set(`${of} ${invoiceId}`, sum)
  }
  return [...sums.values()].map(({ ms, count, kind, invoiceId }) => Math.max(0, ms - (tookMs[invoiceId]?.[kind] ?? 0)) / count)
}

/** The calls of one workflow through the gateway that ended between two moments, without those that a person was asked about. */
export async function gatewayCalls(owner: SQL, workflow: string, from: Date, to: Date): Promise<GatewayCall[]> {
  return owner<GatewayCall[]>`
    select c.key as "invoiceId", a.details->'tool'->>'kind' as kind, (extract(epoch from d.at - a.at) * 1000)::float8 as ms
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
      // the fields 14 and 15 of the page proc(5), in ticks of 10 ms
      return { memoryBytes: Number(memory?.[1] ?? 0) * 1024, processorSeconds: (Number(after[11]) + Number(after[12])) / 100 }
    } catch {
      return null
    }
  }
  const { status, stdout } = spawnSync('ps', ['-o', 'rss=,time=', '-p', String(pid)], { encoding: 'utf8' })
  const [, memory, minutes, seconds] = /(\d+)\s+(?:\d+:)?(\d+):([\d.]+)/.exec(stdout ?? '') ?? []
  return status === 0 && memory ? { memoryBytes: Number(memory) * 1024, processorSeconds: Number(minutes) * 60 + Number(seconds) } : null
}

/** The processes of PostgreSQL that work for one database, on Linux: each connection is one, and names its database. */
export function postgresUsage(database: string): Usage | null {
  if (process.platform !== 'linux') return null
  let [memoryBytes, processorSeconds] = [0, 0]
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith('postgres: ') || !readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(` ${database} `)) continue
    } catch {
      continue
    }
    const usage = usageOf(Number(pid))
    memoryBytes += usage?.memoryBytes ?? 0
    processorSeconds += usage?.processorSeconds ?? 0
  }
  return { memoryBytes, processorSeconds }
}

/** Looks at the programs again and again, and says at the end what they used on average and at most. */
export class Watch {
  private readonly samples: Array<{ at: number; programs: Array<Usage | null>; postgres: Usage | null }> = []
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
    this.samples.push({ at: performance.now(), programs: this.pids().map(usageOf), postgres: postgresUsage(this.database) })
  }

  /** The memory of the largest program at each look. */
  memory(): Array<{ at: number; bytes: number }> {
    return this.samples.map(({ at, programs }) => ({ at, bytes: Math.max(...programs.map((one) => one?.memoryBytes ?? 0)) }))
  }

  stop(): { memoryBytes: number; processors: number; busiestProcessors: number; postgresProcessors: number | null } {
    if (this.timer) clearInterval(this.timer)
    this.look()
    const [first, last] = [this.samples[0]!, this.samples.at(-1)!]
    const seconds = Math.max(0.001, (last.at - first.at) / 1000)
    const used = last.programs.map((one, at) => ((one?.processorSeconds ?? 0) - (first.programs[at]?.processorSeconds ?? 0)) / seconds)
    return {
      memoryBytes: Math.max(...this.memory().map(({ bytes }) => bytes)),
      processors: used.reduce((sum, one) => sum + one, 0),
      busiestProcessors: Math.max(...used),
      postgresProcessors: first.postgres && last.postgres ? Math.max(0, last.postgres.processorSeconds - first.postgres.processorSeconds) / seconds : null,
    }
  }
}
