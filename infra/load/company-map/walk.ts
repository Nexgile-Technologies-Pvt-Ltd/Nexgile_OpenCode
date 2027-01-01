/**
 * The walk over the company map (PRV-4, #2479): all of them ask without trouble, then each trouble comes under this load, alone and two at a time, and after each one it is looked whether an answer
 * was half, something was done twice or not at all, or something is left behind. Then single questions are broken at a moment of chance. At the end everything that the platform kept is searched
 * for what stands only in the systems, and the platform is made anew out of its backup.
 */
import { existsSync, readdirSync } from 'node:fs'
import { ONLY_IN } from '../../dev/company/truth.ts'
import { plantedIn, plantedInDatabase, plantedInFolder } from '../../../apps/platform-api/test/helpers/planted.ts'
import { usageOf, type Usage } from '../agents/measure.ts'
import { growth, soakWindows } from '../driver/growth.ts'
import { timesOf, type Times } from '../specs/measure.ts'
import { breakOneByOne, type Broken } from './breaks.ts'
import { compare, type Comparison, connectionsToSources, differencesNow, type Difference } from './compare.ts'
import { type Asked, Load } from './load.ts'
import { type Restored, restoreAndAsk } from './restore.ts'
import { closedProcesses, happen, ORDER, TROUBLES, type TroubleId } from './troubles.ts'
import { mapWorld, type MapWorld, type Size } from './world.ts'

/** As long after a trouble somebody may still get a sentence instead of an answer, because their question was on its way. */
const GRACE_MS = 30_000
/** So long the kept answers, the drafts and half of the people that began together are at work. */
const AFTER_HOUR_MS = 30_000

interface Sample { at: number; programs: Record<string, Usage | null>; closed: number; closedMemory: number; sources: number; platform: number }

export interface Quiet {
  minutes: number
  asked: number
  /** No answer although nothing was broken, and answers that are not the known one. */
  without: string[]
  wrong: string[]
  /** What a person waits on the page, by how many sources the question needs. */
  one: Times
  two: Times
  three: Times
  /** Of those over two sources: without the time in which a source worked. */
  twoOver: Times
  /** The same without the questions of the half minute after a full hour, in which everything falls due at once. */
  twoBetween: Times
  numbers: Times
  /** From the time at which a kept answer was due until it was said, in milliseconds. */
  clock: Times
  drafts: { ended: number; failed: number; seconds: Times }
  /** The most memory of each program and of all closed processes, in MB, and how many of these there were. */
  memoryMb: Record<string, number>
  /** How much more memory each program had at the end than after the first quarter, as a share. */
  grew: Record<string, number | null>
  processors: Record<string, number>
  closed: number
  connections: { sources: number; platform: number }
}
export interface After { ids: TroubleId[]; what: string; comparison: Comparison; asked: number; without: number; wrong: string[]; sentences: Array<{ said: string; count: number }> }
export interface MapRun {
  size: Size
  learned: { questions: number; left: string[] }
  quiet: Quiet
  troubles: After[]
  broken: Broken | null
  leaks: string[]
  /** Values of the systems that were found where the platform keeps something. */
  planted: string[]
  /** What was still there when nobody asked any more. */
  left: Difference[]
  /** The same platform out of its backup. */
  restored: Restored
}
export interface WalkOptions {
  size: Size
  quietMs: number
  /** Which troubles; `ORDER` for all. */
  troubles?: ReadonlyArray<readonly TroubleId[]>
  /** So many single questions are broken at a moment of chance. */
  breaks?: number
  /** Of each kind of question so many are asked. All without it. */
  questions?: number
  log?: (line: string) => void
}

