/**
 * Scores for real work (QUA-2): how good each agent is, day by day, which runs were judged badly and why, and what people think of a run.
 * docs/agents/quality.md is the page. What is judged is a setting of the area, `quality.<name>`: area-settings.ts changes it. The work is of four kinds (EVA-3): `quality-kinds.ts`.
 *
 * The numbers are for everybody who sees the runs of the area. What a judge or a person wrote about a run can repeat what stands in it, so it
 * goes only to those who may read the values of this run.
 */
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { sum } from '@nexgile/agent-runtime/models'
import {
  acrossTools, averageOf, costOfJudging, DAYS_LOOKED_AT, fileOfJudge, HIGHEST, howOfJudge, isTogether, type JudgeChoice, judgesFor, keyOfJudge, kindsOfAgent, LONGEST_WHY, lotFor, type LotOfSetting, lotsOf, LOWEST, markRun, marksWithWords, notFor, type QualityWarning, type ReadMark, reasonsOf, round1, scaleOfJudge, toolsOfAgent, warningsOfLot, weekOf,
} from '@nexgile/agent-runtime/quality'
import {
  type AgentOfPackage, compareMarks, countRunsOfAgents, getArea, findConversationOfRun, getConversation, type JudgedRunRow, type KindDayRow, listActivations, listEventsOfFamily, type JudgedPieceRow, listJudgedPieces, listJudgedRuns, listJudgesOfDays, listJudgesOfTools, listJudgingCosts, listJudgingCostsOfKinds, listKindDays, listQualityDays, listReasons, listRuns, listRunsOfTalks, listVersionsOfDays, namesOfIds, pageOf, type QualityDayRow, type RunSummary, WRONG_ANSWERS,
} from '@nexgile/agent-runtime/store'
import { PROPOSAL_REASONS, PROPOSAL_STATES } from '@nexgile/agent-spec/judges'
import { type JudgeSeverity, SCRIPT_LANGUAGES, SEVERITIES } from '@nexgile/agent-spec/schema'
import { WORK_KINDS, type WorkKind } from '@nexgile/agent-spec/work-kinds'
import { z } from 'zod'
import { agentsInUse, type AgentInUse } from '../agents/in-use.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Day, Id, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { judgingPrices } from '../judging-prices.ts'
import { modelChangesIn } from '../model-versions.ts'
import type { Runtime } from '../runtime.ts'
import { runsOf } from '../runs/may-see.ts'
import { WORDS, wordsFor, wordsForAll } from '../runs/others-data.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { caseTestsAre } from '../case-tests-part.ts'
import { caseTestsOf, OfCaseTest } from '../runs/case-tests-of.ts'
import { ConversationPath, noSuchConversation } from './conversations.ts'
import { ChangedBy, personOf } from './people.ts'
import { changesSomething, isPiece, judgesAcross, Kind, Reason, reasonsIn, Sample, samplesOf, titleOfTool, ToolOfCall, ToolRow, toolsOf } from './quality-kinds.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

/** Whoever sees what an area costs. */
export const READS = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const MOST_DAYS = 366
const USUAL_DAYS = 30
/** For so long an agent stays on the page after its work is not judged any more. */
const DAYS_OF_THE_PAST = 30
/** Each run is looked at for what this caller may read of it. */
const RUNS_ON_A_PAGE = 20
/** The newest ones. A page of a conversation shows fewer at once. */
const ANSWERS_OF_A_TALK = 200
/** A whole conversation up to one of its messages, or one call of a run. */
const PIECE = /^[tc]\/[\w.:-]{1,200}\/\d{1,9}$/

const Score = z.number().min(LOWEST).max(HIGHEST)
const Usd = z.string()
/** Of a call: the tool that is meant. */
const OfTool = { tool: z.string().nullable(), toolTitle: z.string().nullable() }
const Warning = z.discriminatedUnion('why', [
  /** For `days` days the average is under the limit of the settings. */
  z.object({ why: z.literal('under'), ...OfTool, day: Day, days: z.int(), average: Score, judged: z.int(), limit: Score }),
  /**
   * Since the release `version`, whose first day was `since`. With `model` it is the same release, and since that day another model answers behind the name of the settings: what its maker calls it, and the one
   * before. `judges`: it is the one that judges, and the agent works as it did.
   */
  z.object({
    why: z.literal('fell'), ...OfTool, day: Day, version: z.string(), since: Day, average: Score, judged: z.int(), before: Score,
    model: z.object({ model: z.string(), version: z.string(), before: z.string(), judges: z.boolean() }).nullable(),
  }),
])
const shownWarning = (warning: QualityWarning, of: { tool: string | null; toolTitle: string | null }): z.input<typeof Warning> => {
  const { day, judged, average } = warning
  if (warning.why === 'under') return { why: 'under', ...of, day, days: warning.days, judged, average: round1(average), limit: warning.limit }
  return { why: 'fell', ...of, day, version: warning.version, since: warning.since, judged, average: round1(average), before: round1(warning.before), model: warning.model ?? null }
}

