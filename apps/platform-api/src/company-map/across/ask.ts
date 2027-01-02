/**
 * ACR-3 (#2458): one question over several sources (docs/cloud/questions-over-several-sources.md). Whoever asks writes it with the names of the company map, and everything of the product that
 * asks several sources comes through here: a chat, a kept answer, an order by the clock, a document.
 *
 * 1. What counts in the map for this person today is read, and the question is held against it (map.ts). What is not in it does not exist.
 * 2. The plan says who is asked what, in which order, and which keys go on (`@nexgile/data-across/plan`). No model has a say in it.
 * 3. Before the first source is asked, all of them are looked at: the right, what is open, and whether the whole question fits into the limits. When one says no, none is asked.
 * 4. Each part goes the one way to a database, `ask` of data-connections/ask.ts, as a question of this person (parts.ts). There is no other way to a source in this file.
 * 5. The rows go through a closed process and nowhere else (`@nexgile/data-across/run`).
 *    Where the answer is about single records, the other systems that have a field of it are asked for the same records, and both values are named (beside.ts).
 * 6. Before the answer is given, it is looked once more whether the person may still have the rows of every source, and whether the map still says what was worked out with.
 *
 * A question about numbers that are made of several sources (#2462) has a plan for each of their sums, and some of them only when others have answered. All of them together are this one question.
 *
 * It is all or nothing: one part without an answer, and there is a sentence that names the source and the reason, and no number. Nothing of a question, a key or a row goes into a log.
 */
import { KNOWN_SINCE, NoNumber } from '@nexgile/agent-ontology/numbers'
import { NotWritten } from '@nexgile/agent-ontology/questions'
import { addedAlike, type AlikeColumn, alikeOf, amountsWithoutRate, asItStandsIn, type AskableTable, belowToo, type CheckedColumn, type CheckedQuestion, checkQuestion, columnsOfLines, everyTableOf, factsOf, firstByText, forgottenCodes, fromNothing, type InDays, inDays, inGroups, inOrderOfNumbers, inTitles, lastDaysToSay, looksPast, markedToo, matchesAmong, mayHoldTotals, mayBeAgain, mayShareAName, mayStandForNothing, objectsOf as everyObjectOf, objectsOfNumber, type OverLines, pricedPer, sameAgain, sayAlike, sharedPlace, tablesOfSums, takenOff, timesWithoutLine, TooManyLines, treeOf, unitsTogether, withAlike, withMarked, withPer, withSameAgain, withTakenOff, withUnits, withValues, workOnLines, writtenAlike, writtenWays } from '@nexgile/agent-spec/asked'
import { lookBeside, sayBeside } from '@nexgile/data-across/differ'
import type { Row } from '@nexgile/data-across/join'
import { answerNumbers, firstQuestions, isAcross, MOST_GROUPS } from '@nexgile/data-across/numbers'
import { neededWhole, type Plan, PLAN_LIMITS, type PlanPart, planQuestion, sayRights, tellPlan, tellPlans } from '@nexgile/data-across/plan'
import { type AmongKeys, type NoPairs, type PartnersFound, runPlan, sayNoPairs } from '@nexgile/data-across/run'
import { isDbUnavailable, type OrgTx, patiently } from '@nexgile/db'
import { DATA_ACROSS_LIMITS, DATA_DEFAULTS, DATA_LIMITS, type DataAcrossNumber, type DataAcrossReason, type DataQuestionState, isDataApp } from '@nexgile/platform-client'
import { type AnswerFrom, type AnswerInstead, withoutText } from '@nexgile/shared/databases/missing'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { ask, type Asked, givenNow, kept, type LookedAhead, lookAhead, notForThem, notReady, type RowsPart } from '../../data-connections/ask.ts'
import { type DataEnv, isThere } from '../../data-connections/env.ts'
import { countAcross } from '../../data-connections/metrics.ts'
import { type ConnectionRow, connectionFor, mayStillAsk, type TableRow } from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { Viewer } from '../access.ts'
import { tableOf } from '../matches/lists.ts'
import { NoMatch } from '../matches/why.ts'
import { waysTo } from '../sources/ways.ts'
import { sayFields } from '../leads/say.ts'
import type { MapAt } from '../tried.ts'
import { BESIDE_MS, besideHere, type BesideHere, filled, hasRoom, lookedAlso, nameOfPart, otherLeads, type OtherLeads, sayOther, tellingOf, withoutOpen, withoutSaid } from './beside.ts'
import { acrossById, acrossGoesOn, type AcrossRow, endAcross, insertAcross, type NewAcross, type PartRecord, partWithout, type UseRecord } from './asked.ts'
import { type OpenMap, objectsOf, openMap, type Rests, restsOn, sayTheSame, stillSay, stoppedIn, whyStopped, withListsOfThings } from './map.ts'
import { type PairsEnv, pairsOnce, withPartners } from './pairs.ts'
import { type AskOfPart, linesAtOnce, linesOfPart, NoPart, type PartsSource, type PersonAsks, type Place, partsSource, recordOf, statementOf } from './parts.ts'
import { type BesideOfApps, fewCalls, IGNORES_LETTERS } from './few-calls.ts'
import { totalsIn } from './totals.ts'
import { sumsIn, untilWhen } from './until.ts'
import { aloneOf, fromOf, type Missing, missingOf, noNumber, sayMissing } from './partners.ts'
import { describeTable } from './source.ts'

export interface AskingAcross {
  orgId: string
  /** Made by whoever asks, so that a question that is sent twice is asked once. */
  id: string
  userId: string
  workspaceId: string | null
  sessionId: string | null
  /** The chat for which that session works, when that is another one. */
  chatId?: string | null
  /** Whether the person is still where they ask, such as in the workspace of the chat. Their right to ask is looked at here, whatever this says. */
  isHere?: (tx: OrgTx) => Promise<boolean>
  /** What the record calls it. A long one is cut. */
  title: string
  /** One SELECT over the names of the map. */
  question: string
  /** The answer goes to others than this person, such as a channel. Nothing is given that depends on a person. */
  isForOthers?: boolean
  /** USE-4: everybody who will read the answer, this person too. Each source gives what each of them may see, and the map has what each of them may ask about (data-connections/ask.ts). */
  readers?: readonly string[] | undefined
  /** The most lines of the answer. */
  lines?: number
  /** Nobody reads the lines: whoever asks wants to know how many there are. So there may be more of them than a source gives at once, and no other source is asked about single ones. */
  isForCount?: boolean
  /** Told how its parts are, each time that one of them is another way than before: for whoever waits (USE-8). */
  onParts?: (parts: readonly PartRecord[]) => void
  /** ACR-9: nobody waits for the answer, such as with an order by the clock. At each source it comes after the people (data-connections/turns.ts). */
  isProgram?: boolean
  /** PRV-2: with the map of this moment, for a measurement of a version that does not count yet, or one that is only tried (tried.ts). Undefined: what counts now. */
  mapAt?: MapAt | undefined
  /** Another map than what counts today, for whoever compares two texts of it (versions/side.ts). It is opened once more before the answer is given. */
  map?: (tx: OrgTx, viewer: Viewer) => Promise<OpenMap>
}
export interface AcrossAnswer {
  columns: CheckedColumn[]
  /** Each value as a text with all its digits. */
  rows: Array<Array<string | null>>
  /** There are more lines than these. */
  isCut: boolean
  /** What whoever reads the answer has to know: what found no partner first, then what the map and each source say, and what was seen when they were put together. */
  notes: string[]
  /** Each source with its time and its rows (ACR-6). */
  from: AnswerFrom[]
  /** Of which tables only the rows of this person were counted, and which those are. It is for whoever writes the answer out for several readers (USE-4), and in no record. */
  part: RowsPart[]
  /** Which rows found no partner in another source, and where nobody could count them. */
  partners: Missing
  /** Where systems do not say the same: both values, which one counts, and who can decide where nobody has. It holds values of rows, as the rows do. */
  differs: string[]
  /** Sums, differences and the largest lines, worked out by a program, so that nobody who reads the answer adds them up. */
  facts: string[]
  /** The plan in the words of a person, one sentence for each step. */
  plan: string[]
  /** The columns by which the lines stand in order, the first one first. Empty: in no order. Null: by something that is not in the answer. */
  orderedBy: number[] | null
}
export interface AskedAcross {
  question: AcrossRow
  /** Null: there is none, and `question.message` says why. Or it was asked before with this id, and its rows were given or are lost. */
  answer: AcrossAnswer | null
  /** There is none, and this has one (ACR-6). Only for whoever has just asked. */
  instead?: AnswerInstead
  /** With an answer: whether whoever asked may have it at this moment too, and the map says the same. For who needs it a second time and does not ask the sources again. */
  isStillTheirs?: () => Promise<boolean>
  /** With an answer: whether its days rest on the business year of the company, and whether it counts days, and which. */
  isOfYear?: boolean
  inDays?: InDays
}

/** So long a question of a part waits for a place while others of this person run at the same connection. */
const PLACE_MS = 60_000
/** So long the work waits for the database of the platform: what a source has read is paid for. */
const AWAY_MS = 45_000
/** The answer is there already, so nobody waits longer to hear in how many currencies its amounts are, or how many of its rows are cancelled. */
const QUICK_MS = 5_000
/** Two are enough to say it, and some rows have none. */
const MOST_CURRENCIES = 5
/** A key that is in no source, to see what a source would read for few of them. */
const NO_KEY = '0'

/** So many parts more a question may have to see which rows have no partner (ACR-6), and each sum of one about numbers that are made of several sources. */
const EXTRA_PARTS = 6
const EXTRA_PARTS_OF_SUM = 2
/** Those without which there is no answer. */
const neededIn = (parts: ReadonlyArray<{ isExtra?: true }>): number => parts.filter(({ isExtra }) => !isExtra).length

