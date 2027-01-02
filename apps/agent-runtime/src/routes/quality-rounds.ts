/**
 * Rounds of judging (EVA-4, #2189): somebody chooses runs that are over, with a filter or one by one, and the judges that look at them now.
 * docs/agents/quality.md#judge-the-runs-that-you-choose is the page.
 *
 * The runs that can be chosen are those that the caller sees. The marks are for everybody who sees them. What a judge wrote about a run goes only to those who may read the values of this run.
 */
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { less } from '@nexgile/agent-runtime/models'
import { groupAlike, HIGHEST, inSample, type JudgeOfRound, judgeSchema, keyInRound, LOWEST, MOST_JUDGES, MOST_ROUND_RUNS, openReasons, ROUND_AT_ONCE, round1, type StartedRound } from '@nexgile/agent-runtime/quality'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import {
  type AgentOfPackage, getArea, inBothRounds, LEFT_OUT, listRoundJudges, listRounds, listRoundWorks, listRuns, namesOfIds, pageOf, type RoundJudgeRow, type RoundRow, ROUND_STATES, type RoundWorkRow, type RunSummary, type RunsToChoose, sampleOfAgents,
} from '@nexgile/agent-runtime/store'
import { CSV_LANGUAGES, CSV_SEPARATORS, type CsvLanguage, csvRow, separatorFor } from '@nexgile/agent-runtime/usage'
import { type JudgeSeverity, SEVERITIES } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Name, RunNames, runNames, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { placeToImprove } from '../where-to-try.ts'
import { caseTestsOf, OfCaseTest } from '../runs/case-tests-of.ts'
import { FINDER, SentFilter } from '../runs/finder.ts'
import { rolesOf, runsOf } from '../runs/may-see.ts'
import { checkNotOfOne } from '../runs/of-one-person.ts'
import { WORDS, wordsForAll } from '../runs/others-data.ts'
import { asking } from './find-runs.ts'
import { ChangedBy } from './people.ts'
import { JudgedBy, JudgeNamed, OfProgram, OwnValues, Problem, READS, Scale, Severity, shownProgram, titlesOf, UpTo, upTo } from './quality.ts'
import { judgeOfKey, meaningOf } from './quality-kinds.ts'

const PATH = '/api/v1/areas/:area/quality/rounds'
const RoundPath = z.object({ area: z.string(), round: z.uuid() })
/** It costs money, and it is no matter of whoever only looks. */
const STARTS = { kind: 'roles', roles: ['builder', 'operator', 'administrator'] } as const
/** The daily sample beside a round is that of so many days until it was started. */
const DAYS_BESIDE = 30
/** Each run is looked at for what this caller may read of it. */
const RUNS_ON_A_PAGE = 50
const ROUNDS_ON_A_PAGE = 50
/** So many reasons are compared with each other, the lowest marks first. */
const MOST_REASONS = 1_000
/** So many runs stand beside a reason with their names. */
const NAMED = 2

const Score = z.number().min(LOWEST).max(HIGHEST)
const Usd = z.string()
const LeftOut = z.object(Object.fromEntries(LEFT_OUT.map((why) => [why, z.int()])) as Record<(typeof LEFT_OUT)[number], z.ZodInt>).partial()
const AgentIn = z.strictObject({ package: Id, agent: Id })
const Which = {
  /** The fields of the filter, as `runs.list` takes them. */
  filter: SentFilter.optional(),
  /** The ids of runs, in place of a filter. */
  runs: z.array(Id).min(1).max(MOST_ROUND_RUNS).refine((runs) => new Set(runs).size === runs.length, 'names one of them twice').optional(),
  /** Only what these agents did in them. Without it, what every agent did. */
  agents: z.array(AgentIn).min(1).max(100).optional(),
  /** So many runs at most. From more of them a lot draws, and it is the same one each time. */
  most: z.int().min(1).max(MOST_ROUND_RUNS).default(MOST_ROUND_RUNS),
}
const oneWay = <T extends { filter?: unknown; runs?: unknown }>({ filter, runs }: T): boolean => (filter === undefined) !== (runs === undefined)
const ONE_WAY = { error: 'needs either "filter" or "runs"', path: ['filter'] }

/** A judge as somebody names it: a ready one with its version, or a file of a package. */
const JudgeNamedIn = z.strictObject({
  /** Only of a file of a package: which package it is. */
  package: Id.optional(), judge: z.string().max(200).optional(),
  ready: z.string().max(200).optional(), version: z.int().optional(),
  /** Up to which result a finding is how bad. Without it, what the judge itself says. */
  severity: UpTo.optional(),
  /** The own values of a judge that is a program, for this round. What is left out is as in its file. */
  values: OwnValues.optional(),
})
const JudgesOfRound = z.array(JudgeNamedIn).min(1).max(MOST_JUDGES).transform((all, ctx): JudgeOfRound[] => all.flatMap(({ package: name, ...rest }, index) => {
  const wrong = (message: string, ...path: string[]): [] => {
    ctx.addIssue({ code: 'custom', message, path: [index, ...path] })
    return []
  }
  const read = judgeSchema.safeParse(rest)
  if (!read.success) return read.error.issues.flatMap(({ message, path }) => wrong(message, ...path.map(String)))
  if (read.data.judge === undefined) return name === undefined ? [read.data] : wrong('belongs only to a judge of a package', 'package')
  const of = Id.safeParse(name)
  return of.success ? [{ ...read.data, package: of.data }] : wrong('is missing: which package has this judge', 'package')
})).refine((judges) => new Set(judges.map(keyInRound)).size === judges.length, 'names one of them twice')

