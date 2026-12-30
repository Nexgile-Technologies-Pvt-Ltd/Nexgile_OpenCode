/**
 * Scores for real work (QUA-2): how good each agent is, day by day, which runs were judged badly and why, and what people think of a run.
 * docs/agents/quality.md is the page. What is judged is a setting of the area, `quality.<name>`: area-settings.ts changes it.
 *
 * The numbers are for everybody who sees the runs of the area. What a judge or a person wrote about a run can repeat what stands in it, so it
 * goes only to those who may read the values of this run.
 */
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { pricesFor } from '@nexgile/agent-runtime/models'
import {
  averageOf, costOfJudging, DAYS_LOOKED_AT, fileOfJudge, HIGHEST, howOfJudge, judgesFor, keyOfJudge, LONGEST_WHY, LOWEST, markRun, marksWithWords, notFor, type QualityWarning, type ReadMark, reasonsOf, round1, scaleOfJudge, warningsOf, weekOf,
} from '@nexgile/agent-runtime/quality'
import {
  type AgentOfPackage, compareMarks, countRunsOfAgents, getArea, type JudgedRunRow, listActivations, listEventsOfFamily, listJudgedRuns, listJudgesOfDays, listJudgingCosts, listQualityDays, listRuns, listVersionsOfDays, namesOfIds, pageOf, type QualityDayRow, type RunSummary, WRONG_ANSWERS,
} from '@nexgile/agent-runtime/store'
import { PROPOSAL_REASONS, PROPOSAL_STATES } from '@nexgile/agent-spec/judges'
import { type JudgeSeverity, SEVERITIES } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { agentsInUse, type AgentInUse } from '../agents/in-use.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Day, Id, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { runsOf } from '../runs/may-see.ts'
import { WORDS, wordsFor } from '../runs/others-data.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { caseTestsAre } from '../case-tests-part.ts'
import { caseTestsOf, OfCaseTest } from '../runs/case-tests-of.ts'
import { ChangedBy, personOf } from './people.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

/** Whoever sees what an area costs. */
const READS = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const MOST_DAYS = 366
const USUAL_DAYS = 30
/** For so long an agent stays on the page after its work is not judged any more. */
const DAYS_OF_THE_PAST = 30
/** Each run is looked at for what this caller may read of it. */
const RUNS_ON_A_PAGE = 20

const Score = z.number().min(LOWEST).max(HIGHEST)
const Usd = z.string()
const Warning = z.discriminatedUnion('why', [
  /** For `days` days the average is under the limit of the settings. */
  z.object({ why: z.literal('under'), day: Day, days: z.int(), average: Score, judged: z.int(), limit: Score }),
  /** Since the release `version`, whose first day was `since`. */
  z.object({ why: z.literal('fell'), day: Day, version: z.string(), since: Day, average: Score, judged: z.int(), before: Score }),
])
const shownWarning = (warning: QualityWarning): z.input<typeof Warning> => {
  const { day, judged, average } = warning
  if (warning.why === 'under') return { why: 'under', day, days: warning.days, judged, average: round1(average), limit: warning.limit }
  return { why: 'fell', day, version: warning.version, since: warning.since, judged, average: round1(average), before: round1(warning.before) }
}