const NO_RIGHT = 'You may not ask one of the sources of this question any more, so there is no answer.'
/** At the end of why something of the map gives no answer now, for a model that answers in its own words. */
export const SAY_SO = ' So there is no number: say this, and do not work it out in another way.'
const CHANGED = 'The company map, or what may be seen of a source, was changed while the question ran, so its answer is not given. Ask again.'

/** There is no answer. */
class No extends Error {
  constructor(readonly state: Exclude<DataQuestionState, 'running' | 'ok'>, readonly reason: DataAcrossReason, message: string, readonly instead?: AnswerInstead, /** Of the source that broke, where no part of the question did. */ readonly connectionId?: string) {
    super(message)
  }
}
const stopped = (): No => new No('stopped', 'stopped', 'The question was stopped.')

/** To make one takes a millisecond, and a question asks for the day of each of its sources. */
const clocks = new Map<string, Intl.DateTimeFormat>()
function dayIn(now: number, timeZone: string): string {
  const clock = clocks.get(timeZone) ?? new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  clocks.set(timeZone, clock)
  return clock.format(now)
}

/** Who asks, with the rights of this moment. Null: they may not, or are not where they asked. */
export async function askerNow(tx: OrgTx, { userId, isHere, readers }: Pick<AskingAcross, 'userId' | 'isHere' | 'readers'>): Promise<(Viewer & { userId: string; manages: boolean }) | null> {
  const standing = await memberNow(tx, userId)
  if (!standing || !memberAllows(standing, 'data.ask') || (isHere && !(await isHere(tx)))) return null
  // whoever looks after the connections answers for themselves, and not for the others who read it
  return { userId, standing, manages: readers === undefined && memberAllows(standing, 'data.manage'), isPerson: false, ...(readers && { readers }) }
}

/** What is known before anything is asked. */
interface Ready {
  question: CheckedQuestion
  /** What a program works out of the lines at the end. The question and its plans know nothing of it. */
  over: OverLines | undefined
  /** What the person wrote, where a source is asked for something else, such as how often each value is there. */
  asked: CheckedQuestion
  askable: OpenMap['askable']
  /** An answer about single records, of which other systems have a field too. Its plan has the keys of the records behind the columns. */
  beside: BesideHere | null
  /** A total over a field of which nobody has decided whose value counts: the same question with the value of each other system. */
  instead: Array<OtherLeads & { question: CheckedQuestion; plan: Plan }>
  /** One of the whole question. Of numbers that are made of several sources one for each sum, by what it asks. */
  plans: ReadonlyMap<string, Plan>
  /** The plan of a sum that hangs on what another one has answered. Throws `No`. */
  planOf: (question: CheckedQuestion, tables?: readonly AskableTable[], more?: { fits?: ReadonlyMap<string, number>; isBeside?: boolean }) => Plan
  places: ReadonlyMap<string, Place>
  /** The connection behind a name of the map, also one that is asked for the pairs of a match alone. */
  connectionOf: (source: string) => string | null
  rests: readonly Rests[]
  uses: UseRecord[]
  person: PersonAsks
  manages: boolean
}

/** A plan, and what becomes of its parts. */
interface Planned {
  plan: Plan
  /** By the id of the part in the plan. In the record it has its own, because a question can have several plans. */
  records: ReadonlyMap<string, PartRecord>
  source: PartsSource
  isBegun: boolean
}
type Lines = Pick<AcrossAnswer, 'columns' | 'isCut' | 'notes'> & { rows: readonly Row[]; partners: PartnersFound[]; /** The first line that is not shown any more. */ next?: Row }
/** What the other systems say about the records of an answer. */
type Further = Pick<AcrossAnswer, 'differs' | 'rows' | 'notes' | 'plan'>

/** Once more when the line broke right at the end, so that nobody heard whether it is written. `work` has to see what it wrote itself, and it ends nothing twice. */
const heard = <T>(work: (isAgain: boolean) => Promise<T>): Promise<T> => work(false).catch((error: unknown) => {
  if (!isDbUnavailable(error) || !error.maybeDone) throw error
  return work(true)
})

/** As the record takes it. What is asked can have a longer name, such as a number with one of 200 characters. */
const shortTitle = (title: string): string => { const said = kept(title); return said.length > DATA_LIMITS.titleChars ? `${said.slice(0, DATA_LIMITS.titleChars - 1).replace(/[\ud800-\udbff]$/, '')}…` : said }

export const askAcross = (env: PairsEnv, { title, question, ...asking }: AskingAcross, signal: AbortSignal): Promise<AskedAcross> =>
  patiently(() => asked(env, { ...asking, title: shortTitle(title), question: kept(question) }, signal), { forMs: AWAY_MS })

