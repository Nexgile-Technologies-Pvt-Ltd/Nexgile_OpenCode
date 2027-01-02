/**
 * The walk with many at once (LST-4): the load without trouble, then each trouble under the load, alone and together, and after each one the comparison
 * of both sides. At the end the load in steps, until the first part gives way.
 */
import { cpus } from 'node:os'
import { slowQueries, timesOf, type Query, type Times } from '../specs/measure.ts'
import type { Usage } from '../agents/measure.ts'
import { compare, type Comparison } from './compare.ts'
import { Load, type Part } from './load.ts'
import type { Rang } from './alarms.ts'
import { fullTables, tableReads, type FullTable } from './plans.ts'
import { happen, ORDER, TROUBLES, type TroubleId } from './troubles.ts'
import { coworkWorld, type CoworkWorld, type Size } from './world.ts'

export interface Quiet {
  minutes: number
  requests: number
  /** Answers with 5xx, and requests without an answer. */
  failed: number
  failures: Array<{ what: string; count: number; example: string }>
  routes: Array<Times & { name: string }>
  /** Of the organisations that make little load, while one makes nine tenths of it. */
  neighbours: Times
  large: Times
  /** Milliseconds from the message at an address to its run in the workspace. */
  toTheRun: Times
  /** What each program used, and beside them the database and the whole machine, with what makes the load. */
  programs: Record<string, { processors: number; memoryMb: number | null }>
  /** Transactions of one program that waited for a connection to the database at the same time, at most. */
  waited: number
  /** Threads from outside that were at work at the end of it. */
  threadsAtWork: number
  streams: number
  /** Messages a second that were taken. */
  messagesPerSecond: number
  comparison: Comparison
}
export interface After { ids: TroubleId[]; what: string; comparison: Comparison; hung: number; failed: number; wordless: string[]; alarms: Rang[] }
export interface Step {
  part: Part | 'all'
  factor: number
  requestsPerSecond: number
  p95: number
  failedShare: number
  /** From a message at an address to its run, from the start of a thread until it works, from a pull request until somebody reads it. */
  toTheRunP95: number
  toWorkP95: number
  toReviewP95: number
  processors: Record<string, number>
  waited: number
  gaveWay: string | null
  /** Until both sides said the same again after the load came down; null: not in time. */
  afterMs?: number | null
}
/** One part, and by what it is raised, one after the other. */
export interface Steps { part: Part | 'all'; factors: readonly number[] }
export interface CoworkRun {
  size: Size
  quiet: Quiet
  troubles: After[]
  steps: Step[]
  /** By the sentence that whoever asked for more got. */
  limits: Array<{ sentence: string; count: number }>
  leaks: string[]
  answersRead: number
  hung: number
  /** Which requests hung. */
  hungAt: Array<{ what: string; count: number }>
  wordless: string[]
  givenUp: string[]
  queries: Query[]
  fullTables: FullTable[]
  alarms: Rang[]
  brokenAlarms: string[]
}

export interface WalkOptions {
  size: Size
  quietMs: number
  /** Which troubles; `ORDER` for all. */
  troubles?: ReadonlyArray<readonly TroubleId[]>
  /** The load is made larger in these steps, until something gives way. None: no steps. */
  steps?: readonly Steps[]
  stepMs?: number
  log?: (line: string) => void
  /** Between the load and the end, for a look by hand. */
  inspect?: (world: CoworkWorld, load: Load) => Promise<void>
}

const usageOfAll = (world: CoworkWorld): Record<string, Usage | null> => ({ 'api-1': world.api[0]!.usage(), 'api-2': world.api[1]!.usage(), worker: world.worker.usage() })

