/**
 * One walk of forty people through a very large product (WLK-4):
 *
 * 1. Everybody looks around once, so that a role leaves out what is not for it, and the other organisation is measured alone.
 * 2. All of them work for the time that was asked for. In it, all open the same page at one moment, all who may change the same
 *    tree at one moment, and one of them exports everything.
 * 3. Then parts are killed while they go on: the one that answers, the one that does the jobs, and the database is away.
 * 4. Nobody does anything any more. Everything that was written has to be there, once.
 */
import type { Written } from './people.ts'
import { addressOf, strangerTries, type Walker } from './people.ts'
import { checkWritten, type Checked } from './check-written.ts'
import { rowsOf, slowQueries, timesOf, type Query, type Row } from './measure.ts'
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
  strangerTried: number
  answers: { count: number; p50: number; p95: number; missing: string[] }
  together: { opened: number; moved: number; exportMs: number | null }
  written: Record<Written['kind'], number> & { typed: number }
  checked: Checked
  memory: { api: { firstMib: number | null; lastMib: number | null; growth: number | null; mostMib: number | null }; worker: { growth: number | null; mostMib: number | null } }
  processors: { api: number | null; worker: number | null }
  connections: { first: number | null; last: number | null; most: number | null }
  queries: Query[]
  strange: string[]
}

export const PAGE_BUDGET_MS = 1_000
const MIB = 2 ** 20
const mib = (bytes: number | null | undefined) => (bytes === null || bytes === undefined || !Number.isFinite(bytes) ? null : Math.round(bytes / MIB))

const p95Of = (pages: ReadonlyMap<string, readonly number[]>, side: string): number | null => {
  const all = [...pages].filter(([name]) => name.startsWith(`${side}: `)).flatMap(([, times]) => times)
  return all.length === 0 ? null : timesOf(all).p95
}

/** All of them open one page at the same moment, then all who may change one tree. */
async function together(world: World, walkers: readonly Walker[]): Promise<{ opened: number; moved: number }> {
  const { product, pages } = world
  const page = pages.find((one) => one.name === '/features/*') ?? pages[0]!
  const feature = product.featureIds[0]!
  const opened = (await Promise.all(walkers.map((one) => one.open(page, { feature })))).filter(Boolean).length
  const family = product.featureIds.filter((id) => product.parentOf.get(id) === product.parentOf.get(product.featureIds.at(-1)!)).slice(0, 12)
  const editors = walkers.filter((one) => one.mayWrite)
  await Promise.all(editors.map((one, n) => one.move(family[n % family.length]!, family[(n + 1) % family.length]!)))
  return { opened, moved: editors.length }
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
  let isOver = false
  const living = Promise.all([...walkers, ...neighbours].map((one) => one.live(() => isOver)))
  const sleepUntil = (at: number) => Bun.sleep(Math.max(0, at - performance.now()))
  let first: Awaited<ReturnType<typeof api.memory>> = null
  let last: typeof first = null
  // minute 10 of 60
  const steadyAt = from + workMs / 6
  await sleepUntil(steadyAt)
  first = await api.memory()
  await sleepUntil(from + workMs / 3)
  const met = await together(world, walkers)
  log(`all opened one page (${met.opened}), and ${met.moved} moved features of one family at the same moment`)
  const strangerTried = await strangerTries(stranger, { pages, book }, product)
  await sleepUntil(from + workMs / 2)
  const exportFrom = performance.now()
  const all = await walkers[0]!.ask<number>('specs.archives.project', 'GET', addressOf('specs.archives.project', { orgId: product.orgId, projectId: product.projectId }))
  const exportMs = all?.status === 200 ? Math.round(performance.now() - exportFrom) : null
  log(`everything was exported in ${exportMs ?? '?'} ms (${mib(all?.body) ?? 0} MiB)`)
  await sleepUntil(end)
  last = await api.memory()
  const windowMs = Math.min(120_000, workMs / 8)
  const connections = { first: watch.connections(steadyAt, steadyAt + windowMs), last: watch.connections(end - windowMs, end), most: watch.connections(from, end) }
  const growthOf = (program: string) => watch.grew(program, steadyAt, end, windowMs)
  const memory = {
    api: { firstMib: mib(first && first.heapUsedBytes + first.externalBytes), lastMib: mib(last && last.heapUsedBytes + last.externalBytes), growth: growthOf('api'), mostMib: mib(watch.most('api')) },
    worker: { growth: growthOf('worker'), mostMib: mib(watch.most('worker')) },
  }
  const processors = { api: watch.processors('api'), worker: watch.processors('worker') }
  const queries = slowQueries((await api.metrics()) ?? '')
  const neighboursBeside = p95Of(book.pages, 'neighbour')

  for (const program of [api, worker]) {
    log(`the program of the role ${program.role} is killed`)
    await book.during(async () => {
      await program.kill()
      await Bun.sleep(1_000)
      await program.start()
    })
    await Bun.sleep(afterKillMs)
  }
  log(`the database is away for ${awayMs / 1000} s`)
  await book.during(() => door.shutFor(awayMs))
  await Bun.sleep(afterKillMs)

  isOver = true
  await living
  // what was typed last is written into its page a few seconds later
  await Bun.sleep(12_000)
  watch.stop()
  const checked = await checkWritten(sql, [product.orgId, world.small.orgId], product.projectId, product.featureIds, ledger)
  const answers = timesOf(ledger.answersMs)
  const count = (kind: Written['kind']) => ledger.written.filter((one) => one.kind === kind && one.isKept).length
  return {
    pages: rowsOf(book.pages, () => PAGE_BUDGET_MS), routes: rowsOf(book.routes, () => PAGE_BUDGET_MS),
    neighboursAlone, neighboursBeside,
    requests: book.requests, failed: book.failed(), failures: book.failures.notes(), failedWhileAway: [...book.whileAway.counts.values()].reduce((sum, n) => sum + n, 0),
    leaks: book.leaks, strangerTried,
    answers: { count: answers.count, p50: answers.p50, p95: answers.p95, missing: ledger.unanswered },
    together: { ...met, exportMs }, written: { comment: count('comment'), item: count('item'), question: count('question'), typed: ledger.typed.filter((one) => one.isKept).length },
    checked, memory, processors, connections, queries, strange: [...strange],
  }
}