async function asked(env: PairsEnv, asking: AskingAcross, outside: AbortSignal): Promise<AskedAcross> {
  const { orgId, userId, id } = asking
  const begun = performance.now()
  const at = new Date(env.now())
  const begin = await env.db.withOrg(orgId, async (tx) => {
    const before = await acrossById(tx, id)
    if (before) return { before }
    const who = await askerNow(tx, asking)
    return who && { who, map: await (asking.map ? asking.map(tx, who) : openMap(tx, who, at, asking.mapAt)) }
  }, { name: 'data_across.begin' })
  if (begin === null) throw new ApiError('forbidden')
  if ('before' in begin) return same(begin.before!)
  const { who, map } = begin

  const entry = (more: Pick<NewAcross, 'state' | 'uses' | 'parts'> & Partial<NewAcross>): NewAcross => ({
    id, userId, workspaceId: asking.workspaceId, sessionId: asking.sessionId, chatId: asking.chatId ?? null, title: asking.title, question: asking.question.slice(0, DATA_ACROSS_LIMITS.questionChars), mapVersionAt: map.version?.at ?? null, at, ...more,
  })
  let ready: Ready
  try {
    ready = await prepare(env, asking, who, map)
  } catch (error) {
    if (!(error instanceof No)) throw error
    return env.db.withOrg(orgId, async (tx) => {
      const isNew = await insertAcross(tx, entry({ state: error.state, reason: error.reason, message: error.message, uses: [], parts: [] }))
      const question = (await acrossById(tx, id))!
      if (isNew) await tell(env, tx, question)
      return isNew ? { question, answer: null, ...(error.instead && { instead: error.instead }) } : same(question)
    }, { name: 'data_across.not_asked' })
  }
  const { places, rests, uses, person } = ready
  /** All parts, in the order in which they are asked, as a person reads the plan. */
  const records: PartRecord[] = []
  /** So many parts have a name already. */
  let named = 0
  const planned = new Map([...ready.plans].map(([asks, plan]) => [asks, recorded(plan)]))
  const other = await heard((isAgain) => env.db.withOrg(orgId, async (tx) => {
    if (await insertAcross(tx, entry({ state: 'running', uses, parts: records }))) return null
    const there = await acrossById(tx, id)
    // this one by its moment, and not another one that was sent with the same id
    return isAgain && there?.state === 'running' && there.at.getTime() === at.getTime() ? null : there
  }, { name: 'data_across.running' }))
  // whoever asked the same one at the same moment goes on with it
  if (other) return same(other)

  const stop = new AbortController()
  /** One sum has no answer, so there is none at all. */
  const ends = new AbortController()
  const signal = AbortSignal.any([outside, stop.signal, ends.signal])
  /** How many questions of this one each source has at this moment. */
  const atSource = new Map<string, number>()
  const pairs = pairsOnce(env, { orgId, userId, readers: asking.readers, isProgram: asking.isProgram, map, connectionOf: ready.connectionOf }, signal)
  /** One after the other: what is written last is how it is. */
  let writes: Promise<unknown> = Promise.resolve()
  let isWaiting = false
  const goesOn = (): void => {
    asking.onParts?.(records)
    // one that has not begun yet writes this too
    if (isWaiting) return
    isWaiting = true
    writes = writes.then(() => { isWaiting = false }).then(() => env.db.withOrg(orgId, async (tx) => (await acrossGoesOn(tx, id, records, new Date(env.now()))) && (await askerNow(tx, asking)) !== null, { name: 'data_across.goes_on' }))
      .then((isSo) => { if (!isSo) stop.abort() })
      // the database of the platform is away for a moment: the question goes on
      .catch(() => undefined)
  }
  const seen = setInterval(goesOn, env.seenEveryMs)
  let no: No | null = null
  let answer: AcrossAnswer | null = null
  /** The questions to the other systems about the records of the answer, and for a total with the other value. */
  const further: Planned[] = []
  let together: AcrossRow['together'] = null
  const withoutPairs: NoPairs[] = []
  const given: Array<{ row: ConnectionRow; of: readonly Planned[]; now: string | null }> = []
  try {
    const first = [...planned.values()]
    await begins(first)
    const { question: asks, over: after, beside } = ready
    const isOfAll = asking.isForCount === true || after?.isOfAll === true
    const counted = isAcross(asks) ? await numbers(asks) : await (isOfAll ? everyOneOf(first[0]!, asks.limit) : linesOf(first[0]!))
    const oneLine = beside === null ? await linesAlike(asks, counted, isOfAll) : null
    const { partners: found, next: behind, ...came } = oneLine?.lines ?? counted
    const sorted = after || asking.isForCount ? null : await sortedByNumber(asks, came)
    // from here on it is the question of the person, also where the sources said how often each value is there
    const { question: { over, ...question }, lines: rows, isCut, next } = inGroups({ ...asks, ...(after && { over: after }) }, sorted?.rows ?? came.rows, came.isCut, behind)
    const all = { ...came, rows, isCut, ...(after?.groups && { columns: question.columns }) }
    const begun = [...planned.values()].filter(({ isBegun }) => isBegun)
    const nameOf = (connection: string): string => places.get(connection)!.row.name
    const partners = missingOf(found, nameOf)
    const none = noNumber(partners, found)
    if (none !== null) throw new No('refused', 'no_partner', [`${none.message}${SAY_SO}`, ...sayNoPairs(withoutPairs)].join(' '), none.instead)
    const worked = over ? workOnLines({ ...question, over }, all.rows, all.isCut, next) : null
    const width = question.columns.length
    const lines = beside === null ? all : { ...all, columns: all.columns.slice(0, width), rows: all.rows.map((row) => row.slice(0, width)) }
    const plain = {
      differs: [], rows: lines.rows.map((row) => [...row]), notes: [...new Set([...sayMissing(partners), ...sayRights(question, map.askable.overThings?.map, begun.map(({ plan, source }) => ({ plan, seesSome: source.seesSome })), found), ...begun.flatMap(({ plan, source }) => [...plan.notes, ...source.notes()]), ...lines.notes])],
      plan: question.across ? tellPlans(begun.map(({ plan, records: own }) => ({ plan, isAsked: (part) => records.includes(own.get(part)!) })), nameOf) : tellPlan(begun[0]!.plan, nameOf, (part) => records.includes(begun[0]!.records.get(part)!)),
    }
    // the sums are worked out of what the systems that count say, and only then the others are heard
    const [said, until, { told, nothings }] = await Promise.all([beside === null ? sayMany(question, lines, plain) : lookFurther(beside, all.rows, plain).then((further) => sayMany(question, lines, further)), upToWhen(asks, begun), oncePutBeside(question, lines.rows)])
    // what has no line is not in the average either
    const gone = asking.isForCount ? [] : timesWithoutLine(question, lines.rows, lines.isCut, { begin: said.notes.some((note) => note.startsWith(KNOWN_SINCE)), end: until.length > 0 })
    const changed = worked ? [] : [...fromNothing(question, lines.rows), ...sharedPlace(question, lines.rows, next)]
    answer = { ...lines, partners, part: begun.flatMap(({ source }) => source.part()), from: fromOf(begun.flatMap(({ records: own }) => [...own.values()]), new Date(env.now()).toISOString()), facts: factsOf(question, lines.rows, lines.isCut), orderedBy: orderOf(question), ...said, notes: [...changed, ...until, ...said.notes.flatMap((note) => (told.has(note) ? told.get(note) ?? [] : [note])), ...(sorted?.notes ?? []), ...(oneLine?.notes ?? []), ...nothings, ...gone] }
    if (worked) answer = { ...answer, columns: [...worked.question.columns], rows: worked.rows, isCut: worked.more, facts: factsOf(worked.question, worked.rows, worked.more), orderedBy: orderOf(worked.question), notes: [...worked.notes, ...answer.notes] }
  } catch (error) {
    no = await whyNot(error)
  } finally {
    await settled()
    clearInterval(seen)
  }
  // what a sum would have asked if the sources had answered something else
  if (!no) for (const { isBegun, records: own } of planned.values()) if (!isBegun) for (const record of own.values()) if (records.includes(record)) records.splice(records.indexOf(record), 1)
  await writes
  return heard(() => env.db.withOrg(orgId, async (tx) => {
    // somebody took the right away, hid a column or changed the map while it ran
    // (a source that noticed it first says it in its own words, with its name)
    if (no === null || (no.state === 'stopped' && no.reason === 'part')) no = (await mayNotHave(tx)) ?? no
    if (no) answer = null
    // what the others hold is said only to somebody who may still ask them all
    if (no?.reason === 'part' && (await mayNotHave(tx)) === null) no = withRest(no, records)
    for (const record of records) {
      // no key of the part before belongs to anything there, so nobody had to ask
      if (record.state === 'waiting' && !no) Object.assign(record, { state: 'ok', rows: 0, keys: 0 })
      if (record.state === 'running') record.state = 'stopped'
    }
    const isWritten = await endAcross(tx, id, { state: no?.state ?? 'ok', reason: no?.reason ?? null, message: no?.message ?? null, rows: answer?.rows.length ?? null, ms: Math.round(performance.now() - begun), parts: records, together })
    const question = await acrossById(tx, id)
    if (!question) throw new ApiError('not_found')
    if (isWritten) await tell(env, tx, question)
    return question.state === 'ok' && answer !== null ? { question, answer, isStillTheirs, isOfYear: (ready.question.used.words ?? []).length > 0, inDays: inDays(ready.asked) } : { question, answer: null, ...(isWritten && no?.instead && { instead: no.instead }) }
  }, { name: 'data_across.ended' }))

  function isStillTheirs(): Promise<boolean> {
    return env.db.withOrg(orgId, async (tx) => (await mayNotHave(tx)) === null, { name: 'data_across.still_theirs' })
  }

  /** A plan with the lines of its parts in the record. */
  function recorded(plan: Plan): Planned {
    // what is asked only to see who has no partner comes at the end
    const order = [...plan.steps.flat(), ...plan.parts.flatMap(({ id: part, isExtra }) => (isExtra ? [part] : []))]
    const [begin, own] = [named, new Map<string, PartRecord>()]
    named += plan.parts.length
    const idOf = (part: string): string => `p${begin + Number(part.slice(1))}`
    for (const part of plan.parts.toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id))) {
      const record = recordOf(part, places, plan.parts)
      own.set(part.id, Object.assign(record, { id: idOf(part.id), waitsFor: record.waitsFor && idOf(record.waitsFor) }))
    }
    // what is asked only when many have no partner has its line when it is asked
    records.push(...plan.parts.flatMap(({ id: part, isIfNeeded }) => (isIfNeeded ? [] : [own.get(part)!])).toSorted((a, b) => [...own.values()].indexOf(a) - [...own.values()].indexOf(b)))
    const asks: Parameters<typeof partsSource>[0]['ask'] = (one, until) => {
      const record = own.get(one.part)!
      if (!records.includes(record)) records.push(record)
      return askPart({ ...one, part: record.id }, until)
    }
    return { plan, records: own, isBegun: false, source: partsSource({ env, places, records: own, person, onChange: () => goesOn(), ask: asks }) }
  }
  async function askPart({ part, connectionId, statement, recorded: written, lines }: AskOfPart, until: AbortSignal): Promise<Asked> {
    const now = await env.db.withOrg(orgId, (tx) => askerNow(tx, asking), { name: 'data_across.still_may' })
    if (!now) throw new No('stopped', 'rights', NO_RIGHT)
    const many = (atSource.get(connectionId) ?? 0) + 1
    atSource.set(connectionId, many)
    return ask(env, {
      orgId, connectionId, questionId: Bun.randomUUIDv7(), userId, manages: now.manages, workspaceId: asking.workspaceId, sessionId: asking.sessionId, chatId: asking.chatId ?? null, isForOthers: asking.isForOthers,
      ...(asking.readers && { readers: asking.readers }), ...(asking.isHere && { isHere: asking.isHere }), title: asking.title, statement, ...(written !== undefined && { recorded: written }), ...(lines !== undefined && { lines }), waitsForPlaceMs: PLACE_MS, across: { id, part }, isProgram: asking.isProgram,
    }, until).then((asked) => {
      // what the person had of the source: as many of the places as this question wanted at once, and as anybody gets
      const record = records.find((one) => one.id === part)
      if (record && asked.places !== undefined) record.places = { taken: Math.min(Math.max(many, record.places?.taken ?? 0), asked.places), of: asked.places }
      return asked
    }).finally(() => atSource.set(connectionId, atSource.get(connectionId)! - 1)).catch((error: unknown) => {
      // closed for them, or gone, since the last look: no word about which one it was
      throw error instanceof ApiError && error.code === 'not_found' ? new No('stopped', 'rights', NO_RIGHT) : error
    })
  }
  async function settled(): Promise<void> { await Promise.all([...planned.values(), ...further].map(({ source }) => source.settled())) }

  /** Asks the other systems for the records of the answer. One that gives no answer takes nothing from what is there. Throws `No` only when the whole question was stopped. */
  async function lookFurther(beside: BesideHere, rows: readonly Row[], plain: Further): Promise<Further & { isSaid?: boolean }> {
    if (rows.length === 0 || !hasRoom(neededIn(records), beside)) return plain
    const one = recorded({ parts: beside.parts, steps: [beside.parts.map(({ id: part }) => part)], needs: [], last: null, columns: [], limits: PLAN_LIMITS, notes: [] })
    further.push(one)
    const before = records.length - beside.parts.length
    await whatIsGiven([one])
    const until = AbortSignal.any([signal, AbortSignal.timeout(BESIDE_MS)])
    const answers = await Promise.all(beside.of.map((each) => lookBeside(each, rows, (part, among) => one.source.ask(part, among, until))))
    if (signal.aborted) throw stopped()
    if (answers.every(({ records: many }) => many === null || many === 0)) { records.splice(before); return plain }
    const telling = await env.db.withOrg(orgId, (tx) => tellingOf(tx, map, places, beside.of.map(({ thing }) => thing)), { name: 'data_across.who_decides' })
    const asked = [...new Set(beside.parts.map(({ connection }) => places.get(connection)!.row.name))]
    return {
      isSaid: true, differs: sayBeside(answers, telling), rows: filled(plain.rows, answers), notes: withoutSaid(plain.notes, map.askable.tables, answers),
      plan: [...plain.plan, lookedAlso(asked, Math.max(...answers.map(({ records: many }) => many ?? 0)))],
    }
  }

  /** Up to when the tables go by whose days it asks. A map that is only tried says nothing about a job that fills them. */
  async function upToWhen(question: CheckedQuestion, begun: readonly Planned[]): Promise<string[]> {
    if (asking.map || asking.mapAt !== undefined) return []
    const isIn = (table: AskableTable, { id: object }: { id: string }): boolean => object === table.id || (table.thing?.parts.some((part) => part.table.id === object) ?? false)
    return untilWhen(env, {
      ...(isAcross(question) ? { questions: sumsIn(begun.flatMap(({ plan }) => plan.parts)), tables: tablesOfSums(map.askable.tables) } : { questions: [question], tables: map.askable.tables }),
      today: question.today, key: [orgId, userId, asking.readers ?? null, asking.isForOthers ?? false, map.version?.at ?? null], signal,
      seesSome: (table) => begun.some(({ plan, source }) => plan.parts.some((part) => part.tables.some((one) => isIn(table, one) && source.seesSome(part, one)))),
      ask: askBeside,
    })
  }
  /** A small question beside this one, to one source: in the name of the same person, over the same way and with the same limits. */
  async function askBeside(asks: CheckedQuestion, until: AbortSignal, among: AmongKeys | null = null, tables?: readonly AskableTable[], { ofApps = false, calls, isOfLetters = false }: BesideOfApps = {}): Promise<ReadonlyArray<ReadonlyArray<string | null>>> {
    const plan = ready.planOf(asks, tables, { isBeside: true })
    const [part] = plan.parts
    const { row } = places.get(part!.connection)!
    // an app is asked as it is at this moment, and no job fills it
    if (plan.parts.length > 1 || plan.last !== null || (isDataApp(row.system) && (!ofApps || (isOfLetters && IGNORES_LETTERS.has(row.system))))) throw new NotWritten('Nobody asks this for its newest row.')
    const took = calls ? await calls.take(row, part!.tables.length) : () => undefined
    if (took === null) throw new NotWritten('It would take too many calls.')
    // its line stands in the record of the source, and not among the parts of the question: it says nothing about what was asked
    const own = new Map([[part!.id, recordOf(part!, places, plan.parts)]])
    const name = `p${named++}`
    const one: Planned = { plan, records: own, isBegun: true, source: partsSource({ env, places, records: own, person, onChange: () => undefined, ask: (more, ends) => askPart({ ...more, part: name }, ends) }) }
    further.push(one)
    try {
      await whatIsGiven([one])
      if (among === null) return (await one.source.alone(part!, until)).rows
      const rows: Row[] = []
      for await (const more of one.source.ask(part!, among, until)) rows.push(...more)
      return rows
    } finally {
      took(own.get(part!.id)!.calls)
    }
  }
  /** Amounts that a source keeps as texts stand in the order of their signs. All lines are put right here. When only the first ones came, they are the wrong ones, and there is no answer (#2481). */
  async function sortedByNumber(question: CheckedQuestion, { rows, isCut }: Pick<Lines, 'rows' | 'isCut'>): Promise<{ rows: readonly Row[]; notes: string[] }> {
    if (!isCut && rows.length < question.limit) return { rows: inOrderOfNumbers(question, rows), notes: [] }
    const first = firstByText(question, rows, ready.askable)
    if (first === null) return { rows, notes: [] }
    const until = AbortSignal.any([signal, AbortSignal.timeout(QUICK_MS)])
    const valuesOf = (one: CheckedQuestion | null, tables?: readonly AskableTable[]) => (one === null ? null : askBeside(one, until, null, tables, { ofApps: true }).catch(() => null))
    const found = (await valuesOf(first.values)) ?? (await valuesOf(first.alone, tablesOfSums(ready.askable.tables)))
    if (signal.aborted) throw stopped()
    const problem = first.problem(found ?? [])
    if (problem !== null) throw new No('refused', 'not_possible', problem)
    return { rows, notes: found === null ? [first.unseen] : [] }
  }
  /**
   * What the notes of a question say once its sources were asked, each with a small question beside it. Null: nobody has to hear of it. Amounts that are added up as they stand although a column names the
   * currency of each can all be in the same one after all (#2519). And where the map says that some rows do not count, and nothing looks at that, it is how many of them there are (#2530). When a source
   * does not say it, the note stays. Quantities in several units are only said where a line of the answer has more than one of them.
   */
  async function oncePutBeside(question: CheckedQuestion, lines: readonly Row[]): Promise<{ told: ReadonlyMap<string, string | null>; nothings: string[] }> {
    // nobody reads the notes of a number that a draft tries
    if (asking.map) return { told: new Map(), nothings: [] }
    const until = AbortSignal.any([signal, AbortSignal.timeout(QUICK_MS)])
    const rowsWith = (more?: Parameters<typeof askBeside>[4]) => (one: CheckedQuestion | null, among: AmongKeys | null = null, tables?: readonly AskableTable[]) => (one === null ? null : askBeside(one, until, among, tables, more).catch(() => null))
    // a system that is no database has the same records in it, and its calls are counted
    const took = [...planned.values()].flatMap(({ plan, records: own }) => plan.parts.map((part) => ({ connectionId: own.get(part.id)!.connectionId, calls: own.get(part.id)!.calls, tables: part.tables.length })))
    const few = fewCalls(took, at)
    const rowsOf = rowsWith({ ofApps: true, calls: few })
    const rowsOfLetters = rowsWith({ ofApps: true, calls: few, isOfLetters: true })
    const sums = isAcross(question) ? await firstQuestions(question, ready.askable) : []
    const [amounts, explained, marked, beside, days, sides, totals] = await Promise.all([
      Promise.all(asItStandsIn(asking.question, question, ready.askable).map(async ({ note, saidIn }) => {
        const which = saidIn === null ? null : checkQuestion(`SELECT "${saidIn.column}" AS said, count(*) AS n FROM "${saidIn.table}" GROUP BY "${saidIn.column}"`, ready.askable, { today: question.today, limit: MOST_CURRENCIES })
        const rows = await rowsOf(which?.ok ? which.question : null)
        return [note, rows !== null && new Set(rows.flatMap(([value]) => value?.trim() || [])).size < 2 ? null : note] as const
      })),
      Promise.all([...looksPast(asking.question, question, ready.askable), ...forgottenCodes(asking.question, question, ready.askable)].map(async (one) => { const rows = await rowsOf(one.values); return [one.note, rows === null ? one.note : withValues(one, rows)] as const })),
      Promise.all(markedToo(asking.question, question, ready.askable).map(async (one) => {
        const these = await rowsOf(one.values)
        // a question over two sources is none for one of them
        return [one.note, these === null ? withMarked(one, await rowsOf(valuesIn(one.all, question)), 'all') : withMarked(one, these, 'these')] as const
      })),
      // an invoice in dollars without an exchange rate, 9999-12-31 for "no end" and "n/a" for a phone number: only the source knows whether they stand there, and when it does not say so nobody guesses
      // and "STUTTGART" beside "Stuttgart", and the groups below "Garden"
      Promise.all([...[...[...amountsWithoutRate(question, ready.askable, sums), ...mayStandForNothing(asking.question, question, ready.askable, sums), ...belowToo(question, ready.askable, sums)].map((one) => [one, rowsOf] as const), ...writtenWays(question, ready.askable, sums).map((one) => [one, rowsOfLetters] as const)].map(async ([{ alone, ...whole }, rowsFor]) => {
        for (const one of [whole, ...(alone ? [alone] : [])]) {
          const { asks, among, note } = one
          const rows = await rowsFor(asks, among && { columns: [among.column], rule: null, keys: among.texts }, one === alone ? tablesOfSums(ready.askable.tables) : undefined)
          if (rows !== null) return note(rows) ?? []
        }
        return []
      }),
      // and two customers with one name: only the source knows how many have it
      ...mayShareAName(question, ready.askable, lines, asking.isForCount).map(async ({ asks, among, note }) => note((await rowsOf(asks, among && { columns: [among.column], rule: null, keys: among.texts })) ?? []) ?? [])]),
      // "how it stood on the last day that there is": without the day nobody sees that it is one of two weeks ago
      Promise.all(lastDaysToSay(question, (id) => ready.askable.tables.find((table) => table.id === id)).map(async ({ note, asks, withTime }) => { const last = (await rowsOf(asks))?.[0]; return [note, last ? withTime(last) : note] as const })),
      // what may make a sum wrong does not wait for the others
      sidesAndUnits(question, rowsWith({ ofApps: true, calls: fewCalls(took, at) })),
      // and a line "Total" among the lines. An app holds records, and no sheet that somebody has added up
      totalsIn(env, { texts: mayHoldTotals(question, ready.askable, sums), key: [orgId, userId, asking.readers ?? null, asking.isForOthers ?? false, map.version?.at ?? null], ask: async (one, among) => rowsWith()(one, among && { columns: [among.column], rule: null, keys: among.texts }, isAcross(question) ? tablesOfSums(ready.askable.tables) : undefined) }),
    ])
    return { told: new Map<string, string | null>([...amounts, ...explained, ...marked, ...days, ...sides]), nothings: [...totals, ...beside.flat()] }
  }
  /** What stands in a column of a whole table, where nobody can say which of its rows count. */
  function valuesIn(at: { table: string; column: string } | null, { today }: CheckedQuestion): CheckedQuestion | null {
    const all = at === null ? null : checkQuestion(`SELECT "${at.column}" AS value, count(*) AS n FROM "${at.table}" GROUP BY "${at.column}" ORDER BY n DESC`, ready.askable, { today, limit: MOST_CURRENCIES })
    return all?.ok ? all.question : null
  }
  /** The same of what is added up in several units or for the price of a hundred, of credit notes and both sides of a booking, of what is taken off twice, and of what one table holds several times. */
  async function sidesAndUnits(question: CheckedQuestion, ask: (one: CheckedQuestion | null) => Promise<ReadonlyArray<ReadonlyArray<string | null>> | null> | null): Promise<Array<readonly [string, string | null]>> {
    // "credit_note" and "quote" stand in the same column, and it is asked once
    const asked = new Map<string, ReturnType<typeof ask>>()
    const rowsOf: typeof ask = (one) => { const key = JSON.stringify(one); if (!asked.has(key)) asked.set(key, ask(one)); return asked.get(key)! }
    const [quantities, prices, alike, off, again] = await Promise.all([
      Promise.all(unitsTogether(asking.question, question, ready.askable).map(async (one) => {
        const [units, mixed] = await Promise.all([rowsOf(one.values ?? valuesIn(one.unit, question)), rowsOf(one.mixed)])
        return [one.note, units === null ? one.note : withUnits(one, units, mixed === null || mixed.length > 0)] as const
      })),
      Promise.all(pricedPer(asking.question, question, ready.askable).map(async (one) => { const rows = await rowsOf(one.values ?? valuesIn(one.unit, question)); return [one.note, withPer(one, rows)] as const })),
      Promise.all(addedAlike(asking.question, question, ready.askable).map(async (one) => {
        const every = one.values !== null || one.all === null ? null : checkQuestion(`SELECT "${one.all.column}" AS value, count(*) AS n, sum("${one.all.amount}") AS total FROM "${one.all.table}" GROUP BY "${one.all.column}" ORDER BY n DESC`, ready.askable, { today: question.today, limit: MOST_CURRENCIES })
        const [sides, mixed] = await Promise.all([rowsOf(one.values ?? (every?.ok ? every.question : null)), rowsOf(one.mixed)])
        const said = withAlike(one, sides, mixed === null || mixed.length > 0)
        // one sentence for one column
        return said === null ? [[one.note, null] as const] : [[one.note, said] as const, [one.instead, null] as const]
      })),
      Promise.all(takenOff(question, ready.askable).map(async (one) => [one.note, withTakenOff(one, await rowsOf(one.total))] as const)),
      Promise.all(sameAgain(asking.question, question, ready.askable).map(async (one) => {
        const every = one.values !== null || one.all === null ? null : checkQuestion(one.all, ready.askable, { today: question.today, limit: MOST_CURRENCIES })
        const there = await rowsOf(one.values ?? (every?.ok ? every.question : null))
        const [mixed, twice] = mayBeAgain(one, there) ? await Promise.all([rowsOf(one.mixed), rowsOf(one.twice)]) : [null, null]
        const said = withSameAgain(one, there, mixed === null || mixed.length > 0, twice === null || twice.length > 0)
        return said === null ? [[one.note, null] as const] : [[one.note, said] as const, [one.instead, null] as const]
      })),
    ])
    return [...quantities, ...prices, ...alike.flat(), ...off, ...again.flat()]
  }
  /** What is said of fields over many records, out of the numbers of the last count, and a total with the other value where nobody has decided. Nothing of it takes the answer away. */
  async function sayMany(question: CheckedQuestion, { columns, rows }: Pick<Lines, 'columns' | 'rows'>, { isSaid = false, ...kept }: Further & { isSaid?: boolean }): Promise<Further> {
    const { said, open } = await env.db.withOrg(orgId, (tx) => sayFields(env, tx, who, {
      question, tables: map.askable.tables, isSaid, isForOthers: asking.isForOthers ?? false, isOfToday: !asking.map && asking.mapAt === undefined, telling: (things) => tellingOf(tx, map, places, things),
    }), { name: 'data_across.fields' })
    const others: string[] = []
    for (const one of ready.instead) {
      if (rows.length !== 1 || neededIn(records) + one.plan.parts.length > DATA_ACROSS_LIMITS.parts) continue
      const begun = records.length
      const other = recorded(one.plan)
      further.push(other)
      await whatIsGiven([other])
      const found = await linesOf(other, AbortSignal.any([signal, AbortSignal.timeout(BESIDE_MS)])).catch(() => null)
      if (signal.aborted) throw stopped()
      if (found === null || found.rows.length !== 1) { if (found !== null) records.splice(begun); continue }
      others.push(...sayOther(one, columns, rows[0]!, found.rows[0]!, (part) => nameOfPart(map.askable, places, part, one.thing)))
    }
    return { ...kept, differs: [...kept.differs, ...said, ...others], notes: withoutOpen(kept.notes, open) }
  }
  /** What a plan gives. Throws `No`, or what the mistake is. */
  async function linesOf(one: Planned, until: AbortSignal = signal): Promise<Lines> {
    const { plan, source } = one
    one.isBegun = true
    try {
      if (plan.last !== null) return await several(one, until)
      const { rows, isCut, next } = await source.alone(plan.parts[0]!, until)
      return { columns: [...plan.columns], rows, isCut, ...(next && { next }), notes: [], partners: [] }
    } catch (error) {
      const why = source.why() ?? error
      throw why instanceof NoPart ? noPart(one, why) : why
    }
  }
  /**
   * "Stuttgart" and "STUTTGART" are one line, when every value of the column is known: the source counts once more with both of them together, because an average of two lines is none of both.
   * Null: nothing is written in several ways. Nothing of it takes the first answer away.
   */
  async function linesAlike(question: CheckedQuestion, { rows, isCut }: Lines, isOfAll: boolean): Promise<{ lines: Lines | null; notes: string[] } | null> {
    // nobody reads the notes of a number that a draft tries
    if (asking.map) return null
    const until = AbortSignal.any([signal, AbortSignal.timeout(QUICK_MS)])
    const columns = (await Promise.all(columnsOfLines(question, ready.askable, rows, isCut || rows.length >= question.limit).map(async ({ asks, values, ...column }) => {
      if (asks === null) return alikeOf(column, values, true) ?? []
      // what stands in the lines that are shown is not all there is: with only these put together, everything else would be in one line without a name
      const all = await askBeside(asks, until, null, tablesOfSums(ready.askable.tables), { ofApps: true }).then((found) => found.flatMap(([value]) => (value?.trim() ? [value] : [])), () => null)
      return alikeOf(column, all ?? values, all !== null) ?? []
    }))).flat()
    if (columns.length === 0) return null
    const isWhole = columns.every(({ groups }) => groups.length > 0)
    const lines = !isWhole ? null : await (isAcross(question) ? numbers(question, columns) : later(writtenAlike(question, ready.askable, columns)).then((one) => (isOfAll ? everyOneOf(one, question.limit) : linesOf(one))))
      .catch((error: unknown) => { if (signal.aborted) throw error; return null })
    return { lines, notes: columns.map((column) => sayAlike(column, lines !== null)) }
  }
  /** All lines up to the limit, in as many steps as the source needs for them. */
  async function everyOneOf(one: Planned, most: number): Promise<Lines> {
    if (one.plan.last !== null) return linesOf(one)
    const near = await aroundPlaces(one)
    if (near !== null) return near
    const { rows, more } = await everyLineOf(one, most)
    return { columns: [...one.plan.columns], rows, isCut: more, notes: [], partners: [] }
  }
  /** Of each group come a few lines around its places, and one answer of a source has room for them. In steps it has to tell of every value. Null: nobody asks for a place, or there are too many groups. */
  async function aroundPlaces(one: Planned): Promise<Lines | null> {
    if (!one.plan.parts[0]!.asks.near) return null
    const found = await linesOf(one)
    return found.isCut ? null : found
  }
  async function several({ plan, source }: Planned, until: AbortSignal): Promise<Lines> {
    const result = await runPlan(plan, source, { asker: person, signal: until, pairs })
    if (!result.ok) {
      if (result.why === 'stopped' && signal.aborted) throw stopped()
      throw new No(result.why === 'no_room' || result.why === 'stopped' ? 'failed' : result.why === 'broken' ? 'failed' : result.why === 'numbers' || result.why === 'not_possible' ? 'refused' : 'over_limit', WHY[result.why], result.message)
    }
    const { ms, bytes, memoryBytes } = result.used
    together = { ms: Math.round(ms) + (together?.ms ?? 0), bytes: bytes + (together?.bytes ?? 0), memoryBytes: Math.max(memoryBytes, together?.memoryBytes ?? 0) }
    withoutPairs.push(...result.noPairs)
    const { columns, rows, more, next } = result.answer
    return { columns: columns as CheckedColumn[], rows, isCut: more, ...(next && { next }), notes: result.notes, partners: result.partners }
  }
  /** Numbers that are made of several sources. Each sum is asked as a question of its own, and a program puts them together. */
  async function numbers(question: Parameters<typeof answerNumbers>[0], alike: readonly AlikeColumn[] = []): Promise<Lines> {
    const notes: string[] = []
    const partners: PartnersFound[] = []
    /** Why the first of them has none. The others only end because of it. */
    let why: { error: unknown } | null = null
    const { columns, rows, more, next, notes: own } = await answerNumbers(question, ready.askable, async (written, _tables, fits) => {
      const asks = alike.length === 0 ? written : writtenAlike(written, ready.askable, alike)
      try {
        const one = planned.get(JSON.stringify(asks)) ?? (await later(asks, fits))
        // such a question has as many lines as it has groups, and a source gives only so many of them at once
        if (one.plan.last !== null) { const lines = await linesOf(one); notes.push(...lines.notes); partners.push(...lines.partners); return { rows: lines.rows, more: lines.isCut } }
        const near = await aroundPlaces(one)
        return near === null ? await everyLineOf(one, asks.limit) : { rows: near.rows, more: false }
      } catch (error) {
        why ??= { error }
        // without this the first answer stands
        if (alike.length === 0) ends.abort()
        throw error
      }
    }).catch((error: unknown) => { throw why ? why.error : error })
    return { columns, rows, isCut: more, ...(next && { next }), notes: [...own, ...notes], partners }
  }
  async function everyLineOf(one: Planned, most: number): Promise<{ rows: Row[]; more: boolean }> {
    one.isBegun = true
    const rows: Row[] = []
    try {
      for await (const more of one.source.ask(one.plan.parts[0]!, null, signal)) { rows.push(...more); if (rows.length > most) break }
    } catch (error) {
      const why = one.source.why() ?? error
      throw why instanceof NoPart ? noPart(one, why) : why
    }
    return { rows: rows.slice(0, most), more: rows.length > most }
  }
  /** A question that hangs on what the others have answered is looked at as they were, right before it is asked. */
  async function later(asks: CheckedQuestion, fits?: ReadonlyMap<string, number>): Promise<Planned> {
    const one = recorded(ready.planOf(asks, undefined, { ...(fits && { fits }) }))
    planned.set(JSON.stringify(asks), one)
    if (neededIn(records) > DATA_ACROSS_LIMITS.partsOfNumbers) throw tooManyParts(neededIn(records), DATA_ACROSS_LIMITS.partsOfNumbers)
    await begins([one])
    return one
  }
  async function whyNot(error: unknown): Promise<No> {
    if (stop.signal.aborted && !outside.aborted) return new No('stopped', 'rights', NO_RIGHT)
    if (outside.aborted) return stopped()
    if (error instanceof No) return error
    if (error instanceof TooManyLines) return new No('over_limit', 'too_much', error.message)
    if (error instanceof NoMatch) return noPairs(error, records)
    if (error instanceof NoNumber) return error.why === 'too_much' ? new No('over_limit', 'too_much', error.message) : new No('refused', 'not_possible', error.message)
    await settled()
    await env.db.withOrg(orgId, async (tx) => {
      if (await endAcross(tx, id, { state: 'failed', reason: 'failed', message: 'The question could not be answered, because of a mistake here.', rows: null, ms: Math.round(performance.now() - begun), parts: records, together: null })) await tell(env, tx, (await acrossById(tx, id))!)
    }, { name: 'data_across.failed' })
    throw error
  }
  /** Before the first source gives a row: what each part gives this person now, and whether it would be asked. Neither needs the other. */
  async function begins(of: readonly Planned[]): Promise<void> {
    for (const done of await Promise.allSettled([whatIsGiven(of), lookAtAll(env, asking, ready, of, signal)])) if (done.status === 'rejected') throw done.reason
  }
  /** What the parts of a connection give this person, where not everybody gets the same rows. */
  async function whatIsGiven(of: readonly Planned[]): Promise<void> {
    const rows = new Map(of.flatMap(({ plan }) => plan.parts.map(({ connection }) => { const { row } = places.get(connection)!; return [row.id, row] as const })))
    const own = [...rows.values()].filter(({ rowRules }) => rowRules.by !== 'everyone')
    if (own.length === 0) return
    await env.db.withOrg(orgId, async (tx) => { for (const row of own) given.push({ row, of, now: await givenHere(tx, row, of, ready.manages) }) }, { name: 'data_across.given' })
  }
  /** Null: they would not get them. */
  function givenHere(tx: OrgTx, row: ConnectionRow, of: readonly Planned[], manages: boolean): Promise<string | null> {
    // one that cannot be written gives no row, and says so when it is looked at
    const statements = of.flatMap(({ plan }) => plan.parts).filter(({ connection }) => places.get(connection)!.row.id === row.id).flatMap((part) => {
      const text = written(() => statementOf(places.get(part.connection)!, part, part.asks, person).text)
      return text instanceof NotWritten ? [] : [text]
    })
    return givenNow(tx, row, statements, { userId, manages, workspaceId: asking.workspaceId, sessionId: asking.sessionId, chatId: asking.chatId ?? null, isForOthers: asking.isForOthers, ...(asking.readers && { readers: asking.readers }) }, new Date(env.now()))
  }
  async function mayNotHave(tx: OrgTx): Promise<No | null> {
    const now = await askerNow(tx, asking)
    if (!now) return new No('stopped', 'rights', NO_RIGHT)
    for (const { row } of places.values()) {
      if (!(await connectionFor(tx, row.id, now))) return new No('stopped', 'rights', NO_RIGHT)
      if (!isThere(env, orgId, row) || !(await mayStillAsk(tx, row, userId))) return new No('stopped', 'map_changed', CHANGED)
    }
    for (const { row, of, now: before } of given) if (before !== (await givenHere(tx, row, of, now.manages))) return new No('stopped', 'map_changed', CHANGED)
    const isSame = asking.map ? sayTheSame(rests, (await asking.map(tx, now)).entries) : await stillSay(tx, now, env.now(), rests, asking.mapAt)
    return isSame ? null : new No('stopped', 'map_changed', CHANGED)
  }
  function same(question: AcrossRow): AskedAcross {
    if (question.person.id !== userId) throw new ApiError('conflict', 'Another question has this id.')
    return { question, answer: null }
  }
}