/** Seconds of a processor that each part used so far; `machine` is everything that runs here. */
const usedSoFar = async (world: CoworkWorld): Promise<Record<string, number>> => ({
  ...Object.fromEntries(Object.entries(usageOfAll(world)).map(([name, usage]) => [name, usage?.processorSeconds ?? 0])), database: await world.database.processorSeconds(),
  machine: cpus().reduce((sum, { times: { idle: _, ...busy } }) => sum + Object.values(busy).reduce((all, ms) => all + ms, 0), 0) / 1_000,
})
/** Processors that each part used between two looks. */
const processors = (from: Record<string, number>, to: Record<string, number>, ms: number): Record<string, number> =>
  Object.fromEntries(Object.keys(to).map(name => [name, Math.round(((to[name] ?? 0) - (from[name] ?? 0)) / (ms / 100_000)) / 100]))
/** What gave way in this step, in words; null: nothing. */
export function wentWrong(step: Omit<Step, 'gaveWay'>, mistake = 'a request'): string | null {
  const late = (what: string, ms: number) => `${what} after ${Math.round(ms / 1000)} s`
  if (step.failedShare > 0.001) return `${(step.failedShare * 100).toFixed(2)} % of the requests failed, such as ${mistake}`
  if (step.p95 > 2_000) return `95 of 100 answers took up to ${step.p95} ms`
  if (step.toTheRunP95 > 30_000) return late('a message came to its run', step.toTheRunP95)
  if (step.toWorkP95 > 30_000) return late('a thread began to work', step.toWorkP95)
  return step.toReviewP95 > 60_000 ? late('a review began', step.toReviewP95) : null
}
const waitedFor = async (world: CoworkWorld, since: number): Promise<number> => (await world.alarms.number(`max(max_over_time(db_pool_waiting[${Math.max(10, Math.ceil((Date.now() - since) / 1000))}s]))`)) ?? 0

/** From the message to its run, of those that came after `since`. */
async function toTheRun(world: CoworkWorld, since: number): Promise<Times> {
  const rows = await world.sql<Array<{ ms: number }>>`
    select (extract(epoch from taken_at - received_at) * 1000)::float as ms from cowork_task_messages where taken_at is not null and received_at > ${new Date(since)} order by received_at desc limit 50000`
  return timesOf(rows.map(({ ms }) => ms))
}

/** From when a thread was asked for until it worked, and from when a pull request was heard of until its review began. What still waits counts with the time so far. */
async function toBegin(world: CoworkWorld, table: 'cowork_threads' | 'pull_request_reviews', since: number): Promise<Times> {
  const rows = await world.sql<Array<{ ms: number }>>`
    select (extract(epoch from coalesce(started_at, clock_timestamp()) - created_at) * 1000)::float as ms from ${world.sql(table)} where created_at > ${new Date(since)} order by created_at desc limit 50000`
  return timesOf(rows.map(({ ms }) => ms))
}

const all = (routes: ReadonlyMap<string, readonly number[]>, of: (name: string) => boolean): number[] =>
  [...routes].filter(([name]) => of(name) && !name.endsWith('wait for a change')).flatMap(([, values]) => values as number[])
const examples = (tally: { counts: Map<string, number>; examples: Map<string, string[]> }): Quiet['failures'] =>
  [...tally.counts].map(([what, count]) => ({ what, count, example: tally.examples.get(what)?.[0] ?? '' })).sort((a, b) => b.count - a.count)

