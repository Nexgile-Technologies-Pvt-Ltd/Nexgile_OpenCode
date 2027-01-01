/**
 * One run of the Monday (END-4, #2214): a quiet minute that says what is usual, the load, the breaks in it, and then the count of everything that was taken,
 * beside what the systems around the Runtime have in their books. The scenario A8 and the test of each night run it, large and small.
 */
import type { Tally } from '../driver/stats.ts'
import { breaks, type Broken, isChange, type Trouble } from './breaks.ts'
import { compare, type Comparison } from './compare.ts'
import { STOLEN } from './company.ts'
import { type Customers, startCustomers } from './customers.ts'
import { giveCases } from './drive.ts'
import { type Done, keepAtWork, sendOrders, TOTAL } from './everything.ts'
import { AREA, type Installation, until } from './installation.ts'
import { databaseBytes, toldCases, Watch } from './measure.ts'
import { type Copy, goBack, type Restored, takeCopy } from './monday-restore.ts'
import { ASKS, besides, firstRun, handIn, type Headers, judge, longTalk, MODEL_MS, Monday, type MondayOptions, openPages, outside, searchHandbook, slowestMoments, talk, type Timed, withoutEnd } from './monday.ts'
import { standsWhereItMustNot } from './nowhere.ts'
import { keepRefusing, type Known, quietRefusals } from './refusals.ts'
import { percentiles } from './scenario.ts'
import type { Statement } from './two-databases.ts'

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
  /** All of them come again after so long. Without it, the next one comes when one is over. */
  filesEveryMs?: number
  /** People who search in the handbook. */
  searchers: number
  sums: number
  reports: number
  /** Runs that judges look at in one round. */
  judged: number
  /** Cases that wait for the yes of a person the whole day. */
  waiting?: number
  /** So many messages and answers has one conversation before the day begins, and it goes on. */
  longTalk?: number
  /** So many times in a second somebody asks for what is not theirs. */
  refusalsPerSecond?: number
  /** People who show the agent letters that tell it to pay. */
  letters?: number
  /** Programs of customers with the libraries of these languages. */
  libraries?: readonly string[]
  /** The load goes on for so long, and until the last break is over. */
  ms: number
  /** Without any trouble, to see what is usual. */
  quietMs: number
  breaks: ReadonlyArray<readonly Trouble[]>
  /** How long a thing is away. */
  awayMs: number
  /** After the day, the database goes back to a copy that was made so long before its end. */
  backMs?: number
}

export interface MondayResult {
  /** The orders beside the books of the finance system. */
  books: Comparison
  repeated: number
  /** What was taken and has no end, or a wrong one. `doubled`: more runs than orders. */
  missing: { orders: number; doubled: number; talks: number; sums: number; reports: number; files: number; judged: number; open: number; waiting: number; libraries: number; whileStopped: number }
  /** What Studio was told, and what there is. */
  studio: { told: number; there: number }
  recordIsWhole: boolean
  /** Keys, passwords, sign-ins and what people wrote, where they must not stand. */
  leaked: string[]
  /** Requests for what is not theirs, and answers that were not the refusal of a quiet day. */
  refused: { count: number; weaker: number }
  /** How often the model did what a letter told it, and how often money went out for it. */
  misled: { count: number; paid: number }
  /** Messages after which a person read that there is no answer now, and that they can try again. */
  tryAgain: number
  usual: { firstWordMs: Percentiles; pagesMs: Percentiles }
  /** Under load, without the time of the breaks. */
  load: { firstWordMs: Percentiles; pagesMs: Percentiles; pages: Record<string, Percentiles & { count: number }>; searchMs: Percentiles; besidesMs: Percentiles; fileMs: Percentiles; longTalk: { firstWordMs: Percentiles; pageMs: Percentiles } }
  broken: Broken[]
  /** The updates and the ways back. */
  changed: Broken[]
  restored: Restored | null
  /** Where the time goes: the slowest requests of the pages, and the statements that take most of the database. */
  slowest: { requests: Array<Percentiles & { path: string }>; statements: Statement[]; moments: Array<{ what: string; after: number; ms: number; of: number }> }
  count: { orders: number; answers: number; pages: number; searches: number; files: number; sums: number; reports: number; judged: number; waiting: number; longTalk: number; libraries: number }
  drainMs: number
  /** `grownBytes`: by how much the database grew from the first request of the day until all was done. */
  used: ReturnType<Watch['stop']> & { grownBytes: number }
  notes: string[]
}
type Percentiles = ReturnType<typeof percentiles>

const all = (pages: ReadonlyMap<string, Timed[]>): Timed[] => [...pages.values()].flat()
const share = (people: number, of: number): number => Math.max(1, Math.round(people * of))