/** Where in the answer that stands by which its lines are in order. */
function orderOf({ order, columns }: CheckedQuestion): number[] | null {
  const places = order.map(({ by }) => columns.findIndex(({ from }) => Bun.deepEquals(from, by)))
  return places.includes(-1) ? null : places
}
function noPart({ records }: Planned, { part, state, reason, message }: NoPart): No {
  const { name } = records.get(part)!
  return reason === null ? new No(state, 'too_much', message) : new No(state, 'part', `"${name}" gave no answer, so there is none to the whole question. ${message}`)
}
/** The records that two lists have in common could not be found at this moment. Without them the number would be another one, so there is none (pairs.ts). */
function noPairs({ reason, details, message, at }: NoMatch, parts: readonly PartRecord[]): No {
  if (at === null || !('source' in details)) return new No('failed', reason === 'no_room' ? 'no_room' : reason === 'broken' ? 'failed' : 'part', `${message} The question needs this match, so there is no answer.`)
  const { source, said } = details
  // what the question wants of this source itself waits for the pairs, and is the part without an answer
  const open = parts.find(({ connectionId, state, isExtra }) => connectionId === at.connectionId && state === 'waiting' && !isExtra)
  if (open) Object.assign(open, { state: 'failed', reason: at.reason, message: said })
  return new No('failed', 'part', `"${source}" gave no answer, so there is none to the whole question. ${said}`, undefined, at.connectionId)
}
/** One source gave nothing, and the others hold something of the question: whoever asked hears what. */
function withRest(no: No, parts: ReadonlyArray<Parameters<typeof aloneOf>[0][number] & Pick<PartRecord, 'reason'>>): No {
  if (no.reason !== 'part' || no.instead) return no
  const broken = no.connectionId ?? partWithout(parts)?.connectionId
  if (broken === undefined) return no
  const alone = aloneOf(parts, broken)
  const says = withoutText({ alone })
  return says === null ? no : new No(no.state, no.reason, `${no.message} ${says}`, { alone })
}
const tooManyParts = (parts: number, most: number): No => new No('over_limit', 'too_much', `This question needs ${parts} parts, and one question may have ${most}. Ask for less at once.`)