export async function walk({ size, quietMs, troubles = ORDER, steps = [], stepMs = 60_000, log = () => {}, inspect }: WalkOptions): Promise<CoworkRun> {
  // Bun lets so many requests go at once, and the others wait: the streams and the calls that wait are there all the time
  const needed = Math.min(65_336, 2 * (size.people + size.waitingCalls) + 100)
  if (Number(process.env.BUN_CONFIG_MAX_HTTP_REQUESTS ?? 256) < needed) throw new Error(`Set BUN_CONFIG_MAX_HTTP_REQUESTS to ${needed} for this size.`)
  const world = await coworkWorld({ size, log })
  try {
    const began = Date.now()
    const { platform } = world
    const load = new Load(world, log).start()

    // ── without trouble ─────────────────────────────────────────────────────
    // all of them come in the first minute, which is no hour like the others
    await Bun.sleep(Math.min(60_000, quietMs / 2))
    platform.book.startAgain()
    const reads = await tableReads(world.sql)
    const [before, beatsBefore] = [await usedSoFar(world), (await world.held()).beats]
    const [from, taken] = [Date.now(), load.messages.size]
    await Bun.sleep(quietMs)
    const passed = Date.now() - from
    const [memory, after] = [usageOfAll(world), await usedSoFar(world)]
    const { book } = platform
    // a heartbeat that fails without trouble is a mistake as well
    const beats = Object.entries((await world.held()).beats).map(([status, count]) => [status, count - (beatsBefore[status] ?? 0)] as const).filter(([status, count]) => count > 0 && (Number(status) === 0 || Number(status) >= 500))
    const quiet: Quiet = {
      minutes: Math.round(passed / 6_000) / 10, requests: book.requests, failed: book.failed() + beats.reduce((sum, [, n]) => sum + n, 0), failures: [...examples(book.failures), ...beats.map(([status, count]) => ({ what: `a heartbeat of a workspace: ${status}`, count, example: '' }))],
      routes: [...book.routes].filter(([name]) => !name.startsWith('neighbour: ')).map(([name, values]) => ({ name, ...timesOf(values) })).sort((a, b) => b.p95 - a.p95),
      large: timesOf(all(book.routes, name => !name.startsWith('neighbour: '))), neighbours: timesOf(all(book.routes, name => name.startsWith('neighbour: '))),
      toTheRun: await toTheRun(world, from), streams: load.streams, messagesPerSecond: Math.round((load.messages.size - taken) / (passed / 10_000)) / 10,
      programs: Object.fromEntries(Object.entries(processors(before, after, passed)).map(([name, used]) => [name, { processors: used, memoryMb: memory[name] ? Math.round(memory[name].memoryBytes / 2 ** 20) : null }])),
      waited: await waitedFor(world, from), threadsAtWork: (await world.sql<Array<{ n: number }>>`select count(*)::int as n from cowork_threads where state in ('starting', 'working')`)[0]!.n,
      comparison: await compare(world, load, log),
    }
    log(`without trouble: ${quiet.requests} requests, ${quiet.failed} failed, 95 of 100 within ${quiet.large.p95} ms, to the run ${quiet.toTheRun.p95} ms, ${quiet.streams} streams, ${quiet.threadsAtWork} threads at work, ${quiet.waited} waited for a connection, processors ${JSON.stringify(processors(before, after, passed))}; both sides say the same after ${quiet.comparison.afterMs} ms${quiet.failures.map(({ what, count, example }) => `\n  failed: ${what}, ${count} times, such as ${example}`).join('')}`)
    const tables = await fullTables(world.sql, reads, await world.database.log(new Date(from)))
    const queries = [...new Map((await Promise.all([...world.api, world.worker].map(program => program.metrics()))).flatMap(text => (text ? slowQueries(text) : [])).map(one => [one.name, one])).values()].sort((a, b) => b.seconds - a.seconds).slice(0, 15)

    // ── with each trouble ───────────────────────────────────────────────────
    const afters: After[] = []
    for (const ids of troubles) {
      const start = Date.now()
      const [hung, failed] = [sum(platform.hung.counts), sum(book.whileAway.counts)]
      const hungBefore = new Map(platform.hung.counts)
      platform.wordless.counts.clear()
      platform.wordless.examples.clear()
      await book.during(() => happen(world, load, ids, log), 30_000)
      const comparison = await compare(world, load, log)
      const one: After = {
        ids: [...ids], what: ids.map(id => TROUBLES[id].what).join(', and '), comparison, hung: sum(platform.hung.counts) - hung, failed: sum(book.whileAway.counts) - failed,
        wordless: examples(platform.wordless).map(({ what, count, example }) => `${what} (${count} times): ${example}`), alarms: (await world.alarms.rang(start, Date.now())).filter(({ from }) => from >= start - 20_000),
      }
      afters.push(one)
      log(`${one.what}: ${comparison.afterMs === null ? `NOT right after ${Math.round((Date.now() - start) / 1000)} s` : `right after ${Math.round(comparison.afterMs / 1000)} s`}; ${one.failed} without an answer meanwhile, ${one.hung} hung${[...platform.hung.counts].filter(([as, count]) => count > (hungBefore.get(as) ?? 0)).map(([as, count]) => ` (${as}: ${count - (hungBefore.get(as) ?? 0)})`).join('')}${comparison.differences.map(({ kind, what, count, example }) => `\n  ${kind}: ${what}, ${count} times, such as ${example}`).join('')}`)
    }

    // ── more and more ───────────────────────────────────────────────────────
    const stepped: Step[] = []
    for (const { part, factors } of steps) {
      let gaveWay = false
      for (const factor of factors) {
        load.raise(part, factor)
        // Hundreds that begin at the same moment need half a minute until they work, and a step says how many of them go on at once, not how fast they begin
        await Bun.sleep(45_000)
        book.startAgain()
        const [used, at] = [await usedSoFar(world), Date.now()]
        await Bun.sleep(stepMs)
        const ms = Date.now() - at
        const own = timesOf(all(book.routes, () => true))
        const [run, work, review] = [await toTheRun(world, at), await toBegin(world, 'cowork_threads', at), await toBegin(world, 'pull_request_reviews', at)]
        const step: Step = {
          part, factor, requestsPerSecond: Math.round(book.requests / (ms / 1000)), p95: own.p95, failedShare: book.failed() / Math.max(1, book.requests), // none at all is as late as it can be
          toTheRunP95: run.count === 0 ? ms : run.p95, toWorkP95: work.p95, toReviewP95: review.p95,
          processors: processors(used, await usedSoFar(world), ms), waited: await waitedFor(world, at), gaveWay: null,
        }
        step.gaveWay = wentWrong(step, examples(book.failures)[0]?.what)
        gaveWay = step.gaveWay !== null
        stepped.push(step)
        log(`${part}, ${factor} times: ${step.requestsPerSecond} requests a second, 95 of 100 within ${step.p95} ms, a message to its run ${step.toTheRunP95} ms, a thread at work after ${step.toWorkP95} ms, a review after ${step.toReviewP95} ms, processors ${JSON.stringify(step.processors)}, ${step.waited} waited for a connection${step.gaveWay ? `; it gave way: ${step.gaveWay}` : ''}`)
        if (gaveWay) break
      }
      load.raise('all', 1)
      // the next part begins when this one is over, and too much loses nothing either
      const { afterMs, differences } = await compare(world, load, log)
      log(afterMs === null ? `too much of ${part} is NOT right again: ${differences.map(one => `${one.count} ${one.kind}: ${one.what} (${one.example})`).join('; ')}` : `both sides say the same ${Math.round(afterMs / 1000)} s after that`)
      if (gaveWay) stepped.at(-1)!.afterMs = afterMs
    }
    if (inspect) await inspect(world, load)
    await load.stop()
    return {
      size: world.size, quiet, troubles: afters, steps: stepped, limits: [...load.limits].map(([sentence, count]) => ({ sentence, count })).sort((a, b) => b.count - a.count), leaks: platform.leaks, answersRead: platform.read,
      hung: sum(platform.hung.counts), hungAt: examples(platform.hung).map(({ what, count }) => ({ what, count })), wordless: examples(platform.wordless).map(({ what, example }) => `${what}: ${example}`), givenUp: load.givenUp, queries, fullTables: tables,
      alarms: await world.alarms.rang(began, Date.now()), brokenAlarms: await world.alarms.broken(),
    }
  } finally {
    await world.close()
  }
}

const sum = (counts: ReadonlyMap<string, number>): number => [...counts.values()].reduce((total, n) => total + n, 0)