/** Why there is no result, or not yet. A code, so that a page says it in its language. */
const Problem = z.string().nullable()
const JudgeNamed = z.object({
  /** `judge:<file>` of the package, or `ready:<name>@<version>`. */
  id: z.string(),
  title: z.string(),
})
/** `critical: 2, high: 3`: up to this result a finding is how bad. A bad result above all of them is low. */
const UpTo = z.object({ critical: z.int(), high: z.int(), medium: z.int(), low: z.int() }).partial()
const REASONS = [...PROPOSAL_REASONS.offered, ...PROPOSAL_REASONS.possible, ...PROPOSAL_REASONS.nothing] as const
/** How bad one finding is. Null: it is good, or nobody has said how bad a result of this judge is. */
const Severity = z.enum(SEVERITIES).nullable()
/** What a result can be, on the scale of the judge. Good from `goodFrom` on. */
const Scale = z.object({ least: z.int(), most: z.int(), goodFrom: z.int() })
const upTo = (severity: JudgeSeverity | null | undefined): z.input<typeof UpTo> | null => (severity ? Object.fromEntries(Object.entries(severity).filter(([, result]) => result !== undefined)) : null)
const Setting = z.object({
  judges: z.array(JudgeNamed.extend({
    /** What the setting says about how bad a result is, and what the file of the package says. The worse one counts. Null: nothing. */
    severity: UpTo.nullable(), ofPackage: UpTo.nullable(),
    /** Null: the release in use has no such judge any more. */
    scale: Scale.nullable(),
  })),
  percent: z.number(), atLeast: z.int(), atMost: z.int(),
  /** For the judges on one day, in US dollars. */
  money: Usd,
  /** Null: nobody is warned for a low score. */
  warnUnder: Score.nullable(),
})
const Agent = z.object({
  /** The name of the setting, `quality.<id>`. Null: its work is not judged any more, and its days are still here. */
  id: z.string().nullable(),
  package: z.string(),
  packageTitle: z.string().nullable(),
  agent: Id,
  agentTitle: z.string().nullable(),
  setting: Setting.nullable(),
  /** The settings file locks this one. */
  locked: z.boolean(),
  /** Another administrator has to agree to a change. */
  twoPeople: z.boolean(),
  /** Of the last seven days: how many runs ended well, how many were judged, and their average from 1 to 5. Null: none was judged. */
  runs: z.int(),
  judged: z.int(),
  /** In so many of them a judge found something critical. */
  critical: z.int(),
  average: Score.nullable(),
  /** By how much it changed: since the first day of a release that made it worse, or, with `since` null, since the seven days before. Null: too few were judged to say it. */
  change: z.object({ by: z.number(), since: Day.nullable() }).nullable(),
  warnings: z.array(Warning),
  /** The average is under the limit, and too few runs were judged to be sure. */
  isUnsure: z.boolean(),
  /** The newest day that is over: how many of its runs still wait for a judge, how many got none in time, and why. */
  newest: z.object({ day: Day, chosen: z.int(), judged: z.int(), waits: z.int(), leftOut: z.int(), noResult: z.int(), problem: Problem }).nullable(),
  /** What its judges have cost today. */
  spentToday: Usd,
  /** Ready judges that fit this agent as it is now, and that do not look at its work yet: it got a tool or a base since somebody chose them, or nobody took them. */
  fitting: z.array(z.object({ id: z.string(), title: z.string() })),
})

const nameOf = ({ package: name, agent }: AgentOfPackage): string => `${name}/${agent}`
const sumOf = <T>(rows: readonly T[], of: (row: T) => number): number => rows.reduce((sum, row) => sum + of(row), 0)
const countsOf = (rows: readonly QualityDayRow[]) => ({ chosen: sumOf(rows, ({ chosen }) => chosen), judged: sumOf(rows, ({ judged }) => judged), waits: sumOf(rows, ({ waits }) => waits), leftOut: sumOf(rows, ({ leftOut }) => leftOut), noResult: sumOf(rows, ({ noResult }) => noResult) })
const roundedOf = (rows: readonly QualityDayRow[]): number | null => {
  const average = averageOf(rows)
  return average && round1(average.mean)
}
/** The last problem that a day had, when something of it was not judged. */
const problemOf = (rows: readonly QualityDayRow[]): string | null => rows.findLast(({ problem, waits, leftOut, noResult }) => problem !== null && waits + leftOut + noResult > 0)?.problem ?? null