/** Why there is no result, or not yet. A code, so that a page says it in its language. */
export const Problem = z.string().nullable()
export const JudgeNamed = z.object({
  /** `judge:<file>` of the package, or `ready:<name>@<version>`. */
  id: z.string(),
  title: z.string(),
})
/** `critical: 2, high: 3`: up to this result a finding is how bad. A bad result above all of them is low. */
export const UpTo = z.object({ critical: z.int(), high: z.int(), medium: z.int(), low: z.int() }).partial()
const REASONS = [...PROPOSAL_REASONS.offered, ...PROPOSAL_REASONS.possible, ...PROPOSAL_REASONS.nothing] as const
/** How bad one finding is. Null: it is good, or nobody has said how bad a result of this judge is. */
export const Severity = z.enum(SEVERITIES).nullable()
/** What a result can be, on the scale of the judge. Good from `goodFrom` on. */
export const Scale = z.object({ least: z.int(), most: z.int(), goodFrom: z.int() })
export const upTo = (severity: JudgeSeverity | null | undefined): z.input<typeof UpTo> | null => (severity ? Object.fromEntries(Object.entries(severity).filter(([, result]) => result !== undefined)) : null)
/** The own values of a judge that is a program, with their names (EVA-5): a text, a whole number, true or false, or a list of texts. */
export const OwnValues = z.record(z.string(), z.union([z.string(), z.int(), z.boolean(), z.array(z.string())]))
export const OfProgram = z.object({ language: z.enum(SCRIPT_LANGUAGES), values: OwnValues })
export const shownProgram = (program: JudgeChoice['program']): z.input<typeof OfProgram> | null => program && { language: program.language, values: { ...program.values } as z.input<typeof OwnValues> }
const JudgeOfSample = JudgeNamed.extend({
  /** What the setting says about how bad a result is, and what the file of the package says. The worse one counts. Null: nothing. */
  severity: UpTo.nullable(), ofPackage: UpTo.nullable(),
  /** Null: the release in use has no such judge any more. */
  scale: Scale.nullable(),
  /** What the setting has for the own values of a program, and the program as its file has it. Null: nothing, or it is none. */
  values: OwnValues.nullable(), program: OfProgram.nullable(),
})
const Setting = z.object({
  judges: z.array(JudgeOfSample),
  percent: z.number(), atLeast: z.int(), atMost: z.int(),
  /** For the judges on one day and all kinds of work together, in US dollars. */
  money: Usd,
  /** Null: nobody is warned for a low score. */
  warnUnder: Score.nullable(),
})
const Agent = z.object({
  /** The name of the setting, `quality.<id>`. Null: its work is not judged any more, and its days are still here. */
  id: z.string().nullable(),
  /** The kinds of work that it does. */
  does: z.array(Kind),
  package: z.string(),
  packageTitle: z.string().nullable(),
  agent: Id,
  agentTitle: z.string().nullable(),
  /** What is judged of the kind that was asked for. Null: nothing. */
  setting: Setting.nullable(),
  /** What is chosen of each kind that is judged. */
  samples: z.array(Sample.extend({
    /** Null: nobody is warned for a low score of this kind. */
    warnUnder: Score.nullable(),
    /** Who looks at it, when the question says `judges=true`. */
    judges: z.array(JudgeOfSample).optional(),
  })),
  /** For the judges of all kinds together on a day, in US dollars. Null: nothing is judged. */
  money: Usd.nullable(),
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
  /** What its judges have cost today, for all kinds together. */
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
  /** When another model began to answer for this agent behind the same name, without a release and without a change here. `judges`: it is the one that judges its work. */
  models: z.array(z.object({ model: z.string(), version: z.string(), before: z.string(), judges: z.boolean(), day: Day, at: Time })),
  /**
   * The releases that were judged in these days, the newest first. What is critical comes before the average: `isNew` is a judge that found something critical in this release and nothing in the
   * one before it, although it looked at that one too.
   */
  versions: z.array(z.object({
    version: z.string(), critical: z.int(), found: z.array(JudgeNamed.extend({ critical: z.int(), isNew: z.boolean() })), average: Score.nullable(), judged: z.int(), runs: z.int(),
  })),
  /** What each judge said, on the scale from 1 to 5 that all share. `noResult`: in so many runs it gave none, and `problem` says why in the last one. `average` is null when it never gave one. */
  judges: z.array(JudgeNamed.extend({ average: Score.nullable(), judged: z.int(), low: z.int(), critical: z.int(), noResult: z.int(), problem: Problem })),
  /** Why something was not good, the most first. Of what is still here. */
  reasons: z.array(Reason),
  /** Of calls: each tool, the most called one first. Empty for the other kinds. */
  tools: z.array(ToolRow),
  /** Runs that both a person and the judges have looked at, and in how many of them both say that it was good, or that it was not. */
  people: z.object({ good: z.int(), bad: z.int(), compared: z.int(), agreed: z.int() }),
})