const Money = z.object({
  /** What all rounds of the area together may cost on a day: the setting `qualityRounds`. */
  limit: Usd,
  spentToday: Usd,
  left: Usd,
})
const moneyOf = ({ limit, spent }: { limit: string; spent: string }): z.input<typeof Money> => ({ limit, spentToday: spent, left: Number(spent) >= Number(limit) ? '0' : less(limit, spent) })

const Pieces = z.array(AgentIn.extend({ title: z.string().nullable(), pieces: z.int() }))
const Look = z.object({
  /** So many runs the filter finds, or so many were named. */
  found: z.int(),
  /** Of these, so many can be judged. */
  able: z.int(),
  /** So many would be judged: a lot draws them when there are more. */
  runs: z.int(),
  /** What one agent did in one run is one piece of work, and has a mark of its own. */
  pieces: z.int(),
  /**
   * How many runs cannot be judged, and why. `at_work`: they go on. `deleted`: their record or their data is gone. `test`: nobody did real work in them. `outside`: an agent that was built with
   * another kit worked there. `no_agent`: no agent worked in them, or none of those that were asked for. `no_release`: their package cannot be read any more.
   */
  leftOut: LeftOut,
  agents: Pieces,
  /** Every judge that has something to look at, those of the daily sample first. */
  judges: z.array(z.object({
    /** As `quality_rounds.start` takes it. */
    judge: JudgeNamedIn,
    id: z.string(), title: z.string(), about: z.string().nullable(),
    /** The settings of the area name it for one of these agents. */
    isOfArea: z.boolean(),
    /** Whether a ready one fits: `offered`, `possible` or `nothing`. Null: a judge of a package. */
    fits: z.string().nullable(),
    /** The role of the model that is asked, and which one that is now. Null: a program judges. */
    role: z.string().nullable(), model: z.string().nullable(),
    /** Why nobody can take it. `no_judge`: there is no model for its role. `no_price`: nobody knows what the model costs. `no_box`: it is a program, and this area has no sealed box or nobody has allowed code here. */
    problem: z.enum(['no_judge', 'no_price', 'no_box']).nullable(),
    /** Of a judge that is a program: its language, and its own values as its file has them. Null: it is none. */
    program: OfProgram.nullable(),
    scale: Scale,
    severity: UpTo.nullable(),
    /** It looks at so many pieces of the work. */
    pieces: z.int(),
    /** For all of them, in US dollars. Null: nobody knows it. */
    costUsd: z.number().nullable(),
    /** For all of them, when several are judged at the same time. */
    tookMs: z.int(),
  })),
  money: Money,
  /** The filter with its times as they are now, so that the same runs are meant when somebody starts later. Null: runs were named. */
  filter: z.record(z.string(), z.string()).nullable(),
})

const Spread = z.array(z.int()).length(5)
const Beside = z.object({ judged: z.int(), average: Score.nullable() })
const JudgeIn = JudgeNamed.extend({
  judge: JudgeNamedIn,
  least: z.int(), most: z.int(), goodFrom: z.int(),
  judged: z.int(), average: Score.nullable(),
  /** So often its result was not good, and so often that was critical. */
  low: z.int(), critical: z.int(),
  noResult: z.int(),
  /** So many pieces of the work are nothing for it. */
  notFor: z.int(),
  problem: Problem,
  /** How many of its marks are about 1, 2, 3, 4 and 5. */
  spread: Spread,
  costUsd: Usd,
})
export const Chosen = z.object({
  /** With its times as they were then. Null: somebody named the runs. */
  filter: z.record(z.string(), z.string()).nullable(),
  /** It had words of a search too, which nobody keeps. */
  searched: z.boolean(),
  /** So many were named. */
  named: z.int().nullable(),
  most: z.int(),
  agents: z.array(AgentIn).nullable(),
})
const Round = z.object({
  id: z.uuid(),
  name: z.string(),
  by: ChangedBy,
  askedAt: Time,
  endedAt: Time.nullable(),
  /** `working`: also while it waits, and then `problem` says for what. `stopped`: somebody ended it before all was judged. */
  state: z.enum(ROUND_STATES),
  /** Somebody has pressed Stop, and what is being judged in this moment is still ended. */
  isEnding: z.boolean(),
  /** `no_money`: the money of the day for rounds is used up. `judge_away`, `no_judge`, `no_price`: the model that judges. `stopped`: somebody has stopped the agents. */
  problem: Problem,
  /** Then it looks again. */
  nextAt: Time.nullable(),
  chosen: Chosen,
  found: z.int(), leftOut: LeftOut,
  runs: z.int(),
  /** What one agent did in one run is one piece of work. */
  pieces: z.int(),
  agents: Pieces,
  judged: z.int(), waits: z.int(),
  /** The judges had no result, or nothing to look at. */
  noResult: z.int(),
  /** Somebody stopped it before. */
  leftOver: z.int(),
  /** Their record was deleted before they were judged. */
  gone: z.int(),
  /** Of all judges, from 1 to 5. */
  average: Score.nullable(),
  low: z.int(), critical: z.int(),
  spread: Spread,
  expectedUsd: Usd.nullable(), costUsd: Usd,
  /** So long the rest takes. Null: it is over, it waits, or nobody can say it. */
  leftMs: z.int().nullable(),
  judges: z.array(JudgeIn),
  mayStop: z.boolean(),
  /** Give it another name, or delete it: whoever started it, and an administrator. */
  mayChange: z.boolean(),
})
const RoundBeside = z.object({
  /** What the daily sample gave these agents in the days before. */
  sample: Beside.extend({ days: z.int(), judges: z.array(Beside.extend({ id: z.string() })) }),
  /** The round that `with` names. */
  round: Beside.extend({
    id: z.uuid(), name: z.string(), askedAt: Time, state: z.enum(ROUND_STATES), pieces: z.int(), low: z.int(), spread: Spread, costUsd: Usd,
    judges: z.array(Beside.extend({ id: z.string() })),
    /** What both have judged: so many pieces, with the average that this one and that one gave them. */
    both: z.object({ pieces: z.int(), average: Score.nullable(), other: Score.nullable() }),
  }).nullable(),
})