const WHY: Readonly<Record<Exclude<Extract<Awaited<ReturnType<typeof runPlan>>, { ok: false }>['why'], never>, DataAcrossReason>> = {
  too_many_rows: 'too_much', too_much: 'too_much', too_long: 'too_much', too_much_answer: 'too_much', too_many_keys: 'too_much', numbers: 'too_much', not_possible: 'not_possible', nobody: 'not_possible', no_rights: 'rights', broken_table: 'failed',
  no_room: 'no_room', stopped: 'no_room', broken: 'failed',
}

const IN_WORDS = new Intl.ListFormat('en')
const lowNames = (names: readonly string[]): Set<string> => new Set(names.map((name) => name.toLowerCase()))

/**
 * With the tables that say in which currency or unit its amounts are, when they lie in a source that is asked anyway: the invoices of its lines, and the articles of its deliveries. And those of the
 * groups that lie in each other, behind the number of a group (`belowToo`).
 */
function withNames<T extends Pick<AskableTable, 'id' | 'connection' | 'place'>>({ question: text, map }: AskingAcross, question: CheckedQuestion, askable: OpenMap['askable'], objects: readonly T[]): Array<T | AskableTable> {
  if (map) return [...objects]
  const names = new Set([...asItStandsIn(text, question, askable).map(({ saidIn }) => saidIn), ...[...unitsTogether(text, question, askable), ...pricedPer(text, question, askable)].map(({ unit }) => unit)].flatMap((one) => one?.table ?? []))
  // the lines of an invoice, and the invoice says that it is a credit note: the query never reads it
  const ids = new Set([...addedAlike(text, question, askable).flatMap(({ values }) => values?.tables.map(({ id }) => id) ?? []), ...sameAgain(text, question, askable).flatMap(({ of }) => of)])
  for (const { from, to } of askable.links) if (objects.some(({ id }) => id === from.table) && treeOf(askable, to.table) !== null) ids.add(to.table)
  return [...objects, ...askable.tables.filter(({ id, name, connection }) => (names.has(name) || ids.has(id)) && objects.some((one) => one.connection === connection) && !objects.some((one) => one.id === id))]
}