const WhichAgent = { package: Id, agent: Id }
const DaysOfAgent = z.object({
  timeZone: z.string(),
  from: Day,
  to: Day,
  /** From this one on nobody is warned. Null: there is no limit. */
  warnUnder: Score.nullable(),
  /** Every day on which a run ended well, the oldest first. `average` null: a gap, and `problem` says why. */
  days: z.array(z.object({
    day: Day, average: Score.nullable(), runs: z.int(), chosen: z.int(), judged: z.int(), waits: z.int(), leftOut: z.int(), noResult: z.int(), problem: Problem,
    /** What people thought of runs of this day, whether they were judged or not. */
    marksGood: z.int(), marksBad: z.int(),
    /** In so many runs of this day a judge found something critical. */
    critical: z.int(),
    warned: z.enum(['under', 'fell']).nullable(),
    /** Each release that worked on this day, in the order in which they came. */
    versions: z.array(z.object({ version: z.string(), average: Score.nullable(), judged: z.int(), runs: z.int() })),
  })),
  /** When a release became the active one. */
  releases: z.array(z.object({ version: z.string(), day: Day, at: Time })),
  /**
   * The releases that were judged in these days, the newest first. What is critical comes before the average: `isNew` is a judge that found something critical in this release and nothing in the
   * one before it, although it looked at that one too.
   */
  versions: z.array(z.object({
    version: z.string(), critical: z.int(), found: z.array(JudgeNamed.extend({ critical: z.int(), isNew: z.boolean() })), average: Score.nullable(), judged: z.int(), runs: z.int(),
  })),
  /** What each judge said, on the scale from 1 to 5 that all share. `noResult`: in so many runs it gave none, and `problem` says why in the last one. `average` is null when it never gave one. */
  judges: z.array(JudgeNamed.extend({ average: Score.nullable(), judged: z.int(), low: z.int(), critical: z.int(), noResult: z.int(), problem: Problem })),
  /** Runs that both a person and the judges have looked at, and in how many of them both say that it was good, or that it was not. */
  people: z.object({ good: z.int(), bad: z.int(), compared: z.int(), agreed: z.int() }),
})

const JudgedBy = JudgeNamed.extend({
  /** On the scale of the judge, `least` to `most`. Good from `goodFrom` on. Null: there is none, and `problem` says why. */
  result: z.number().nullable(), least: z.number(), most: z.number(), goodFrom: z.number(), problem: Problem,
  severity: Severity,
  /** The model that judged. Null: a program did. */
  model: z.string().nullable(),
  /** Why it says so. Null when there is none, when the personal data of the case is deleted, or when `words` is not `shown`. */
  reason: z.string().nullable(),
  /**
   * What the reason is about: the number of the call, of the message or of the sentence, each beginning with 1. `event`: the line of the record of `run` where it stands. Null: the judge
   * names no single place.
   */
  pointsAt: z.object({ call: z.int().optional(), message: z.int().optional(), sentence: z.int().optional(), event: z.int().optional(), run: Id.optional() }).nullable(),
  at: Time,
})
/** What was wrong about an answer out of tables: the number itself, the time that it is about, or which rows count. */
const Wrong = z.enum(WRONG_ANSWERS)
const Mark = z.object({ by: ChangedBy, good: z.boolean(), wrong: Wrong.nullable(), why: z.string().nullable(), at: Time, isMine: z.boolean() })
const JudgedRun = z.object({
  run: Id,
  ...RunNames,
  package: z.string(),
  agent: Id,
  agentTitle: z.string().nullable(),
  day: Day,
  version: z.string(),
  /** `sample`: the lot took it. `mark`: a person was not content. `repair`: a person had to put something right. */
  why: z.enum(['sample', 'mark', 'repair']),
  /** `waits`: for a judge. `none`: there is no result. `left`: nobody could judge it in time. */
  state: z.enum(['waits', 'judged', 'none', 'left']),
  problem: Problem,
  score: Score.nullable(),
  isLow: z.boolean(),
  /** The worst that a judge found in it. */
  severity: Severity,
  judges: z.array(JudgedBy),
  /** `hidden`: the role of the caller does not show the values of a case. `others_data`: something of it was read with the access of somebody else, or said in their conversation. */
  words: z.enum(WORDS),
  ...OfCaseTest,
})

