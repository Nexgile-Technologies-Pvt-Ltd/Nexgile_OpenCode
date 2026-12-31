/**
 * One walk of forty people through a very large product (WLK-4):
 *
 * 1. Everybody looks around once, so that a role leaves out what is not for it, and the other organisation is measured alone.
 * 2. All of them work for the time that was asked for. In it, all open the same page at one moment, all who may change the same
 *    tree at one moment, and one of them exports everything. Three long runs write pages beside them (runs.ts), and somebody moves the
 *    feature above the pages of one of them.
 * 3. Then parts are killed while they go on: the one that answers, the one that does the jobs, and the database is away.
 * 4. The runs come to their end, and a person takes their pages over.
 * 5. Nobody does anything any more. Everything that was written has to be there, once.
 */
import type { Written } from './people.ts'
import { addressOf, strangerTries, type Walker } from './people.ts'
import { checkWritten, tellsTooMuch, type Checked } from './check-written.ts'
import { moreOf, rowsOf, slowQueries, timesOf, type Query, type Row } from './measure.ts'
import { checkRuns, pagesOf, RunWatcher, type RunEnded } from './runs.ts'
import type { World } from './world.ts'

export interface WalkInput {
  /** How long they work before the kills. */
  workMs: number
  /** How long the database is away. */
  awayMs: number
  /** How long they work on after each kill. */
  afterKillMs: number
  log: (line: string) => void
}

export interface Walked {
  pages: Row[]
  routes: Row[]
  /** What the neighbours' pages took alone, and beside the forty. */
  neighboursAlone: number | null
  neighboursBeside: number | null
  requests: number
  failed: number
  failures: string[]
  failedWhileAway: number
  leaks: string[]
  /** Lines in the logs of the two programs with a secret, or with something that a person or a page says. */
  logged: string[]
  strangerTried: number
  answers: { count: number; p50: number; p95: number; missing: string[] }
  /** The pages, minute by minute. */
  minutes: Array<ReturnType<World['book']['minutes']>[number] & { apiMib: number | null }>
  together: { opened: number; openedMs: number; moved: number; movedMs: number; exportMs: number | null }
  written: Record<Written['kind'], number> & { typed: number }
  checked: Checked
  /** The long runs, how many of their pages were taken over, and what was not as it has to be. */
  runs: { ended: RunEnded[]; written: number; taken: number; tookOverMs: number; problems: string[]; missing: string[]; doubled: string[]; misplaced: string[] }
  memory: { api: { firstMib: number | null; lastMib: number | null; growth: number | null; mostMib: number | null; moreOf: Array<{ kind: string; first: number; last: number }> }; worker: { growth: number | null; mostMib: number | null } }
  processors: { api: number | null; worker: number | null }
  connections: { first: number | null; last: number | null; most: number | null; mostMib: number | null }
  queries: Query[]
  strange: string[]
}

export const PAGE_BUDGET_MS = 1_000
/** Forty people open one page at the same moment, as after a message with its address: until the last one has it. */
export const TOGETHER_BUDGET_MS = 5_000
const budgetOf = (name: string) => (name.startsWith('all at once: ') ? TOGETHER_BUDGET_MS : PAGE_BUDGET_MS)
const MIB = 2 ** 20
/** What the runs may need after everything else is over: an answer whose worker was killed is only given up when its lease ends. */
const RUNS_REST_MS = 300_000
/** What the copy of a page may need whose server was killed before it wrote it. */
const COPIES_MS = 150_000
/** A walk of this length waits for everything as the product does. */
const LONG_MS = 600_000
const mib = (bytes: number | null | undefined) => (bytes === null || bytes === undefined || !Number.isFinite(bytes) ? null : Math.round(bytes / MIB))

const p95Of = (pages: ReadonlyMap<string, readonly number[]>, side: string): number | null => {
  const all = [...pages].filter(([name]) => name.startsWith(`${side}: `)).flatMap(([, times]) => times)
  return all.length === 0 ? null : timesOf(all).p95
}