/** Steps 1 and 2: the question, its plan, and where each part lies. Nothing is asked. Throws `No`. */
async function prepare(env: DataEnv, asking: AskingAcross, who: Viewer & { userId: string; manages: boolean }, map: OpenMap): Promise<Ready> {
  const { orgId, userId } = asking
  const { askable } = map
  const how = { today: (zone: string | null) => dayIn(env.now(), zone ?? 'UTC'), limit: asking.isForCount ? DATA_LIMITS.rowsMax : Math.min(asking.lines ?? DATA_DEFAULTS.rows, DATA_LIMITS.rowsMax), isCounted: asking.isForCount === true, overLines: MOST_GROUPS }
  const checked = checkQuestion(asking.question, askable, how)
  if (!checked.ok) {
    // it can name something that gives no answer since its source changed: that is no mistake in the question
    const stop = asking.map ? null : await env.db.withOrg(orgId, (tx) => stoppedIn(tx, who, map), { name: 'data_across.stopped' })
    const meant = stop && checkQuestion(asking.question, stop.askable, how)
    const why = meant?.ok ? whyStopped(meant.question, stop!) : null
    if (why !== null) throw new No('refused', 'not_possible', `${why}${SAY_SO}`)
    const cut = map.isCut ? ' Parts of the company map are about sources that you may not ask, so they are not here.' : ''
    throw new No('refused', 'not_understood', `${checked.problems.map(({ message }) => message).join(' ')}${cut}`)
  }
  const named = new Set(objectsOf(askable, checked.question).map(({ id }) => id))
  const objects = withNames(asking, checked.question, askable, withPartners(askable, withListsOfThings(askable, checked.question, objectsOf(askable, checked.question))))
  const { found, email, closed } = await env.db.withOrg(orgId, async (tx) => {
    const further = new Map<string, Map<TableRow, string>>()
    const found = new Map<string, { name: string; row: ConnectionRow | null; tables: Map<string, { described: NonNullable<ReturnType<typeof describeTable>>; hidden: ReadonlySet<string>; inPart: ReadonlySet<string>; rows: number | null } | null> }>()
    for (const { id, connection, place } of objects) {
      const known = found.get(connection) ?? { ...(await placeFor(env, tx, connection, who)), tables: new Map() }
      found.set(connection, known)
      const table = known.row && (await tableOf(tx, known.row, { table: place }))
      // the description has hidden columns too, so that the question is refused with the name of the column, and not as a mistake of the map
      const described = table && describeTable({ ...table, hidden: {} }, known.row!.system)
      known.tables.set(id, described ? { described, hidden: lowNames(Object.keys(table.hidden)), inPart: lowNames(Object.keys(table.hidden).filter((name) => table.hidden[name] !== 'nothing')), rows: table.state === 'seen' ? table.rows : null } : null)
      if (table && !named.has(id)) further.set(connection, (further.get(connection) ?? new Map<TableRow, string>()).set(table, id))
    }
    // tables that the question does not name itself
    const closed = new Set<string>()
    for (const [connection, tables] of further) for (const table of await notForThem(tx, found.get(connection)!.row!, [...tables.keys()], { ...asking, manages: who.manages }, new Date(env.now()))) closed.add(tables.get(table)!)
    const [user] = await tx.named('data_across.email')<{ email: string | null }>`select case when email_verified then primary_email::text end as email from users where id = ${userId}`
    return { found, email: user?.email ?? null, closed }
  }, { name: 'data_across.places' })

  // an answer that somebody reads has no more lines than the smallest of its sources gives at once: one less, because one more says whether there are others
  // (when something is worked out of the lines, all of them are needed, and nobody reads them)
  const { over, ...whole } = checked.toAsk
  const lines = asking.isForCount || over ? whole.limit : Math.min(...[...found.values()].flatMap(({ row }) => (row ? [Math.max(1, row.limits.rows - 1)] : [])), whole.limit)
  const question: CheckedQuestion = { ...whole, limit: lines }
  const rowsOf = (object: string): number | null => [...found.values()].map(({ tables }) => tables.get(object)?.rows ?? null).find((rows) => rows !== null) ?? null
  const places = new Map<string, Place>()
  const placeIn = (connection: string): Place => { const { row, tables } = found.get(connection)!; return { row: row!, tables: new Map([...tables].flatMap(([id, table]) => (table ? [[id, table.described] as const] : []))) } }
  /** `isOther`: only to hold another system's value beside the answer, so nobody counts anything of it. `isBeside`: a small question that a program puts beside the answer. */
  const planOf = (one: CheckedQuestion, tables: readonly AskableTable[] = askable.tables, { isOther = false, isBeside = false, fits }: { isOther?: boolean; isBeside?: boolean; fits?: ReadonlyMap<string, number> } = {}): Plan => {
    const planned = planQuestion({ question: one, tables: !isAcross(question) ? [...tables] : tablesOfSums(askable.tables), rowsOf, ...(fits && { fits }), ...(!isOther && { partners: { extraParts: isAcross(question) ? EXTRA_PARTS_OF_SUM : EXTRA_PARTS } }) })
    if (!planned.ok) throw planned.why === 'too_many_rows' ? new No('over_limit', 'too_much', planned.message) : new No('refused', 'not_possible', planned.message)
    const { plan } = planned
    const needed = neededIn(plan.parts)
    if (needed > DATA_ACROSS_LIMITS.parts) throw tooManyParts(needed, DATA_ACROSS_LIMITS.parts)
    // a source that refuses it writes into the record and the audit log that this person wanted to see it, and they never asked for it
    if (isBeside && plan.parts.some(({ tables }) => tables.some(({ id }) => closed.has(id)))) throw new No('refused', 'not_possible', 'A table that it needs is closed.')
    for (const { connection, tables } of plan.parts) {
      const { name, row, tables: known } = found.get(connection)!
      // no other question gets around these two, so they are about the source and not about what was asked
      if (row === null) {
        const others = plan.parts.flatMap((part) => { const { row: its } = found.get(part.connection)!; return its ? [{ ...part, connectionId: its.id, name: its.name, reason: null }] : [] })
        throw withRest(new No('refused', 'part', name), others)
      }
      // after another address was entered nobody knows its tables until the check is through, which says nothing about this one
      const why = notReady(row)
      for (const { id, title, place } of tables) if (!known.get(id)) throw new No('refused', 'part', why !== null ? `"${row.name}" gave no answer, so there is none to the whole question. ${why}` : `"${row.name}" shows no table "${place}", in which the rows of "${title}" lie. It was renamed or taken out, or it is not open. Whoever looks after the source can say it.`)
      places.set(connection, placeIn(connection))
    }
    // a number that is made of the last four letters of something looks as right as every other one
    const whole = neededWhole(plan).map((one) => ({ ...one, name: one.column.toLowerCase(), table: found.get(one.connection)!.tables.get(one.object)! }))
    // the same of a hidden column
    if ((isOther || isBeside) && whole.some(({ name, table }) => table.hidden.has(name))) throw new No('refused', 'not_possible', 'A column that it needs is hidden.')
    const cut = whole.filter(({ name, table }) => table.inPart.has(name))
    if (cut.length > 0) {
      const names = [...Map.groupBy(cut, ({ object }) => object).values()].map((all) => `${IN_WORDS.format(all.map(({ title }) => `"${title}"`))} of "${all[0]!.of}"`)
      const sources = IN_WORDS.format(new Set(cut.map(({ connection }) => `"${found.get(connection)!.name}"`)))
      throw new No('refused', 'not_possible', `Only a part of ${IN_WORDS.format(names)} is shown in ${sources}. A list can show that part of a text, but to compare, group, sort, count or bring together by it, or to work with a number or a day, the whole value is needed. Ask without it. Whoever looks after the source can say why it is hidden.`)
    }
    return plan
  }
  /** A table in a source that can be asked. */
  const tableIn = (object: string) => [...found.values()].flatMap(({ row, tables }) => (row ? (tables.get(object) ?? []) : []))[0] ?? null
  let beside = isAcross(question) || asking.isForCount || over ? null : besideHere(question, askable.tables, (object) => { const table = tableIn(object); return table && { table: table.described, hidden: table.hidden } })
  if (beside) {
    // what cannot be asked with the keys of its records is asked as it was written
    try { planOf(beside.question) } catch (error) { if (!(error instanceof No)) throw error; beside = null }
  }
  const first = isAcross(question) ? await firstQuestions(question, askable) : [beside?.question ?? question]
  const plans = new Map(first.map((one) => [JSON.stringify(one), planOf(one)]))
  for (const { connection } of beside?.parts ?? []) places.set(connection, placeIn(connection))
  const instead: Ready['instead'] = []
  for (const one of asking.map || isAcross(question) || over ? [] : otherLeads(question, map, who)) {
    const other = checkQuestion(asking.question, one.askable, how)
    // where the other system cannot be asked the same, the answer stands alone
    try { if (other.ok) instead.push({ ...one, question: other.question, plan: planOf({ ...other.question, limit: lines }, one.askable.tables, { isOther: true }) }) } catch (error) { if (!(error instanceof No)) throw error }
  }
  const many = [...plans.values()].reduce((sum, { parts }) => sum + neededIn(parts), 0)
  if (many > DATA_ACROSS_LIMITS.partsOfNumbers) throw tooManyParts(many, DATA_ACROSS_LIMITS.partsOfNumbers)
  // of numbers every table stands here, also one that is asked only when the others have answered
  const asked = question.across?.objects ?? [...new Set([...[...plans.values()].flatMap(({ parts }) => parts), ...(beside?.parts ?? []), ...instead.flatMap(({ plan }) => plan.parts)].flatMap(({ tables }) => tables.map(({ id }) => id)))]
  const byMatch = isAcross(question) ? matchesAmong(askable.overThings?.map.things ?? {}, asked).map(({ match }) => match) : [...plans.values(), ...instead.map(({ plan }) => plan)].flatMap(({ pairs = [] }) => pairs.map(({ match }) => match))
  const rests = restsOn(map, question, asked, byMatch)
  const inThings = new Set(rests.flatMap(({ kind, id }) => (kind === 'thing' ? (askable.tables.find((table) => table.id === id)?.thing?.parts.map(({ table }) => table.id) ?? []) : [])))
  const uses = rests.slice(0, DATA_ACROSS_LIMITS.uses).map((one): UseRecord => ({ kind: one.kind, id: one.id, title: one.title.slice(0, 300), on: liesIn(map, one, places), approvedAt: one.approvedAt, ...(one.kind === 'object' && inThings.has(one.id) && { isPart: true }), ...saidBy(askable, one, checked.question, asked) }))
  return { question, over, asked: checked.question, askable, beside, instead, plans, planOf, places, connectionOf: (source) => found.get(source)?.row?.id ?? null, rests, uses, person: { id: userId, email }, manages: who.manages }
}