async function shownRuns(runtime: Runtime, area: string, rows: readonly JudgedRunRow[], runs: readonly RunSummary[], caller: Caller): Promise<Array<z.input<typeof JudgedRun>>> {
  const titles = await titlesOf(runtime, area)
  const byId = new Map(runs.map((run) => [run.id, run]))
  const testOf = await caseTestsOf(runtime, area, runs, caller)
  return Promise.all(rows.map(async (row) => {
    const { runId, package: name, agent, day, version, why, state, problem, score, isLow, severity } = row
    const words = await wordsFor(runtime, area, runId, caller)
    const scores = words === 'shown' ? await reasonsOf(runtime.quality.words, area, row) : row.scores.map((one) => ({ ...one, reason: null }))
    return {
      run: runId, ...runNames(byId.get(runId)), package: name, agent, agentTitle: titles.agent(row), day, version, why, state, problem, score: score === null ? null : round1(score), isLow, severity, words, ...testOf(runId, words),
      judges: scores.map(({ judge, title, result, least, most, goodFrom, severity: bad, problem: none, model, reason, pointsAt, at }) => ({ id: judge, title, result, least, most, goodFrom, severity: bad, problem: none, model, reason, pointsAt, at })),
    }
  }))
}

interface Titles {
  all: AgentInUse[]
  package(of: AgentOfPackage): string | null
  agent(of: AgentOfPackage): string | null
}
/** As the releases in use have them. When they cannot be read now, a page calls everything by its id. */
async function titlesOf(runtime: Runtime, area: string): Promise<Titles> {
  const all = await agentsInUse(runtime, area).catch(() => [])
  const found = new Map(all.map((one) => [nameOf({ package: one.release.package, agent: one.agent.id }), one]))
  return { all, package: (of) => all.find(({ release }) => release.package === of.package)?.pkg.manifest.title ?? null, agent: (of) => found.get(nameOf(of))?.agent.title ?? null }
}

/** The ready judges that fit an agent as its release in use is, without those that it has, in whatever version. */
function fittingOf(titles: Titles, of: AgentOfPackage, has: ReadonlyArray<{ ready?: string | undefined; judge?: string | undefined }>): Array<{ id: string; title: string }> {
  const one = titles.all.find(({ release, agent }) => release.package === of.package && agent.id === of.agent)
  if (!one) return []
  // a judge of the package that is made of a ready one looks at the same thing
  const taken = new Set(has.map(({ ready, judge }) => ready ?? one.pkg.judges[judge!]?.ready))
  return judgesFor(one.pkg, one.agent.id, one.workflows.map(({ id }) => id)).flatMap(({ judge, title, fits }) => (fits?.state === 'offered' && !taken.has(judge.ready) ? [{ id: keyOfJudge(judge), title }] : []))
}

const rulesOf = (runtime: Runtime, area: string, id: string): { locked: boolean; twoPeople: boolean } => {
  const { isLocked, second } = runtime.settingsDesk.one(area, `quality.${id}`)
  return { locked: isLocked, twoPeople: second !== 'never' }
}

/** The mark of the caller, and those of others with the words that the caller may read. */
async function marksFor(runtime: Runtime, area: string, run: { runId: string; caseId: string }, caller: Caller, words: string): Promise<Array<z.input<typeof Mark>>> {
  const me = caller.kind === 'person' ? caller.id : null
  const marks: ReadMark[] = await marksWithWords(runtime.quality.words, area, [run], ({ personId }) => words === 'shown' || personId === me)
  const names = await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: marks.map(({ personId }) => personId), keys: [] }), 'quality.names')
  return marks.map(({ personId, isGood, wrong, why, at }) => ({ by: { id: personId, name: names.people[personId] ?? null }, good: isGood, wrong, why, at, isMine: personId === me }))
}