const nameOfAgent = ({ package: name, agent }: AgentOfPackage): string => `${name}/${agent}`
const averageOf = ({ judged, sum: all }: { judged: number; sum: number }): number | null => (judged === 0 ? null : round1(all / judged))
export const noSuchRound = () => new HttpError('not_found', 'There is no such round of judging in this area. Somebody may have deleted it.')
const mayStart = (caller: Caller, area: string): boolean => STARTS.roles.some((role) => rolesOf(caller, area).has(role))
const mayChange = (caller: Caller, area: string, { maker }: RoundRow): boolean => rolesOf(caller, area).has('administrator') || (mayStart(caller, area) && caller.kind !== 'nobody' && maker.kind === caller.kind && maker.id === caller.id)

type ShownRound = z.input<typeof Round>
async function shownRounds({ store }: Pick<Runtime, 'store'>, area: string, rows: readonly RoundRow[], titles: { agent(of: AgentOfPackage): string | null }, caller: Caller): Promise<ShownRound[]> {
  const { judges, names } = await store.inArea(area, async (tx) => ({
    judges: await listRoundJudges(tx, rows.map(({ id }) => id)),
    names: await namesOfIds(tx, { people: rows.flatMap(({ maker }) => (maker.kind === 'person' ? [maker.id] : [])), keys: rows.flatMap(({ maker }) => (maker.kind === 'access_key' ? [maker.id] : [])) }),
  }), 'quality.rounds_shown')
  return rows.map((row) => {
    const { id, name, maker, askedAt, endedAt, state, stoppedAt, problem, nextAt, chosen, found, leftOut, runs, works, agents, judged, waits, noResult, leftOver, low, critical, spread, expectedUsd, expectedMs, usd, tookMs } = row
    const ended = judged + noResult
    // a few say it better than what was thought before
    const leftMs = state !== 'working' || problem !== null || stoppedAt !== null ? null : ended >= ROUND_AT_ONCE ? (tookMs / ended / ROUND_AT_ONCE) * waits : expectedMs === null ? null : (expectedMs / works) * waits
    return {
      id, name, by: { id: maker.id, name: (maker.kind === 'person' ? names.people : names.keys)[maker.id] ?? null }, askedAt, endedAt, state, isEnding: state === 'working' && stoppedAt !== null, problem, nextAt, chosen: chosen as z.input<typeof Chosen>,
      found, leftOut, runs, pieces: works, agents: agents.map(({ works: pieces, ...of }) => ({ ...of, title: titles.agent(of), pieces })), judged, waits, noResult, leftOver, gone: Math.max(0, works - judged - noResult - leftOver - waits), average: averageOf(row), low, critical, spread,
      expectedUsd, costUsd: usd, leftMs: leftMs === null ? null : Math.round(leftMs), judges: (judges.get(id) ?? []).map(shownJudge), mayStop: state === 'working' && stoppedAt === null && mayStart(caller, area), mayChange: mayChange(caller, area, row),
    }
  })
}
/** The release whose file a judge of a package is means nothing to whoever reads it. */
const namedOf = (asked: JudgeOfRound): z.input<typeof JudgeNamedIn> => {
  const { release: _, severity, values, ...judge } = asked
  return { ...judge, ...(values && { values: { ...values } as z.input<typeof OwnValues> }), ...(severity && { severity: upTo(severity as JudgeSeverity)! }) }
}
const shownJudge = (row: RoundJudgeRow): z.input<typeof JudgeIn> => {
  const { judge: id, asked, title, least, most, goodFrom, judged, low, critical, noResult, notFor, problem, spread, usd } = row
  return { id, judge: namedOf(asked as unknown as JudgeOfRound), title, least, most, goodFrom, judged, average: averageOf(row), low, critical, noResult, notFor, problem, spread, costUsd: usd }
}

type Asked = z.output<z.ZodObject<typeof Which>>
/** Which runs somebody means, of those that they see, with the times as they are now. */
export async function whichOf(runtime: Runtime, area: string, caller: Caller, { filter, runs, agents, most }: Asked): Promise<{ asked: RunsToChoose; chosen: z.input<typeof Chosen>; kept: Record<string, string> | null }> {
  const chosen = { most, agents: agents ?? null }
  if (runs) return { asked: { finder: runsOf(caller, area), runs, agents, most }, chosen: { ...chosen, filter: null, searched: false, named: runs.length }, kept: null }
  const query = z.object(FINDER).parse(filter)
  checkNotOfOne(runtime, area, caller, query, 'chosen')
  const { finder } = await runtime.store.inArea(area, (tx) => asking(tx, { runtime, caller, area, query }), 'quality_rounds.asking')
  const { last: _last, from: _from, to: _to, ...rest } = filter!
  const kept: Record<string, string> = { ...rest, ...(finder.from && { from: finder.from.toISOString() }), ...(finder.to && { to: finder.to.toISOString() }) }
  // what somebody has typed into the search can be the name of a person, and a round stays when the case is deleted
  const { search, ...without } = kept
  return { asked: { finder, agents, most }, chosen: { ...chosen, filter: without, searched: search !== undefined, named: null }, kept }
}

