/**
 * S1 (WLK-4, #2286): forty people work in a product with 1,000 features, as customers' teams do at ten in the morning: they open every
 * page of Specs, search, comment, write in one document, change the tree and ask the agent. Beside them another organisation
 * works in a small product, and somebody without the right tries every address. Three long runs write new pages in three projects at the same time. Then the API, the worker and the database are
 * taken away. A page has to be there within a second for 95 of 100, and nothing that was written may be lost or stand there twice.
 *
 * It starts all of it by itself (infra/load/specs): a database on this machine, two programs, a played agent. No model is asked.
 * `--scale` is the share of the product, 1 for the whole one; the people are always forty.
 */
import type { Row } from '../specs/measure.ts'
import { sizeAt } from '../specs/product.ts'
import { walk } from '../specs/walk.ts'
import { pinnedTo, walkWorld } from '../specs/world.ts'
import type { Scenario } from './types.ts'

const PEOPLE = 40
const NEIGHBOURS = 3
/**
 * Somebody reads for 10 to 30 seconds before they do the next thing: a page of a specification is read and thought about. Forty people
 * then do two things a second. `WALK_HURRY=1` is a crowd that clicks through the pages, 3 to 13 seconds each: it shows how much is left.
 */
const READ_MS = process.env.WALK_HURRY === '1' ? ([3_000, 13_000] as const) : ([10_000, 30_000] as const)

const line = (row: Row): string => `${row.name}: p50 ${row.p50} ms, p95 ${row.p95} ms, p99 ${row.p99} ms of ${row.count}${row.isOver ? ', OVER the budget' : ''}`

/** Without the moment in which all open the same page: that has a limit of its own. */
export const overFirst = <T extends { isOver: boolean }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => Number(b.isOver) - Number(a.isOver))
const slowest = (rows: readonly Row[]): number | null => rows.find((row) => !row.name.startsWith('all at once: '))?.p95 ?? null