export const qualityRoutes = [
  route({
    id: 'quality.list',
    method: 'GET',
    path: '/api/v1/areas/:area/quality',
    feature: 'quality',
    who: READS,
    summary: 'How good the work of each agent is: the average of its judged runs of the last seven days from 1 to 5, by how much that changed, and what somebody has to know. What is judged is a setting with the name `quality.<id>`.',
    answer: z.object({
      timeZone: z.string(),
      today: Day,
      /** For a new entry. */
      locked: z.boolean(),
      twoPeople: z.boolean(),
      /** Whether a run can become a test in Studio. `off`: a setting of the area says no. `no_studio`: this Runtime knows none. */
      caseTests: z.enum(['on', 'off', 'no_studio']),
      agents: z.array(Agent),
    }),
    async handle({ runtime, area }) {
      // another copy of the Runtime may have changed something a moment ago
      await runtime.areaSettings.look()
      const settings = Object.entries(runtime.areaSettings.of(area, 'quality'))
      const now = runtime.clock.now()
      const [titles, { timeZone, today, rows, costs }] = await Promise.all([
        titlesOf(runtime, area),
        runtime.store.inArea(area, async (tx) => {
          const { timeZone } = (await getArea(tx))!
          const today = dayOf(now, timeZone)
          return { timeZone, today, rows: await listQualityDays(tx, { from: dayAfter(today, -DAYS_LOOKED_AT), to: today }), costs: await listJudgingCosts(tx, { from: today, to: today }) }
        }, 'quality.list'),
      ])
      const named = new Set(settings.map(([, one]) => nameOf(one)))
      const past = [...new Map(rows.filter((row) => row.judged > 0 && row.day >= dayAfter(today, -DAYS_OF_THE_PAST) && !named.has(nameOf(row))).map((row) => [nameOf(row), row])).values()]
      const all = [...settings.map(([id, setting]) => ({ id, setting, package: setting.package, agent: setting.agent })), ...past.map(({ package: name, agent }) => ({ id: null, setting: null, package: name, agent }))]
      return {
        timeZone, today, ...rulesOf(runtime, area, 'new'), caseTests: caseTestsAre(runtime, area),
        agents: all.map(({ id, setting, ...of }) => {
          const its = rows.filter((row) => nameOf(row) === nameOf(of))
          const warnUnder = setting?.warnUnder
          const warnings = setting ? warningsOf(its.filter(({ day }) => day < today), { warnUnder }) : []
          const week = weekOf(its, (row) => (row as QualityDayRow).runs, today, warnings)
          const last = its.findLast(({ day, runs }) => day < today && runs > 0)?.day
          const newest = its.filter(({ day }) => day === last)
          const pkg = titles.all.find(({ release }) => release.package === of.package)?.pkg
          return {
            id, ...of, packageTitle: titles.package(of), agentTitle: titles.agent(of), ...(id === null ? { locked: false, twoPeople: false } : rulesOf(runtime, area, id)), ...week,
            setting: setting && {
              judges: setting.judges.map((judge) => {
                const [file, how] = [fileOfJudge(pkg ?? { judges: {} }, judge), howOfJudge(pkg ?? { judges: {} }, judge)]
                return { id: keyOfJudge(judge), title: file?.title ?? judge.judge ?? judge.ready!, severity: upTo(judge.severity), ofPackage: upTo(judge.judge === undefined ? null : file?.severity), scale: how && scaleOfJudge(how) }
              }), percent: setting.percent, atLeast: setting.atLeast, atMost: setting.atMost, money: setting.money, warnUnder: warnUnder ?? null,
            },
            critical: sumOf(its.filter(({ day }) => day < today && day >= dayAfter(today, -7)), ({ critical }) => critical),
            warnings: warnings.map(shownWarning),
            isUnsure: warnings.length === 0 && warnUnder !== undefined && week.average !== null && week.average < warnUnder,
            newest: last === undefined ? null : { day: last, ...countsOf(newest), problem: problemOf(newest) },
            spentToday: costs.find((one) => nameOf(one) === nameOf(of))?.usd ?? '0',
            fitting: setting ? fittingOf(titles, of, setting.judges) : [],
          }
        }).toSorted((a, b) => (a.agentTitle ?? a.agent).localeCompare(b.agentTitle ?? b.agent, 'en')),
      }
    },
  }),
  route({
    id: 'quality.days',
    method: 'GET',
    path: '/api/v1/areas/:area/quality/days',
    feature: 'quality',
    who: READS,
    summary: 'The scores of one agent day by day, with the releases that came in between, what each judge said, and how often people and judges say the same.',
    query: z.object({ ...WhichAgent, days: z.coerce.number().int().min(1).max(MOST_DAYS).default(USUAL_DAYS) }),
    answer: DaysOfAgent,
    async handle({ runtime, area, query: { days: count, ...of } }) {
      const setting = runtime.quality.settingsOf(area).find((one) => nameOf(one) === nameOf(of))
      const { timeZone, from, to, rows, judges, both, releases, versions } = await runtime.store.inArea(area, async (tx) => {
        const { timeZone } = (await getArea(tx))!
        const to = dayAfter(dayOf(runtime.clock.now(), timeZone), -1)
        const span = { from: dayAfter(to, 1 - count), to }
        return { timeZone, ...span, rows: await listQualityDays(tx, { ...span, of }), judges: await listJudgesOfDays(tx, of, span), both: await compareMarks(tx, of, span), releases: await listActivations(tx, of.package, span), versions: await listVersionsOfDays(tx, of, span) }
      }, 'quality.days')
      return {
        timeZone, from, to, warnUnder: setting?.warnUnder ?? null,
        days: [...Map.groupBy(rows.filter(({ runs, marksGood, marksBad }) => runs + marksGood + marksBad > 0), ({ day }) => day)].map(([day, its]) => ({
          day, average: roundedOf(its), runs: sumOf(its, ({ runs }) => runs), ...countsOf(its), problem: problemOf(its), marksGood: sumOf(its, ({ marksGood }) => marksGood), marksBad: sumOf(its, ({ marksBad }) => marksBad), critical: sumOf(its, ({ critical }) => critical),
          warned: its.find(({ warned }) => warned !== null)?.warned ?? null,
          versions: its.toSorted((a, b) => (a.installedAt?.getTime() ?? 0) - (b.installedAt?.getTime() ?? 0)).map((one) => ({ version: one.version, average: roundedOf([one]), judged: one.judged, runs: one.runs })),
        })),
        releases: releases.map(({ version, at }) => ({ version, day: dayOf(at, timeZone), at })),
        versions: versions.filter(({ judged }) => judged > 0).map(({ version, runs, judged, critical, sum, judges: those }, index, all) => {
          const before = all[index + 1]
          return {
            version, critical, runs, judged, average: round1(sum / judged),
            found: those.filter((one) => one.critical > 0).map(({ judge, title, critical: count }) => ({ id: judge, title, critical: count, isNew: before?.judges.find((other) => other.judge === judge)?.critical === 0 })),
          }
        }),
        judges: judges.map(({ judge, title, judged, low, critical, sum, noResult, problem }) => ({ id: judge, title, judged, low, critical, average: judged === 0 ? null : round1(sum / judged), noResult, problem })),
        people: { good: sumOf(rows, ({ marksGood }) => marksGood), bad: sumOf(rows, ({ marksBad }) => marksBad), compared: both.both, agreed: both.same },
      }
    },
  }),
  route({
    id: 'quality.runs',
    method: 'GET',
    path: '/api/v1/areas/:area/quality/runs',
    feature: 'quality',
    who: READS,
    summary: 'The runs that were judged, the newest day first, with what each judge said. `low`: only those that a judge did not find good. `order=worst`: those with the worst finding first, and of the same kind the newest day.',
    query: z.object({
      package: Id.optional(),
      agent: Id.optional(),
      low: z.enum(['true', 'false']).default('false'),
      order: z.enum(['newest', 'worst']).default('newest'),
      /** `next` of the page before. */
      before: z.string().regex(/^\d{4}-\d{2}-\d{2}~[^~]{1,200}(~[^~]{1,200}(~(critical|high|medium|low|none))?)?$/, 'is not one that a list has given').transform((text) => {
        const [day = '', runId = '', agent, word] = text.split('~')
        return { day, runId, agent, severity: SEVERITIES.find((one) => one === word) ?? null }
      }).refine(({ day, runId, agent }) => Day.safeParse(day).success && [runId, agent ?? runId].every((id) => Id.safeParse(id).success), 'is not one that a list has given').optional(),
      limit: z.coerce.number().int().min(1).max(RUNS_ON_A_PAGE).default(RUNS_ON_A_PAGE),
    }).refine((asked) => (asked.package === undefined) === (asked.agent === undefined), { error: 'needs "package" and "agent" together', path: ['agent'] }),
    answer: z.object({ runs: z.array(JudgedRun), next: z.string().nullable() }),
    async handle({ runtime, area, caller, query: { package: name, agent, low, order, before, limit } }) {
      const { rows, runs, last } = await runtime.store.inArea(area, async (tx) => {
        const { page: rows, last } = pageOf(await listJudgedRuns(tx, { ...(name !== undefined && agent !== undefined && { of: { package: name, agent } }), low: low === 'true', worstFirst: order === 'worst', before, limit: limit + 1, ...runsOf(caller, area) }), limit)
        return { rows, last, runs: rows.length === 0 ? [] : await listRuns(tx, { ids: rows.map(({ runId }) => runId), limit: rows.length }) }
      }, 'quality.runs')
      return { runs: await shownRuns(runtime, area, rows, runs, caller), next: last ? [last.day, last.runId, last.agent, ...(order === 'worst' ? [last.severity ?? 'none'] : [])].join('~') : null }
    },
  }),
  route({
    id: 'quality.choices',
    method: 'GET',
    path: '/api/v1/areas/:area/quality/choices',
    feature: 'quality',
    who: READS,
    summary: 'The agents whose work can be judged, the judges that can look at it, how many of its runs end well on a day, and what one judgement is going to cost.',
    answer: z.object({
      agents: z.array(z.object({
        package: z.string(), packageTitle: z.string(), agent: Id, agentTitle: z.string(),
        /** On average of the last seven days. */
        runsADay: z.number(),
        judges: z.array(z.object({
          /** As the setting has it. */
          judge: z.object({ judge: z.string().optional(), ready: z.string().optional(), version: z.int().optional() }),
          id: z.string(), title: z.string(), about: z.string().nullable(),
          /** The role of the model that is asked. Null: a program looks at it, without a cost. */
          role: z.string().nullable(),
          /** Nobody has set up a model for this role in the area. */
          isMissing: z.boolean(),
          /** Of one run, in US dollars. Null: nobody knows the price of the model. */
          costUsd: z.number().nullable(),
          scale: Scale,
          /** What the file of the package says about how bad a result is, and what a ready judge begins with. */
          severity: UpTo.nullable(), proposed: UpTo.nullable(),
          /** Whether it fits this agent, and why: the name of a sentence that the Console has, with `what`, a title out of the package, and `count` in it. Null: a judge of the package itself. */
          fits: z.object({ state: z.enum(PROPOSAL_STATES), why: z.enum(REASONS), what: z.string().nullable(), count: z.int() }).nullable(),
        })),
        /** Ready judges that have nothing to look at in the work of this agent, each with the reason. */
        others: z.array(z.object({ ready: z.string(), title: z.string(), why: z.enum([...REASONS, 'needs_known', 'at_end']), what: z.string().nullable(), count: z.int() })),
      })),
    }),
    async handle({ runtime, area }) {
      const { settings, areaSettings, store, clock } = runtime
      await areaSettings.look()
      const [models, connections] = [areaSettings.of(area, 'models'), areaSettings.of(area, 'modelConnections')]
      const [all, counts] = await Promise.all([
        agentsInUse(runtime, area),
        store.inArea(area, async (tx) => countRunsOfAgents(tx, dayAfter(dayOf(clock.now(), (await getArea(tx))!.timeZone), -7)), 'quality.choices'),
      ])
      const prices = async (role: string) => {
        const choice = Object.hasOwn(models, role) ? models[role]! : null
        const found = choice && (await pricesFor(connections[choice.connection]!, choice)).prices
        return found && { prices: found, thinks: choice!.thinking !== 'off' }
      }
      return {
        agents: await Promise.all(all.map(async ({ agent, pkg, release, workflows }) => {
          const [of, ids] = [{ package: release.package, agent: agent.id }, workflows.map(({ id }) => id)]
          return {
            package: of.package, packageTitle: pkg.manifest.title, agent: agent.id, agentTitle: agent.title, runsADay: round1((counts.find((one) => nameOf(one) === nameOf(of))?.runs ?? 0) / 7),
            judges: await Promise.all(judgesFor(pkg, agent.id, ids).map(async ({ judge, title, about, role, scale, severity, proposed, fits }) => ({
              judge, id: keyOfJudge(judge), title, about, role, scale, severity: upTo(severity), proposed: upTo(proposed), fits, isMissing: role !== null && !Object.hasOwn(models, role), costUsd: role === null ? 0 : await costOfJudging(pkg, agent.id, ids, judge, prices),
            }))),
            others: notFor(pkg, agent.id, ids),
          }
        })),
      }
    },
  }),
  route({
    id: 'quality.run',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/quality',
    feature: 'quality',
    who: { kind: 'any_role' },
    summary: 'What judges and people say about one run. Whoever has only a role that a package names gets their own mark alone, of a run that works in their name.',
    params: RunPath,
    answer: z.object({
      /** For each agent whose work was judged in it. */
      judged: z.array(JudgedRun),
      marks: z.array(Mark),
      /** It has asked tables of the business map, so a mark can say what was wrong about its answer. */
      ofTables: z.boolean(),
      /** It is over and no test, and the caller is a person. */
      mayMark: z.boolean(),
      ...OfCaseTest,
    }),
    async handle({ runtime, area, caller, params: { run: runId } }) {
      const own = runsOf(caller, area)
      const { run, rows, asked } = await runtime.store.inArea(area, async (tx) => ({ run: (await listRuns(tx, { ids: [runId], limit: 1, ...own }))[0], rows: await listJudgedRuns(tx, { runId }), asked: (await listEventsOfFamily(tx, runId, ['database.asked'])).events.length }), 'quality.run')
      if (!run) throw noSuchRun()
      const seesAll = own.forPerson === undefined
      const words = await wordsFor(runtime, area, runId, caller)
      const marks = await marksFor(runtime, area, { runId, caseId: run.caseId }, caller, words)
      return { judged: seesAll ? await shownRuns(runtime, area, rows, [run], caller) : [], marks: marks.filter(({ isMine }) => seesAll || isMine), ofTables: asked > 0, mayMark: caller.kind === 'person' && run.endedAt !== null && !run.isTest, ...(await caseTestsOf(runtime, area, seesAll ? [run] : [], caller))(runId, words) }
    },
  }),
  route({
    id: 'quality.mark',
    method: 'PUT',
    path: '/api/v1/areas/:area/runs/:run/mark',
    feature: 'quality',
    who: { kind: 'any_role', people: true },
    summary: 'Says whether a run was good, with one line why. A person has one mark for a run, and a new one takes the place of the old one. The work in a run with a bad mark is always judged, where the area judges it. With `wrong`, whoever answers for the numbers and tables of the answer hears of it.',
    params: RunPath,
    body: z.strictObject({ good: z.boolean(), /** Only with `good: false`. */ wrong: Wrong.optional(), why: z.string().trim().max(LONGEST_WHY).optional() }).refine(({ good, wrong }) => !good || wrong === undefined, { message: 'An answer that was good has nothing wrong about it.', path: ['wrong'] }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { run: runId }, body: { good, wrong, why } }) {
      if (!(await runtime.store.inArea(area, (tx) => isThere(tx, runId, caller, area), 'quality.mark'))) throw noSuchRun()
      if (!(await markRun(runtime.quality.words, area, { runId, personId: personOf(caller).id, mark: { isGood: good, wrong, why: why && (await wordsAbout(runtime, area, runId, why, 'why')) } }))) throw new HttpError('conflict', 'This run goes on, or it is a test. Say what you think of it when it is over.', { reason: 'not_over' })
    },
  }),
  route({
    id: 'quality.unmark',
    method: 'DELETE',
    path: '/api/v1/areas/:area/runs/:run/mark',
    feature: 'quality',
    who: { kind: 'any_role', people: true },
    summary: 'Takes the own mark of a run back.',
    params: RunPath,
    answer: null,
    async handle({ runtime, area, caller, params: { run: runId } }) {
      if (!(await runtime.store.inArea(area, (tx) => isThere(tx, runId, caller, area), 'quality.mark'))) throw noSuchRun()
      await markRun(runtime.quality.words, area, { runId, personId: personOf(caller).id, mark: null })
    },
  }),
]
