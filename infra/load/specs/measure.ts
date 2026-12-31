/** What a walk measured: how long each page and each route took, what failed, and what the programs and the database used. */
import type { SQL } from 'bun'
import { readdirSync, readFileSync } from 'node:fs'
import { metric, percentile, Tally } from '../driver/stats.ts'
import { growth } from '../driver/growth.ts'
import type { Usage } from '../agents/measure.ts'

export interface Times {
  count: number
  p50: number
  p95: number
  p99: number
  max: number
}
/** The kinds of things that a program keeps more of at the end than at the start, those that grew by most first: what a growth of its memory is made of. */
export function moreOf(first: Readonly<Record<string, number>> = {}, last: Readonly<Record<string, number>> = {}, rows = 12): Array<{ kind: string; first: number; last: number }> {
  return Object.entries(last).map(([kind, n]) => ({ kind, first: first[kind] ?? 0, last: n })).filter((one) => one.last > one.first).sort((a, b) => b.last - b.first - (a.last - a.first)).slice(0, rows)
}

export function timesOf(values: readonly number[]): Times {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (p: number) => Math.round(percentile(sorted, p))
  return { count: sorted.length, p50: at(50), p95: at(95), p99: at(99), max: Math.round(sorted.at(-1) ?? Number.NaN) }
}

/** Who asked: the people of the large product, those of the other organisation, or the one who may not. */
/** `all at once`: the one moment in which everybody opens the same page. It has a limit of its own, and says nothing about the pages of an hour. */
export type Side = 'product' | 'neighbour' | 'stranger' | 'all at once'

/** The times and answers of all requests, without those while a part was killed on purpose. */
export class Book {
  readonly pages = new Map<string, number[]>()
  readonly routes = new Map<string, number[]>()
  readonly failures = new Tally()
  /** Requests that failed while a part was away; nobody counts them as a mistake. */
  readonly whileAway = new Tally()
  requests = 0
  /** Answers that a person got who had no right to them. */
  readonly leaks: string[] = []
  private away: Array<{ from: number; to: number }> = []
  /** Of the pages of the large product: when each one was there, and after how long. */
  private times: Array<{ at: number; ms: number }> = []
  startedAt: number

  constructor(private readonly now: () => number = () => performance.now()) {
    this.startedAt = now()
  }

  /** A part is away from now on, until the answer of `until` and `graceMs` more: the connections come back one after the other. */
  async during(until: () => Promise<unknown>, graceMs = 10_000): Promise<void> {
    const one = { from: this.now(), to: Number.POSITIVE_INFINITY }
    this.away.push(one)
    try {
      await until()
    } finally {
      one.to = this.now() + graceMs
    }
  }

  /** Whether a request of this time ran, for a part of it, while something was away. */
  wasAway(from: number, to: number): boolean {
    return this.away.some((one) => from < one.to && to > one.from)
  }

  asked(side: Side, route: string, from: number, problem: string | null): void {
    const to = this.now()
    if (this.wasAway(from, to)) {
      if (problem) this.whileAway.add(route, problem)
      return
    }
    this.requests++
    if (problem) this.failures.add(route, problem)
    else keep(this.routes, side === 'product' ? route : `${side}: ${route}`, to - from)
  }

  opened(side: Side, page: string, from: number, isWhole: boolean): void {
    const to = this.now()
    if (!isWhole || this.wasAway(from, to)) return
    keep(this.pages, side === 'product' ? page : `${side}: ${page}`, to - from)
    if (side === 'product') this.times.push({ at: to, ms: to - from })
  }

  /** The pages of the large product, minute by minute: whether a slow hour is slow all the time, or at one moment. */
  minutes(): Array<Times & { minute: number }> {
    const all = new Map<string, number[]>()
    for (const { at, ms } of this.times) keep(all, String(Math.floor((at - this.startedAt) / 60_000)), ms)
    return [...all].map(([minute, values]) => ({ minute: Number(minute) + 1, ...timesOf(values) })).sort((a, b) => a.minute - b.minute)
  }

  /** Forgets what was measured until now: that was the coming in. */
  startAgain(): void {
    this.pages.clear()
    this.routes.clear()
    this.failures.counts.clear()
    this.failures.examples.clear()
    this.requests = 0
    this.times = []
    this.startedAt = this.now()
  }

  failed(): number {
    return [...this.failures.counts.values()].reduce((sum, n) => sum + n, 0)
  }
}

const keep = (into: Map<string, number[]>, name: string, ms: number): void => {
  const all = into.get(name)
  if (all) all.push(ms)
  else into.set(name, [ms])
}

export interface Row extends Times {
  name: string
  isOver: boolean
}
/** The slowest first. `budget`: the milliseconds that 95 of 100 have to stay under. */
export const rowsOf = (all: ReadonlyMap<string, readonly number[]>, budget: (name: string) => number): Row[] =>
  [...all].map(([name, values]) => ({ name, ...timesOf(values) })).map((row) => ({ ...row, isOver: row.p95 > budget(row.name) })).sort((a, b) => b.p95 - a.p95)

