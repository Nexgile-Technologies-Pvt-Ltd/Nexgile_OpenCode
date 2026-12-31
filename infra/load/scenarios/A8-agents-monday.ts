/**
 * A8 (END-4, #2214): the Monday of a company with 20,000 employees, and everything breaks once or twice. At scale 1, 2,000 people have the Console open, 300 of
 * them talk with an agent that looks into a handbook of a million parts, 50 orders come in a second, 2 GB of files come in at the same moment, 20 programs are at
 * work in sealed boxes, ten reports are written, and judges look at the work. All parts of the area are on, and Studio is joined.
 *
 * Meanwhile 20 breaks: a program, the database with its standby, the object store, the handbook, the boxes, the model and Studio, one after the other and two at
 * once. Nobody lends a hand. At the end everything that was taken is counted beside the books of the systems outside.
 *
 * It needs Docker, and a service of sealed boxes as A7 does. The database, the object store and the handbook run in containers of its own.
 */
import { TWENTY, type Trouble, TROUBLES } from '../agents/breaks.ts'
import { wrong } from '../agents/compare.ts'
import { runMonday, type MondayPlan } from '../agents/monday-run.ts'
import { hasDocker } from '../agents/container.ts'
import { MIB, programsOf, ratio } from '../agents/scenario.ts'
import { boxesOf } from './A7-agents-everything.ts'
import type { Scenario } from './types.ts'

/** No file has more (`MOST_OF_A_FILE` of the Runtime), so 2 GB are 40 of them. */
const FILE_BYTES = 50 * MIB
/** The breaks of a run, from the environment: `none`, or some of them, two at once with a plus sign, such as `program,changeover+model`. */
export function breaksOf(env: Record<string, string | undefined>): ReadonlyArray<readonly Trouble[]> {
  const asked = env.AGENTS_LOAD_BREAKS
  if (!asked) return TWENTY
  if (asked === 'none') return []
  return asked.split(',').map((some) =>
    some.split('+').map((one) => {
      if (!TROUBLES.includes(one as Trouble)) throw new Error(`AGENTS_LOAD_BREAKS names "${one}", and there are ${TROUBLES.join(', ')}`)
      return one as Trouble
    }),
  )
}

/** How many parts the handbook has. The guide has them by the size of the company. */
export function partsOf(env: Record<string, string | undefined>, scale: number): number {
  const parts = Number(env.AGENTS_LOAD_PARTS || Math.max(20_000, Math.round(1_000_000 * scale)))
  if (!Number.isInteger(parts) || parts < 1_000 || parts > 10_000_000) throw new Error('AGENTS_LOAD_PARTS is a number from 1000 to 10000000')
  return parts
}

const some = (many: number, scale: number, least = 1): number => Math.max(least, Math.round(many * scale))

export const A8: Scenario = {
  id: 'A8',
  title: 'Agent Runtime, the Monday of a large company with everything on, and 20 breaks',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 7_200, staging: 7_200 },
  plan: (scale) => ({
    people: some(2_000, scale, 20), conversations: some(300, scale, 3), eventsPerSecond: some(50, scale), filesAtOnce: some(40, scale), searchers: some(20, scale), programsInBoxes: some(20, scale), reportsAtOnce: some(10, scale),
  }),

  run: async ({ scale, durationMs, log }) => {
    if (!(await hasDocker())) throw new Error('A8 needs Docker on Linux: its database with a standby, its object store and its handbook run in containers.')
    const boxes = boxesOf(process.env)
    const size = { ...programsOf(process.env) }
    if (size.programs < 2) size.programs = 2
    const parts = partsOf(process.env, scale)
    const load = A8.plan(scale)
    const plan: MondayPlan = {
      people: load.people!, pageEveryMs: 60_000, talks: load.conversations!, talkPauseMs: 60_000, ordersPerSecond: load.eventsPerSecond!, files: load.filesAtOnce!, fileBytes: FILE_BYTES, searchers: load.searchers!,
      sums: load.programsInBoxes!, reports: load.reportsAtOnce!, judged: 20, ms: durationMs, quietMs: 60_000, breaks: breaksOf(process.env), awayMs: 30_000,
    }
    const result = await runMonday(plan, { ...size, parts, keepBase: process.env.AGENTS_LOAD_KEEP_BASE === '1', boxes, log })
    const { books, missing, usual, broken, count, used } = result
    const slowestPage = Object.values(result.load.pages).reduce((most, { p95 }) => Math.max(most, p95 ?? 0), 0)
    const longest = broken.reduce((most, { normalAfterMs }) => Math.max(most, normalAfterMs ?? Infinity), 0)
    const seconds = (ms: number): number | null => (Number.isFinite(ms) ? Math.round(ms / 100) / 10 : null)
    return {
      load: { ...load, handbookParts: parts, fileBytes: FILE_BYTES, breaks: plan.breaks.length },
      limits: { programs: size.programs, processorsOfEachProgram: size.processors.join('; ') || 'all' },
      environment: { installation: 'its own, on this machine', database: 'a primary and a synchronous standby', awayMs: plan.awayMs },
      metrics: {
        'agents.cases': books.cases,
        'agents.right': books.right,
        'agents.wrong': wrong(books),
        'agents.repeated_calls': result.repeated,
        'agents.not_paid': books.notPaid + books.unknown,
        'agents.open_at_the_end': missing.open,
        'agents.events': count.orders,
        'agents.events_lost': missing.orders,
        'agents.events_doubled': missing.doubled,
        'agents.answers': count.answers,
        'agents.answers_missing': missing.talks,
        'agents.sums': count.sums,
        'agents.sums_missing': missing.sums,
        'agents.reports': count.reports,
        'agents.reports_missing': missing.reports,
        'agents.files': count.files,
        'agents.files_wrong': missing.files,
        'agents.judged': count.judged,
        'agents.judged_missing': missing.judged,
        'agents.studio_missing': result.studio.there - result.studio.told,
        'agents.record_broken': result.recordIsWhole ? 0 : 1,
        'agents.breaks': broken.length,
        'agents.normal_after_s': seconds(longest),
        'agents.pages': count.pages,
        'agents.console.p50_ms': result.load.pagesMs.p50,
        'agents.console.p95_ms': result.load.pagesMs.p95,
        'agents.console_slowest_page.p95_ms': slowestPage,
        'agents.first_word_usual.p50_ms': usual.firstWordMs.p50,
        'agents.first_word.p50_ms': result.load.firstWordMs.p50,
        'agents.first_word.p95_ms': result.load.firstWordMs.p95,
        'agents.first_word_times': ratio(result.load.firstWordMs.p50, usual.firstWordMs.p50),
        'agents.searches': count.searches,
        'agents.search.p95_ms': result.load.searchMs.p95,
        'agents.beside.p95_ms': result.load.besidesMs.p95,
        'agents.drain_s': seconds(result.drainMs),
        'agents.memory_mib': Math.round(used.memoryBytes / MIB),
        'agents.processors': Math.round(used.processors * 1000) / 1000,
      },
      notes: [
        ...broken.map(({ what, normalAfterMs, after }) => `${what}: ${normalAfterMs === null ? 'not normal within ten minutes' : `normal after ${seconds(normalAfterMs)} s`}, each part after ${JSON.stringify(after)} ms`),
        ...Object.entries(result.load.pages).map(([page, { p50, p95, count: times }]) => `${page}: p50 ${p50} ms, p95 ${p95} ms of ${times}`),
        ...result.notes,
      ],
    }
  },
}