const JudgedInRound = z.object({
  run: Id,
  ...RunNames,
  package: z.string(), agent: Id, agentTitle: z.string().nullable(),
  kind: z.enum(['run', 'answer']),
  version: z.string(),
  endedAt: Time,
  /** Where an answer is to be read. Null: it is no conversation of the caller. */
  conversation: Id.nullable(), message: z.int().nullable(),
  /** `waits`: for a judge. `none`: there is no result. `left`: somebody stopped the round before. */
  state: z.enum(['waits', 'judged', 'none', 'left']),
  problem: Problem,
  score: Score.nullable(),
  isLow: z.boolean(),
  severity: Severity,
  judges: z.array(JudgedBy),
  /** `hidden`: the role of the caller does not show the values of a case. `others_data`: something of it was read with the access of somebody else, or said in their conversation. */
  words: z.enum(WORDS),
  ...OfCaseTest,
})

/** What the judges wrote, where this caller may read it. */
async function openWorks(runtime: Runtime, area: string, round: string, works: readonly RoundWorkRow[], caller: Caller) {
  const wordsOf = await wordsForAll(runtime, area, works.map(({ runId }) => runId), caller)
  const said = await openReasons(runtime.quality.words, area, works.map((work) => (wordsOf.get(work.runId) === 'shown' ? work : { ...work, scores: work.scores.map((one) => ({ ...one, reason: null })) })), ({ agent }, judge) => ({ round, agent, judge }))
  return works.map((work, index) => ({ ...work, words: wordsOf.get(work.runId)!, scores: said[index]! }))
}
type OpenedWork = Awaited<ReturnType<typeof openWorks>>[number]

async function shownWorks(runtime: Runtime, area: string, round: string, works: readonly RoundWorkRow[], runs: readonly RunSummary[], caller: Caller): Promise<Array<z.input<typeof JudgedInRound>>> {
  const [titles, testOf, opened] = await Promise.all([titlesOf(runtime, area), caseTestsOf(runtime, area, runs, caller), openWorks(runtime, area, round, works, caller)])
  const byId = new Map(runs.map((run) => [run.id, run]))
  return opened.map(({ runId, package: name, agent, kind, version, endedAt, conversationId, turn, state, problem, score, isLow, severity, words, scores }) => ({
    run: runId, ...runNames(byId.get(runId)), package: name, agent, agentTitle: titles.agent({ package: name, agent }), kind, version, endedAt, conversation: words === 'shown' ? conversationId : null, message: turn, state, problem,
    score: score === null ? null : round1(score), isLow, severity, words, ...testOf(runId, words),
    judges: scores.map(({ judge, title, result, least, most, goodFrom, severity: bad, problem: none, model, reason, pointsAt, at }) => ({ id: judge, title, result, least, most, goodFrom, severity: bad, problem: none, model, reason, pointsAt, at })),
  }))
}

const RoundReason = z.object({
  /** For `reason` of `quality_rounds.runs`. */
  id: z.string(),
  judge: JudgeNamed,
  /** The words of one of these reasons, which speak for all of them. Null: the caller may read none of them, or what the result means says it. */
  text: z.string().nullable(),
  /** What the result means, as the judge has it. */
  means: z.string().nullable(),
  /** So many pieces of the work. */
  pieces: z.int(),
  /** The lowest result among them, on the scale of the judge, and the worst that was found. */
  lowest: z.number(), least: z.number(), most: z.number(), goodFrom: z.number(),
  severity: Severity,
  /** The two runs with the lowest results. */
  runs: z.array(z.object({ run: Id, ...RunNames, /** It answered in a conversation, and nobody has given the case of one a name. */ isAnswer: z.boolean(), /** When it was over. */ endedAt: Time })),
})
/** The reasons that are like no other one. */
export const OTHERS = 'others'
interface GroupOfReasons {
  shown: Omit<z.input<typeof RoundReason>, 'runs'>
  /** The lowest first. */
  works: Array<{ runId: string; agent: string; isAnswer: boolean; endedAt: Date }>
}
const workOf = ({ runId, agent, kind, endedAt }: Pick<RoundWorkRow, 'runId' | 'agent' | 'kind' | 'endedAt'>): GroupOfReasons['works'][number] => ({ runId, agent, isAnswer: kind === 'answer', endedAt })
export const ANY_WORK = /^[^~]{1,300}~[^~]{1,200}~[^~]{1,100}$/

/**
 * Why marks were low, the most first. What a judge wrote is grouped by its words, for whoever may read them. Of the others, a line says which judge it was and what its result means. `id` names one
 * of the work of the group, so an address with it goes on when others have come into the group.
 */
export async function reasonsFor(runtime: Runtime, area: string, round: string, caller: Caller): Promise<{ groups: GroupOfReasons[]; others: GroupOfReasons['works']; isCut: boolean }> {
  const { rows, judges } = await runtime.store.inArea(area, async (tx) => ({ rows: await listRoundWorks(tx, round, { low: true, limit: MOST_REASONS + 1 }), judges: (await listRoundJudges(tx, [round])).get(round) ?? [] }), 'quality_rounds.reasons')
  const { page } = pageOf(rows, MOST_REASONS)
  const works = await openWorks(runtime, area, round, page, caller)
  const groups: GroupOfReasons[] = []
  const others: GroupOfReasons['works'] = []
  for (const { judge, title, least, most, goodFrom, asked } of judges) {
    const its = works.flatMap((work) => work.scores.flatMap((score) => (score.judge === judge && score.result !== null && score.result < score.goodFrom ? [{ work, score }] : [])))
    const add = (first: (typeof its)[number], all: typeof its, text: string | null, means: string | null): void => {
      const worst = SEVERITIES.find((severity) => all.some(({ score }) => score.severity === severity)) ?? null
      groups.push({
        shown: { id: [judge, first.work.runId, first.work.agent].join('~'), judge: { id: judge, title }, text, means, pieces: all.length, lowest: Math.min(...all.map(({ score }) => score.result!)), least, most, goodFrom, severity: worst },
        works: all.toSorted((a, b) => a.score.result! - b.score.result!).map(({ work }) => workOf(work)),
      })
    }
    const read = its.filter(({ score }) => score.reason !== null)
    const { groups: alike, alone } = groupAlike(read.map(({ score }) => score.reason!))
    for (const { first, all } of alike) add(read[first]!, all.map((at) => read[at]!), read[first]!.score.reason, null)
    // one of its kind is best seen in the list below, unless there are only a few
    for (const at of alone) others.push(workOf(read[at]!.work))
    const release = (asked as unknown as JudgeOfRound).release
    const pkg = release === undefined ? null : await runtime.releases.load(area, release)
    const meaning = (result: number): string | null => meaningOf(pkg ?? { judges: {} }, judgeOfKey(inSample(asked as unknown as JudgeOfRound).judge), result)
    for (const same of Map.groupBy(its.filter(({ score }) => score.reason === null), ({ score }) => meaning(score.result!)).values()) add(same[0]!, same, null, meaning(same[0]!.score.result!))
  }
  return { groups: groups.toSorted((a, b) => b.shown.pieces - a.shown.pieces || a.shown.lowest - b.shown.lowest), others, isCut: rows.length > MOST_REASONS }
}