export const S1: Scenario = {
  id: 'S1',
  title: 'Specs: forty people in a very large product, with three kills',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 180, staging: 3_600 },
  plan: (scale) => ({ ...sizeAt(scale), people: PEOPLE, neighbours: NEIGHBOURS }),
  run: async ({ scale, durationMs, log }) => {
    const world = await walkWorld({ scale, people: PEOPLE, neighbours: NEIGHBOURS, readMs: READ_MS, workMs: durationMs, log })
    try {
      const isLong = durationMs >= 1_800_000
      const done = await walk(world, { workMs: durationMs, awayMs: isLong ? 30_000 : 5_000, afterKillMs: isLong ? 60_000 : 10_000, log })
      const kept = done.memory.api
      const allPages = [...world.book.pages].filter(([name]) => !name.includes(': ')).flatMap(([, times]) => times).sort((a, b) => a - b)
      const at = (p: number) => (allPages.length === 0 ? null : Math.round(allPages[Math.min(allPages.length - 1, Math.ceil(allPages.length * p) - 1)]!))
      return {
        load: S1.plan(scale),
        limits: { secondsBetweenActs: (READ_MS[0] + READ_MS[1]) / 2_000, databaseConnectionsPerProgram: Number(process.env.DATABASE_POOL_MAX ?? 20), processorsPerProgram: pinnedTo(0).length > 0 ? 1 : null, budgetPageMs: 1_000 },
        environment: { programs: 'platform-api as api and as worker', database: ((await world.sql<Array<{ version: string }>>`select version()`)[0]?.version ?? '').split(' on ')[0] },
        metrics: {
          'specs.pages_over': done.pages.filter((one) => one.isOver).length,
          'specs.routes_over': done.routes.filter((one) => one.isOver).length,
          'specs.page.p50_ms': at(0.5), 'specs.page.p95_ms': at(0.95), 'specs.page.p99_ms': at(0.99),
          'specs.slowest_page.p95_ms': slowest(done.pages), 'specs.slowest_route.p95_ms': slowest(done.routes),
          'specs.requests': done.requests, 'specs.error_ratio': done.requests === 0 ? null : done.failed / done.requests, 'specs.failed_while_away': done.failedWhileAway,
          'specs.memory_growth': kept.firstMib && kept.lastMib ? (kept.lastMib - kept.firstMib) / kept.firstMib : null, 'specs.api_kept_mib': kept.lastMib,
          'specs.api_memory_mib': kept.mostMib, 'specs.api_memory_growth': kept.growth, 'specs.worker_memory_mib': done.memory.worker.mostMib, 'specs.worker_memory_growth': done.memory.worker.growth,
          'specs.api_processors': done.processors.api, 'specs.worker_processors': done.processors.worker,
          'specs.connections': done.connections.most, 'specs.connections_memory_mib': done.connections.mostMib, 'specs.connections_growth': done.connections.first === null || done.connections.last === null ? null : done.connections.last - done.connections.first,
          'specs.lost': done.checked.lost.length, 'specs.doubled': done.checked.doubled.length, 'specs.tree_problems': done.checked.tree.length,
          'specs.leaks': done.leaks.length, 'specs.logged': done.logged.length, 'specs.answers': done.answers.count, 'specs.answer.p95_ms': done.answers.count === 0 ? null : done.answers.p95, 'specs.answers_missing': done.answers.missing.length,
          'specs.neighbour.p95_ms': done.neighboursBeside, 'specs.neighbour_alone.p95_ms': done.neighboursAlone, 'specs.export_ms': done.together.exportMs, 'specs.together_ms': done.together.openedMs,
          'specs.runs': done.runs.ended.filter((one) => one.state === 'done').length, 'specs.run_pages': done.runs.taken, 'specs.run_pages_wrong': done.runs.missing.length + done.runs.doubled.length + done.runs.misplaced.length,
          'specs.run_problems': done.runs.problems.length, 'specs.run_branches': Math.max(0, ...done.runs.ended.map((one) => one.most)), 'specs.take_over_ms': done.runs.taken === 0 ? null : Math.round(done.runs.tookOverMs / done.runs.taken),
          'specs.comments': done.written.comment, 'specs.items': done.written.item, 'specs.questions': done.written.question, 'specs.typed': done.written.typed,
        },
        notes: [
          // what is over its budget first: the moment in which all open one page has a budget of its own, and would push the others out
          ...overFirst(done.pages).slice(0, 25).map((one) => `page ${line(one)}`),
          ...overFirst(done.routes).slice(0, 25).map((one) => `route ${line(one)}`),
          // what the walk asked for most often: where a page less, or an answer that is cheaper, helps most
          ...[...done.routes].sort((a, b) => b.count - a.count).slice(0, 25).map((one) => `often ${line(one)}`),
          ...done.queries.map((one) => `query ${one.name}: ${one.seconds.toFixed(1)} s in all, ${one.count} times, ${one.meanMs.toFixed(0)} ms each`),
          ...done.failures.map((one) => `failed ${one}`), ...done.leaks.map((one) => `a stranger got ${one}`), ...done.logged.slice(0, 10).map((one) => `in a log: ${one}`), ...done.answers.missing.map((one) => `no answer: ${one}`),
          ...done.checked.lost.map((one) => `lost: ${one}`), ...done.checked.gone.map((one) => `gone: ${one}`), ...done.checked.doubled.map((one) => `twice: ${one}`), ...done.checked.tree.map((one) => `tree: ${one}`),
          ...done.runs.ended.map((one) => `run in ${one.name}: ${one.state} after ${one.seconds} s with ${one.pages} pages, ${one.most} branches at once`),
          ...done.runs.problems.map((one) => `run: ${one}`), ...done.runs.missing.map((one) => `page of a run missing: ${one}`), ...done.runs.doubled.map((one) => `page of a run twice: ${one}`), ...done.runs.misplaced.map((one) => `page of a run at a wrong place: ${one}`),
          ...done.strange.map((one) => `looking around: ${one}`),
          `a stranger tried ${done.strangerTried} routes; ${done.together.opened} opened one page at the same moment, the last one had it after ${done.together.openedMs} ms; ${done.together.moved} changed one tree in ${done.together.movedMs} ms`,
          ...done.minutes.map((one) => `minute ${one.minute}: ${one.count} pages, p50 ${one.p50} ms, p95 ${one.p95} ms, the API has ${one.apiMib ?? '?'} MiB`),
          ...done.memory.api.moreOf.map((one) => `the API keeps more ${one.kind}: ${one.first}, then ${one.last}`),
        ],
      }
    } finally {
      await world.close()
    }
  },
}