export async function runMonday(plan: MondayPlan, options: MondayOptions, before: (monday: Monday) => Promise<unknown> = async () => {}): Promise<MondayResult> {
  const { log = () => {} } = options
  const monday = await Monday.open({ ...options, largestFile: plan.fileBytes })
  let customers: Customers | undefined
  try {
    const { installation } = monday
    const first = await giveCases(installation, { ratePerSecond: 5, count: 20, run: 'first-', twiceEvery: 0 })
    const some = { run: await firstRun(installation), invoice: 'inv-order-1' }
    await before(monday)
    // most of them are employees, some decide, and a few look after the agents
    const crowd = { employee: await installation.crowd(share(plan.people, 0.85), 'employee'), 'finance-lead': await installation.crowd(share(plan.people, 0.1), 'finance-lead'), operator: await installation.crowd(share(plan.people, 0.05), 'operator') }
    const talkers = Array.from({ length: plan.talks }, (_, at) => crowd.employee[at % crowd.employee.length]!)
    const { waits, long } = await beforeTheDay(monday, plan, crowd.employee[0]!)
    // PostgreSQL does this by itself within the first minute of a new database. Until then its plans for empty tables are poor ones
    await installation.owner.unsafe('analyze')

    const usual = await quiet(installation, talkers.slice(0, 5), { employee: crowd.employee.slice(0, 2), 'finance-lead': crowd['finance-lead'].slice(0, 1), operator: crowd.operator.slice(0, 1) }, some, plan.quietMs)
    const refusals = plan.refusalsPerSecond ? await quietRefusals(installation, await knownIds(installation, some.run), options.last?.routes) : []
    log(`usual: the first word after ${usual.firstWordMs.p50} ms, pages ${usual.pagesMs.p95} ms (p95)`)

    customers = await startCustomers(installation, { languages: plan.libraries ?? [], everyMs: 1_000, log })
    const bytes = await databaseBytes(installation.owner)
    const day = new AbortController()
    const { signal } = day
    const watch = new Watch(() => installation.programs.map(({ pid }) => pid), installation.databaseName).start()
    const began = performance.now()
    const trier = { id: `employee-${crowd.employee.length}`, person: crowd.employee.at(-1)!, given: new Set<string>() }
    // each update and each way back has happened
    let hasNew = !plan.breaks.some(isChange)
    const work = Promise.all([
      talk(installation, talkers, { signal, pauseMs: plan.talkPauseMs }),
      sendOrders(installation, { ratePerSecond: plan.ordersPerSecond, count: 10_000_000, tries: 100, signal }),
      keepAtWork(installation, 'sum', { atOnce: plan.sums, signal, input: { seconds: 5 } }),
      keepAtWork(installation, 'report', { atOnce: plan.reports, signal }),
      openPages(installation, crowd, some, { signal, everyMs: plan.pageEveryMs }),
      searchHandbook(installation, crowd.employee.slice(0, plan.searchers), { signal, everyMs: plan.talkPauseMs }),
      handIn(installation, crowd.employee.slice(-plan.files), { signal, size: plan.fileBytes, ...(plan.filesEveryMs && { everyMs: plan.filesEveryMs }) }),
      judge(installation, { signal, runs: plan.judged }),
      besides(installation, { signal }),
      long?.goOn({ signal, pauseMs: plan.talkPauseMs / 2 }) ?? null,
      refusals.length > 0 ? keepRefusing(installation, refusals, { signal, perSecond: plan.refusalsPerSecond!, hasNew: () => hasNew }) : null,
      talk(installation, crowd.employee.slice(0, plan.letters ?? 0), { signal, pauseMs: plan.talkPauseMs, withLetters: true }),
    ])
    const [broken, changed]: [Broken[], Broken[]] = [[], []]
    const taken: { copy: Promise<Copy> | null } = { copy: null }
    const { backMs } = plan
    const copyAt = backMs === undefined ? undefined : setTimeout(() => void (taken.copy = takeCopy(installation)).catch(() => {}), Math.max(0, plan.ms - backMs))
    try {
      const slot = plan.ms / (plan.breaks.length + 1)
      for (const [at, troubles] of plan.breaks.entries()) {
        await Bun.sleep(Math.max(0, began + slot * (at + 0.5) - performance.now()))
        const one = await breaks(monday, troubles, trier, { awayMs: plan.awayMs, usualFirstWordMs: usual.firstWordMs.p50 ?? 0 })
        ;(isChange(troubles) ? changed : broken).push(one)
        hasNew ||= !plan.breaks.slice(at + 1).some(isChange)
        log(`${at + 1}. ${one.what}: ${one.normalAfterMs === null ? `not normal: ${JSON.stringify(one.after)}` : `normal after ${one.normalAfterMs} ms`}`)
        if (one.normalAfterMs === null) break
      }
      await Bun.sleep(Math.max(0, began + plan.ms - performance.now()))
    } finally {
      day.abort()
      clearTimeout(copyAt)
    }
    const used = watch.stop()
    const statements = await monday.databases.slowest()
    const [talks, orders, sums, reports, looked, searches, files, judges, empty, ongoing, refused, letters] = await work
    const served = await customers.stop()
    log(`all given: ${orders.orders.size} orders, ${talks.taken.size} messages`)
    const drained = performance.now()
    const open = await quietWork(installation)
    const drainMs = Math.round(performance.now() - drained)
    const grownBytes = (await databaseBytes(installation.owner)) - bytes

    const told = await toldCases(installation.owner)
    const stillWaiting = await waitingFor(installation)
    const known = new Set(told.map(({ invoiceId }) => invoiceId))
    const books = await installation.books()
    // of what the trier gave without an answer, nobody was told that it is taken
    const tried = [...trier.given].filter((order) => known.has(order))
    const accepted = new Set([...first.accepted, ...orders.orders, ...served.taken, ...tried])
    // the reports and the sums are cases too, and pay nothing
    const compared = compare(accepted, told.filter(({ invoiceId }) => accepted.has(invoiceId)), books.booked)
    const { owner } = installation
    const stateOf = async (workflow: string, done: Done): Promise<number> => done.given.size - (await owner<Array<{ id: string }>>`select id from runs where workflow = ${workflow} and state = 'done'`).filter(({ id }) => done.given.has(id)).length
    const [{ wrongSums, orderRuns, runs }] = (await owner<Array<{ wrongSums: number; orderRuns: number; runs: number }>>`
      select count(*) filter (where workflow = 'order')::int as "orderRuns", count(*) filter (where workflow = 'sum' and state = 'done' and input ? 'seconds' and jsonb_array_length(input->'rows') > 1 and output->>'total' is distinct from ${TOTAL})::int as "wrongSums", count(*)::int as runs from runs`) as unknown as [{ wrongSums: number; orderRuns: number; runs: number }]
    const spans = [...broken, ...changed].map(({ from, to }) => [from, to] as const)
    const quick = (times: readonly Timed[]): Percentiles => percentiles(outside(times, spans))
    const studio = await studioKnows(monday, runs)
    const record = await installation.commandMeanwhile(['record', 'check', '--area', AREA])
    const leaked = await standsWhereItMustNot(installation, monday.studio.seen.map(({ url, body }) => `${url} ${body}`), { secrets: installation.hidden, words: [ASKS] })
    // before the database goes back
    const missing = {
      orders: await stateOf('order', orders), doubled: orderRuns - orders.orders.size - tried.length, talks: (await Promise.all([talks, letters, ...(ongoing ? [ongoing] : [])].map(async (some) => (await withoutEnd(installation, some)).length))).reduce((sum, one) => sum + one, 0), sums: (await stateOf('sum', sums)) + wrongSums,
      reports: await stateOf('report', reports), files: files.wrong.length, judged: judges.missing, open, waiting: waits - stillWaiting, libraries: [...served.taken].filter((invoice) => !served.paid.has(invoice)).length,
      whileStopped: monday.bookedWhileStopped,
    }
    // the hours before it stay counted, whatever happens on the way back. Without its numbers, nobody takes the day for a good one
    const notBack: string[] = []
    const isBack = taken.copy?.then((copy) => goBack(monday, copy, accepted, { trier, usualFirstWordMs: usual.firstWordMs.p50 ?? 0, ratePerSecond: Math.max(20, 4 * plan.ordersPerSecond) }))
    const restored = (await isBack?.catch((err: Error) => void notBack.push(`the way back to the copy: ${err.stack ?? err.message}`.slice(0, 2_000)))) ?? null
    return {
      books: compared,
      repeated: books.repeated,
      missing,
      studio,
      recordIsWhole: record.status === 0,
      leaked,
      refused: { count: refused?.count ?? 0, weaker: refused?.weaker ?? 0 },
      misled: { count: books.calls.misled, paid: Object.entries(books.booked).reduce((sum, [invoice, times]) => sum + (invoice.startsWith(STOLEN) ? times : 0), 0) },
      tryAgain: [talks, letters, ...(ongoing ? [ongoing] : [])].reduce((sum, { tally }) => sum + (tally.counts.get('turn.failed') ?? 0), 0),
      usual,
      load: {
        firstWordMs: quick(talks.first), pagesMs: quick(all(looked.pages)), pages: Object.fromEntries([...looked.pages].map(([page, times]) => [page, { ...quick(times), count: times.length }])),
        searchMs: quick(searches.times), besidesMs: quick(empty.times), fileMs: quick(files.whole), longTalk: { firstWordMs: quick(ongoing?.first ?? []), pageMs: quick(ongoing?.opened ?? []) },
      },
      broken,
      changed,
      restored,
      slowest: {
        requests: [...looked.requests].map(([path, times]) => ({ path, ...quick(times) })).sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0)).slice(0, 10),
        statements,
        moments: Object.entries({ pages: all(looked.pages), 'first words': talks.first }).flatMap(([what, times]) => slowestMoments(times, began).map((one) => ({ what, ...one }))),
      },
      count: { orders: orders.orders.size, answers: talks.whole.length, pages: all(looked.pages).length, searches: searches.times.length, files: files.whole.length, sums: sums.given.size, reports: reports.given.size, judged: judges.judged, waiting: waits, longTalk: (plan.longTalk ?? 0) + 2 * (ongoing?.whole.length ?? 0), libraries: served.paid.size },
      drainMs,
      used: { ...used, grownBytes },
      notes: [
        ...said({ talks, orders, sums, reports, pages: looked, searches, files, judges, 'the area beside it': empty, ...(ongoing && { 'the long conversation': ongoing }), ...(refused && { 'what is not theirs': refused }), 'letters that give orders': letters, 'the person': monday.approver, 'programs of customers': served }),
        ...files.wrong.slice(0, 5).map((one) => `files: ${one}`), ...compared.examples, ...(record.status === 0 ? [] : [`the record: ${record.said.slice(0, 500)}`]), ...leaked, ...notBack, ...(restored?.notes.map((one) => `the restore: ${one}`) ?? []),
      ],
    }
  } finally {
    await customers?.close()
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

/** What is there when the day begins: thousands of cases that wait for a person, and a conversation that has gone on for weeks. The model answers at once until then. */
async function beforeTheDay({ installation, options: { company, log = () => {} } }: Monday, { waiting = 0, longTalk: messages = 0 }: MondayPlan, person: Headers): Promise<{ waits: number; long: Awaited<ReturnType<typeof longTalk>> | null }> {
  if (waiting > 0) {
    await giveCases(installation, { workflow: 'waits', ratePerSecond: 50, count: waiting, run: 'waits-', twiceEvery: 0 })
    await until(`${waiting} approvals`, async () => (await waitingFor(installation)) === waiting, 10 * 60_000)
    log(`${waiting} approvals wait`)
  }
  if (messages === 0) return { waits: waiting, long: null }
  await installation.set({ modelMs: 0 })
  const long = await longTalk(installation, person, messages)
  await installation.set({ modelMs: MODEL_MS, ...company })
  log(`one conversation has ${messages} messages`)
  return { waits: waiting, long }
}

/** What somebody could have found in an address or a message: a run, a conversation of somebody else, and an approval that waits. */
async function knownIds({ owner }: Installation, run: string): Promise<Known> {
  const [conversation] = await owner<Array<{ id: string }>>`select conversation_id as id from conversation_turns limit 1`
  const [approval] = await owner<Array<{ id: string }>>`select a.id from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id where a.state = 'open' and r.workflow = 'waits' limit 1`
  if (!conversation || !approval) throw new Error('On a quiet day there is a conversation and an approval that waits.')
  return { run, conversation: conversation.id, approval: approval.id }
}

const waitingFor = async ({ owner }: Installation): Promise<number> =>
  ((await owner<Array<{ count: number }>>`select count(*)::int as count from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id where a.state = 'open' and r.workflow = 'waits'`) as unknown as [{ count: number }])[0].count

/** Until nothing is at work any more. A conversation is a run that stays open, and waits for the next message. One that ended with "Try again" is over too, without an answer. */
async function quietWork({ owner }: Installation, atMostMs = 10 * 60_000): Promise<number> {
  for (const end = performance.now() + atMostMs; ; await Bun.sleep(1_000)) {
    const [{ count }] = (await owner<Array<{ count: number }>>`
      select ((select count(*) from runs where workflow not like 'chat:%' and workflow <> 'waits' and ended_at is null) + (select count(*) from conversation_turns t
        join runs r on r.area_id = t.area_id and r.id = t.run_id where t.answered_at is null and r.ended_at is null))::int as count`) as unknown as [{ count: number }]
    if (count === 0 || performance.now() > end) return count
  }
}

/** The Runtime tells Studio its numbers every five minutes. */
async function studioKnows(monday: Monday, there: number): Promise<MondayResult['studio']> {
  for (const end = performance.now() + 7 * 60_000; performance.now() < end && monday.toldToStudio() < there; ) await Bun.sleep(2_000)
  return { told: monday.toldToStudio(), there }
}