const refused = (found: Exclude<StartedRound, { round: RoundRow }>): HttpError => {
  if (found.kind === 'nothing') return new HttpError('conflict', 'None of these runs can be judged: they are not over yet, their record is deleted, or no agent worked in them.', { reason: 'nothing_to_judge' })
  if (found.kind === 'taken') return new HttpError('conflict', 'There is a round with this id already, and somebody else has started it.', { reason: 'id_taken' })
  const why = { does_not_fit: 'has nothing to look at in this work', no_judge: 'needs a model, and nobody has set one up for it', no_price: 'asks a model whose price nobody knows. Without a price, no limit of money holds', no_box: 'is a program, and there is no sealed box for it here, or nobody has allowed code in this area' }[found.why]
  return new HttpError('conflict', `The judge "${found.judge}" ${why}.`, { reason: found.why, fields: [{ field: 'judges', message: why }] })
}

/** `Runs of 30 December 2026, 14:05`, by the clock of the area. */
const usualName = (at: Date, timeZone: string): string => `Judged on ${new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(at).replace(' at ', ', ')}`

const HEADS: Record<CsvLanguage, readonly string[]> = {
  en: ['Run', 'Case', 'Ended', 'Package', 'Agent', 'Version', 'Mark, 1 to 5', 'State', 'Judge', 'Result', 'Lowest', 'Highest', 'Good from', 'How bad', 'Why there is no result', 'Model', 'Reason', 'Cost in USD'],
  de: ['Lauf', 'Vorgang', 'Beendet', 'Paket', 'Agent', 'Version', 'Wertung, 1 bis 5', 'Stand', 'Gutachter', 'Ergebnis', 'Kleinstes', 'Höchstes', 'Gut ab', 'Wie schlimm', 'Warum kein Ergebnis', 'Modell', 'Begründung', 'Kosten in USD'],
}
const COLUMNS = ['run', 'case', 'ended_at', 'package', 'agent', 'version', 'score', 'state', 'judge', 'result', 'least', 'most', 'good_from', 'severity', 'problem', 'model', 'reason', 'cost_usd'] as const
const STATES_IN: Record<CsvLanguage, Record<RoundWorkRow['state'], string>> = {
  en: { waits: 'Waits', judged: 'Judged', none: 'No result', left: 'Not judged' },
  de: { waits: 'Wartet', judged: 'Bewertet', none: 'Kein Ergebnis', left: 'Nicht bewertet' },
}
const SEVERITIES_IN: Record<CsvLanguage, Record<(typeof SEVERITIES)[number], string>> = {
  en: { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' },
  de: { critical: 'Kritisch', high: 'Hoch', medium: 'Mittel', low: 'Gering' },
}
/** One line for each judge and piece of work. For a person in their language with the times of the area, and for a program with names that never change and times in UTC. */
function csvOf(works: readonly OpenedWork[], runs: ReadonlyMap<string, RunSummary>, agentOf: (of: AgentOfPackage) => string | null, { language, separator, timeZone }: { language: CsvLanguage | null; separator: (typeof CSV_SEPARATORS)[number]; timeZone: string }): string {
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' })
  const number = (value: number | null): string | { decimal: string } => (value === null ? '' : { decimal: String(Math.round(value * 10_000) / 10_000) })
  const lines = works.flatMap((work) => {
    const { runId, package: name, agent, version, endedAt, state, score, problem } = work
    const run = runs.get(runId)
    const first = [runId, run?.subject ?? run?.caseKey ?? '', language ? clock.format(endedAt) : endedAt.toISOString(), name, language ? agentOf(work) ?? agent : agent, version, number(score), language ? STATES_IN[language][state] : state]
    if (work.scores.length === 0) return [csvRow([...first, '', '', '', '', '', '', problem ?? '', '', '', ''], separator)]
    return work.scores.map((one) => csvRow([
      ...first, language ? one.title : one.judge, number(one.result), number(one.least), number(one.most), number(one.goodFrom), one.severity ? (language ? SEVERITIES_IN[language][one.severity] : one.severity) : '', one.problem ?? '', one.model ?? '', one.reason ?? '', { decimal: one.costUsd },
    ], separator))
  })
  return `${language ? '\ufeff' : ''}${csvRow(language ? HEADS[language] : COLUMNS, separator)}${lines.join('')}`
}

export const qualityRoundRoutes = [
  route({
    id: 'quality_rounds.look',
    method: 'POST',
    path: `${PATH}/look`,
    feature: 'quality',
    who: STARTS,
    summary: 'What a round of judging over these runs would look at, before anybody pays for it: how many runs can be judged and why others cannot, which judges can look at them, what each of them is going to cost with the model that it asks now, and what is left of the money of the day. It starts nothing and asks no model.',
    body: z.strictObject(Which).refine(oneWay, ONE_WAY),
    answer: Look,
    async handle({ runtime, area, caller, body, request }) {
      await runtime.areaSettings.look()
      const { asked, kept } = await whichOf(runtime, area, caller, body)
      const { found, able, leftOut, works, agents, judges, money } = await runtime.qualityRounds.look(area, asked, request.signal)
      return {
        found, able, leftOut, runs: new Set(works.map(({ runId }) => runId)).size, pieces: works.length, agents: agents.map(({ works: pieces, ...of }) => ({ ...of, pieces })), money: moneyOf(money), filter: kept,
        judges: judges.map(({ key, judge, title, about, isOfArea, fits, role, model, problem, program, scale, severity, proposed, works: pieces, usd, ms }) => ({
          judge: namedOf(judge), id: key, title, about, isOfArea, fits: fits?.state ?? null, role, model, problem, program: shownProgram(program), scale, severity: upTo(judge.severity ?? severity ?? proposed), pieces, costUsd: usd, tookMs: Math.round(ms / ROUND_AT_ONCE),
        })),
      }
    },
  }),
  route({
    id: 'quality_rounds.start',
    method: 'POST',
    path: PATH,
    feature: 'quality',
    who: STARTS,
    summary: `Has up to ${MOST_ROUND_RUNS} runs judged now, by the judges that are named: those that a filter finds or that are named, all of them or by lot. It works in the background: ask \`quality_rounds.get\` until its state is not \`working\` any more. Whoever started it is told by email when it is over. Its marks stay apart from the daily sample, and its money is that of the setting \`qualityRounds\`. That it was started, and with which judges, stands in the record of the area. With an \`id\` of your own, asking twice starts one.`,
    body: z.strictObject({
      ...Which,
      /** Of whoever asks: the same one twice is one round. */
      id: z.uuid().optional(),
      name: Name.optional(),
      judges: JudgesOfRound,
    }).refine(oneWay, ONE_WAY),
    answer: Round,
    status: 201,
    errors: ['conflict'],
    async handle({ runtime, area, caller, body: { id = Bun.randomUUIDv7(), name, judges, ...which }, request }) {
      await runtime.areaSettings.look()
      const { asked, chosen } = await whichOf(runtime, area, caller, which)
      const { timeZone } = (await runtime.store.inArea(area, getArea, 'quality_rounds.area'))!
      const found = await runtime.qualityRounds.start(area, { id, name: name ?? usualName(runtime.clock.now(), timeZone), maker: actorOf(caller), runs: asked, chosen: JSON.parse(JSON.stringify(chosen)), judges }, request.signal)
      if (!('round' in found)) throw refused(found)
      return (await shownRounds(runtime, area, [found.round], await titlesOf(runtime, area), caller))[0]!
    },
  }),
  route({
    id: 'quality_rounds.list',
    method: 'GET',
    path: PATH,
    feature: 'quality',
    who: READS,
    summary: 'The rounds of judging that people and programs have asked for, the newest first. `search`: only those with this in their name. `mine`: only those of the caller.',
    query: z.object({
      search: Search.optional(),
      state: z.enum(ROUND_STATES).optional(),
      mine: z.enum(['true', 'false']).default('false'),
      /** `next` of the page before. */
      before: z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z~[0-9a-f-]{36}$/, 'is not one that a list has given').transform((text) => ({ askedAt: new Date(text.slice(0, text.indexOf('~'))), id: text.slice(text.indexOf('~') + 1) }))
        .refine(({ askedAt, id }) => !Number.isNaN(askedAt.getTime()) && z.uuid().safeParse(id).success, 'is not one that a list has given').optional(),
      limit: z.coerce.number().int().min(1).max(ROUNDS_ON_A_PAGE).default(ROUNDS_ON_A_PAGE),
    }),
    answer: z.object({ rounds: z.array(Round), next: z.string().nullable() }),
    async handle({ runtime, area, caller, query: { search, state, mine, before, limit } }) {
      const [rows, titles] = await Promise.all([runtime.store.inArea(area, (tx) => listRounds(tx, { search, state, maker: mine === 'true' ? actorOf(caller).id : undefined, before, limit: limit + 1 }), 'quality_rounds.list'), titlesOf(runtime, area)])
      const { page, last } = pageOf(rows, limit)
      return { rounds: await shownRounds(runtime, area, page, titles, caller), next: last ? `${last.askedAt.toISOString()}~${last.id}` : null }
    },
  }),
  route({
    id: 'quality_rounds.get',
    method: 'GET',
    path: `${PATH}/:round`,
    feature: 'quality',
    who: READS,
    summary: `One round of judging: how far it is, the average and the spread of its marks for each judge, and beside them what the daily sample gave the same agents in the ${DAYS_BESIDE} days before. \`with\`: another round, to compare both.`,
    params: RoundPath,
    query: z.object({ with: z.uuid().optional() }),
    answer: z.object({
      round: Round, beside: RoundBeside, money: Money,
      /** Where Studio goes on with what was low (docs/agents/improve.md). `none`, `not_taken`, `not_connected`: there is no Studio for it. `not_allowed`: the area does not let its work be used (`improvesIn`). */
      improve: z.object({ studio: z.object({ address: z.string(), /** What Studio calls this Runtime. */ runtime: z.string() }).nullable(), whyNot: z.enum(['none', 'not_taken', 'not_connected', 'not_allowed']).nullable() }),
    }),
    async handle({ runtime, area, caller, params: { round: id }, query: { with: other } }) {
      await runtime.areaSettings.look()
      const [row, titles, against, improve] = await Promise.all([runtime.qualityRounds.get(area, id), titlesOf(runtime, area), other === undefined ? null : runtime.qualityRounds.get(area, other), placeToImprove(runtime, area)])
      if (!row) throw noSuchRound()
      if (other !== undefined && !against) throw new HttpError('not_found', 'The round to compare it with is not there any more.', { reason: 'no_other_round' })
      const { sample, both, spent } = await runtime.store.inArea(area, async (tx) => {
        const { timeZone } = (await getArea(tx))!
        const to = dayOf(row.askedAt, timeZone)
        return {
          sample: await sampleOfAgents(tx, row.agents.map(({ package: name, agent }) => ({ package: name, agent })), { from: dayAfter(to, -DAYS_BESIDE), to }),
          both: against ? await inBothRounds(tx, id, against.id) : null, spent: await runtime.qualityRounds.spentToday(tx),
        }
      }, 'quality_rounds.get')
      const [shown, shownOther] = await shownRounds(runtime, area, against ? [row, against] : [row], titles, caller)
      const ofSample = shown!.judges.flatMap(({ id: key, judge }) => {
        const { judge: name, package: of } = inSample(judge as JudgeOfRound)
        const its = sample.judges.filter((one) => one.judge === name && (of === null || one.package === of))
        const judged = its.reduce((all, one) => all + one.judged, 0)
        return judged === 0 ? [] : [{ id: key, judged, average: averageOf({ judged, sum: its.reduce((all, one) => all + one.sum, 0) }) }]
      })
      return {
        round: shown!, money: moneyOf({ limit: runtime.qualityRounds.limitOf(area), spent }), improve,
        beside: {
          sample: { days: DAYS_BESIDE, judged: sample.judged, average: averageOf(sample), judges: ofSample },
          round: shownOther ? {
            id: shownOther.id, name: shownOther.name, askedAt: shownOther.askedAt, state: shownOther.state, pieces: shownOther.pieces, judged: shownOther.judged, average: shownOther.average, low: shownOther.low, spread: shownOther.spread, costUsd: shownOther.costUsd,
            judges: shownOther.judges.map(({ id: key, judged, average }) => ({ id: key, judged, average })),
            both: { pieces: both!.works, average: averageOf({ judged: both!.works, sum: both!.sum }), other: averageOf({ judged: both!.works, sum: both!.otherSum }) },
          } : null,
        },
      }
    },
  }),
  route({
    id: 'quality_rounds.runs',
    method: 'GET',
    path: `${PATH}/:round/runs`,
    feature: 'quality',
    who: READS,
    summary: 'The runs of one round of judging with what each judge said, the lowest first. `low`: only those that a judge did not find good. `judge`: only those that this one did not find good. `reason`: only those of one line of `quality_rounds.reasons`, or `others`.',
    params: RoundPath,
    query: z.object({
      low: z.enum(['true', 'false']).default('false'),
      judge: z.string().min(1).max(300).optional(),
      reason: z.string().refine((text) => text === OTHERS || ANY_WORK.test(text), 'is not one that the reasons have given').optional(),
      /** `next` of the page before. */
      after: z.string().regex(/^(?:\d(?:\.\d{1,20})?|none)~\d{1,9}$/, 'is not one that a list has given').transform((text) => {
        const [score, place] = text.split('~')
        return { score: score === 'none' ? null : Number(score), place: Number(place) }
      }).optional(),
      limit: z.coerce.number().int().min(1).max(RUNS_ON_A_PAGE).default(RUNS_ON_A_PAGE),
    }),
    answer: z.object({ runs: z.array(JudgedInRound), next: z.string().nullable() }),
    async handle({ runtime, area, caller, params: { round }, query: { low, judge, reason, after, limit } }) {
      if (!(await runtime.qualityRounds.get(area, round))) throw noSuchRound()
      const [key, runId, agent] = reason?.split('~') ?? []
      const found = reason === undefined ? null : await reasonsFor(runtime, area, round, caller)
      const works = found && (reason === OTHERS ? found.others : found.groups.find(({ shown, works: its }) => shown.judge.id === key && its.some((one) => one.runId === runId && one.agent === agent))?.works ?? [])
      const { page, last, runs } = await runtime.store.inArea(area, async (tx) => {
        const { page, last } = pageOf(await listRoundWorks(tx, round, { low: low === 'true', judge, ...(works && { works }), after, limit: limit + 1 }), limit)
        const ids = [...new Set(page.map((one) => one.runId))]
        return { page, last, runs: ids.length === 0 ? [] : await listRuns(tx, { ids, limit: ids.length }) }
      }, 'quality_rounds.runs')
      return { runs: await shownWorks(runtime, area, round, page, runs, caller), next: last ? `${last.score ?? 'none'}~${last.place}` : null }
    },
  }),
  route({
    id: 'quality_rounds.reasons',
    method: 'GET',
    path: `${PATH}/:round/reasons`,
    feature: 'quality',
    who: READS,
    summary: 'Why marks of one round were low, the most first. Reasons that say the same in other words stand in one line. Whoever may not read what stands in a run sees only which judge it was, and what its result means.',
    params: RoundPath,
    answer: z.object({
      reasons: z.array(RoundReason),
      /** So many reasons are like no other one. */
      others: z.int(),
      /** There are more low marks than are compared here: these are the lowest ones. */
      isCut: z.boolean(),
    }),
    async handle({ runtime, area, caller, params: { round } }) {
      if (!(await runtime.qualityRounds.get(area, round))) throw noSuchRound()
      const { groups, others, isCut } = await reasonsFor(runtime, area, round, caller)
      const lowest = groups.map(({ works }) => [...new Map(works.map((work) => [work.runId, work])).values()].slice(0, NAMED))
      const ids = [...new Set(lowest.flat().map(({ runId }) => runId))]
      const runs = new Map((ids.length === 0 ? [] : await runtime.store.inArea(area, (tx) => listRuns(tx, { ids, limit: ids.length }), 'quality_rounds.reasons_named')).map((run) => [run.id, run]))
      return { reasons: groups.map(({ shown }, index) => ({ ...shown, runs: lowest[index]!.map(({ runId, isAnswer, endedAt }) => ({ run: runId, ...runNames(runs.get(runId)), isAnswer, endedAt })) })), others: others.length, isCut }
    },
  }),
  route({
    id: 'quality_rounds.stop',
    method: 'POST',
    path: `${PATH}/:round/stop`,
    feature: 'quality',
    who: STARTS,
    summary: 'Ends a round of judging before all is judged. The marks that are there stay. Nothing happens when it is over already.',
    params: RoundPath,
    answer: Round,
    async handle({ runtime, area, caller, params: { round } }) {
      if (!(await runtime.qualityRounds.get(area, round))) throw noSuchRound()
      await runtime.qualityRounds.stop(area, round, actorOf(caller))
      const [now, titles] = await Promise.all([runtime.qualityRounds.get(area, round), titlesOf(runtime, area)])
      if (!now) throw noSuchRound()
      return (await shownRounds(runtime, area, [now], titles, caller))[0]!
    },
  }),
  route({
    id: 'quality_rounds.change',
    method: 'PATCH',
    path: `${PATH}/:round`,
    feature: 'quality',
    who: STARTS,
    summary: 'Gives a round of judging another name. `was`: the name that the caller has seen. When somebody else has changed it since, nothing is overwritten.',
    params: RoundPath,
    body: z.strictObject({ name: Name, was: z.string().max(200) }),
    answer: Round,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { round }, body }) {
      const row = await runtime.qualityRounds.get(area, round)
      if (!row) throw noSuchRound()
      if (!mayChange(caller, area, row)) throw onlyMaker()
      const became = await runtime.qualityRounds.rename(area, round, body)
      if (became === 'gone') throw noSuchRound()
      const now = await runtime.qualityRounds.get(area, round)
      if (!now) throw noSuchRound()
      if (became === 'changed' && now.name !== body.name) throw new HttpError('conflict', `Somebody has changed this name in the meantime. It is "${now.name}" now.`, { reason: 'changed_meanwhile' })
      return (await shownRounds(runtime, area, [now], await titlesOf(runtime, area), caller))[0]!
    },
  }),
  route({
    id: 'quality_rounds.delete',
    method: 'DELETE',
    path: `${PATH}/:round`,
    feature: 'quality',
    who: STARTS,
    summary: 'Deletes a round of judging with its marks and reasons. What is judged in this moment is thrown away. The runs stay as they are, and what it has cost stays counted.',
    params: RoundPath,
    answer: null,
    async handle({ runtime, area, caller, params: { round } }) {
      const row = await runtime.qualityRounds.get(area, round)
      if (!row) throw noSuchRound()
      if (!mayChange(caller, area, row)) throw onlyMaker()
      if (!(await runtime.qualityRounds.delete(area, round, actorOf(caller)))) throw noSuchRound()
    },
  }),
  route({
    id: 'quality_rounds.file',
    method: 'GET',
    path: `${PATH}/:round/file`,
    feature: 'quality',
    who: READS,
    summary: 'What came of a round as a file with commas: a line for each piece of work and judge, the lowest first. A reason stands in it only where the caller may read it. That somebody has taken it out stands in the record of the area.',
    params: RoundPath,
    query: z.object({
      /** Headings and words in this language, with the times of the area. Without it, the file is for programs: names that never change, a comma, and times in UTC. */
      language: z.enum(CSV_LANGUAGES).optional(),
      /** What the spreadsheet of the person takes between two cells, by the region of their computer. Without it, `semicolon` for `de` and else `comma`. */
      separator: z.enum(CSV_SEPARATORS).optional(),
    }),
    answer: { own: `The file. Without a language it has these columns: ${COLUMNS.join(', ')}`, type: 'text/csv' },
    async handle({ runtime, area, caller, params: { round }, query: { language = null, separator = separatorFor(language) } }) {
      const row = await runtime.qualityRounds.get(area, round)
      if (!row) throw noSuchRound()
      const { works, runs, timeZone } = await runtime.store.inArea(area, async (tx) => {
        const works = await listRoundWorks(tx, round)
        const ids = [...new Set(works.map(({ runId }) => runId))]
        return { works, runs: ids.length === 0 ? [] : await listRuns(tx, { ids, limit: ids.length }), timeZone: (await getArea(tx))!.timeZone }
      }, 'quality_rounds.file')
      const [opened, titles] = [await openWorks(runtime, area, round, works, caller), await titlesOf(runtime, area)]
      const text = csvOf(opened, new Map(runs.map((run) => [run.id, run])), titles.agent, { language, separator, timeZone })
      await runtime.store.inArea(area, (tx) => addAreaEvent(tx, runtime.clock, { type: 'quality.round_saved', v: 1, actor: actorOf(caller), details: { round, pieces: works.length } }), 'quality_rounds.saved')
      return new Response(text, { headers: { 'content-type': 'text/csv; charset=utf-8; header=present', 'content-disposition': `attachment; filename="round-${area}-${dayOf(row.askedAt, timeZone)}-${round.slice(-6)}.csv"` } })
    },
  }),
]
const onlyMaker = () => new HttpError('forbidden', 'Only whoever has started this round, and an administrator, may change or delete it.')
