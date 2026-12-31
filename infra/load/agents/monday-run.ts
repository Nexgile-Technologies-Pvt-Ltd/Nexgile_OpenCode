/**
 * One run of the Monday (END-4, #2214): a quiet minute that says what is usual, the load, the breaks in it, and then the count of everything that was taken,
 * beside what the systems around the Runtime have in their books. The scenario A8 and the test of each night run it, large and small.
 */
import type { Tally } from '../driver/stats.ts'
import { breaks, type Broken, type Trouble } from './breaks.ts'
import { compare, type Comparison } from './compare.ts'
import { giveCases } from './drive.ts'
import { type Done, keepAtWork, sendOrders, TOTAL } from './everything.ts'
import { AREA, type Installation } from './installation.ts'
import { toldCases, Watch } from './measure.ts'
import { besides, firstRun, handIn, judge, Monday, type MondayOptions, openPages, outside, searchHandbook, talk, type Timed, withoutEnd } from './monday.ts'
import { percentiles } from './scenario.ts'

export interface MondayPlan {
  /** People with the Console open. Each opens a page, reads it and opens the next one. */
  people: number
  pageEveryMs: number
  talks: number
  /** Between an answer and the next message. */
  talkPauseMs: number
  ordersPerSecond: number
  files: number
  fileBytes: number
  /** People who search in the handbook. */
  searchers: number
  sums: number
  reports: number
  /** Runs that judges look at in one round. */
  judged: number
  /** The load goes on for so long, and until the last break is over. */
  ms: number
  /** Without any trouble, to see what is usual. */
  quietMs: number
  breaks: ReadonlyArray<readonly Trouble[]>
  /** How long a thing is away. */
  awayMs: number
}

export interface MondayResult {
  /** The orders beside the books of the finance system. */
  books: Comparison
  repeated: number
  /** What was taken and has no end, or a wrong one. `doubled`: more runs than orders. */
  missing: { orders: number; doubled: number; talks: number; sums: number; reports: number; files: number; judged: number; open: number }
  /** What Studio was told, and what there is. */
  studio: { told: number; there: number }
  recordIsWhole: boolean
  usual: { firstWordMs: Percentiles; pagesMs: Percentiles }
  /** Under load, without the time of the breaks. */
  load: { firstWordMs: Percentiles; pagesMs: Percentiles; pages: Record<string, Percentiles & { count: number }>; searchMs: Percentiles; besidesMs: Percentiles; fileMs: Percentiles }
  broken: Broken[]
  count: { orders: number; answers: number; pages: number; searches: number; files: number; sums: number; reports: number; judged: number }
  drainMs: number
  used: ReturnType<Watch['stop']>
  notes: string[]
}
type Percentiles = ReturnType<typeof percentiles>

const all = (pages: ReadonlyMap<string, Timed[]>): Timed[] => [...pages.values()].flat()
const share = (people: number, of: number): number => Math.max(1, Math.round(people * of))