/** All of them open one page at the same moment, then all who may change one tree. */
async function together(world: World, walkers: readonly Walker[]): Promise<Omit<Walked['together'], 'exportMs'>> {
  const { product, pages } = world
  const page = pages.find((one) => one.name === '/features/*') ?? pages[0]!
  const feature = product.featureIds[0]!
  const from = performance.now()
  const opened = (await Promise.all(walkers.map((one) => one.open(page, { feature }, 'all at once')))).filter(Boolean).length
  const openedMs = Math.round(performance.now() - from)
  const family = product.featureIds.filter((id) => product.parentOf.get(id) === product.parentOf.get(product.featureIds.at(-1)!)).slice(0, 12)
  const editors = walkers.filter((one) => one.mayWrite)
  const moveFrom = performance.now()
  await Promise.all(editors.map((one, n) => one.move(family[n % family.length]!, family[(n + 1) % family.length]!)))
  return { opened, openedMs, moved: editors.length, movedMs: Math.round(performance.now() - moveFrom) }
}

export async function walk(world: World, { workMs, awayMs, afterKillMs, log }: WalkInput): Promise<Walked> {
  const { walkers, neighbours, stranger, product, book, ledger, watch, api, worker, door, sql, pages } = world
  const strange = new Set<string>()
  // a role at a time: the others of the same role learn from the first
  for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) {
    const same = walkers.filter((one) => one.role === role)
    const [first, ...rest] = same
    if (!first) continue
    for (const one of await first.lookAround()) strange.add(one)
    for (const one of rest) for (const route of first.notMine) one.notMine.add(route)
  }
  for (const one of neighbours) for (const what of await one.lookAround()) strange.add(what)
  log(`everybody has looked around; ${strange.size} routes answered something else than a page expects`)

  // the neighbours alone, before the forty come
  const aloneUntil = performance.now() + Math.min(30_000, Math.max(5_000, workMs / 20))
  await Promise.all(neighbours.map((one) => one.live(() => performance.now() > aloneUntil)))
  const neighboursAlone = p95Of(book.pages, 'neighbour')
  book.startAgain()

  watch.start()
  const from = performance.now()
  const end = from + workMs
  const runs = new RunWatcher(walkers.find((one) => one.userId === world.starterId)!, world.runs)
  await runs.approve()
  const followed = runs.follow(workMs * 1.5 + 2 * awayMs + 4 * afterKillMs + RUNS_REST_MS)
  let isOver = false
  const living = Promise.all([...walkers, ...neighbours].map((one) => one.live(() => isOver)))
  const sleepUntil = (at: number) => Bun.sleep(Math.max(0, at - performance.now()))
  type Memory = Awaited<ReturnType<typeof api.memory>>
  let first = null as Memory
  let last = null as Memory
  // minute 10 of 60
  const steadyAt = from + workMs / 6
  await sleepUntil(steadyAt)
  first = await api.memory()
  await sleepUntil(from + workMs / 3)
  const met = await together(world, walkers)
  log(`all opened one page (${met.opened}, the last one had it after ${met.openedMs} ms), and ${met.moved} moved features of one family at the same moment (${met.movedMs} ms)`)
  for (const run of world.runs) if (run.under && run.movesTo && !(await walkers[0]!.moveBelow(run.under, run.movesTo))) strange.add('the feature above the pages of a run was not moved')
  const strangerTried = await strangerTries(stranger, { pages, book }, product)
  await sleepUntil(from + workMs / 2)
  const exportFrom = performance.now()
  const all = await walkers[0]!.ask<number>('specs.archives.project', 'GET', addressOf('specs.archives.project', { orgId: product.orgId, projectId: product.projectId }))
  const exportMs = all?.status === 200 ? Math.round(performance.now() - exportFrom) : null
  log(`everything was exported in ${exportMs ?? '?'} ms (${mib(all?.body) ?? 0} MiB)`)
  await sleepUntil(end)
  last = await api.memory()
  const windowMs = Math.min(120_000, workMs / 8)
  const connections = { first: watch.connections(steadyAt, steadyAt + windowMs), last: watch.connections(end - windowMs, end), most: watch.connections(from, end), mostMib: mib(watch.mostConnectionsMemory(from, end)) }
  const growthOf = (program: string) => watch.grew(program, steadyAt, end, windowMs)
  const memory = {
    api: { firstMib: mib(first && first.heapUsedBytes + first.externalBytes), lastMib: mib(last && last.heapUsedBytes + last.externalBytes), growth: growthOf('api'), mostMib: mib(watch.most('api')), moreOf: moreOf(first?.kinds, last?.kinds) },
    worker: { growth: growthOf('worker'), mostMib: mib(watch.most('worker')) },
  }
  const processors = { api: watch.processors('api'), worker: watch.processors('worker') }
  const queries = slowQueries((await api.metrics()) ?? '')
  const neighboursBeside = p95Of(book.pages, 'neighbour')

  for (const program of [api, worker]) {
    log(`the program of the role ${program.role} is killed at ${new Date().toISOString().slice(11, 23)}`)
    await book.during(async () => {
      await program.kill()
      // nobody holds the answers of the long runs now; in a short walk nobody waits the three minutes either until that is known
      if (program === worker && workMs < LONG_MS) await sql`update recovery_jobs set lease_until = now() where state = 'running'`
      await Bun.sleep(1_000)
      await program.start()
    })
    await Bun.sleep(afterKillMs)
  }
  log(`the database is away for ${awayMs / 1000} s from ${new Date().toISOString().slice(11, 23)}`)
  await book.during(() => door.shutFor(awayMs))
  await Bun.sleep(afterKillMs)

  log('the parts are there again; the runs go on to their end')
  await followed
  const takeFrom = performance.now()
  const taken = await runs.takeOver()
  const tookOverMs = Math.round(performance.now() - takeFrom)
  log(`${runs.ended.map((one) => `${one.name}: ${one.state} after ${one.seconds} s, ${one.pages} pages, ${one.most} branches at once`).join('; ')}; ${taken} pages were taken over`)

  isOver = true
  await living
  // what was typed last is written into its page a few seconds later, and what was typed just before a kill within two minutes (specs.collab.copies)
  await Bun.sleep(12_000)
  watch.stop()
  const checkAll = () => checkWritten(sql, [product.orgId, world.small.orgId], product.projectId, product.featureIds, ledger)
  const waitsUntil = performance.now() + COPIES_MS
  let checked = await checkAll()
  while (checked.lost.length > 0 && performance.now() < waitsUntil) {
    await Bun.sleep(5_000)
    checked = await checkAll()
  }
  const { missing, doubled, misplaced } = await checkRuns(sql, world.runs)
  const answers = timesOf(ledger.answersMs)
  const apiMemory = watch.memoryByMinute('api', book.startedAt)
  const count = (kind: Written['kind']) => ledger.written.filter((one) => one.kind === kind && one.isKept).length
  return {
    pages: rowsOf(book.pages, budgetOf), routes: rowsOf(book.routes, budgetOf),
    neighboursAlone, neighboursBeside,
    requests: book.requests, failed: book.failed(), failures: book.failures.notes(), failedWhileAway: [...book.whileAway.counts.values()].reduce((sum, n) => sum + n, 0),
    leaks: book.leaks, strangerTried, logged: tellsTooMuch([...api.lines, ...worker.lines], [...walkers, ...neighbours, stranger].flatMap((one) => one.secrets)),
    answers: { count: answers.count, p50: answers.p50, p95: answers.p95, missing: ledger.unanswered },
    together: { ...met, exportMs }, minutes: book.minutes().map((one) => ({ ...one, apiMib: mib(apiMemory.get(one.minute) ?? null) })), written: { comment: count('comment'), item: count('item'), question: count('question'), typed: ledger.typed.filter((one) => one.isKept).length },
    checked, runs: { ended: runs.ended, written: world.runs.reduce((sum, run) => sum + pagesOf(run), 0), taken, tookOverMs, problems: runs.problems, missing, doubled, misplaced }, memory, processors, connections, queries, strange: [...strange],
  }
}
