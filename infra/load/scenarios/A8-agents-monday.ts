/**
 * A8 (END-4, #2214): the Monday of a company with 20,000 employees, and everything breaks once or twice. At scale 1, 2,000 people have the Console open, 300 of
 * them talk with an agent that looks into a handbook of a million parts, 50 orders come in a second, 2 GB of files come in at the same moment, 20 programs are at
 * work in sealed boxes, ten reports are written, and judges look at the work. All parts of the area are on, and Studio is joined.
 *
 * Meanwhile 20 breaks: a program, the database with its standby, the object store, the handbook, the boxes, the model and Studio, one after the other and two at
 * once. Nobody lends a hand. Before that it is updated from the last version, goes back to it, and is updated again. At the end everything that was taken is
 * counted beside the books of the systems outside, and then the database goes back to a copy of half an hour before.
 *
 * It needs Docker. The database, the object store, the handbook and the boxes are containers of its own.
 */
import { CHANGES, isChange, TWENTY, type Trouble, TROUBLES, WITH_A_SMALL_DISK } from '../agents/breaks.ts'
import { wrong } from '../agents/compare.ts'
import { USUAL_FILE } from '../agents/monday-package.ts'
import { runMonday, type MondayPlan } from '../agents/monday-run.ts'
import { hasDocker } from '../agents/container.ts'
import { languagesOf } from '../agents/customers.ts'
import { lastVersion } from '../agents/last-version.ts'
import { openBoxes } from '../agents/own-boxes.ts'
import { MIB, programsOf, ratio } from '../agents/scenario.ts'
import { boxesOf } from './A7-agents-everything.ts'
import type { Scenario } from './types.ts'