export async function runMonday(plan: MondayPlan, options: MondayOptions, before: (monday: Monday) => Promise<unknown> = async () => {}): Promise<MondayResult> {
  const { log = () => {} } = options
  const monday = await Monday.open(options)
  try {
    const { installation } = monday
    const first = await giveCases(installation, { ratePerSecond: 5, count: 20, run: 'first-', twiceEvery: 0 })
    const some = { run: await firstRun(installation), invoice: 'inv-order-1' }
    await before(monday)
    // most of them are employees, some decide, and a few look after the agents
    const crowd = { employee: await installation.crowd(share(plan.people, 0.85), 'employee'), 'finance-lead': await installation.crowd(share(plan.people, 0.1), 'finance-lead'), operator: await installation.crowd(share(plan.people, 0.05), 'operator') }
    const talkers = Array.from({ length: plan.talks }, (_, at) => crowd.employee[at % crowd.employee.length]!)
    // PostgreSQL does this by itself within the first minute of a new database. Until then its plans for empty tables are poor ones
    await installation.owner.unsafe('analyze')

    const usual = await quiet(installation, talkers.slice(0, 5), { employee: crowd.employee.slice(0, 2), 'finance-lead': crowd['finance-lead'].slice(0, 1), operator: crowd.operator.slice(0, 1) }, some, plan.quietMs)
    log(`usual: the first word after ${usual.firstWordMs.p50} ms, pages ${usual.pagesMs.p95} ms (p95)`)

    const day = new AbortController()
    const { signal } = day
    const watch = new Watch(() => installation.programs.map(({ pid }) => pid), installation.databaseName).start()
    const began = performance.now()
    const trier = { person: crowd.employee.at(-1)!, given: new Set<string>() }
    const work = Promise.all([
      talk(installation, talkers, { signal, pauseMs: plan.talkPauseMs }),
      sendOrders(installation, { ratePerSecond: plan.ordersPerSecond, count: 10_000_000, tries: 100, signal }),
      keepAtWork(installation, 'sum', { atOnce: plan.sums, signal, input: { seconds: 5 } }),
      keepAtWork(installation, 'report', { atOnce: plan.reports, signal }),
      openPages(installation, crowd, some, { signal, everyMs: plan.pageEveryMs }),
      searchHandbook(installation, crowd.employee.slice(0, plan.searchers), { signal, everyMs: plan.talkPauseMs }),
      handIn(installation, crowd.employee.slice(-plan.files), { signal, size: plan.fileBytes }),
      judge(installation, { signal, runs: plan.judged }),
      besides(installation, { signal }),
    ])
    const broken: Broken[] = []
    try {
      const slot = plan.ms / (plan.breaks.length + 1)
      for (const [at, troubles] of plan.breaks.entries()) {
        await Bun.sleep(Math.max(0, began + slot * (at + 0.5) - performance.now()))
        const one = await breaks(monday, troubles, trier, { awayMs: plan.awayMs, usualFirstWordMs: usual.firstWordMs.p50 ?? 0 })
        broken.push(one)
        log(`${at + 1}. ${one.what}: ${one.normalAfterMs === null ? `not normal: ${JSON.stringify(one.after)}` : `normal after ${one.normalAfterMs} ms`}`)
        if (one.normalAfterMs === null) break
      }
      await Bun.sleep(Math.max(0, began + plan.ms - performance.now()))
    } finally {
      day.abort()
    }
    const used = watch.stop()
    const [talks, orders, sums, reports, looked, searches, files, judges, empty] = await work
    log(`all given: ${orders.orders.size} orders, ${talks.taken.size} messages`)
    const drained = performance.now()
    const open = await quietWork(installation)
    const drainMs = Math.round(performance.now() - drained)

    const told = await toldCases(installation.owner)
    const known = new Set(told.map(({ invoiceId }) => invoiceId))
    const books = await installation.books()
    // of what the trier gave without an answer, nobody was told that it is taken
    const accepted = new Set([...first.accepted, ...orders.orders, ...[...trier.given].filter((order) => known.has(order))])
    // the reports and the sums are cases too, and pay nothing
    const compared = compare(accepted, told.filter(({ invoiceId }) => accepted.has(invoiceId)), books.booked)
    const { owner } = installation
    const stateOf = async (workflow: string, done: Done): Promise<number> => done.given.size - (await owner<Array<{ id: string }>>`select id from runs where workflow = ${workflow} and state = 'done'`).filter(({ id }) => done.given.has(id)).length
    const [{ wrongSums, orderRuns, runs }] = (await owner<Array<{ wrongSums: number; orderRuns: number; runs: number }>>`
      select count(*) filter (where workflow = 'order')::int as "orderRuns", count(*) filter (where workflow = 'sum' and state = 'done' and input ? 'seconds' and jsonb_array_length(input->'rows') > 1 and output->>'total' is distinct from ${TOTAL})::int as "wrongSums", count(*)::int as runs from runs`) as unknown as [{ wrongSums: number; orderRuns: number; runs: number }]
    const spans = broken.map(({ from, to }) => [from, to] as const)
    const quick = (times: readonly Timed[]): Percentiles => percentiles(outside(times, spans))
    const studio = await studioKnows(monday, runs)
    const record = await installation.commandMeanwhile(['record', 'check', '--area', AREA])
    return {
      books: compared,
      repeated: books.repeated,
      missing: {
        orders: await stateOf('order', orders), doubled: orderRuns - accepted.size + first.accepted.size, talks: (await withoutEnd(installation, talks)).length, sums: (await stateOf('sum', sums)) + wrongSums,
        reports: await stateOf('report', reports), files: files.wrong.length, judged: judges.missing, open,
      },
      studio,
      recordIsWhole: record.status === 0,
      usual,
      load: {
        firstWordMs: quick(talks.first), pagesMs: quick(all(looked.pages)), pages: Object.fromEntries([...looked.pages].map(([page, times]) => [page, { ...quick(times), count: times.length }])),
        searchMs: quick(searches.times), besidesMs: quick(empty.times), fileMs: quick(files.whole),
      },
      broken,
      count: { orders: orders.orders.size, answers: talks.whole.length, pages: all(looked.pages).length, searches: searches.times.length, files: files.whole.length, sums: sums.given.size, reports: reports.given.size, judged: judges.judged },
      drainMs,
      used,
      notes: [
        ...said({ talks, orders, sums, reports, pages: looked, searches, files, judges, 'the area beside it': empty, 'the person': monday.approver }),
        ...files.wrong.slice(0, 5).map((one) => `files: ${one}`), ...compared.examples, ...(record.status === 0 ? [] : [`the record: ${record.said.slice(0, 500)}`]),
      ],
    }
  } finally {
    await monday.close()
  }
}

const said = (parts: Record<string, { tally: Tally }>): string[] => Object.entries(parts).flatMap(([what, { tally }]) => tally.notes().map((note) => `${what}: ${note}`))

/** What people wait for on a quiet day. */
async function quiet(installation: Installation, talkers: Parameters<typeof talk>[1], crowd: Parameters<typeof openPages>[1], some: Parameters<typeof openPages>[2], ms: number): Promise<MondayResult['usual']> {
  const signal = AbortSignal.timeout(ms)
  const [talks, looked] = await Promise.all([talk(installation, talkers, { signal, pauseMs: 2_000 }), openPages(installation, crowd, some, { signal, everyMs: 500 })])
  return { firstWordMs: percentiles(talks.first.map((one) => one.ms)), pagesMs: percentiles(all(looked.pages).map((one) => one.ms)) }
}

/** Until nothing is at work any more. A conversation is a run that stays open, and waits for the next message. */
async function quietWork({ owner }: Installation, atMostMs = 10 * 60_000): Promise<number> {
  for (const end = performance.now() + atMostMs; ; await Bun.sleep(1_000)) {
    const [{ count }] = (await owner<Array<{ count: number }>>`
      select ((select count(*) from runs where workflow not like 'chat:%' and ended_at is null) + (select count(*) from conversation_turns where answered_at is null))::int as count`) as unknown as [{ count: number }]
    if (count === 0 || performance.now() > end) return count
  }
}

/** The Runtime tells Studio its numbers every five minutes. */
async function studioKnows(monday: Monday, there: number): Promise<MondayResult['studio']> {
  for (const end = performance.now() + 7 * 60_000; performance.now() < end && monday.toldToStudio() < there; ) await Bun.sleep(2_000)
  return { told: monday.toldToStudio(), there }
}