class Watch {
  readonly samples: Sample[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  constructor(private readonly world: MapWorld) {}
  async look(): Promise<void> {
    const { api, worker, sql } = this.world
    const closed = closedProcesses()
    const [sources, rows] = await Promise.all([connectionsToSources(this.world), sql<Array<{ n: number }>>`select count(*)::int as n from pg_stat_activity where datname = current_database()`]).catch(() => [0, [{ n: 0 }]] as const)
    this.samples.push({
      at: performance.now(), programs: { 'api-1': api[0]!.usage(), 'api-2': api[1]!.usage(), worker: worker.usage() }, closed: closed.length,
      closedMemory: closed.reduce((sum, { pid }) => sum + (usageOf(pid)?.memoryBytes ?? 0), 0), sources, platform: rows[0]!.n,
    })
  }
  start(): this { this.timer = setInterval(() => void this.look(), 5_000); return this }
  stop(): void { if (this.timer) clearInterval(this.timer) }
  grew(program: string, from: number, end: number): number | null {
    const { warmupMs, averageMs } = soakWindows(end - from)
    return growth(this.samples.flatMap(({ at, programs }) => (programs[program] ? [{ at, value: programs[program].memoryBytes }] : [])), from + warmupMs, end, averageMs)
  }
}

const most = (values: readonly number[]): number => Math.max(0, ...values)
const MB = 2 ** 20

/** Of questions over two sources: how long somebody waited beyond the time in which one of them worked. Two that work at the same time count once. */
async function overTheSources({ sql }: MapWorld, asked: readonly Asked[]): Promise<number[]> {
  const ids = asked.flatMap(({ across }) => (across ? [across] : []))
  const parts = await sql<Array<{ across: string; from: number; to: number }>>`
    select across_id as across, (extract(epoch from asked_at) * 1000)::float8 as from, (extract(epoch from asked_at) * 1000 + coalesce(ms, 0))::float8 as to from data_questions
    where across_id::text in (select jsonb_array_elements_text(${ids}::jsonb)) order by asked_at`
  const by = Map.groupBy(parts, ({ across }) => across)
  return asked.flatMap(({ across, ms }) => {
    if (!across) return []
    let [worked, until] = [0, 0]
    for (const { from, to } of by.get(across) ?? []) { worked += Math.max(0, to - Math.max(from, until)); until = Math.max(until, to) }
    return [Math.max(0, ms - worked)]
  })
}

export async function walk({ size, quietMs, troubles = ORDER, breaks = 0, questions = Infinity, log = () => {} }: WalkOptions): Promise<MapRun> {
  const began = Date.now()
  const world = await mapWorld({ size, log })
  try {
    const load = new Load(world, log)
    const learned = await load.learn(questions)
    log(`${learned.questions} answers are known, and ${learned.left.length} are left out`)
    for (const one of learned.left) log(`  ${one.slice(0, 300)}`)
    await load.orders()
    load.start()
    const watch = new Watch(world).start()

    // ── without trouble ─────────────────────────────────────────────────────
    const { sql } = world
    const [from, begun] = [Date.now(), performance.now()]
    const hour = 300_000
    for (let n = 0; n * hour < quietMs; n++) {
      // the first one comes when everybody is there
      await Bun.sleep(Math.min(20_000, quietMs / 10))
      await load.fullHour()
      await Bun.sleep(Math.max(0, Math.min((n + 1) * hour, quietMs) - (Date.now() - from)))
      const now = load.asked.filter(({ at }) => at >= from)
      log(`${Math.round((Date.now() - from) / 60_000)} min: ${now.length} asked, 95 of 100 within ${timesOf(now.map(({ ms }) => ms)).p95} ms, ${load.drafts.length} drafts begun, ${watch.samples.at(-1)?.closed ?? 0} closed processes, ${watch.samples.at(-1)?.sources ?? 0} connections to the systems`)
    }
    const end = performance.now()
    const calm = load.asked.filter(({ at }) => at >= from)
    const samples = [...watch.samples]
    const page = (sources: number) => calm.filter((one) => one.by === 'page' && one.sources === sources && one.end === 'answer')
    const [first, last] = [samples[0]!, samples.at(-1)!]
    const clock = await sql<Array<{ ms: number }>>`select (extract(epoch from coalesce(ended_at, now()) - due_at) * 1000)::float8 as ms from data_schedule_runs where due_at >= ${new Date(from)}`
    const drafts = await sql<Array<{ state: string; seconds: number }>>`select state, extract(epoch from coalesce(ended_at, now()) - created_at)::float8 as seconds from company_draft_runs where ended_at is not null`
    const programs = ['api-1', 'api-2', 'worker']
    const quiet: Quiet = {
      minutes: Math.round(quietMs / 6_000) / 10, asked: calm.length, without: calm.filter((one) => one.end !== 'answer' && one.end !== 'closed').map(told), wrong: calm.flatMap((one) => { const why = load.wrong(one); return why ? [`${told(one)}: ${why}`] : [] }),
      one: timesOf(page(1).map(({ ms }) => ms)), two: timesOf(page(2).map(({ ms }) => ms)), three: timesOf(page(3).map(({ ms }) => ms)), twoOver: timesOf(await overTheSources(world, page(2))),
      twoBetween: timesOf(await overTheSources(world, page(2).filter(({ at }) => !load.hours.some((full) => at >= +full && at < +full + AFTER_HOUR_MS)))),
      numbers: timesOf(calm.filter(({ by }) => by === 'program').map(({ ms }) => ms)), clock: timesOf(clock.map(({ ms }) => ms)),
      drafts: { ended: drafts.length, failed: drafts.filter(({ state }) => state === 'failed').length, seconds: timesOf(drafts.map(({ seconds }) => seconds)) },
      memoryMb: { ...Object.fromEntries(programs.map((name) => [name, Math.round(most(samples.map((one) => one.programs[name]?.memoryBytes ?? 0)) / MB)])), closed: Math.round(most(samples.map(({ closedMemory }) => closedMemory)) / MB) },
      grew: Object.fromEntries(programs.map((name) => [name, watch.grew(name, begun, end)])),
      processors: Object.fromEntries(programs.map((name) => [name, Math.round(((last.programs[name]?.processorSeconds ?? 0) - (first.programs[name]?.processorSeconds ?? 0)) / ((last.at - first.at) / 100_000)) / 100])),
      closed: most(samples.map(({ closed }) => closed)), connections: { sources: most(samples.map((one) => one.sources)), platform: most(samples.map(({ platform }) => platform)) },
    }
    log(`without trouble: ${quiet.asked} asked, ${quiet.without.length} without an answer, ${quiet.wrong.length} wrong; over two sources 95 of 100 within ${quiet.two.p95} ms, ${quiet.twoOver.p95} ms of it not at a source (${quiet.twoBetween.p95} ms outside the half minute after a full hour); a kept answer after ${Math.round(quiet.clock.p95 / 1000)} s`)
    for (const one of [...quiet.without, ...quiet.wrong].slice(0, 10)) log(`  ${one}`)
    for (const line of await slowest(world, page(2))) log(`  ${line}`)

    // ── with each trouble ───────────────────────────────────────────────────
    const afters: After[] = []
    for (const ids of troubles) {
      const start = Date.now()
      const whole = await happen(world, load, ids, log)
      const comparison = await compare(world, load, whole, log)
      // what began before it is over as well
      const asked = load.asked.filter(({ at, ms }) => at + ms >= start && at <= whole + GRACE_MS)
      const without = asked.filter(({ end }) => end !== 'answer' && end !== 'closed')
      const sentences = [...Map.groupBy(without, ({ end, said }) => `${end}: ${said ?? ''}`)].map(([said, all]) => ({ said, count: all.length })).sort((a, b) => b.count - a.count)
      const one: After = { ids: [...ids], what: ids.map((id) => TROUBLES[id].what).join(', and '), comparison, asked: asked.length, without: without.length, wrong: asked.flatMap((ask) => { const why = load.wrong(ask); return why ? [`${told(ask)}: ${why}`] : [] }), sentences }
      afters.push(one)
      log(`${one.what}: answers again after ${comparison.worksAfterMs === null ? 'NEVER' : `${Math.round(comparison.worksAfterMs / 100) / 10} s`}, ${comparison.afterMs === null ? 'NOT right in time' : `all right after ${Math.round(comparison.afterMs / 1000)} s`}; ${one.without} of ${one.asked} without an answer, ${one.wrong.length} wrong`)
      for (const { said, count } of sentences.slice(0, 6)) log(`  ${count} times ${said.slice(0, 300)}`)
      for (const wrong of one.wrong.slice(0, 5)) log(`  WRONG ${wrong.slice(0, 600)}`)
    }
    const broken = breaks > 0 ? await breakOneByOne(world, load, breaks, log) : null

    // ── when nobody asks any more ───────────────────────────────────────────
    await load.stop()
    for (const { id, who } of load.drafts.slice(-size.drafts)) await fetch(`${world.api[0]!.address}/`).then(() => stopDraft(world, id, who.person)).catch(() => undefined)
    watch.stop()
    const left = await atRest(world, load)
    for (const { what, count, example } of left) log(`left behind: ${what}, ${count} times, such as ${example}`)
    const words = Object.values(ONLY_IN)
    const folders = ['/tmp', '/var/crash'].filter(existsSync)
    const planted = [
      ...(await plantedInDatabase(world.made.inside.x.w.t.admin, words)), ...plantedIn('a log', world.lines().join('\n'), words),
      ...folders.flatMap((folder) => plantedInFolder(folder, words, began)), ...readdirSync('apps/platform-api').filter((name) => /^core(\.\d+)?$/.test(name)).map((name) => `a core file: ${name}`),
    ]
    for (const one of planted) log(`found: ${one}`)
    const restored = await restoreAndAsk(world, load)
    log(`out of its backup after ${restored.seconds} s: ${restored.tables} tables with ${restored.rows} rows, ${restored.wrong.length} things are not as before`)
    for (const one of restored.wrong) log(`  ${one}`)
    return { size, learned, quiet, troubles: afters, broken, leaks: load.leaks, planted, left, restored }
  } finally {
    await world.close()
  }
}

const told = ({ by, sees, what, end, said, sent, ms }: Asked): string => `${by} ${sees} ${what}: ${end}${said ? `, ${said}` : ''} after ${ms} ms, sent ${sent} times`

/** What the slowest of them waited for. */
async function slowest({ sql }: MapWorld, asked: readonly Asked[], many = 3): Promise<string[]> {
  return Promise.all(asked.filter(({ across }) => across !== null).sort((a, b) => b.ms - a.ms).slice(0, many).map(async ({ across, what, ms, at }) => {
    const [whole] = await sql<Array<{ began: number; ms: number | null; together: { ms?: number } | null }>>`
      select (extract(epoch from asked_at) * 1000)::float8 as began, ms, together from data_questions_across where id::text = ${across}`
    const parts = await sql<Array<{ began: number; ms: number | null }>>`select (extract(epoch from asked_at) * 1000)::float8 as began, ms from data_questions where across_id::text = ${across} order by asked_at`
    return `${what} took ${ms} ms: begun after ${Math.round((whole?.began ?? at) - at)}, ${parts.map(({ began, ms: took }) => `a source from ${Math.round(began - at)} for ${took}`).join(', ')}, put together in ${whole?.together?.ms ?? '?'}, over after ${Math.round((whole?.began ?? at) - at + (whole?.ms ?? 0))}`
  }))
}

async function stopDraft({ api, orgId }: MapWorld, id: string, who: import('../../../apps/platform-api/test/helpers/two-orgs.ts').Person): Promise<void> {
  const { authHeaders } = await import('../../../apps/platform-api/test/helpers/sign-in.ts')
  const { BASE } = await import('../../../apps/platform-api/test/helpers/two-orgs.ts')
  await fetch(`${api[0]!.address}/api/v1/orgs/${orgId}/company-map/draft-runs/${id}/stop`, { method: 'POST', headers: { ...authHeaders(who, new URL(BASE).origin), 'content-type': 'application/json' }, body: '{}' })
}

/** Everybody has gone home: no statement runs in a system, and of the closed processes only the one of each program that waits for a question. */
async function atRest(world: MapWorld, load: Load): Promise<Difference[]> {
  const look = async (): Promise<Difference[]> => {
    const statements = await world.sources.crm`select datname, left(query, 200) as query from pg_stat_activity where state = 'active' and usename like 'lumina_%'`
    const closed = closedProcesses()
    return [
      ...(await differencesNow(world, load)),
      ...(statements.length > 0 ? [{ what: 'a statement runs in a system', count: statements.length, example: JSON.stringify(statements[0]) }] : []),
      ...(closed.length > 3 ? [{ what: 'closed processes that nobody needs', count: closed.length - 3, example: JSON.stringify(closed[0]) }] : []),
    ]
  }
  let found: Difference[] = []
  for (const until = Date.now() + 240_000; Date.now() < until; await Bun.sleep(2_000)) if ((found = await look()).length === 0) return []
  return found
}