/** Whether the map as it is today still has this question for them. It is read and not asked: no source hears of it. */
export async function stillHas(env: Pick<DataEnv, 'now'>, tx: OrgTx, who: Viewer & { userId: string }, { query, isCount }: { query: string; isCount: boolean }): Promise<boolean> {
  const { askable } = await openMap(tx, who, env.now())
  return checkQuestion(query, askable, { today: (zone) => dayIn(env.now(), zone ?? 'UTC'), limit: DATA_DEFAULTS.rows, isCounted: isCount, overLines: MOST_GROUPS }).ok
}

/** The connection of a source for this person. `row` null: there is none, and `name` is the sentence that says so. */
export async function placeFor(env: DataEnv, tx: OrgTx, key: string, who: { userId: string; manages: boolean; readers?: readonly string[] | undefined }): Promise<{ name: string; row: ConnectionRow | null }> {
  const found = await waysTo({ isDataOn: env.isOn, now: env.now }, tx, key, who)
  const ways = (found?.ways ?? []).flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null ? [{ id: way.connectionId, state: way.state }] : []))
  const id = (ways.find(({ state }) => state === 'ready') ?? ways[0])?.id
  const row = id === undefined ? null : await connectionFor(tx, id, who)
  if (row && isThere(env, tx.orgId, row)) return { name: row.name, row }
  return { row: null, name: found ? `"${found.source.name}" cannot be asked from here: ${found.ways.length === 0 ? 'nothing leads to it at the moment' : 'only a Runtime of your agents reaches it'}. Connect it under Settings, Databases.` : 'A source of this question is not connected any more. Whoever looks after the databases can connect it under Settings, Databases.' }
}