export const JudgedBy = JudgeNamed.extend({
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
  kind: Kind,
  /** Of a whole conversation, the one that answered last in it. Of a call, the one in which it was made. */
  run: Id,
  ...RunNames,
  package: z.string(),
  agent: Id,
  agentTitle: z.string().nullable(),
  day: Day,
  version: z.string(),
  /** Where an answer or a whole conversation is to be read. Null: it is no conversation of the caller. */
  conversation: Id.nullable(),
  /** Of an answer, and of a call that it has made: to the so many-th message. Of a whole conversation: up to this message it was judged. */
  message: z.int().nullable(),
  /** The conversation went on after it was judged. */
  goneOn: z.boolean(),
  /** The one call that was judged: its tool, what became of it, and the line of the record of the run at which it was asked for. Null: no single call was. */
  call: z.object({ tool: z.string(), title: z.string(), changes: z.boolean(), came: z.enum(['done', 'failed', 'refused']), event: z.int() }).nullable(),
  /** `sample`: the lot took it. `mark`: a person was not content. `repair`: a person had to put something right. `again`: a conversation that was judged before, and went on. */
  why: z.enum(['sample', 'mark', 'repair', 'again']),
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

/** Runs and answers, whole conversations and calls, as a page shows them. The words of the judges only for whoever may read all that they looked at. */
async function shownRuns(runtime: Runtime, area: string, rows: ReadonlyArray<JudgedRunRow | JudgedPieceRow>, runs: readonly RunSummary[], caller: Caller): Promise<Array<z.input<typeof JudgedRun>>> {
  const titles = await titlesOf(runtime, area)
  const byId = new Map(runs.map((run) => [run.id, run]))
  const testOf = await caseTestsOf(runtime, area, runs, caller)
  // a judge of a whole conversation can say something of every message in it
  const talks = rows.flatMap((row) => (row.kind === 'talk' ? [{ id: row.conversationId!, turns: row.turns! }] : []))
  const runsIn = talks.length === 0 ? new Map<string, string[]>() : await runtime.store.inArea(area, (tx) => listRunsOfTalks(tx, talks), 'quality.talks')
  const wordsOf = await wordsForAll(runtime, area, rows.flatMap((row) => [row.runId, ...(row.kind === 'talk' ? runsIn.get(row.conversationId!) ?? [] : [])]), caller)
  const wordsAt = (row: JudgedRunRow | JudgedPieceRow) => [row.runId, ...(row.kind === 'talk' ? runsIn.get(row.conversationId!) ?? [] : [])].map((id) => wordsOf.get(id)!).find((words) => words !== 'shown') ?? 'shown'
  const said = await reasonsOf(runtime.quality.words, area, rows.map((row) => (wordsAt(row) === 'shown' ? row : { ...row, scores: row.scores.map((one) => ({ ...one, reason: null })) })))
  return rows.map((row, index) => {
    const { kind, runId, package: name, agent, day, version, why, state, problem, score, isLow, severity, conversationId } = row
    const words = wordsAt(row)
    const pkg = titles.all.find(({ release }) => release.package === name)?.pkg
    return {
      kind, run: runId, ...runNames(byId.get(runId)), package: name, agent, agentTitle: titles.agent(row), day, version,
      conversation: words === 'shown' ? conversationId : null, message: 'turn' in row ? row.turn : row.turns, goneOn: 'turnsNow' in row && row.turns !== null && (row.turnsNow ?? 0) > row.turns,
      call: 'tool' in row && row.came !== null ? { tool: row.tool, title: titleOfTool(pkg, row.tool), changes: changesSomething(row.tool), came: row.came, event: row.event! } : null,
      why, state, problem, score: score === null ? null : round1(score), isLow, severity, words, ...testOf(runId, words),
      judges: said[index]!.map(({ judge, title, result, least, most, goodFrom, severity: bad, problem: none, model, reason, pointsAt, at }) => ({ id: judge, title, result, least, most, goodFrom, severity: bad, problem: none, model, reason, pointsAt, at })),
    }
  })
}

export interface Titles {
  all: AgentInUse[]
  package(of: AgentOfPackage): string | null
  agent(of: AgentOfPackage): string | null
}
/** As the releases in use have them. When they cannot be read now, a page calls everything by its id. */
export async function titlesOf(runtime: Runtime, area: string): Promise<Titles> {
  const all = await agentsInUse(runtime, area).catch(() => [])
  const found = new Map(all.map((one) => [nameOf({ package: one.release.package, agent: one.agent.id }), one]))
  return { all, package: (of) => all.find(({ release }) => release.package === of.package)?.pkg.manifest.title ?? null, agent: (of) => found.get(nameOf(of))?.agent.title ?? null }
}

/** The ready judges that fit an agent as its release in use is, without those that it has, in whatever version. */
function fittingOf(titles: Titles, of: AgentOfPackage, kind: WorkKind | undefined, has: ReadonlyArray<{ ready?: string | undefined; judge?: string | undefined }>): Array<{ id: string; title: string }> {
  const one = titles.all.find(({ release, agent }) => release.package === of.package && agent.id === of.agent)
  if (!one) return []
  // a judge of the package that is made of a ready one looks at the same thing
  const taken = new Set(has.map(({ ready, judge }) => ready ?? one.pkg.judges[judge!]?.ready))
  return judgesFor(one.pkg, one.agent.id, one.workflows.map(({ id }) => id)).flatMap(({ judge, title, fits, kinds }) => (fits?.state === 'offered' && (kind === undefined ? kinds.some((one) => !isPiece(one)) : kinds.includes(kind)) && !taken.has(judge.ready) ? [{ id: keyOfJudge(judge), title }] : []))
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
    summary: 'How good the work of each agent is: the average of its judged runs of the last seven days from 1 to 5, by how much that changed, and what somebody has to know. What is judged is a setting with the name `quality.<id>`. `kind`: of runs, of single answers, of whole conversations or of single calls of tools; left out: of runs and answers together. `kind=first`: the first of them that is judged. `judges=true`: with the judges of each kind.',
    query: z.object({ kind: z.enum([...WORK_KINDS, 'first']).optional(), judges: z.enum(['true', 'false']).default('false') }),
    answer: z.object({
      timeZone: z.string(),
      today: Day,
      /** What the numbers are about. Null: runs and answers together. */
      kind: Kind.nullable(),
      /** For a new entry. */
      locked: z.boolean(),
      twoPeople: z.boolean(),
      /** Whether a run can become a test in Studio. `off`: a setting of the area says no. `no_studio`: this Runtime knows none. */
      caseTests: z.enum(['on', 'off', 'no_studio']),
      agents: z.array(Agent),
    }),
    async handle({ runtime, area, query: { kind: asked, judges: withJudges } }) {
      // another copy of the Runtime may have changed something a moment ago
      await runtime.areaSettings.look()
      const settings = Object.entries(runtime.areaSettings.of(area, 'quality'))
      const now = runtime.clock.now()
      const [titles, { timeZone, today, together, apart, costs, costsOfKinds }, changesOf] = await Promise.all([
        titlesOf(runtime, area),
        runtime.store.inArea(area, async (tx) => {
          const { timeZone } = (await getArea(tx))!
          const today = dayOf(now, timeZone)
          const span = { from: dayAfter(today, -DAYS_LOOKED_AT), to: today }
          const day = { from: today, to: today }
          return { timeZone, today, together: await listQualityDays(tx, span), apart: asked === undefined ? [] : await listKindDays(tx, span), costs: await listJudgingCosts(tx, day), costsOfKinds: await listJudgingCostsOfKinds(tx, day) }
        }, 'quality.list'),
        modelChangesIn(runtime, area),
      ])
      const agentOf = (of: AgentOfPackage) => titles.all.find(({ release, agent }) => release.package === of.package && agent.id === of.agent)
      const doesOf = (one: ReturnType<typeof agentOf>): WorkKind[] => (one ? kindsOfAgent(one.pkg, one.agent.id, one.workflows.map(({ id }) => id)) : [])
      // runs and answers can be chosen in one lot, and an agent that only talks with people has no runs
      const kind = asked !== 'first' ? asked : WORK_KINDS.find((one) => settings.some(([, setting]) => lotFor(setting, one) && doesOf(agentOf(setting)).includes(one)) || apart.some((row) => row.kind === one && row.judged > 0)) ?? 'run'
      const rows = kind === undefined ? together : kind === 'call' ? acrossTools(apart.filter((row) => row.kind === kind)) : apart.filter((row) => row.kind === kind)
      const named = new Set(settings.map(([, one]) => nameOf(one)))
      const past = [...new Map(rows.filter((row) => row.judged > 0 && row.day >= dayAfter(today, -DAYS_OF_THE_PAST) && !named.has(nameOf(row))).map((row) => [nameOf(row), row])).values()]
      const all = [...settings.map(([id, setting]) => ({ id, setting, package: setting.package, agent: setting.agent })), ...past.map(({ package: name, agent }) => ({ id: null, setting: null, package: name, agent }))]
      return {
        timeZone, today, kind: kind ?? null, ...rulesOf(runtime, area, 'new'), caseTests: caseTestsAre(runtime, area),
        agents: all.map(({ id, setting, ...of }) => {
          const isIts = (row: AgentOfPackage): boolean => nameOf(row) === nameOf(of)
          const its = rows.filter(isIts)
          const lot = (setting && (kind === undefined ? lotsOf(setting).find((one) => one.kind === 'run') : lotFor(setting, kind))) ?? null
          const warnUnder = lot?.warnUnder
          const isOver = ({ day }: { day: string }): boolean => day < today
          const warnings = lot ? warningsOfLot(lot, { together: together.filter((row) => isIts(row) && isOver(row)), apart: apart.filter((row) => isIts(row) && isOver(row)), changes: changesOf(of, lot.judges) }) : []
          const week = weekOf(its, (row) => (row as QualityDayRow).runs, today, warnings.filter(({ about }) => about.tool === undefined).map(({ warning }) => warning))
          const last = its.findLast(({ day, runs }) => day < today && runs > 0)?.day
          const newest = its.filter(({ day }) => day === last)
          const one = agentOf(of)
          const pkg = one?.pkg ?? titles.all.find(({ release }) => release.package === of.package)?.pkg
          const judgesOf = ({ judges }: LotOfSetting): Array<z.input<typeof JudgeOfSample>> => judges.map((judge) => {
            const { values, ...named } = judge
            const [file, how] = [fileOfJudge(pkg ?? { judges: {} }, named), howOfJudge(pkg ?? { judges: {} }, named)]
            return { id: keyOfJudge(judge), title: file?.title ?? judge.judge ?? judge.ready!, severity: upTo(judge.severity), ofPackage: upTo(judge.judge === undefined ? null : file?.severity), scale: how && scaleOfJudge(how), values: values ? ({ ...values } as z.input<typeof OwnValues>) : null, program: shownProgram(how?.kind === 'code' ? how : null) }
          })
          const spentOf = (kinds: readonly WorkKind[]) => sum(costsOfKinds.filter((row) => isIts(row) && kinds.includes(row.kind)).map(({ usd }) => usd))
          return {
            id, ...of, packageTitle: titles.package(of), agentTitle: titles.agent(of), ...(id === null ? { locked: false, twoPeople: false } : rulesOf(runtime, area, id)), ...week,
            does: doesOf(one),
            setting: lot && {
              judges: judgesOf(lot), percent: lot.percent, atLeast: lot.atLeast, atMost: lot.atMost, money: setting!.money, warnUnder: warnUnder ?? null,
            },
            samples: setting ? samplesOf(setting, spentOf).map(({ lot, ...sample }) => ({ ...sample, warnUnder: lot.warnUnder ?? null, ...(withJudges === 'true' && { judges: judgesOf(lot) }) })) : [], money: setting?.money ?? null,
            critical: sumOf(its.filter(({ day }) => day < today && day >= dayAfter(today, -7)), ({ critical }) => critical),
            warnings: warnings.map(({ about: { tool = null }, warning }) => shownWarning(warning, { tool, toolTitle: tool === null ? null : titleOfTool(pkg, tool) })),
            isUnsure: warnings.length === 0 && warnUnder !== undefined && week.average !== null && week.average < warnUnder,
            newest: last === undefined ? null : { day: last, ...countsOf(newest), problem: problemOf(newest) },
            spentToday: costs.find(isIts)?.usd ?? '0',
            // one that looks at its conversations is no news for whoever asks about all of its work
            fitting: lot ? fittingOf(titles, of, kind, kind === undefined && setting ? lotsOf(setting).flatMap(({ judges }) => judges) : lot.judges) : [],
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
    summary: 'The scores of one agent day by day, with the releases that came in between, what each judge said, why something was not good, and how often people and judges say the same. `kind`: as in the list. Of calls each tool stands for itself in `tools`, and `tool` gives the days of one of them.',
    query: z.object({ ...WhichAgent, days: z.coerce.number().int().min(1).max(MOST_DAYS).default(USUAL_DAYS), kind: Kind.optional(), tool: ToolOfCall.optional() })
      .refine(({ kind, tool }) => tool === undefined || kind === 'call', { error: 'needs "kind=call"', path: ['tool'] }),
    answer: DaysOfAgent,
    async handle({ runtime, area, query: { days: count, kind, tool, package: name, agent } }) {
      const of = { package: name, agent }
      const setting = runtime.quality.settingsOf(area).find((one) => nameOf(one) === nameOf(of))
      const lot = setting && (kind === undefined ? lotsOf(setting).find((one) => one.kind === 'run') : lotFor(setting, kind))
      const [titles, changesOf, found] = await Promise.all([titlesOf(runtime, area), modelChangesIn(runtime, area), runtime.store.inArea(area, async (tx) => {
        const { timeZone } = (await getArea(tx))!
        const to = dayAfter(dayOf(runtime.clock.now(), timeZone), -1)
        const span = { from: dayAfter(to, 1 - count), to }
        const only = { ...span, kind, tool }
        const inDays: KindDayRow[] = kind === undefined ? [] : await listKindDays(tx, { ...only, of })
        return {
          timeZone, ...span, inDays, together: kind === undefined ? await listQualityDays(tx, { ...span, of }) : [], judges: await listJudgesOfDays(tx, of, only), ofTools: kind === 'call' ? await listJudgesOfTools(tx, of, span) : [],
          both: isPiece(kind) ? { both: 0, same: 0 } : await compareMarks(tx, of, { ...span, kind }), releases: await listActivations(tx, of.package, span), versions: await listVersionsOfDays(tx, of, only), reasons: await listReasons(tx, of, only),
        }
      }, 'quality.days')])
      const { timeZone, from, to, inDays, together, both, releases, versions, reasons } = found
      const pkg = titles.all.find(({ release }) => release.package === of.package)?.pkg ?? { judges: {}, reads: {}, actions: {} }
      // how good a call was on average, whatever its tool
      const isMixed = kind === 'call' && tool === undefined
      const rows: QualityDayRow[] = kind === undefined ? together : isMixed ? acrossTools(inDays) : inDays
      const judges = isMixed ? judgesAcross(found.judges, found.ofTools, inDays) : found.judges
      return {
        timeZone, from, to, warnUnder: lot?.warnUnder ?? null,
        days: [...Map.groupBy(rows.filter(({ runs, marksGood, marksBad }) => runs + marksGood + marksBad > 0), ({ day }) => day)].map(([day, its]) => ({
          day, average: roundedOf(its), runs: sumOf(its, ({ runs }) => runs), ...countsOf(its), problem: problemOf(its), marksGood: sumOf(its, ({ marksGood }) => marksGood), marksBad: sumOf(its, ({ marksBad }) => marksBad), critical: sumOf(its, ({ critical }) => critical),
          warned: its.find(({ warned }) => warned !== null)?.warned ?? null,
          versions: its.toSorted((a, b) => (a.installedAt?.getTime() ?? 0) - (b.installedAt?.getTime() ?? 0)).map((one) => ({ version: one.version, average: roundedOf([one]), judged: one.judged, runs: one.runs })),
        })),
        releases: releases.map(({ version, at }) => ({ version, day: dayOf(at, timeZone), at })),
        models: changesOf(of, lot?.judges ?? []).filter(({ day }) => day >= from && day <= to),
        versions: versions.filter(({ judged }) => judged > 0).map(({ version, runs, judged, critical, judges: those }, index, all) => {
          const before = all[index + 1]
          return {
            version, critical, runs, judged, average: roundedOf(rows.filter((row) => row.version === version)),
            found: those.filter((one) => one.critical > 0).map(({ judge, title, critical: count }) => ({ id: judge, title, critical: count, isNew: before?.judges.find((other) => other.judge === judge)?.critical === 0 })),
          }
        }),
        judges: judges.map(({ judge, title, judged, low, critical, sum, noResult, problem }) => ({ id: judge, title, judged, low, critical, average: judged === 0 ? null : round1(sum / judged), noResult, problem })),
        reasons: reasonsIn(reasons, pkg), tools: kind === 'call' ? toolsOf(inDays, found.ofTools, pkg, lot ?? null) : [],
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
    summary: 'The runs that were judged, the newest day first, with what each judge said. `low`: only those that a judge did not find good. `order=worst`: those with the worst finding first, and of the same kind the newest day. `kind`: as in the list, and then one line is an answer, a whole conversation or a call. `tool`, `only`: calls of one tool, only those that change something, only those that failed. `judge`, `result`: of which this judge said this, and without `result` those that it did not find good.',
    query: z.object({
      package: Id.optional(),
      agent: Id.optional(),
      kind: Kind.optional(),
      tool: ToolOfCall.optional(),
      only: z.enum(['changes', 'failed']).optional(),
      judge: z.string().min(1).max(300).optional(),
      result: z.coerce.number().int().min(0).max(100).optional(),
      low: z.enum(['true', 'false']).default('false'),
      order: z.enum(['newest', 'worst']).default('newest'),
      /** `next` of the page before. */
      before: z.string().regex(/^\d{4}-\d{2}-\d{2}~[^~]{1,450}(~[^~]{0,200}(~(critical|high|medium|low|none))?)?$/, 'is not one that a list has given').transform((text) => {
        const [day = '', id = '', agent, word] = text.split('~')
        return { day, id, agent: agent === '' ? undefined : agent, severity: SEVERITIES.find((one) => one === word) ?? null }
      }).refine(({ day, id, agent }) => Day.safeParse(day).success && (PIECE.test(id) || Id.safeParse(id).success) && (agent === undefined || Id.safeParse(agent).success), 'is not one that a list has given').optional(),
      limit: z.coerce.number().int().min(1).max(RUNS_ON_A_PAGE).default(RUNS_ON_A_PAGE),
    }).refine((asked) => (asked.package === undefined) === (asked.agent === undefined), { error: 'needs "package" and "agent" together', path: ['agent'] })
      .refine(({ kind, tool, only }) => kind === 'call' || (tool === undefined && only === undefined), { error: 'needs "kind=call"', path: ['kind'] })
      .refine(({ judge, result }) => judge !== undefined || result === undefined, { error: 'needs "judge"', path: ['result'] })
      .refine(({ kind, before }) => before === undefined || PIECE.test(before.id) === isPiece(kind), { error: 'is of another list', path: ['before'] }),
    answer: z.object({ runs: z.array(JudgedRun), next: z.string().nullable() }),
    async handle({ runtime, area, caller, query: { package: name, agent, kind, tool, only, judge, result, low, order, before, limit } }) {
      const of = name !== undefined && agent !== undefined ? { package: name, agent } : undefined
      const { rows, runs, last } = await runtime.store.inArea(area, async (tx) => {
        const asked = { ...(of && { of }), judge, result, low: low === 'true', worstFirst: order === 'worst', limit: limit + 1, ...runsOf(caller, area) }
        const found: Array<JudgedRunRow | JudgedPieceRow> = isPiece(kind)
          ? await listJudgedPieces(tx, { ...asked, kind, tool, only, before })
          : await listJudgedRuns(tx, { ...asked, kind, before: before && { day: before.day, runId: before.id, agent: before.agent, severity: before.severity } })
        const { page: rows, last } = pageOf(found, limit)
        const ids = [...new Set(rows.map(({ runId }) => runId))]
        return { rows, last, runs: ids.length === 0 ? [] : await listRuns(tx, { ids, limit: ids.length }) }
      }, 'quality.runs')
      const place = last && ('id' in last ? [last.day, last.id, ''] : [last.day, last.runId, last.agent])
      return { runs: await shownRuns(runtime, area, rows, runs, caller), next: place ? [...place, ...(order === 'worst' ? [last!.severity ?? 'none'] : [])].join('~') : null }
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
        /** On average of the last seven days. `runs` are those that nobody waited for in a conversation. */
        runsADay: z.number(),
        aDay: z.object({ run: z.number(), answer: z.number(), talk: z.number(), call: z.number() }),
        /** The kinds of work that it does. */
        does: z.array(Kind),
        /** So many tools it can call. Each has a sample of its own. */
        tools: z.int(),
        judges: z.array(z.object({
          /** As the setting has it. */
          judge: z.object({ judge: z.string().optional(), ready: z.string().optional(), version: z.int().optional() }),
          /** Which work of this agent it can look at. */
          kinds: z.array(Kind),
          id: z.string(), title: z.string(), about: z.string().nullable(),
          /** The role of the model that is asked. Null: a program looks at it, without a cost. */
          role: z.string().nullable(),
          /** Nobody has set up a model for this role in the area. */
          isMissing: z.boolean(),
          /** Of a judge that is a program: its language, and its own values as its file has them. Null: it is none. */
          program: OfProgram.nullable(),
          /** It is a program, and this area has no sealed box or nobody has allowed code here: it would judge nothing. */
          hasNoBox: z.boolean(),
          /** Which of the two. `not_here`: it has no box. `not_allowed`: an administrator has not allowed code yet. */
          whyNoBox: z.enum(['not_here', 'not_allowed']).nullable(),
          /** Of one run, in US dollars. Null: nobody knows the price of the model. */
          costUsd: z.number().nullable(),
          /** The same for a whole conversation, which is longer, and for one call. Null too when it does not look at them. */
          costOf: z.object({ talk: z.number().nullable(), call: z.number().nullable() }),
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
      const models = areaSettings.of(area, 'models')
      const [all, counts] = await Promise.all([
        agentsInUse(runtime, area),
        store.inArea(area, async (tx) => countRunsOfAgents(tx, dayAfter(dayOf(clock.now(), (await getArea(tx))!.timeZone), -7)), 'quality.choices'),
      ])
      const prices = judgingPrices(areaSettings, area)
      const whyNoBox = (await runtime.code.whyOff(area))?.code ?? null
      return {
        agents: await Promise.all(all.map(async ({ agent, pkg, release, workflows }) => {
          const [of, ids] = [{ package: release.package, agent: agent.id }, workflows.map(({ id }) => id)]
          const week = counts.find((one) => nameOf(one) === nameOf(of)) ?? { runs: 0, answers: 0, talks: 0, calls: 0 }
          return {
            package: of.package, packageTitle: pkg.manifest.title, agent: agent.id, agentTitle: agent.title, runsADay: round1(week.runs / 7), does: kindsOfAgent(pkg, agent.id, ids), tools: toolsOfAgent(pkg.agents[agent.id]).length,
            aDay: { run: round1((week.runs - week.answers) / 7), answer: round1(week.answers / 7), talk: round1(week.talks / 7), call: round1(week.calls / 7) },
            judges: await Promise.all(judgesFor(pkg, agent.id, ids).map(async ({ judge, kinds, title, about, role, program, scale, severity, proposed, fits }) => {
              const costOf = async (kind: WorkKind) => (!kinds.includes(kind) ? null : role === null ? 0 : await costOfJudging(pkg, agent.id, ids, judge, prices, kind))
              return {
                judge, kinds, id: keyOfJudge(judge), title, about, role, scale, severity: upTo(severity), proposed: upTo(proposed), fits, isMissing: role !== null && !Object.hasOwn(models, role), program: shownProgram(program), hasNoBox: program !== null && whyNoBox !== null, whyNoBox: program === null ? null : whyNoBox,
                costUsd: role === null ? 0 : await costOfJudging(pkg, agent.id, ids, judge, prices), costOf: { talk: await costOf('talk'), call: await costOf('call') },
              }
            })),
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
      /** The calls of tools in it that were judged. */
      calls: z.array(JudgedRun),
      /** The conversation to which it belongs, as a whole. The newest first: when a conversation goes on, it is judged again. */
      talk: z.array(JudgedRun),
      marks: z.array(Mark),
      /** It has asked tables of the business map, so a mark can say what was wrong about its answer. */
      ofTables: z.boolean(),
      /** It is over and no test, and the caller is a person. */
      mayMark: z.boolean(),
      ...OfCaseTest,
    }),
    async handle({ runtime, area, caller, params: { run: runId } }) {
      const own = runsOf(caller, area)
      const seesAll = own.forPerson === undefined
      const { run, rows, calls, talk, talkRuns, asked } = await runtime.store.inArea(area, async (tx) => {
        const conversation = seesAll ? await findConversationOfRun(tx, runId) : null
        const talk = conversation ? await listJudgedPieces(tx, { kind: 'talk', conversationId: conversation.id }) : []
        return {
          run: (await listRuns(tx, { ids: [runId], limit: 1, ...own }))[0], rows: await listJudgedRuns(tx, { runId }), calls: seesAll ? await listJudgedPieces(tx, { kind: 'call', runId }) : [], talk,
          talkRuns: talk.length === 0 ? [] : await listRuns(tx, { ids: [...new Set(talk.map((one) => one.runId))], limit: talk.length }), asked: (await listEventsOfFamily(tx, runId, ['database.asked'])).events.length,
        }
      }, 'quality.run')
      if (!run) throw noSuchRun()
      const words = await wordsFor(runtime, area, runId, caller)
      const marks = await marksFor(runtime, area, { runId, caseId: run.caseId }, caller, words)
      const shown = seesAll ? await shownRuns(runtime, area, [...rows, ...calls, ...talk], [run, ...talkRuns.filter(({ id }) => id !== runId)], caller) : []
      return { judged: shown.slice(0, rows.length), calls: shown.slice(rows.length, rows.length + calls.length).toSorted((a, b) => a.call!.event - b.call!.event), talk: shown.slice(rows.length + calls.length), marks: marks.filter(({ isMine }) => seesAll || isMine), ofTables: asked > 0, mayMark: caller.kind === 'person' && run.endedAt !== null && !run.isTest, ...(await caseTestsOf(runtime, area, seesAll ? [run] : [], caller))(runId, words) }
    },
  }),
  route({
    id: 'quality.talk',
    method: 'GET',
    path: '/api/v1/areas/:area/conversations/:conversation/quality',
    feature: 'quality',
    who: { kind: 'any_role' },
    summary: 'What judges say about one conversation: as a whole, the newest score first, and about its answers. The scores are for whoever sees all runs of the area, and the words of the judges for the person whose conversation it is.',
    params: ConversationPath,
    answer: z.object({ talk: z.array(JudgedRun), answers: z.array(JudgedRun) }),
    async handle({ runtime, area, caller, params: { conversation: conversationId } }) {
      const seesAll = runsOf(caller, area).forPerson === undefined
      const { found, talk, answers, runs } = await runtime.store.inArea(area, async (tx) => {
        const found = await getConversation(tx, conversationId)
        const [talk, answers] = found && seesAll ? [await listJudgedPieces(tx, { kind: 'talk', conversationId }), await listJudgedRuns(tx, { conversationId, limit: ANSWERS_OF_A_TALK })] : [[], []]
        const ids = [...new Set([...talk, ...answers].map(({ runId }) => runId))]
        return { found, talk, answers, runs: ids.length === 0 ? [] : await listRuns(tx, { ids, limit: ids.length }) }
      }, 'quality.talk')
      // whoever sees neither the runs nor this conversation does not hear that it is there
      if (!found || (!seesAll && !(caller.kind === 'person' && caller.id === found.personId))) throw noSuchConversation(caller, area)
      const shown = await shownRuns(runtime, area, [...talk, ...answers], runs, caller)
      return { talk: shown.slice(0, talk.length), answers: shown.slice(talk.length) }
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