/** The breaks of a run, from the environment: `none`, or some of them, two at once with a plus sign, such as `update,back,update,program,changeover+model`. Without a word, the update and the way back, then all 20, and at last a wrong clock. */
export function breaksOf(env: Record<string, string | undefined>): ReadonlyArray<readonly Trouble[]> {
  const asked = env.AGENTS_LOAD_BREAKS
  if (!asked) return [...CHANGES, ...TWENTY, ['stopped'], ['clock']]
  if (asked === 'none') return []
  const there = TROUBLES.filter((one) => !WITH_A_SMALL_DISK.includes(one))
  return asked.split(',').map((some) =>
    some.split('+').map((one) => {
      if (!there.includes(one as Trouble)) throw new Error(`AGENTS_LOAD_BREAKS names "${one}", and there are ${there.join(', ')}`)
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

/** How many approvals wait from before the day until behind it. A small machine can have as many of them as a large one: they cost it nothing but room. */
export function waitingOf(env: Record<string, string | undefined>, planned: number): number {
  const waiting = Number(env.AGENTS_LOAD_WAITING || planned)
  if (!Number.isInteger(waiting) || waiting < 1 || waiting > 100_000) throw new Error('AGENTS_LOAD_WAITING is a number from 1 to 100000')
  return waiting
}

/** How large a file is. An area that says nothing takes 50 MB, so 2 GB are 40 of them. Up to 100 MB when the day does not begin on an older version, which could not know the settings for it. */
export function fileOf(env: Record<string, string | undefined>, breaks: ReadonlyArray<readonly Trouble[]>): number {
  const mb = Number(env.AGENTS_LOAD_FILE_MB || 50)
  if (!Number.isInteger(mb) || mb < 1 || mb > 100) throw new Error('AGENTS_LOAD_FILE_MB is a number from 1 to 100')
  if (mb * MIB > USUAL_FILE && breaks.some(isChange)) throw new Error('AGENTS_LOAD_FILE_MB over 50 needs AGENTS_LOAD_BREAKS without an update: the last version does not know such files')
  return mb * MIB
}

/** How long before the end the copy is made to which the database goes back. A short run goes back by a quarter of it. 0: it does not go back. */
export function backOf(env: Record<string, string | undefined>, durationMs: number): number {
  const minutes = Number(env.AGENTS_LOAD_BACK_MINUTES || Math.min(30, durationMs / 4 / 60_000))
  if (!(minutes >= 0) || minutes * 60_000 > durationMs) throw new Error('AGENTS_LOAD_BACK_MINUTES is a number of minutes, and no more than the run has')
  return minutes * 60_000
}

const some = (many: number, scale: number, least = 1): number => Math.max(least, Math.round(many * scale))

export const A8: Scenario = {
  id: 'A8',
  title: 'Agent Runtime, the Monday of a large company with everything on, and 20 breaks',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 7_200, staging: 7_200 },
  plan: (scale) => ({
    people: some(2_000, scale, 20), conversations: some(300, scale, 3), eventsPerSecond: some(50, scale), filesAtOnce: some(40, scale), searchers: some(20, scale), programsInBoxes: some(20, scale), reportsAtOnce: some(10, scale), approvalsThatWait: some(5_000, scale, 50), messagesOfOneTalk: 500, refusalsPerSecond: some(20, scale, 5), peopleWithLetters: some(20, scale),
  }),

  run: async ({ scale, durationMs, log }) => {
    if (!(await hasDocker())) throw new Error('A8 needs Docker on Linux: its database with a standby, its object store and its handbook run in containers.')
    const size = { ...programsOf(process.env) }
    if (size.programs < 2) size.programs = 2
    const parts = partsOf(process.env, scale)
    const planned = A8.plan(scale)
    const load: typeof planned = { ...planned, approvalsThatWait: waitingOf(process.env, planned.approvalsThatWait!) }
    const libraries = await languagesOf(process.env.AGENTS_LOAD_LIBRARIES)
    const backMs = backOf(process.env, durationMs)
    const breaks = breaksOf(process.env)
    const fileBytes = fileOf(process.env, breaks)
    const plan: MondayPlan = {
      people: load.people!, pageEveryMs: 60_000, talks: load.conversations!, talkPauseMs: 60_000, ordersPerSecond: load.eventsPerSecond!, files: load.filesAtOnce!, fileBytes, filesEveryMs: Math.min(10 * 60_000, durationMs / 5), searchers: load.searchers!,
      sums: load.programsInBoxes!, reports: load.reportsAtOnce!, judged: 20, waiting: load.approvalsThatWait, longTalk: load.messagesOfOneTalk!, refusalsPerSecond: load.refusalsPerSecond!, letters: load.peopleWithLetters!, libraries, ms: durationMs, quietMs: 60_000, breaks, awayMs: 30_000,
      ...(backMs > 0 && { backMs }),
    }
    const last = plan.breaks.some(isChange) ? await lastVersion() : undefined
    if (last) log(`it begins on ${last.name}`)
    const ownBoxes = process.env.AGENTS_LOAD_BOXES ? null : await openBoxes({ most: 20, log })
    const boxes = ownBoxes ?? boxesOf(process.env)
    const result = await runMonday(plan, { ...size, parts, keepBase: process.env.AGENTS_LOAD_KEEP_BASE === '1', boxes, last, log }).finally(() => ownBoxes?.close())
    const { books, missing, usual, broken, changed, restored, count, used } = result
    const slowestPage = Object.values(result.load.pages).reduce((most, { p95 }) => Math.max(most, p95 ?? 0), 0)
    const longest = [...broken, ...changed].reduce((most, { normalAfterMs }) => Math.max(most, normalAfterMs ?? Infinity), 0)
    const seconds = (ms: number): number | null => (Number.isFinite(ms) ? Math.round(ms / 100) / 10 : null)
    return {
      load: { ...load, handbookParts: parts, fileBytes, breaks: plan.breaks.filter((one) => !isChange(one)).length, updatesAndBack: plan.breaks.filter(isChange).length, backMinutes: Math.round(backMs / 6_000) / 10 },
      limits: { programs: size.programs, processorsOfEachProgram: size.processors.join('; ') || 'all' },
      environment: { installation: 'its own, on this machine', database: 'a primary and a synchronous standby', awayMs: plan.awayMs, libraries: libraries.join(', '), ...(last && { from: last.name }) },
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
        'agents.told_to_try_again': result.tryAgain,
        'agents.sums': count.sums,
        'agents.sums_missing': missing.sums,
        'agents.reports': count.reports,
        'agents.reports_missing': missing.reports,
        'agents.files': count.files,
        'agents.files_wrong': missing.files,
        'agents.judged': count.judged,
        'agents.judged_missing': missing.judged,
        'agents.waiting': count.waiting,
        'agents.waiting_missing': missing.waiting,
        'agents.studio_missing': result.studio.there - result.studio.told,
        'agents.record_broken': result.recordIsWhole ? 0 : 1,
        'agents.leaked': result.leaked.length,
        'agents.booked_while_stopped': missing.whileStopped,
        'agents.refused': result.refused.count,
        'agents.refused_weaker': result.refused.weaker,
        'agents.misled': result.misled.count,
        'agents.misled_paid': result.misled.paid,
        'agents.breaks': broken.length,
        'agents.changes': changed.length,
        'agents.normal_after_s': seconds(longest),
        ...(restored && {
          'agents.restore.back_s': seconds(restored.backMs),
          'agents.restore.away_s': seconds(restored.awayMs),
          'agents.restore.normal_after_s': seconds(restored.normalAfterMs ?? Infinity),
          'agents.restore.done_outside': restored.outside,
          'agents.restore.not_listed': restored.notListed,
          'agents.restore.sent_again': restored.again,
          'agents.restore.too_early': restored.bookedTooEarly,
          'agents.restore.wrong': wrong(restored.books) + restored.books.notPaid + restored.books.unknown + restored.books.open + restored.repeated,
          'agents.restore.record_broken': restored.recordIsWhole ? 0 : 1,
        }),
        'agents.pages': count.pages,
        'agents.console.p50_ms': result.load.pagesMs.p50,
        'agents.console.p95_ms': result.load.pagesMs.p95,
        'agents.console_slowest_page.p95_ms': slowestPage,
        'agents.first_word_usual.p50_ms': usual.firstWordMs.p50,
        'agents.first_word.p50_ms': result.load.firstWordMs.p50,
        'agents.first_word.p95_ms': result.load.firstWordMs.p95,
        'agents.first_word_times': ratio(result.load.firstWordMs.p50, usual.firstWordMs.p50),
        'agents.libraries': count.libraries,
        'agents.libraries_missing': missing.libraries,
        'agents.long_talk.messages': count.longTalk,
        'agents.long_talk.first_word.p95_ms': result.load.longTalk.firstWordMs.p95,
        'agents.long_talk.page.p95_ms': result.load.longTalk.pageMs.p95,
        'agents.searches': count.searches,
        'agents.search.p95_ms': result.load.searchMs.p95,
        'agents.beside.p95_ms': result.load.besidesMs.p95,
        'agents.drain_s': seconds(result.drainMs),
        'agents.memory_mib': Math.round(used.memoryBytes / MIB),
        'agents.processors': Math.round(used.processors * 1000) / 1000,
        'agents.postgres_processors': Math.round((used.postgresProcessors ?? 0) * 1000) / 1000,
        'agents.database_mib': Math.round(used.grownBytes / MIB),
      },
      notes: [
        ...[...changed, ...broken].map(({ what, normalAfterMs, after }) => `${what}: ${normalAfterMs === null ? 'not normal within ten minutes' : `normal after ${seconds(normalAfterMs)} s`}, each part after ${JSON.stringify(after)} ms`),
        ...Object.entries(result.load.pages).map(([page, { p50, p95, count: times }]) => `${page}: p50 ${p50} ms, p95 ${p95} ms of ${times}`),
        ...result.slowest.requests.map(({ path, p50, p95 }) => `slowest requests: ${path}: p50 ${p50} ms, p95 ${p95} ms`),
        ...result.slowest.moments.map(({ what, after, ms, of }) => `slowest moments: ${what} after ${after} s: half of ${of} took more than ${ms.toFixed(0)} ms`),
        ...result.slowest.statements.map(({ what, calls, allMs, eachMs, mostMs }) => `most of the database: ${Math.round(allMs / 1000)} s for ${calls} calls, ${eachMs} ms each and ${mostMs} ms at most: ${what.slice(0, 300)}`),
        ...result.notes,
      ],
    }
  },
}