/**
 * The memory that the connections of a database keep for themselves, beside what all of them share: PostgreSQL starts a program for each one.
 * Null where these programs cannot be seen: not on this machine, not on Linux, or of somebody else.
 */
export function memoryOfConnections(database: string, proc = '/proc'): number | null {
  let bytes = 0
  let count = 0
  try {
    for (const pid of readdirSync(proc).filter((one) => /^\d+$/.test(one))) {
      try {
        // `postgres: <login> <database> <address> <what it does>`
        if (!new RegExp(`^postgres: \\S+ ${database} `).test(readFileSync(`${proc}/${pid}/cmdline`, 'utf8'))) continue
        bytes += Number(/^Private_Dirty:\s+(\d+) kB/m.exec(readFileSync(`${proc}/${pid}/smaps_rollup`, 'utf8'))![1]) * 1024
        count++
      } catch {
        // it ended while it was looked at
      }
    }
  } catch {
    return null
  }
  return count === 0 ? null : bytes
}

export interface Sample {
  at: number
  programs: Record<string, Usage | null>
  connections: number | null
  /** Of all connections together, in bytes. */
  connectionsMemory: number | null
}

/** The memory of the connections is looked at with every sixth sample: it stops each of them for a moment. */
const MEMORY_EVERY = 6

/** Looks at the programs and the database every few seconds. */
export class Watch {
  readonly samples: Sample[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  private isLooking = false

  constructor(
    private readonly programs: () => Record<string, Usage | null>,
    private readonly sql: SQL,
    private readonly database: string,
    private readonly everyMs = 5_000,
  ) {}

  start(): this {
    this.timer = setInterval(() => void this.look(), this.everyMs)
    return this
  }

  async look(): Promise<void> {
    if (this.isLooking) return
    this.isLooking = true
    try {
      const rows = await this.sql<Array<{ n: number }>>`select count(*)::int as n from pg_stat_activity where datname = ${this.database} and pid <> pg_backend_pid()`.catch(() => [])
      this.samples.push({ at: performance.now(), programs: this.programs(), connections: rows[0]?.n ?? null, connectionsMemory: this.samples.length % MEMORY_EVERY === 0 ? memoryOfConnections(this.database) : null })
    } finally {
      this.isLooking = false
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
  }

  /** The memory of a program at the end of each minute after `from`, in bytes. */
  memoryByMinute(program: string, from: number): Map<number, number> {
    return new Map(this.samples.flatMap((s) => (s.at >= from && s.programs[program] ? [[Math.floor((s.at - from) / 60_000) + 1, s.programs[program].memoryBytes] as const] : [])))
  }

  /** How much more memory a program had at the end than at `from`, as a share; null: not measured. */
  grew(program: string, from: number, end: number, windowMs: number): number | null {
    return growth(this.samples.flatMap((s) => (s.programs[program] ? [{ at: s.at, value: s.programs[program].memoryBytes }] : [])), from, end, windowMs)
  }

  most(program: string): number | null {
    return metric(Math.max(...this.samples.flatMap((s) => s.programs[program]?.memoryBytes ?? [])))
  }

  /** The processors that a program used on average, 1 for a whole one. */
  processors(program: string): number | null {
    const [first, last] = [this.samples.find((s) => s.programs[program]), this.samples.findLast((s) => s.programs[program])]
    if (!first || !last || last.at <= first.at) return null
    return (last.programs[program]!.processorSeconds - first.programs[program]!.processorSeconds) / ((last.at - first.at) / 1000)
  }

  /** The most memory that all connections had together, in bytes. */
  mostConnectionsMemory(from: number, to: number): number | null {
    return metric(Math.max(...this.samples.filter((s) => s.at >= from && s.at <= to).flatMap((s) => s.connectionsMemory ?? [])))
  }

  connections(from: number, to: number): number | null {
    return metric(Math.max(...this.samples.filter((s) => s.at >= from && s.at <= to).flatMap((s) => s.connections ?? [])))
  }
}

export interface Query {
  name: string
  count: number
  seconds: number
  meanMs: number
}
/** The queries that took the most time of all, from a program's own numbers (`db_query_duration_seconds`). */
export function slowQueries(metrics: string, most = 15): Query[] {
  const read = (part: 'sum' | 'count') => new Map([...metrics.matchAll(new RegExp(`^db_query_duration_seconds_${part}\\{[^}]*?name="([^"]+)"[^}]*\\} ([\\d.e+-]+)$`, 'gm'))].map(([, name, value]) => [name!, Number(value)] as const))
  const counts = read('count')
  return [...read('sum')].map(([name, seconds]) => ({ name, seconds, count: counts.get(name) ?? 0, meanMs: (seconds * 1000) / Math.max(1, counts.get(name) ?? 0) })).sort((a, b) => b.seconds - a.seconds).slice(0, most)
}