/** The columns of a table of the map that its source shows to nobody, by their names in the map. A program that looks at a column by itself asks for none of them: it would stand in the audit log as a refusal of this person. */
export async function hiddenIn(env: DataEnv, tx: OrgTx, { connection, place, fields, thing }: AskableTable, who: { userId: string; manages: boolean; readers?: readonly string[] | undefined }): Promise<ReadonlySet<string>> {
  const row = thing ? null : (await placeFor(env, tx, connection, who)).row
  const hidden = lowNames(Object.keys((row && (await tableOf(tx, row, { table: place })))?.hidden ?? {}))
  return new Set(Object.entries(fields).flatMap(([name, { column }]) => (hidden.has((column ?? name).toLowerCase()) ? [name] : [])))
}

/** What a number says, and what of it lies in different sources: a row of a split or a condition comes from another one than the rows that are added up, or there are sums in several. */
function saidBy(askable: OpenMap['askable'], { kind, id }: Rests, question: CheckedQuestion, asked: readonly string[]): { number?: DataAcrossNumber } {
  const over = askable.overThings?.numbers.find((one) => one.id === id)
  const said = over ?? askable.numbers.find((one) => one.id === id)
  if (kind !== 'number' || said === undefined) return {}
  const objects = everyObjectOf(askable.tables)
  const tables = new Map(askable.tables.map((table) => [table.id, table]))
  const sourceOf = (object: string): string | undefined => objects.get(object)?.connection
  const counted = [...new Set(over?.number ? over.number.parts.map(({ object }) => object) : over ? [] : [said.table!])]
  const sources = new Set(counted.map(sourceOf))
  const isSeveral = sources.size > 1
  // by what it is split, or which rows were chosen: the fields of numbers over several sources name their table themselves
  const named = question.across ? question.across.asked.flatMap(({ wanted }) => wanted.splits.map(({ object, over: thing }) => ({ id: thing ?? object, by: [object] })))
    : everyTableOf(question).map(({ id: table }) => ({ id: table, by: (tables.get(table)?.thing?.parts.map((part) => part.table.id) ?? [table]).filter((one) => asked.includes(one)) }))
  // and its own condition can need a field of another source
  const needed = (over?.number?.parts ?? []).flatMap(({ ways }) => [...ways.keys()]).map((object) => ({ id: askable.tables.find(({ thing }) => thing?.parts.some(({ table }) => table.id === object))?.id ?? object, by: [object] }))
  const beside = [...named, ...needed].filter(({ id: one, by }) => !counted.includes(one) && by.some((object) => !sources.has(sourceOf(object)))).map(({ id: one }) => one)
  const apart = [...new Set(isSeveral ? counted : counted.length > 0 && beside.length > 0 ? [...beside, ...counted] : [])].flatMap((one) => tables.get(one)?.title ?? objects.get(one)?.title ?? [])
  return { number: { formula: inTitles(said.written.formula, said.table, askable), where: said.written.where && inTitles(said.written.where, said.table, askable), apart: [...new Set(apart)].slice(0, 20), isSeveral } }
}

/** Over which connections an entry is asked. */
function liesIn({ askable, matches }: Pick<OpenMap, 'askable' | 'matches'>, { kind, id }: Rests, places: ReadonlyMap<string, Place>): string[] {
  const ofTable = (table: string): string[] => askable.tables.filter((one) => one.id === table).flatMap(({ connection, thing }) => (thing ? thing.parts.map(({ table: part }) => part.connection) : [connection]))
  const ofNumber = (): string[] => {
    const over = askable.overThings?.numbers.find((one) => one.id === id)
    return over?.number ? objectsOfNumber(over.number).flatMap(ofTable) : ofTable(askable.numbers.find((one) => one.id === id)!.table)
  }
  const connections = kind === 'number' ? ofNumber()
    : kind === 'match' ? [matches.get(id)!.from, matches.get(id)!.to].flatMap(({ object }) => ofTable(object))
    : kind === 'link' ? askable.links.filter((one) => one.id === id).flatMap(({ from, to }) => [...ofTable(from.table), ...ofTable(to.table)]) : ofTable(id)
  return [...new Set(connections.flatMap((connection) => places.get(connection)?.row.id ?? []))]
}

/** What was written, or why it cannot be: the map says something else than the source, such as a number where there is a text. */
function written(write: () => string): string | NotWritten {
  try {
    return write()
  } catch (error) {
    if (error instanceof NotWritten) return error
    throw error
  }
}

/** What the answer needs comes first, then what is good to know, and then what is only asked when much of that is missing. */
const lastOf = ({ isExtra, isIfNeeded }: PlanPart): number => Number(isExtra ?? false) + Number(isIfNeeded ?? false)

/** Step 3. Whether each part would be asked, and all of them together fit into a day. Throws `NoPart` before the first source has given a row. */
async function lookAtAll(env: DataEnv, { orgId, id, userId, workspaceId, sessionId, chatId, isForOthers, readers, isProgram }: AskingAcross, { places, person, manages }: Ready, planned: readonly Planned[], signal: AbortSignal): Promise<void> {
  // what the answer needs is looked at first: what is only good to know takes nothing of its limits
  const parts = planned.flatMap((of) => of.plan.parts.map((part) => ({ of, part }))).sort((a, b) => lastOf(a.part) - lastOf(b.part))
  // one source looks at its own question right before it is asked
  if (parts.length < 2) return
  const byConnection = Map.groupBy(parts, ({ part }) => places.get(part.connection)!.row.id)
  const all = await Promise.all([...byConnection].map(async ([connectionId, own]) => {
    let bytes = 0
    for (const { of, part } of own) {
      const place = places.get(part.connection)!
      const look = async (isFew: boolean): Promise<Pick<LookedAhead, 'no' | 'bytes'>> => {
        const among = isFew ? { ...part.keys!.pairs[0]!, keys: [NO_KEY] } : null
        const statement = written(() => statementOf(place, part, part.asks, person, { among }).text)
        if (statement instanceof NotWritten) return { no: { state: 'refused', reason: 'not_read', message: statement.message }, bytes: null }
        const times = part.keys === null && !part.isFirstLines && part.expected !== null ? Math.max(1, Math.ceil(Math.min(part.expected, linesOfPart(place.row)) / linesAtOnce(place.row, env))) : 1
        return lookAhead(env, { orgId, connectionId, userId, manages, statement, workspaceId, sessionId, chatId: chatId ?? null, isForOthers, isProgram, across: { id, part: of.records.get(part.id)!.id }, ...(readers && { readers }) }, signal, { bytes, times })
      }
      let looked = await look(false)
      // nobody knows yet for how many keys it is asked: what fits for a few is begun, and the limits are looked at again for each question
      if (looked.no?.state === 'over_limit' && part.keys !== null) looked = await look(true).catch(() => looked)
      if (looked.no && part.isExtra) { Object.assign(of.records.get(part.id)!, { state: looked.no.state, reason: looked.no.reason, message: looked.no.message }); continue }
      if (looked.no) return { of, part: part.id, no: looked.no }
      bytes += looked.bytes ?? 0
    }
    return null
  }))
  const first = all.find((one) => one !== null)
  if (!first) return
  const { of, part, no: { state, reason, message } } = first
  Object.assign(of.records.get(part)!, { state, reason, message })
  throw noPart(of, new NoPart(part, state as NoPart['state'], reason, message ?? ''))
}

/** One entry for each question, in the transaction that ends it, without a word of it. */
export const tell = (env: Pick<DataEnv, 'audit' | 'log' | 'metrics'>, tx: OrgTx, row: AcrossRow) => {
  const { id, person, state, reason, parts, workspace, rows, ms } = row
  countAcross(env.metrics, row)
  env.log.info('A question over several sources has ended', { event: 'data.asked_across', org_id: tx.orgId, question_id: id, state, reason, parts: parts.length, rows, ms })
  return env.audit.record({
    action: 'data.asked_across', orgId: tx.orgId, actor: person.id === null ? { type: 'system', id: null } : { type: 'user', id: person.id }, target: { type: 'data_question_across', id },
    outcome: state === 'ok' ? 'success' : state === 'refused' || state === 'over_limit' ? 'denied' : 'failure',
    details: { state, reason, connections: [...new Set(parts.map(({ name }) => name))], questions: parts.reduce((sum, part) => sum + part.questions, 0), workspace: workspace?.id ?? null, rows },
  }, tx)
}
