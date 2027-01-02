/**
 * USE-10 (#2474): one question of one person, from its words to the card (docs/cloud/company-map-ask.md). The page Ask, Home and the chat without a workspace use it, and so can a chat program:
 * there is no second way.
 *
 * - **Rights.** The source is asked the one way that every question to a database goes (data-connections/ask.ts): the same check of the statement, hidden columns, limits, record
 *   and audit log. Before each step it is asked again whether the person is signed in and may still ask.
 * - **Money.** Each question to the model is held and counted by itself, as in the chat without a workspace.
 * - **Once.** Whoever asks makes the id. A second request with it waits for the first one; a copy of the service that is gone is replaced by the next request, which goes on with
 *   the statements when they were there already.
 * - **The company map first.** What the map has is counted with its names, over as many sources as it needs (with-map.ts, `askAcross`); the SQL of one source is for the rest.
 * - **The same question, the same way of counting.** What was counted for these words before, or is kept as a page under them, is counted again without a model, as long as
 *   nobody wrote another meaning down since.
 * - **No number of the model.** The card is made from the rows (`makeAnswer`); what the model says beside it has to pass words.ts; why there is no answer is said by the app.
 *
 * Kept are the question and how it was counted. Nothing of a question, a statement, a row or an answer is logged.
 */
import type { Message } from '@earendil-works/pi-ai'
import { A_LINE, type CentsLimit, COUNTS_BACK, EACH_ALONE, isOnlyCredit, LIES_BELOW, LOOKED_IN_MORE, MOST_TOGETHER, ofOneLine, ofSameWeight, ONE_MORE, OTHER_LETTERS, SAME_NUMBER, SHARE_A_NAME, SHARED_PLACE, WITHOUT_NONE, WRITTEN_ALIKE } from '@nexgile/agent-spec/asked'
import { speaksOfWorkingDays } from '@nexgile/agent-spec/working-days'
import { isDbUnavailable, type OrgTx, patiently, throughOutage } from '@nexgile/db'
import { type CoworkRulesKnown, DATA_LIMITS, type DataAnswerCard, type DataAnswerLook, MAP_ASK_LIMITS, MAP_ASK_REASONS, type MapAnswer, type MapAskExample, type MapAskLine, type MapAskReason } from '@nexgile/platform-client'
import { oneLine, SAY_WHERE_FROM, shortId } from '@nexgile/shared/databases'
import { countsOther, notKnownBefore } from '@nexgile/shared/databases/answer-notes'
import { type Answered, askForAnswer, noAnswerNow } from '../../data-connections/answers.ts'
import { ask, type RowsPart } from '../../data-connections/ask.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import type { KeptNote } from '../../data-connections/notes.ts'
import * as store from '../../data-connections/store.ts'
import type { AppDeps } from '../../http/deps.ts'
import { apiKeyOf, chatConnection, holdMoney, recordTokens } from '../../modules/ai-settings/cowork.ts'
import { usualModel } from '../quality/usual-model.ts'
import { askOnce, ChatProblem, costOfChars, messagesOf, MOST_TOKENS as ROOM_TO_THINK, talkOf } from '../../modules/ai-settings/cowork-models.ts'
import { scriptedModel } from '../../modules/ai-settings/made-up-model.ts'
import { ownTexts } from '../../modules/message-rules/own-texts.ts'
import { ABOUT_SIGNS, lookAtChat } from '../../modules/message-rules/quick-chat.ts'
import { usageOf } from '../../cowork/code-questions/answer.ts'
import { ApiError } from '../../http/errors.ts'
import { chosenWords } from '../across/chosen.ts'
import type { TableNames, ToldMap } from '../across/told.ts'
import { pageAsker } from '../kept/ask.ts'
import type { MapAt } from '../tried.ts'
import { Desk, type EarlierQuestion, ENDS } from './desk.ts'
import { exampleOf, inNamesOfMap, isReady, isWithout, notesMark, type Offer, offersFor, type Source, sourcesFor, stoppedIn } from './sources.ts'
import { isByAge, isOfSomeTime, looksInAllDays, twoAtOnce } from './its-time.ts'
import { dayIn as dayOf, daysOfRows } from './since.ts'
import { byCalendar } from './business-year.ts'
import { averageOfOther, endOfPlace, firstOfAll, linesOf, oneForEach } from './one-for-each.ts'
import { goesOn, notYetCome, speaksOfThat, takesSome, timeDropped, timeOfCard, timeOfNobody, withoutAnswered, yearOfNobody } from './time-before.ts'
import { moneyNotCounted } from './money-asked.ts'
import { countriesIn, countryInMap, countryOfNobody } from './countries.ts'
import { askedAbout, beginsElsewhere, belongsToOne, callsNumber, countsOthers, countsOtherThan, countsRows, countsTheSame, explainedInMap, leftOut, namedInMap, notChosen, notLookedAt, numberAsked, numberInMap, numbersIn, onlyThrough, otherLanguage, otherNumber } from './named-in-map.ts'
import { noneFits, notWritten, restAsked, takesThoseThatHave } from './not-written.ts'
import { asksForAnotherDay, canBeCounted, countsAllForNow, endsTooEarly, goesByToday, isForAnotherDay, notCountedThen, takesItTwice, wasThereBefore, withoutToday } from './on-another-day.ts'
import { ofThemAll } from './only-some.ts'
import * as asked from './store.ts'
import { addsUp, alsoWrong, hasWords, type SeenThere } from './what-stands-there.ts'
import { askMapForAnswer, type AskingMap, countedIn, lookOnce, markOfMap, type SaidBefore, THE_MAP, toldOfMap } from './with-map.ts'
import { byEachDay, LASTS, leavesDaysOut, perDay, whatTheyAre, withoutWeekends } from './working-days.ts'
import { languageOf, monthsIn } from '@nexgile/shared/databases/asked-in'
import { asksForOne, asksForPartOf, asksForShare, asksHowMany, asksMoreThanAt, asksWhichIsMore, asksWhichOnes, asksWho, choosesDays, claimedIn, daysIn, inventedIn, isOfOneDay, isOfOtherYear, isWrittenDown, Known, missesThisOne, notWorkedOut, partOf, saidAsToday, shown, splitNotIn, thisOneIn, timeIn, turnedAround, unseenIn, unseenLeftOut, yearOverIn, type WorkedOut } from '@nexgile/shared/databases/model-words'
import { secondAsked } from '@nexgile/shared/databases/second-asked'

/** Questions to the model, and how long it may look before it has to end. */
const ROUNDS = 9
const LOOK_MS = 50_000
export const MAP_ASK_SECONDS = 150
const LONGEST_MS = MAP_ASK_SECONDS * 1000
const CALLS_AT_ONCE = 6
const MOST_TOKENS = 4_000
/** Of the list of what can be answered, for the model. */
const OFFERED = 60
/** So many names somebody still reads, where a question asks which ones there are. */
const NAMED_AT_MOST = 30
/** So long a copy of the service has a question without a sign of life. */
export const HOLD_MS = 20_000
const BEAT_MS = 4_000
const WAIT_MS = 500
const OUTAGE_MS = 60_000
/** As on a page (pages-handlers.ts): what was said about a number holds for so long. */
const SAID_HOLDS_MS = 12 * 3600_000
const DAY_MS = 86_400_000
/** What every question to a model of this page is counted under in the use of AI. */
export const MAP_ASK_SOURCE = 'company_map'

export interface MapAsking {
  orgId: string
  userId: string
  /** The person looks after the connections. */
  manages: boolean
  id: string
  /** Undefined: the one with this id is opened again. */
  question: string | undefined
  follows: string | null
  timeZone: string
  modelId?: string | undefined
  rules?: CoworkRulesKnown | undefined
  /**
   * USE-4: everybody who will read the answer, this person too, such as all who are in a channel. Only what each of them may see is asked. Whoever asks looks again
   * who is there before the card is given out.
   */
  readers?: readonly string[] | undefined
  /** USE-4: `follows` stands where this person has read all that was asked, such as in a channel, so it may be a question of somebody else. */
  isReadByAll?: boolean
  /** It belongs to a measurement (quality/work.ts): the model works it out anew, whatever was counted for these words before, and it is in nobody's list. */
  isMeasured?: boolean
  /** The version of the map that this question is asked with, by its moment, for a measurement of one that does not count yet. Undefined: what counts now. Whoever reads the map for an answer hands it on to `countingEntries` (`at`). */
  mapAt?: MapAt | undefined
  /** Whether the person is still signed in and may still ask. */
  mayGoOn(): Promise<boolean>
  /** Asked in the transaction that writes the question down. False: nobody wants it any more, and nothing is written. */
  isStillWanted?(tx: OrgTx): Promise<boolean>
  signal: AbortSignal
  emit(line: MapAskLine): void
  /** With a card, before it: of which tables only a part was counted. */
  onPart?(part: readonly RowsPart[]): void
}

type Ending = Pick<MapAnswer, 'result'> & Partial<Pick<MapAnswer, 'card' | 'connection' | 'reasons' | 'closest' | 'which' | 'no' | 'isAgain'>> & { /** The source that gave no answer: nothing of it is offered in the place of the number. */ broken?: string | undefined }
type Failing = { error: string; end?: Extract<MapAskLine, { error: string }>['end'] }
interface Took {
  model: string | null
  rounds: number
  usd: number | null
}
/** Another copy has the question now, or the person took it away. */
class Lost extends Error {}

/** On this page nobody can say why two ways differ: there is a number, or there is none. A check of other rows is the usual reason. */
const OTHER_ROWS = 'When the second way counts other rows than the question asks for, write one that counts the same rows.'
const inOneLine = (query: string): string => query.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim().toLowerCase()

/** "By month this year" has one row in January, and a model may give any single number as a list of one. Either is read as a number, and not as a chart with one bar. */
export function oneNumber(card: DataAnswerCard): DataAnswerCard {
  const [label, ...more] = card.points?.labels ?? []
  const value = card.points?.series[0]?.values[0]
  if (card.kind !== 'rows' || label === undefined || more.length > 0 || card.points!.series.length > 1 || value == null) return card
  return { ...card, kind: 'number', value, period: card.period ?? label }
}

/** Throws nothing: whatever happens is a line. */
export async function askTheMap(deps: AppDeps, env: DataEnv, q: MapAsking): Promise<void> {
  const begun = performance.now()
  const stop = new AbortController()
  const late = AbortSignal.timeout(LONGEST_MS)
  const signal = AbortSignal.any([q.signal, stop.signal, late])
  const by = crypto.randomUUID()
  const { orgId, userId, id } = q
  const asker = { ...(q.readers ? { userId, manages: false, readers: q.readers } : { userId, manages: q.manages }), isProgram: q.isMeasured ?? false }
  const askingMap: AskingMap = { orgId, ...asker, mapAt: q.mapAt }
  /** Whose questions may stand before this one. Null: of everybody who wrote there. */
  const whose = q.isReadByAll ? null : userId
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => throughOutage(() => deps.db.withOrg(orgId, run, { userId, name: `map_ask.${name}` }), { forMs: OUTAGE_MS })
  const now = () => new Date(deps.now())
  const until = () => new Date(deps.now() + HOLD_MS)
  const took: Took = { model: null, rounds: 0, usd: 0 }
  let isHeld = false
  /** What can be asked, the closest to this question first. */
  let offered: readonly Offer[] = []
  let asks: readonly Source[] = []

  const beat = setInterval(() => {
    if (!isHeld) return
    deps.db.withOrg(orgId, (tx) => asked.goOnHolding(tx, id, by, until()), { userId, name: 'map_ask.hold' }).then((still) => { if (!still && isHeld) stop.abort(new Lost()) }).catch(() => undefined)
  }, BEAT_MS)

  async function finish(row: Pick<asked.AskedRow, 'question' | 'follows'>, { broken, ...ending }: Ending): Promise<void> {
    // a number is given to whoever may have it at this moment
    if (!(await throughOutage(q.mayGoOn, { forMs: OUTAGE_MS }))) return fail({ error: 'access' })
    isHeld = false
    const { ended, open } = await inOrg('end', async (tx) => ({
      ended: await asked.endAsked(tx, id, by, { state: ending.result, reasons: ending.reasons ?? [], ...took, at: now() }),
      // what is offered in the place of a number names a source only to somebody who may ask it at this moment
      open: ending.no || ending.closest ? new Set((await store.connectionsFor(tx, asker)).filter(isReady).map(({ name }) => name)) : new Set<string>(),
    }))
    if (!ended) throw new Lost()
    // what hangs on a column that is gone was stopped a moment ago, after the offers were read: it has no answer now, so it is not offered either
    if (ending.no?.why === 'changed' || ending.no?.why === 'stopped') {
      await inOrg('offers_anew', async (tx) => {
        const { sources } = await sourcesFor(tx, asker, row.question, now(), q.mapAt)
        ;[offered, asks] = [await offersFor(tx, asker, sources, now(), row.question), sources]
      })
    }
    const without = ending.no ? (ending.no.source ?? broken ?? (ending.no.why === 'away' ? ending.connection?.name : undefined)) : undefined
    const closest = (ending.closest ?? (ending.no ? await closestOf(asks, besideNo(without), without) : [])).filter(({ connection }) => open.has(connection))
    deps.logger.info('A question to the company map was answered', { event: 'company_map.asked', org_id: orgId, question_id: id, result: ending.result, rounds: took.rounds, is_again: ending.isAgain === true, ms: Math.round(performance.now() - begun) })
    q.emit({ answer: answerOf(row, { ...ending, closest }) })
  }
  /** What has an answer where this question has none: nothing of the source that is away, or that is not any more what it was. */
  const besideNo = (without: string | undefined) => nearest(without === undefined ? offered : offered.filter((offer) => isWithout(without, offer)))
  const answerOf = ({ question, follows }: Pick<asked.AskedRow, 'question' | 'follows'>, ending: Ending): MapAnswer => ({
    id, question, follows, card: null, connection: null, reasons: [], closest: [], which: null, no: null, isAgain: false, ...ending, usd: took.usd, seconds: Math.round((performance.now() - begun) / 100) / 10,
  })
  const closestOf = async (sources: readonly Source[], closest: MapAskExample[], without?: string): Promise<MapAskExample[]> => (closest.some(({ kind }) => kind === 'table') ? inOrg('closest', (tx) => inNamesOfMap(tx, asker, sources, closest, now(), without)) : closest)
  /** The question stays in the list, to be asked once more. */
  async function fail(why: Failing): Promise<void> {
    if (isHeld) {
      isHeld = false
      await inOrg('failed', (tx) => asked.endAsked(tx, id, by, { state: 'failed', reasons: [], ...took, at: now() })).catch(() => undefined)
    }
    q.emit(why)
  }

  try {
    for (;;) {
      try {
        return await once()
      } catch (error) {
        if (!(error instanceof Lost) && !(stop.signal.reason instanceof Lost)) throw error
        // somebody else has it, or nobody: the person took it away
        isHeld = false
        const still = await inOrg('lost', (tx) => asked.askedById(tx, id))
        if (!still || stop.signal.aborted) return q.emit({ error: still ? 'timeout' : 'gone' })
      }
    }
  } catch (cause) {
    const problem = cause instanceof ChatProblem ? cause : null
    await fail({ error: cause instanceof ApiError && cause.code === 'forbidden' ? 'access' : problem?.code ?? (late.aborted ? 'timeout' : isDbUnavailable(cause) ? 'unavailable' : 'provider') })
    if (!q.signal.aborted) deps.logger.warn('A question to the company map could not be answered', { event: 'company_map.ask_failed', org_id: orgId, question_id: id, code: problem?.code ?? 'failed', status: problem?.status ?? null, ...(problem ? {} : { err: cause }) })
  } finally {
    clearInterval(beat)
  }

  async function once(): Promise<void> {
    let row = await inOrg('before', (tx) => asked.askedById(tx, id))
    let putBack = async (text: string): Promise<string> => text
    let hasSigns = false
    // one of somebody else is not there, also when it came between the look of the route and this one, or when another program than the route asks
    if (row ? row.personId !== userId : q.question === undefined) return fail({ error: 'gone' })
    if (!row) {
      const earlier = q.follows === null ? [] : await inOrg('earlier', (tx) => asked.chainOf(tx, whose, q.follows!))
      // CTL-13: before anything is kept, asked or paid
      const looked = await lookAtChat(deps, { orgId, userId }, { turns: earlier.map(({ question, plan }) => ({ question, answer: plan?.look.question ?? '-' })), message: q.question! }, q.rules, signal)
      if (looked.line) q.emit(looked.line)
      if (!looked.question) return
      const { question } = looked
      ;[putBack, hasSigns] = [looked.putBack ?? putBack, looked.hasSigns]
      const follows = earlier.at(-1)?.id ?? null
      const text = question.message.slice(0, 2 * MAP_ASK_LIMITS.questionChars)
      const isMine = await inOrg('begin', async (tx) => (await q.isStillWanted?.(tx)) !== false && asked.beginAsked(tx, { id, personId: userId, question: text, follows, heldBy: by, heldUntil: until(), at: now(), isMeasured: q.isMeasured === true }))
      row = (await inOrg('begun', (tx) => asked.askedById(tx, id)))!
      if (!row) throw new Lost()
      if (row.personId !== userId) return fail({ error: 'gone' })
      isHeld = isMine || row.heldBy === by
    }
    if (!isHeld) {
      const mine = await waitFor(row)
      if (mine === null) return
      row = mine
    }

    if (!env.isOn(orgId)) return fail({ error: 'off' })
    const earlier = row.follows === null ? [] : await inOrg('chain', (tx) => asked.chainOf(tx, whose, row.follows!))
    const words = [...earlier.map(({ question }) => question), row.question].join(' ')
    const { sources } = await inOrg('sources', (tx) => sourcesFor(tx, asker, words, now(), q.mapAt))
    if (sources.length === 0) return fail({ error: 'source' })
    const { map, mark } = await inOrg('map', async (tx) => {
      const chosen = q.isMeasured ? undefined : await chosenWords(tx, userId)
      return { map: await toldOfMap(env, tx, askingMap, { words }, chosen), mark: await markOfMap(tx, sources, q.mapAt, chosen) }
    })
    const offers = await inOrg('offers', (tx) => offersFor(tx, asker, sources, now(), row.question))
    ;[offered, asks] = [offers, sources]

    // CMP-8: what gives no answer now says why, and no model looks for another way to it
    const stopped = stoppedIn(sources, row.question)
    if (stopped) return finish(row, endingOf(stopped))
    const before = await planBefore(row, sources, map && mark)
    if (before) {
      q.emit({ step: { do: 'count', source: before.source?.row.name ?? null } })
      const counted = before.source ? await countPlan(before.source, before.plan, { isAgain: before.isOld, hasMap: map !== null }) : await countMapPlan(before.plan, { isAgain: before.isOld, mark, names: map?.names ?? [] })
      if ('card' in counted) return finish(row, { result: 'card', card: counted.card, connection: placeOf(before.source), isAgain: true })
      // what was there when it was counted before and is not any more is counted anew, with what is there now. That it has gone just now is said
      // a query that is over a limit is over it each time, and a model can find one that is not
      const isTooMuch = 'isTooMuch' in counted && counted.isTooMuch === true
      if ('no' in counted && !isTooMuch && ((counted.hasChanged || !['other', 'closed', 'changed'].includes(counted.no.why)) || ('reason' in counted && counted.reason?.startsWith('rows_')))) return finish(row, { result: 'no', no: counted.no, broken: 'broken' in counted ? counted.broken : undefined, connection: placeOf(before.source), isAgain: true })
    }
    return byModel(row, { sources, map, mark, offers, earlier, putBack, hasSigns })
  }

  /** Until whoever answers it has done so, or is gone. Null: it was answered from here. */
  async function waitFor(row: asked.AskedRow): Promise<asked.AskedRow | null> {
    let isSaid = false
    for (let current = row; ; ) {
      if (current.state !== 'running') {
        if (!env.isOn(orgId)) { q.emit({ error: 'off' }); return null }
        // it ended: its number is counted again, and the rest is asked anew
        if (current.state === 'none') {
          const { sources } = await inOrg('sources', (tx) => sourcesFor(tx, asker, current.question, now(), q.mapAt))
          const offers = await inOrg('offers', (tx) => offersFor(tx, asker, sources, now(), current.question))
          q.emit({ answer: answerOf(current, { result: 'none', reasons: current.reasons ?? [], closest: await closestOf(sources, nearest(offers)), isAgain: true }) })
          return null
        }
        const plan = current.plan
        if (await inOrg('reopen', async (tx) => {
          if (!(await asked.reopen(tx, id, by, until()))) return false
          if (plan && (current.connectionId || plan.isMap) && current.planNotes) await asked.putPlan(tx, id, by, { connectionId: current.connectionId, plan, notes: current.planNotes })
          return true
        })) { isHeld = true; return { ...current, state: 'running' } }
      } else if (await inOrg('take', (tx) => asked.takeOver(tx, id, by, now(), until()))) { isHeld = true; return (await inOrg('taken', (tx) => asked.askedById(tx, id))) ?? current }
      if (!isSaid) q.emit({ step: { do: 'wait', source: null } })
      isSaid = true
      signal.throwIfAborted()
      await Bun.sleep(WAIT_MS)
      const next = await inOrg('waits', (tx) => asked.askedById(tx, id))
      if (!next) throw new Lost()
      current = next
    }
  }

  /** How these words were counted before. Only as long as the meaning is the same, and the statement is not one of another day. */
  async function planBefore(row: asked.AskedRow, sources: readonly Source[], /** Null: there is no map for this person. */ mark: string | null): Promise<{ /** Null: it goes through the map. */ source: Source | null; plan: asked.Plan; isOld: boolean } | null> {
    const usable = (one: { connectionId: string | null; plan: asked.Plan | null; notes: string | null; at: Date | null }) => {
      const source = sources.find((of) => of.row.id === one.connectionId) ?? null
      if (!one.plan || (source === null) !== (one.plan.isMap === true) || (one.notes !== null && one.notes !== (source ? notesMark(source.notes) : mark))) return null
      const age = one.at === null ? Infinity : deps.now() - one.at.getTime()
      const isSameDay = one.at !== null && age < DAY_MS && dayIn(now(), q.timeZone) === dayIn(one.at, q.timeZone)
      if (!isSameDay && [one.plan.statement, one.plan.checkStatement ?? ''].some((statement) => isOfOneDay(row.question, statement))) return null
      return { source, plan: one.plan, isOld: age > SAID_HOLDS_MS }
    }
    const own = usable({ connectionId: row.connectionId, plan: row.plan, notes: row.planNotes, at: row.createdAt })
    if (own || q.isMeasured) return own
    const page = row.follows === null ? await inOrg('page', async (tx) => asked.pageFor(tx, q.readers ? { ...asker, map: null } : await pageAsker(env, tx, asker), row.question)) : null
    const kept = page && usable({ ...page, notes: null, at: null })
    // whoever keeps a page decides how it is counted, and not what stands beside the number of somebody else
    if (kept && (kept.source !== null || mark !== null)) return { ...kept, plan: { ...kept.plan, look: ownWords(kept.plan, row.question) } }
    // what this person was told alone is no beginning for what others are told
    if (q.readers) return null
    const [same] = await inOrg('same', (tx) => asked.samePlans(tx, userId, row.questionKey))
    return same ? usable({ connectionId: same.connectionId, plan: same.plan, notes: same.planNotes, at: same.createdAt }) : null
  }

  async function countPlan(source: Source, plan: asked.Plan, { isAgain, hasMap }: { isAgain: boolean; /** The company has a map, and this is not out of it. */ hasMap: boolean }): Promise<Answered & { isBefore?: true }> {
    await inOrg('plan', (tx) => asked.putPlan(tx, id, by, { connectionId: source.row.id, plan, notes: notesMark(source.notes) }))
    // each of its steps waits for the database by itself: what the source has answered is not asked for again
    const count = () => patiently(() => askForAnswer(env, { orgId, connectionId: source.row.id, ...asker, title: plan.look.question, statement: plan.statement, checkStatement: plan.checkStatement, look: plan.look, noteIds: plan.noteIds, isAgain, isOutsideMap: hasMap }, signal), { forMs: OUTAGE_MS })
    const counted = await throughOutage(count, { forMs: OUTAGE_MS })
    const isEmpty = 'no' in counted && (counted.no.why === 'no_rows' || counted.no.why === 'no_value')
    if (!('card' in counted) && !isEmpty) return counted
    const days = isEmpty || ('card' in counted && counted.card.kind === 'number' && Number(counted.card.value) === 0) ? daysOfRows(plan.statement) : null
    let ends: string | null = null
    if (days !== null) {
      // nothing in 2025 is no 0 when the first row is of 2026, and nothing today is none of the day when nobody has filled the table since
      const { answer } = await patiently(() => ask(env, { orgId, connectionId: source.row.id, questionId: Bun.randomUUIDv7(), ...asker, workspaceId: null, sessionId: null, title: `${plan.look.question.slice(0, DATA_LIMITS.titleChars - 40)} (from when to when there are rows)`, statement: days.asks, waitsForPlaceMs: 10_000 }, signal), { forMs: OUTAGE_MS })
      const [first, end] = [0, 1].map((at) => dayOf(answer?.rows[0]?.[at]))
      if (first && days.last !== null && days.last < first) return { no: { why: 'no_rows', message: notKnownBefore(first) }, reason: null, isBefore: true }
      if (end && 'card' in counted) ends = days.saysEnd(end, dayIn(now(), q.timeZone), counted.part.length > 0)
    }
    if (!('card' in counted)) return counted
    q.onPart?.(counted.part)
    return { ...counted, card: oneNumber(ends === null ? counted.card : { ...counted.card, says: [ends, ...(counted.card.says ?? [])] }) }
  }

  /** The same through the map: as many sources as it needs, each with the rights of this person. */
  async function countMapPlan(plan: asked.Plan, { isAgain, mark, names, leavesOutCheck = false, seen, before, goesOnFrom }: { isAgain: boolean; mark: string; names: readonly TableNames[]; leavesOutCheck?: boolean; seen?: SeenThere; before?: SaidBefore; goesOnFrom?: string }) {
    await inOrg('plan', (tx) => asked.putPlan(tx, id, by, { connectionId: null, plan, notes: mark }))
    const counted = await throughOutage(() => askMapForAnswer(env, askingMap, { title: plan.look.question, query: plan.statement, checkQuery: plan.checkStatement, look: plan.look, noteIds: plan.noteIds, isCount: plan.isCount, isAgain, leavesOutCheck, seen, before, goesOnFrom }, signal), { forMs: OUTAGE_MS })
    signal.throwIfAborted()
    if (!('card' in counted)) return counted
    q.onPart?.(counted.part)
    // "November 2026" was said of the days of then
    const isOther = counted.card.kind === 'number' && !counted.card.points ? countsOtherThan(names, plan.look.question, counted.card.unit) ?? countsRows(names, counted.card.unit, plan.statement) : null
    const card = isOther === null ? counted.card : { ...counted.card, says: [countsOther(isOther.counted, isOther.said), ...(counted.card.says ?? [])].slice(0, 20) }
    return { ...counted, isOther, card: oneNumber(plan.days === undefined || plan.days === counted.days ? card : { ...card, period: null }) }
  }

  async function byModel(row: asked.AskedRow, { sources, map, mark, offers, earlier, putBack, hasSigns }: { sources: Source[]; map: ToldMap | null; mark: string; offers: Offer[]; earlier: asked.AskedRow[]; putBack: (text: string) => Promise<string>; hasSigns: boolean }): Promise<void> {
    const ready = await inOrg('model', async (tx) => {
      const selected = q.modelId === undefined ? await usualModel(tx, { userId }) : await chatConnection(tx, q.modelId, { userId })
      return selected && { ...selected, apiKey: await apiKeyOf(deps, tx, selected.row) }
    })
    if (!ready) return fail({ error: 'no_model' })
    const { asked: model, model: name, priced, apiKey } = ready
    took.model = name
    if (!priced) took.usd = null
    const rules = await throughOutage(() => ownTexts(deps, orgId, { userId }), { forMs: OUTAGE_MS })
    const { question } = row
    const chain = [...earlier.map((one) => one.question), question].join('\n')
    const known = new Known()
    const noteTexts = [...sources.flatMap(({ notes }) => notes.map(({ note }) => note)), ...(map ? [map.text, ...map.notes.items.map(({ note }) => note)] : [])]
    /** Numbers that may stand in a statement. */
    const given = new Known().add(chain, ...earlier.map(({ plan }) => plan?.statement), ...noteTexts, ...sources.flatMap(({ tables }) => tables.flatMap(({ about, columns }) => [about, ...columns.map((column) => column.about)])))
    /** What the source itself or its people have written: a word of it is spelled as the source does. */
    const seen = [...noteTexts, ...sources.flatMap(({ tables }) => tables.flatMap(({ about, columns }) => [about ?? '', ...columns.map((column) => column.about ?? '')]))]
    const nearestOnes = offers.slice(0, OFFERED)
    const saidBefore: SaidBefore = new Map()
    const desk = new Desk({
      db: deps.db, orgId, manages: asker.manages, sources, offers: nearestOnes, question, known, timeZone: q.timeZone, today: todayIn(now(), q.timeZone), hasSigns: hasSigns ? ABOUT_SIGNS : null,
      earlier: earlier.map((one): EarlierQuestion => ({ question: one.question, whole: one.plan?.look.question ?? null, statement: one.plan?.statement ?? null, source: one.plan?.isMap ? map && THE_MAP : sources.find(({ row: of }) => of.id === one.connectionId)?.row.name ?? null, days: one.plan?.days })).map((one) => (one.source === null ? { ...one, statement: null } : one)),
      async ask(source, title, statement) {
        const answer = await patiently(() => ask(env, { orgId, connectionId: source.row.id, questionId: Bun.randomUUIDv7(), ...asker, workspaceId: null, sessionId: null, title: title.replace(/\s+/g, ' ').slice(0, DATA_LIMITS.titleChars), statement, waitsForPlaceMs: 10_000 }, signal), { forMs: OUTAGE_MS })
        given.add(...(answer.answer?.rows.slice(0, 50).flat() ?? []))
        seen.push(...(answer.answer?.rows.flat().filter((value) => value !== null) ?? []))
        return answer
      },
      map,
      readMap: (looksFor) => inOrg('read_map', (tx) => toldOfMap(env, tx, askingMap, looksFor)),
      async askMap(title, query) {
        const answer = await lookOnce(env, askingMap, saidBefore, { title: title.replace(/\s+/g, ' '), query }, signal)
        given.add(...(answer.answer?.rows.slice(0, 50).flat() ?? []))
        seen.push(...(answer.answer?.rows.flat().filter((value) => value !== null) ?? []))
        return answer
      },
      clean: async (texts) => (rules ? rules.clean(texts, signal) : [...texts]),
      putBack: async (text) => (rules ? rules.putBack(await putBack(text)) : putBack(text)),
    })
    const instructions = await desk.instructions()
    if (instructions === null) return fail({ error: 'rules' })

    const endsInWords = map ? 'count_with_map, count, cannot_answer or ask_back' : 'count, cannot_answer or ask_back'
    const scripted = scriptedModel(deps.config.directModelFakeUrl, model)
    const talk: Message[] = messagesOf(model, { turns: [], message: question })
    const turnId = crypto.randomUUID()
    const lookUntil = performance.now() + LOOK_MS
    let chars = instructions.length + question.length + 6_000
    let isUnsure = false
    let isToldOfTools = false
    let isToldOfZero = false
    /** What it wants to leave out is written in another way, so it is still counted. */
    let isToldOfLeftIn = false
    /** They are told once of a time that the question names and the query does not. */
    let isToldOfTime = false
    let isToldOfNow = false
    let isToldOfAnother = false
    let isToldOfItsEnd = false
    let isToldOfCame = false
    let isToldOfAllForNow = false
    let isToldOfEarly = false
    /** And once of a share that the question asks for, when the query gives amounts. */
    let isToldOfShare = false
    let isToldOfWorked = false
    let isToldOfEach = false
    let isToldOfTwice = false
    let isToldOfSpan = false
    let isToldOfAverage = false
    let isToldOfOneLine = false
    let isToldOfWeight = false
    let isToldOfShared = false
    // the LIMIT of a query whose last line shares its place with others
    let sharedAt: number | null = null
    let isToldOfNone = false
    let isToldOfOne = false
    let isToldOfUnlike = false
    let isToldOfOrder = false
    let isToldOfFirst = false
    let isToldOfGone = false
    let isToldOfEveryLine = false
    let isToldOfTimes = false
    let isToldOfNames = false
    /** The query that had an answer, before another column was proposed for its lines. */
    let answered: string | null = null
    /** What came with it. Who then stays with too many lines gets that answer, and not none. */
    let answeredBy: Record<string, unknown> | null = null
    let isToldOfCodes = false
    let isToldOfPast = false
    let isToldOfMarked = false
    let isToldOfNothing = false
    let isToldOfTotals = false
    let isToldOfNamesakes = false
    let isToldOfWays = false
    let isToldOfBelow = false
    let isToldOfCents = false
    let isToldOfLimit = false
    let isToldOfKinds = false
    let isToldOfDay = false
    let isToldOfPerDay = false
    let isToldOfGuess = false
    let isToldOfWords = false
    let isToldOfWho = false
    let isToldOfLate = false
    let isToldOfInPlace = false
    let isToldOfFlags = false
    let isToldOfLead = false
    let isToldOfCurrency = false
    let isToldOfUnits = false
    let isToldOfPer = false
    let isToldOfAlike = false
    let isToldOfAgain = false
    let isToldOfOff = false
    const seenThere: SeenThere = new Map()
    let isToldOfSplit = false
    /** The conditions of most numbers that a query left out, as they were told last. */
    let toldOfMore: string | null = null
    let isToldOfChosen = false
    let isToldOfMissing = false
    let isToldOfSaid = false
    let isToldOfRest = false
    let isToldOfChosenBy = false
    let isToldOfOther = false
    let isToldOfYear = false
    let isToldOfWorkingDays = false
    let isToldOfOthers = false
    let isToldOfMoney = false
    let isToldOfThrough = false
    let isToldOfStopped = false
    let isToldOfInside = false
    let isToldOfJoin = false
    /** The number of the company whose name the question says, and whose rows alone were meant. They heard that once. */
    let toldOfLeftOut: string | null = null
    /** After that sentence a query had its time, and the next one has lost it again over another mistake. */
    let hadTime = false
    /** What was counted, and only asked about. When the last round ends in a mistake, this is still a number that nothing speaks against. */
    let askedAboutOnly: Record<string, unknown> | null = null
    let isToldOfWord = false
    let isToldOfMap = false
    let isToldOfLanguage = false
    let isToldOfMuch = false
    let isToldOfNearer = false
    /** That a number of one's own is counted in a second way. Whoever sends the same again has none, and the card says so. */
    let isToldOfWay = false
    let isToldOfOwn = false
    let isToldOfBoth = false
    /** That "only repairs" goes on from the number before it, and is no question of its own. */
    let isToldOfSome = false
    /** They heard that a column is not explained, and no word of the question can mean one of its values. */
    let isOfAll = false
    let isToldOfForeign = false
    let isToldOfPlace = false
    let isToldOfPercent = false
    let isToldOfWhich = false
    let isToldOfLine = false
    let isToldOfTwo = false
    /** That a way round about leaves some out (#2556). */
    let isToldOfRound = false
    /** That what has not begun yet counts as running (#2481). */
    let isToldOfBegun = false
    /** That one number stands there under two names. */
    let isToldOfSame = false
    let isToldOfNot = false
    let isToldOfFirstOnes = false
    let isToldOfLast = false
    /** So many second ways were not understood, where the question itself was. */
    let wrongChecks = 0
    /** Once, when they give up before they have tried to count. */
    let isToldToTry = false
    let isCut = false
    let room = MOST_TOKENS
    for (let round = 1; round <= ROUNDS; round++) {
      if (!(await throughOutage(q.mayGoOn, { forMs: OUTAGE_MS }))) return fail({ error: 'access' })
      const purse = await throughOutage(() => holdMoney(deps, { orgId, userId }, { ...costOfChars(model, chars), priced }, signal), { forMs: OUTAGE_MS })
      if (purse === 'busy') return fail({ error: signal.aborted ? 'timeout' : 'limited' })
      if ('end' in purse) return fail({ error: 'budget', end: purse.end })
      const count = async (usage: Parameters<typeof recordTokens>[2]) => {
        took.rounds += 1
        if (took.usd !== null) took.usd += usage?.cost.total ?? 0
        await recordTokens(deps, { orgId, userId, model: name, priced, turnId: `${turnId}:${round}`, purseId: purse.purseId, source: MAP_ASK_SOURCE }, usage)
      }
      const isLast = round >= ROUNDS - 1 || performance.now() > lookUntil
      let answer: Awaited<ReturnType<typeof askOnce>>
      try {
        answer = await askOnce(scripted?.asked ?? model, talkOf(instructions, talk, desk.tools(isLast)), chars, { apiKey, signal, maxTokens: room, onText: () => undefined, ...(scripted && { fetch: scripted.fetch }) })
      } catch (cause) {
        await count(usageOf(cause instanceof ChatProblem ? cause : null))
        if (cause instanceof ChatProblem && cause.isOnlyThought && room < ROOM_TO_THINK) {
          room = ROOM_TO_THINK
          const briefly = 'You thought for so long that there was no room left for your answer, and nothing of it was read. Think briefly this time: take the usual meaning of the question and call one tool. When two meanings give different numbers and nothing settles which one is meant, use ask_back.'
          talk.push({ role: 'user', content: briefly, timestamp: Date.now() })
          chars += briefly.length
          continue
        }
        throw cause
      }
      await count(answer.usage)
      const { said } = answer
      if (answer.cut) {
        // half a statement is none
        if (isCut) return fail({ error: 'too_long' })
        isCut = true
        const shorter = 'Your answer was too long and was cut, so nothing of it was read. Write a shorter one.'
        talk.push({ role: 'user', content: shorter, timestamp: Date.now() })
        chars += shorter.length
        continue
      }
      const wanted = said.content.filter((part) => part.type === 'toolCall')
      talk.push(said)
      chars += JSON.stringify(said.content).length
      if (wanted.length === 0) {
        // what it says beside its tools is read by nobody
        if (isToldOfTools) return finish(row, isUnsure ? { result: 'none', reasons: [{ why: 'unsure', of: null }], closest: await closestOf(sources, nearest(offers)) } : { result: 'none', reasons: [{ why: 'other', of: null }] })
        isToldOfTools = true
        const again = `Nobody sees what you write here. End the question with one of the tools: ${endsInWords}.`
        talk.push({ role: 'user', content: again, timestamp: Date.now() })
        chars += again.length
        continue
      }

      const results: Array<{ text: string; isError?: boolean }> = []
      const lookups = await Promise.all(wanted.map(async (call, at) => {
        if ((ENDS as readonly string[]).includes(call.name)) return null
        if (at >= CALLS_AT_ONCE) return { text: 'These were too many at once. Ask again for what you still need.', isError: true }
        const step = desk.stepOf(call.name, call.arguments)
        if (step) q.emit({ step })
        return throughOutage(() => desk.look(call.name, call.arguments), { forMs: OUTAGE_MS })
      }))
      if (lookups.includes('rules')) return fail({ error: 'rules' })
      let hasEnded = false
      for (const [at, call] of wanted.entries()) {
        const looked = lookups[at]
        if (looked && looked !== 'rules') {
          results.push(looked)
          continue
        }
        if (hasEnded) {
          results.push({ text: 'Only the first of these was looked at.', isError: true })
          continue
        }
        hasEnded = true
        const end = await endOf(call.name, call.arguments, round === ROUNDS)
        if ('ending' in end) return finish(row, end.ending)
        results.push({ text: end.tell, isError: true })
      }
      signal.throwIfAborted()
      wanted.forEach((call, at) => {
        const { text, isError = false } = results[at]!
        const last = at === wanted.length - 1 && round >= ROUNDS - 2 ? `\n\nThis was your last look. End the question now with ${endsInWords}.` : ''
        chars += text.length + last.length
        talk.push({ role: 'toolResult', toolCallId: call.id, toolName: call.name, content: [{ type: 'text', text: text + last }], isError, timestamp: Date.now() })
      })
    }
    if (!isUnsure && askedAboutOnly !== null) {
      const end = await endOf('count_with_map', askedAboutOnly, true)
      if ('ending' in end) return finish(row, end.ending)
    }
    return isUnsure ? finish(row, { result: 'none', reasons: [{ why: 'unsure', of: null }], closest: await closestOf(sources, nearest(offers)) }) : fail({ error: 'steps' })

    /** `isLast`: nothing that it is told now is heard. A number that was counted in one way alone is given then, and the card says so. */
    async function endOf(tool: string, args: Record<string, unknown>, isLast: boolean): Promise<{ ending: Ending } | { tell: string }> {
      if (tool === 'cannot_answer') {
        const reasons = (Array.isArray(args.reasons) ? args.reasons : []).flatMap((one): MapAnswer['reasons'] => {
          const { why, of } = (typeof one === 'object' && one !== null ? one : {}) as { why?: unknown; of?: unknown }
          return MAP_ASK_REASONS.includes(why as MapAskReason) && why !== 'unsure' ? [{ why: why as MapAskReason, of: partOf(question, of, MAP_ASK_LIMITS.exampleChars) }] : []
        })
        const once = [...new Map(reasons.map((one) => [`${one.why} ${one.of}`, one])).values()].slice(0, 3)
        const named = (Array.isArray(args.closest) ? args.closest : []).flatMap((n) => (typeof n === 'number' ? (nearestOnes[n - 1] ?? []) : []))
        const stopped = typeof args.stopped === 'string' && args.stopped.trim() !== '' ? sources.flatMap((source) => source.notes.map((note) => ({ note, source }))).find(({ note }) => note.stopped !== undefined && shortId(note.id) === shortId(args.stopped as string)) : undefined
        if (stopped) return { ending: endingOf(stopped) }
        const theyAre = once.some(({ why, of }) => why !== 'hidden' && why !== 'future' && of !== null && speaksOfWorkingDays(of)) ? whatTheyAreOnce(isLast) : null
        if (theyAre !== null) return { tell: theyAre }
        const place = once.every(({ why }) => why === 'missing' || why === 'meaning') ? placeInMap(isLast) : null
        if (place !== null) return { tell: place }
        const another = map && !isLast && !isToldOfAnother && once.length > 0 && !once.some(({ why }) => why === 'other' || why === 'future') ? canBeCounted(map.text, question) : null
        if (another !== null) {
          isToldOfAnother = isToldToTry = true
          return { tell: `${another} When it cannot be counted so either, say it again.` }
        }
        // one that has counted already, and then says that this is no question about the sources, hears once that it is one
        const isGivenUp = isToldToTry && !isToldOfOther && once.length > 0 && once.every(({ why }) => why === 'other')
        const first = map && !isLast && (!isToldToTry || isGivenUp) ? once.map(({ why, of }) => {
          const named = why === 'meaning' && of !== null ? namedInMap(map.text, of) : null
          if (named) return `The map says what "${of}" is: ${named.name} (${named.title}). Go by it.`
          const table = why === 'other' ? (askedAbout(map.names, question) ?? numberAsked(map.text, question)) : null
          return table === null ? (isGivenUp ? undefined : TRY_FIRST[why]) : `The question names what stands in the sources: ${table} is in the map. When it asks how many, how much, which or when, count it. Only an order, a greeting or something to write is no question about it.`
        }) : []
        if (first.length > 0 && first.every((one) => one !== undefined)) {
          isToldToTry = isToldOfOther = true
          return { tell: `${[...new Set(first)].join(' ')} When it is as you say all the same, say it again.` }
        }
        const isOther = once.length > 0 && once.every(({ why }) => why === 'other')
        return { ending: { result: 'none', reasons: once.length > 0 ? once : [{ why: 'missing', of: null }], closest: isOther ? [] : await closestOf(sources, named.length > 0 ? [...new Set(named)].slice(0, MAP_ASK_LIMITS.closest).map(exampleOf) : nearest(offers)) } }
      }
      if (tool === 'ask_back') {
        const may = [chain, ...noteTexts].join('\n')
        const options = [...new Set((Array.isArray(args.options) ? args.options : []).flatMap((one) => shown(one, 200, 'said', known, may, chain) ?? []))].slice(0, MAP_ASK_LIMITS.options)
        // "Who packed them?" is too short to say its language: then the questions before it do
        const wrote = otherLanguage(String(args.question ?? ''), languageOf(question) === null ? chain : question)
        if (!isLast && !isToldOfLanguage && wrote !== null) {
          isToldOfLanguage = true
          return { tell: `The person wrote in ${wrote}, and your question is not. Ask the same once more in ${wrote}, with the options in ${wrote} too.` }
        }
        const theyAre = speaksOfWorkingDays([args.question, ...options].join(' ')) ? whatTheyAreOnce(isLast) : null
        if (theyAre !== null) return { tell: theyAre }
        const place = placeInMap(isLast)
        if (place !== null) return { tell: place }
        // "Open claims exist only for today. What shall I compare instead?", where both days of a claim stand in the map
        const another = map && !isLast && !isToldOfAnother ? canBeCounted(map.text, question) : null
        if (another !== null) {
          isToldOfAnother = isToldToTry = true
          return { tell: `${another} So nobody has to be asked how it was on another day. When the question can mean two things for another reason, ask that.` }
        }
        const counted = earlier.at(-1)
        if (!isLast && !isToldOfSome && counted?.plan?.statement != null && takesSome(question)) {
          isToldOfSome = true
          return { tell: `The person goes on from "${oneLine(counted.plan.look.question)}". "${oneLine(question)}" is the same number at the same time, and only of the rows where this holds: so count it, and say with it how you chose these rows. Only when these words can mean two different things in the sources, and neither the map nor the values that stand there settle it, ask back about that alone, and not about what is to be counted.` }
        }
        if (!isLast && isOfAll) {
          isOfAll = false
          return { tell: 'No word of the question asks for some of the rows only, so all of them count, and the answer says by itself that nobody has explained the column. Count again as it was, and do not ask which of its values is meant. Only when the question can mean two things for another reason, ask that.' }
        }
        if (options.length < 2) return { tell: 'Give two to four options in options, each a few words, without numbers, tables or addresses that the person did not name.' }
        return { ending: { result: 'which', which: { question: shown(args.question, 400, 'said', known, may, chain), options } } }
      }
      return tool === 'count_with_map' && map ? countWithMap(args, isLast) : countOf(args, isLast)
    }

    /** What a working day is, is nothing to ask back: said once, and not to somebody who has heard it. */
    function whatTheyAreOnce(isLast: boolean): string | null {
      if (map === null || isLast || isToldOfWorkingDays || !speaksOfWorkingDays(question)) return null
      const tell = whatTheyAre(map.workingDays)
      isToldOfWorkingDays = tell !== null
      return tell
    }
    /** "Poland is none of our regions. Which one do you mean?", where the map has the country of each customer: said once. */
    function placeInMap(isLast: boolean): string | null {
      const found = map === null || isLast || isToldOfPlace ? null : countryInMap(map.text, map.names, question)
      if (found === null) return null
      isToldOfPlace = true
      return `${found.country} is a country, and the map says in which country each ${found.table} is: ${found.table}.${found.column}. So what is meant is clear. Count it with ${found.table}.${found.column} = '${found.code}', or as the source writes it, and JOIN ${found.table} where the number stands in another table. When something else is open, or it cannot be counted so, say the same again.`
    }

    /** What no statement may bring along, with the sentence for the model. */
    function broughtAlong(statement: string): string | null {
      const invented = inventedIn(statement, given, isToldOfLimit || undefined)
      if (invented !== null) return `The number ${invented} in your statement comes from nowhere: it stands in no question, no note and no row that you have seen. Let the source count it.`
      const claimed = claimedIn(statement, given, chain)
      return claimed === null ? null : `Your statement gives out the text "${claimed}". A label only says what its row is: no claim, no address, no order and no number of your own.`
    }
    /** A question that goes on, and a month without a year, hold for the time that is meant: counted at another one, they are told so once. */
    function otherTime(days: string | undefined, query: string): string | null {
      const before = earlier.findLast(({ plan }) => plan?.days !== undefined && plan.days !== '')?.plan?.days
      const last = isToldOfLast || !goesOn(question) ? null : timeOfNobody(question, days, earlier.at(-1)?.plan?.days)
      const year = isToldOfLast || last !== null ? null : yearOfNobody(question, days, before, dayIn(now(), q.timeZone))
      const plan = earlier.at(-1)?.plan
      const dropped = isToldOfLast || last !== null || year !== null || !goesOn(question) || plan?.statement == null || !countsTheSame(map!.text, [query, plan.statement]) ? null : timeDropped(question, days, plan.days)
      if (last === null && year === null && dropped === null) return null
      isToldOfLast = true
      if (dropped !== null) return `The question goes on from the one before it, which was about ${dropped}, and names no time of its own, and query counts the same of all times. Write ${dropped}. When the question does mean all times, count again as it is.`
      return year === null
        ? `The question goes on from the one before it, which was about ${last}, and names no time of its own, and query counts another one. Write ${last}. When the question does mean other days, count again as it is.`
        : `The question says "${year.said}" and no year, and query counts the one of ${year.was}. The last one that there was is ${year.meant}. Write this one. When the question does mean another year, count again as it is.`
    }
    /** The question as the card says it, also when it goes on from an earlier one. */
    function wholeOf(args: Record<string, unknown>, time: Known): string {
      // a model that leaves it out says with that, that this one is whole by itself
      if (earlier.length === 0 || (!saidIn(args)('whole_question') && !goesOn(question))) return question.replace(/\s+/g, ' ').slice(0, 300)
      const whole = shown(args.whole_question, 300, 'said', time, chain)
      return whole !== null ? withoutAnswered(whole, question, earlier.map((one) => one.plan?.look.question ?? one.question)).slice(0, 300) : `${earlier.at(-1)!.plan?.look.question ?? earlier.at(-1)!.question} ${question}`.slice(0, 300)
    }

    async function countOf(args: Record<string, unknown>, isLast: boolean): Promise<{ ending: Ending } | { tell: string }> {
      const said = saidIn(args)
      const source = desk.sourceNamed(said('source') ?? '')
      if (!source) return { tell: `There is no such source. There are: ${sources.map(({ row: of }) => `"${of.name}"`).join(', ')}.` }
      const [sql, check] = [said('sql'), said('check_sql')]
      if (sql === null || sql.length > DATA_LIMITS.statementChars || (check?.length ?? 0) > DATA_LIMITS.statementChars) return { tell: 'Give one statement in sql.' }
      if (check === null && said('no_check') === null) return { tell: 'Count it in a second way too, in check_sql. When there is none, say in no_check why.' }
      const brought = broughtAlong(sql) ?? broughtAlong(check ?? '')
      if (brought !== null) return { tell: brought }
      const [statement, checkStatement] = [await desk.putBackOf(sql), check === null ? null : await desk.putBackOf(check)]
      const time = new Known().add(chain, daysIn(statement))
      for (const one of sources) time.add(...one.tables.map((table) => `${table.schema}.${table.name}`))
      // the question goes on from an earlier one, and names what is stopped only together with it
      const stopped = stoppedIn(sources, wholeOf(args, time))
      if (stopped) return { ending: endingOf(stopped) }
      const hints: string[] = []
      if (map?.sources.includes(source.row.id) && !isToldOfMap && !isLast) {
        isToldOfMap = true
        hints.push('The company has a map of this source, and sql goes past it: what people approved there does not hold for sql, and a table that the map does not name can be an old copy, or a list that somebody made for one day. Count it with count_with_map, by the names that you were told, over several sources when it needs them. Only when the map has nothing for what is asked, count again as it is.')
      }
      // "by month this year", on a day on which this year has nothing yet, came as every month that there ever was
      const [meant, thisOne] = [timeIn(wholeOf(args, time)), thisOneIn(wholeOf(args, time), dayIn(now(), q.timeZone))]
      const ofThisOne = thisOne === null ? '' : ` ${itIs(thisOne)} When there is nothing in it yet, 0 is the answer: count it as one number, with coalesce(…, 0).`
      if (meant !== null && !isToldOfTime && !choosesDays(statement)) {
        isToldOfTime = true
        const over = yearOverIn(wholeOf(args, time), dayIn(now(), q.timeZone))
        hints.push(`The question names a time ("${meant}"), and nothing in sql chooses these days: it would count everything that there ever was. Put the days into WHERE, in check_sql too. ${over === null ? 'When what is counted has no day, or the number says how things are today, count again as it is.' : `When what is counted has no day, or the number says how things are today, then nobody kept how it was in ${over}: end with cannot_answer, and say that this is missing. Only when ${over} is a part of a name and no time, count again as it is.`}${ofThisOne}`)
      }
      if (hints.length > 0) return { tell: hints.join('\n') }
      // told each time: the numbers of the year before under "this year" are worse than none
      if (thisOne !== null && missesThisOne(thisOne.is, statement)) {
        isUnsure = true
        return { tell: `sql counts other days than the question names.${ofThisOne}` }
      }
      const column = (key: string): string | null => said(key)?.slice(0, 1_000) ?? null
      const look: DataAnswerLook = {
        question: wholeOf(args, time), unit: shown(args.unit, 40, 'none', known, chain), period: shown(args.period, 120, 'time', time, chain), dataUntil: null, why: null, valueColumn: column('value_column'), labelColumn: column('label_column'), seriesColumn: null,
        row: rowOf(args), checkColumn: column('check_column'), checkedHow: check === null ? null : shown(args.checked_how, 300, 'said', known, chain), because: check === null ? (shown(args.no_check, 300, 'said', known, chain) ?? '') : null,
      }
      const named = new Set((Array.isArray(args.notes) ? args.notes : []).flatMap((one) => (typeof one === 'string' ? [shortId(one)] : [])))
      const plan: asked.Plan = { statement, checkStatement, look, noteIds: source.notes.filter((note) => named.has(shortId(note.id))).map((note) => note.id).slice(0, 20) }
      q.emit({ step: { do: 'count', source: source.row.name } })
      const counted = await countPlan(source, plan, { isAgain: false, hasMap: map !== null })
      if ('no' in counted) {
        const { no, reason, hasChanged, isBefore } = counted
        // ACR-5: what this person may see of a table is not for the model to get around, and the sentence says it better
        if (no.why === 'away' || no.why === 'stopped' || hasChanged || isBefore || reason === 'day' || reason?.startsWith('rows_')) return { ending: { result: 'no', no: no.why === 'away' && sources.length > 1 ? { ...no, source: source.row.name } : no, connection: placeOf(source) } }
        isUnsure ||= reason === null
        const [told] = (await (rules ? rules.clean([no.message], signal) : [no.message])) ?? []
        // nothing yet in January is an answer, and no reason to count the year before
        return { tell: `${told?.replace(SAY_WHERE_FROM, OTHER_ROWS) ?? 'It could not be counted.'}${no.why === 'no_rows' || no.why === 'no_value' ? ofThisOne : ''}${no.why === 'no_rows' && ofThisOne === '' ? noneFits(statement, 'count the lines: SELECT count(*) FROM (the same statement)') : ''}` }
      }
      const { card } = counted
      const made = problemOf(card, statement)
      if (made !== null) { isUnsure = true; return { tell: made } }
      const unseen = !isToldOfZero && card.kind === 'number' && Number(card.value) === 0 ? unseenIn(statement, seen) : []
      if (unseen.length > 0) {
        isToldOfZero = true
        return { tell: `It counts to 0. That can be right. It also comes out when the source writes ${unseen.map((word) => `"${word}"`).join(', ')} in another way. Look at the different values of that column, then call count again, with the same statements when 0 is right.` }
      }
      const leftIn = isToldOfLeftIn || isLast ? [] : unseenLeftOut(statement, seen)
      if (leftIn.length > 0) {
        isToldOfLeftIn = true
        return { tell: `The statement leaves out ${leftIn.map((word) => `"${word}"`).join(', ')}, and nobody has seen this in the source. When it is written in another way there, it is still in the number. Look at the different values of that column, then call count again, with the same statements when they are right.` }
      }
      // from now on it is asked for by the names of its columns
      await inOrg('plan_look', (tx) => asked.putPlan(tx, id, by, { connectionId: source.row.id, plan: { ...plan, look: card.look ?? look }, notes: notesMark(source.notes) }))
      return { ending: { result: 'card', card, connection: placeOf(source) } }
    }

    async function countWithMap(args: Record<string, unknown>, isLast: boolean): Promise<{ ending: Ending } | { tell: string }> {
      const said = saidIn(args)
      isToldToTry = true
      const [asks, second, noSecond] = [said('query'), said('check_query'), said('no_check')]
      // who says that there is no second way, and sends the same once more in its place, has none
      const check = second !== null && asks !== null && noSecond !== null && inOneLine(second) === inOneLine(asks) ? null : second
      if (asks === null || asks.length > DATA_LIMITS.statementChars || (check?.length ?? 0) > DATA_LIMITS.statementChars) return { tell: 'Give one SELECT in query.' }
      const brought = broughtAlong(asks) ?? broughtAlong(check ?? '')
      if (brought !== null) return { tell: brought }
      const [query, checkQuery] = [await desk.putBackOf(asks), check === null ? null : await desk.putBackOf(check)]
      const time = new Known().add(chain, daysIn(query))
      const column = (key: string): string | null => said(key)?.slice(0, 1_000) ?? null
      const look: DataAnswerLook = {
        question: wholeOf(args, time), unit: shown(args.unit, 40, 'none', known, chain), period: null, dataUntil: null, why: null, valueColumn: column('value_column'), labelColumn: column('label_column'), seriesColumn: column('series_column'),
        row: rowOf(args), checkColumn: column('check_column'), checkedHow: check === null ? null : shown(args.checked_how, 300, 'said', known, chain), because: check === null ? (shown(noSecond, 300, 'said', known, chain) ?? '') : null,
      }
      // "overdue on 31 December", asked on that day: the number that says how things are today is the answer, and it has no time
      const isNow = saidAsToday(look.question, dayIn(now(), q.timeZone))
      const ofNow = isNow === null ? undefined : wordsIn(query).find((word) => isOfToday(map!.text, word))
      const askedTime = ofNow === undefined ? timeIn(look.question) : null
      const meant = askedTime !== null && isByAge(askedTime, query) ? null : askedTime
      const hasTime = isOfSomeTime(query)
      if (ofNow !== undefined && hasTime && !isToldOfNow) {
        isToldOfNow = isToldOfZero = true
        return { tell: `"${isNow}" is today, and ${ofNow} says how things are today already. With a time beside it, only what has its day in this time is left of it. Leave the time out of query, and of check_query too. When it was asked only for what has its day on this one, count again as it is.` }
      }
      if (hasTime && isToldOfTime) hadTime = true
      if (meant !== null && !hasTime && (!isToldOfTime || hadTime)) {
        isToldOfTime = true
        hadTime = false
        const another = isToldOfAnother ? null : asksForAnotherDay(meant, wordsIn(query).map((name) => ({ name, line: rawLineOf(map!.text, name) })))
        if (another !== null) { isToldOfAnother = true; return { tell: another } }
        const over = yearOverIn(look.question, dayIn(now(), q.timeZone))
        const wrong = await alsoWrong(env, askingMap, query)
        const [wrongToo] = wrong === null ? [] : ((await (rules ? rules.clean([wrong], signal) : [wrong])) ?? [])
        return { tell: `The question names a time ("${meant}"), and nothing in query chooses these days: it would count everything that there ever was. Put the time into WHERE, such as during('2026'), during('2026-Q4') or during('last month'). ${over === null ? 'When what is counted has no day, or the number says how things are today, count again as it is.' : `When what is counted has no day, or the number says how things are today, then nobody kept how it was in ${over}: end with cannot_answer, and say that this is missing. Only when ${over} is a part of a name and no time, count again as it is.`}${wrongToo === undefined ? '' : ` And this has to be put right in query as well: ${wrongToo}`}` }
      }
      const thisOne = thisOneIn(look.question, dayIn(now(), q.timeZone))
      if (thisOne !== null && missesThisOne(thisOne.is, query)) {
        isUnsure = true
        return { tell: `query counts other days than the question names. ${itIs(thisOne)} Write during('this ${thisOne.is.length === 4 ? 'year' : 'month'}').` }
      }
      const named = new Set((Array.isArray(args.notes) ? args.notes : []).flatMap((one) => (typeof one === 'string' ? [shortId(one)] : [])))
      const noteIds = [...new Set([...map!.notes.items, ...sources.flatMap(({ notes }) => notes)].map(({ id: note }) => note))].filter((note) => named.has(shortId(note))).slice(0, 20)
      // a small model credits whatever it has read last, and a right number was refused because of it
      const ended = isLast || isToldOfStopped ? undefined : [...map!.notes.items, ...sources.flatMap(({ notes }) => notes)].find((note) => note.stopped !== undefined && noteIds.includes(note.id))
      if (ended) {
        isToldOfStopped = true
        return { tell: `notes names ${ended.term === null ? 'one' : `"${ended.term}"`} that does not count any more: ${ended.stopped!.slice(0, 300)} When query takes nothing from it, send the same again and leave it out of notes. When it does, no number can rest on it: call cannot_answer with stopped "${shortId(ended.id)}".` }
      }
      const plan: asked.Plan = { statement: query, checkStatement: checkQuery, look, noteIds, isMap: true, ...(args.row === 'how_many' && { isCount: true as const }) }
      q.emit({ step: { do: 'count', source: null } })
      const alike = goesOn(question) ? earlier.flatMap((one) => (one.plan?.statement != null && countsTheSame(map!.text, [query, one.plan.statement]) ? [one.plan.look.question] : [])) : []
      const counted = await countMapPlan(plan, { isAgain: false, mark, names: map!.names, leavesOutCheck: wrongChecks > 0 || isLast, seen: seenThere, before: saidBefore, goesOnFrom: alike.join(' ') })
      const otherYear = (days: string): string => `The question names a year, and query counts other days${days === '' ? '' : ` (${days})`}. Write the days that the question names. When other days are meant after all, count again as it is.`
      if ('no' in counted) {
        const { no, isForModel, isTooMuch, fewer } = counted
        // that there was nothing yet in another year than the one that was asked about answers nothing
        if (!isLast && !isToldOfTime && counted.days !== undefined && isOfOtherYear(look.question, `${daysIn(query)} ${counted.days}`)) {
          isToldOfTime = true
          return { tell: otherYear(counted.days) }
        }
        const other = isLast ? null : otherTime(counted.days, query)
        if (other !== null) return { tell: other }
        const one = counted.isWithoutPartner && !isLast && !isToldOfJoin ? belongsToOne(map!.names, `${query} ${checkQuery ?? ''}`) : null
        if (one !== null) {
          isToldOfJoin = true
          return { tell: `${no.message} That is about ${one.one} by itself, because it stands inside of EXISTS. Each row of ${one.counted} belongs to one ${one.one}. So leave EXISTS out, JOIN ${one.one} ON the link, and put its conditions into WHERE of the query itself: that counts the same, and only rows of ${one.counted} without ${one.one} are missing. Count again so, and when there is no number then either, say this.` }
        }
        if (isTooMuch && (isToldOfMuch || isLast) && answeredBy !== null && answered !== query) return countWithMap(answeredBy, true)
        // the nearer way is said twice: a small model forgets in its second query what else it has to hold on to
        if (!isForModel || (isTooMuch && isToldOfMuch && (fewer === undefined || isToldOfNearer))) return { ending: { result: 'no', no, broken: counted.broken } }
        isToldOfNearer ||= isToldOfMuch && isTooMuch === true
        isToldOfMuch ||= isTooMuch === true
        // two ways that differ leave nobody sure; a question that was not understood says nothing about the number
        isUnsure ||= no.why === 'other' && checkQuery !== null && no.message.startsWith('The two ways')
        const [told] = (await (rules ? rules.clean([no.message], signal) : [no.message])) ?? []
        if (isTooMuch && answered !== null && answered !== query) return { tell: `${told ?? 'It could not be counted.'} The query before this one had an answer. Send it again as it was: ${answered}` }
        if (fewer !== undefined) return { tell: `${told ?? 'It could not be counted.'} ${fewer}` }
        if (!counted.isOfCheck) return { tell: `${told === undefined ? 'It could not be counted.' : ofThemAll(look.question, told.replace(SAY_WHERE_FROM, OTHER_ROWS))}${no.why === 'no_rows' ? noneFits(query, 'send the same query again with row: how_many') : ''}` }
        wrongChecks += 1
        return { tell: `query was understood, and nothing has to be changed in it. What is wrong stands in check_query: ${told ?? 'it could not be counted.'} When there is no second way, send query alone, and say in no_check why.` }
      }
      const { card, numbers, besides, isOfLine, days, isTimed, isOfYear, inDays, isMore, isAlways, isChosenBy, isEach, isTwice, isOne, unlike, isInOrder, isUnsorted, isGone, isOther, isEveryLine, isOfToday: ofTodayAt, isEveryTime, isCameThen, isElsewhere, isUnclear, isPast, isMarked, isNothing, isTotal, isOtherWay, isBelow, isOfUnits, isPerMany, isAlike, isAgain, isOffTwice, isByUnit, isInCents, ownNumber, never, leftIn, hasNoCheck, reads, stands } = counted
      // what can be wrong with it is said all at once: a round for each of them leaves none for the answer
      const hints: string[] = []
      if (!isLast) {
        const without = toldOfLeftOut !== null ? null : leftOut(map!.text, look.question, query)
        const byName = numbers.length > 0 || ownNumber !== null || isToldOfOwn || without !== null ? null : numberInMap(map!.text, map!.names, look.question, look.unit, query)
        const then = isToldOfAnother || isToldOfItsEnd || ofTodayAt !== null || isCameThen !== null ? null : notCountedThen(map!.text, map!.names, look.question, query, dayIn(now(), q.timeZone))
        const named = byName !== null && (then !== null || isForAnotherDay(query, byName.line) || byName.name === toldOfLeftOut) ? null : byName
        const many = isToldOfOwn ? null : stands.own
        if (numbers.length === 0 && ownNumber !== null && !isToldOfOwn) {
          isToldOfOwn = true
          hints.push(`${ownNumber} Take it in query in place of your own, and it needs no second way. When it is not what was asked for, count again as it is.`)
        } else if (many !== null) {
          isToldOfOwn = true
          hints.push(`query counts the rows of ${many.counted} by hand, and the company has a number that says how many ${many.title} there are, and who is one: ${many.name}. ${many.description === null ? '' : `${many.description.slice(0, 300)} `}It is ${many.written.formula}${many.written.where === null ? '' : ` of the rows with ${many.written.where.slice(0, 300)}`}. Take ${many.name} in query in place of your own, with the conditions of the question, and it needs no second way. Only when the question itself wants other rows, such as all that were ever typed in, count again as it is.`)
        } else if (named !== null) {
          isToldOfOwn = true
          hints.push(`The question says "${named.title}", and the company has a number of this name: ${withoutToday(named.line).slice(0, 400)} Take ${named.name} in query in place of your own, and it needs no second way. When something else was asked for, count again as it is.`)
        } else if (numbers.length === 0 && check === null && noSecond === null && !isToldOfWay) {
          isToldOfWay = true
          hints.push('No number of the company stands in query: you count by yourself. Count it in a second way too, in check_query. When there is none, or only the same in other words, send the same query again and say in no_check why, such as "no other table has it".')
        }
        const exchanged = isToldOfOwn ? null : otherNumber(map!.text, map!.names, look.question, query, numbers)
        if (exchanged !== null) {
          isToldOfOwn = true
          hints.push(`The question asks for "${exchanged.title}", and query has ${numbers.join(' and ')} in its place: that is another number, and it would be read as ${exchanged.title}. Count ${exchanged.name}. When it cannot be counted in this way, end with cannot_answer, missing. When something else was asked for, count again as it is.`)
        }
        const columns = isToldOfBoth || besides.length === 0 || card.kind !== 'number' ? [] : oneForEach(query)
        if (columns.length > 0) {
          isToldOfBoth = true
          hints.push(`query has a column for each of ${columns.join(', ')}, and the card would show one of them alone. When the question wants each of them, send the same query with row all and without value_column. When it wants this one alone, count again as it is.`)
        }
        const more = isToldOfBoth || card.kind !== 'number' || card.points ? null : secondAsked(look.question)
        if (more !== null) {
          isToldOfBoth = true
          hints.push(`The question asks for a second number too ("${more}"), and the card would show one alone. Give each of them a column of its own in query, and send it with row all and without value_column. When it asks for this one alone, count again as it is.`)
        }
        if (!isToldOfBoth && besides.length > 0 && asksWhichIsMore(question)) {
          isToldOfBoth = true
          hints.push(`The question holds one number against another, and the card would show one alone, without ${besides.slice(0, 3).join(' and ')}. Let one number answer it: the number of the company that is made of both when the map has one, else what is left between them, such as turnover - target. When the same was counted at two times, give both with row all and without value_column.`)
        }
        if (!isToldOfTime) {
          const ofDays = asksForSingleDays(query) ? numbers.flatMap((number) => { const many = daysMeant(map!.text, number); return many === null ? [] : [{ number, many }] })[0] : undefined
          // "more than three months ago": the other one of the two is of now, and has no time
          const ofTime = !isTimed && meant !== null && !((besides.length > 0 || card.points) && asksMoreThanAt(question)) ? `The question names a time ("${meant}"), and the number that the card would show counts everything that there ever was: only another one in query is of these days. Choose its days too, with FILTER over a day of its table, such as FILTER (WHERE during(opened_on, 'last month')). When it has no day, or its time was not asked for, count again as it is.`
            : !isOfYear && isOfOtherYear(look.question, `${daysIn(query)} ${days}`) ? otherYear(days)
            : isAlways !== null ? `${isAlways} ${isAlways.includes('only among') ? 'A time inside of EXISTS says only which rows are looked for.' : isAlways.endsWith('has a time.') || isAlways.endsWith('all days together.') ? 'A time behind a number in SELECT holds for that one alone.' : 'A time behind a number in ORDER BY or HAVING holds for that one alone.'} Put it into WHERE of the query itself too, such as during('2026'), and the number counts in that time. When all days are meant after all, count again as it is.`
            : ofDays !== undefined ? `${ofDays.number} counts over ${ofDays.many} days, as its sentence says, and query asks for a single day: only what happened on that day is counted. Write the ${ofDays.many} days that end with the day that is meant, such as during('last ${ofDays.many} days') or during('2026-10-03 to 2026-12-31'). When one day is meant after all, count again as it is.` : null
          if (ofTime !== null) { isToldOfTime = true; hints.push(ofTime) }
        }
        const ofYear = isToldOfYear ? null : byCalendar(look.question, { query, days, isOfYear }, map!.years ?? [], dayIn(now(), q.timeZone))
        if (ofYear !== null) {
          isToldOfYear = true
          hints.push(ofYear)
        }
        const ofWorkingDays = isToldOfWorkingDays ? null : byEachDay(look.question, inDays, map!.workingDays ?? [])
        if (ofWorkingDays !== null) {
          isToldOfWorkingDays = true
          hints.push(ofWorkingDays)
        }
        const last = otherTime(days, query)
        if (last !== null) hints.push(last)
        const before = earlier.at(-1)
        if (last === null && !isToldOfLast && goesOn(question) && before?.plan?.statement != null && oneLine(before.plan.statement) === oneLine(query) && oneLine(before.question) !== oneLine(question)) {
          isToldOfLast = true
          hints.push('query is the one of the question before, word for word, and its answer stands there already. What does this question ask for that is different: another time, another part, another number? Write that into it. When it asks for the same once more, count again as it is.')
        }
        // who puts one of them right and forgets the other hears of that one again. What is looked for in a wrong place is put right first, and its conditions afterwards
        if (isMore !== null && !(stands.theirs !== null && !isToldOfThrough && isMore.startsWith(LOOKED_IN_MORE)) && (toldOfMore === null || isMore.length < toldOfMore.length)) {
          toldOfMore = isMore
          const was = speaksOfThat(question) && before?.plan?.statement != null ? numbersIn(map!.text, before.plan.statement)[0] : undefined
          if (was !== undefined) hints.push(`The question speaks of what the one before it counted, and that was ${was.name}: ${was.line.slice(2, 500)} So its conditions hold here too, all of them. The surest way: one row for each that is to be counted, with ${was.name} beside it and HAVING ${was.name} <> 0, and row: how_many.`)
          hints.push(isMore.startsWith(LOOKED_IN_MORE) ? `${isMore} Write these conditions inside of EXISTS too. When all these rows are meant, count again as it is.` : `${isMore} Take the number of the company that fits, or write these conditions too, also inside of EXISTS. When all these rows are meant, count again as it is.`)
        }
        if (without !== null) {
          toldOfLeftOut = without.name
          hints.push(`The question says "${without.title}", and query counts others too. The company has a number of this name, ${without.name}. Take it when nothing else is asked for. Else whoever it counts is a condition in WHERE: ${without.condition}. When everybody is meant, count again as it is.`)
        }
        const always = isToldOfInside ? null : looksInAllDays(map!.names, look.question, query)
        if (always !== null) {
          isToldOfInside = true
          hints.push(`The question names more than one time, and ${always} is looked at inside of EXISTS without any: it takes the rows of all years. Put the time that the question names for ${always} there too, such as during('2026'). When all of them are meant, count again as it is.`)
        }
        const chosen = isToldOfChosen ? null : notChosen(map!.names, look.question, query)
        if (chosen !== null) {
          isToldOfChosen = true
          hints.push(`The question chooses ${chosen.words}, and query never looks at them: it takes what has such a row itself, and leaves out everything else of the same ${chosen.words}. Write FROM ${chosen.name}, and let EXISTS look for what belongs to ${chosen.name}. When something else is meant after all, count again as it is.`)
        }
        const missing = isToldOfMissing || isToldOfChosen ? null : notLookedAt(map!.names, look.question, query, reads)
        if (missing !== null) {
          isToldOfMissing = true
          hints.push(`The question says "${missing.words}", and query never looks at ${missing.name}. When only those with or without one count, say so in WHERE too: EXISTS (SELECT 1 FROM ${missing.name} WHERE …) or NOT EXISTS, each with the days that the question names for it. When the number is right without it, count again as it is.`)
        }
        const begins = missing !== null || isToldOfMissing ? null : beginsElsewhere(map!.names, look.question, card.unit ?? look.unit, reads)
        if (begins !== null) {
          isToldOfMissing = true
          const own = numbers.flatMap((number) => { const line = lineOf(map!.text, number); return line === undefined ? [] : [line.slice(2, 302)] })[0]
          hints.push(`The question counts from the "${begins.words}" on, and query never looks at ${begins.name}: what it counts begins with something else.${own === undefined ? '' : ` Hold this against the question: ${own}`} JOIN ${begins.name}, and work it out yourself: avg(days_between(its day, the last day)) for how many days it took. Only when a table of query has the day of the ${begins.words} itself, count again as it is.`)
        }
        const through = isToldOfThrough ? null : onlyThrough(map!.names, look.question, query, reads)
        if (through !== null) {
          isToldOfThrough = true
          hints.push(through.by === null ? `No link of the map says which ${through.looked} belongs to which ${through.counted}. Both belong to ${through.through}, so query takes every ${through.counted} of each ${through.through} that has any ${through.looked}. When the question means those that came out of one, or belong to one, nothing in the sources holds that, and a number near it would be wrong: end with cannot_answer, missing. When it means all of theirs, count again as it is.`
            : `query takes every ${through.counted} of each ${through.through} that has any ${through.looked}. Both lead to ${through.by}: hold them together by it, inside of EXISTS too. When all of theirs are meant, count again as it is.`)
        }
        if (!isToldOfThrough && stands.theirs !== null) {
          isToldOfThrough = true
          const { counted, of, looked, by, over, inside, from } = stands.theirs
          const isItself = looked === counted
          const way = isItself ? `Hold the one inside against the one that is counted by the key of ${counted}, not by ${of}, and it is the same row` : by === null || (by === counted && over.length === 0) ? `The map has a link between ${counted} and ${looked} itself: begin with ${looked} in EXISTS, and hold it against ${counted} in its WHERE, not against ${of}` : by === counted ? `Each ${counted} leads to its own ${looked} by way of ${over.join(' and ')}: begin with ${over[0]} in EXISTS, and hold it against ${counted} in its WHERE, not against ${of}` : `Each ${by} leads to its own ${looked}${over.length > 0 ? ` by way of ${over.join(' and ')}` : ''}, and belongs to one ${counted}: begin with ${by} in EXISTS, and hold it against ${counted} in its WHERE, not against ${of}`
          hints.push(`query takes every ${counted} of each ${of} that has ${isItself ? 'one such' : `any ${looked}`} in EXISTS, also those that have nothing to do with it. ${way}.${inside === null ? '' : ` ${from === null ? 'Write' : `query does not name ${counted} yet: begin it with ${from}, and write`} ${inside}, with the other tables and the conditions that stand inside of EXISTS now.`} Keep all the rest of query as it is, such as the number of the company. When everything of each ${of} is meant, count again as it is.`)
        }
        const linesOfNumbers = numbers.flatMap((number) => lineOf(map!.text, number) ?? [])
        const said = isToldOfSaid ? null : notWritten(look.question, query, [...linesOfNumbers, ...stands.turned], dayIn(now(), q.timeZone), days)
        // "three months ago" was said already of a number that has no time, and one that says how things are today is to lose its time, not to get another year
        if (said !== null && !(isToldOfAnother && (said.is === 'span' || said.is === 'month')) && !(said.is === 'year' && numbers.some((number) => isOfToday(map!.text, number)))) {
          isToldOfSaid = true
          hints.push(`The question says "${said.said}", and query never uses it: it counts everything, also what is outside of "${said.said}". Write it into WHERE too${said.is === 'country' ? writtenAsCountry(said) : WRITTEN_AS[said.is]}. When query has it in other words, count again as it is.`)
        }
        if (!isToldOfSaid && stands.part !== null) {
          isToldOfSaid = true
          hints.push(`The question says "${stands.part.said}", and query takes every row: nothing in it chooses a part. ${stands.part.at === undefined ? 'Look which column of the map says it, such as a kind, a class or a name, also in a table that a link leads to, and with look_with_map how it is written there. Then choose it in WHERE, and what somebody has or did with EXISTS' : `${stands.part.at}. Follow the links of the map from what is counted to there, and choose it in WHERE, such as with EXISTS`}, and say so in title. When query takes only these already, or the words name no part of the rows, count again as it is.`)
        }
        const rest = isToldOfRest ? null : restAsked(look.question, query, linesOfNumbers)
        if (rest !== null) {
          isToldOfRest = true
          hints.push(`The question says "${rest.said}", and ${rest.name} is the share of those that are not. For the others write 100 - ${rest.name}, and call it so in the title. When the question means ${rest.name} after all, count again as it is.`)
        }
        if (!isToldOfWho && card.kind === 'number' && !card.points && asksWho(look.question)) {
          isToldOfWho = true
          hints.push('The question asks which one it is, and the answer has only the number of it. Put the column that names it into SELECT too, order by the number, take the first row, and name label_column. When its name may not be shown, take its number or its key. When the question asks for the number alone, count again as it is.')
        }
        const foreign = isToldOfForeign ? null : countryOfNobody(query, chain, earlier.flatMap(({ plan }) => plan?.statement ?? []))
        if (foreign !== null) {
          isToldOfForeign = true
          hints.push(`query takes only ${foreign.name}, and neither the question nor one before it names this country. Take the one that is meant, or none. When the question says it in other words, such as its language or a part of the world, count again as it is.`)
        }
        if (isChosenBy !== null && !isToldOfChosenBy && !numbers.some((number) => callsNumber(map!.text, number, look.question))) {
          isToldOfChosenBy = true
          hints.push(`${isChosenBy} The question does not call it so. When it means just these rows, count again as it is.`)
        }
        const others = isToldOfOthers ? null : countsOthers(map!.names, look.unit, card.unit) ?? countsRows(map!.names, look.unit, query)
        if (others !== null) {
          isToldOfOthers = true
          hints.push(`unit says "${others.said}", and query counts ${others.counted}: one of ${others.wanted} can have several of them. When ${others.said} are asked for, count these: SELECT count(*) FROM ${others.wanted} WHERE EXISTS (…). When ${others.counted} are, count again as it is, with that unit.`)
        }
        if (others === null && isOther !== null && !isToldOfOthers) {
          isToldOfOthers = true
          hints.push(`The question asks how many ${isOther.said} there are, and query counts ${isOther.counted}: one of these can have several of ${isOther.wanted}, or none. Count ${isOther.wanted}, with a number of the company that counts them and the conditions of the question in WHERE. When ${isOther.counted} are meant after all, count again as it is.`)
        }
        const money = isToldOfMoney ? null : moneyNotCounted(look.question, card.unit)
        if (money !== null) {
          isToldOfMoney = true
          hints.push(`The question says "${money}", and the number counts ${card.unit}: that is no money, and a number near it would be wrong. Look whether the map has an amount for it, such as a price for each piece, and count that, with a currency as unit. When nothing in the map says what it is worth, end with cannot_answer, missing. When ${card.unit} are meant after all, count again as it is.`)
        }
        const explained = isToldOfWord ? null : explainedInMap(map!, look.question, query, numbers)
        if (explained !== null) {
          isToldOfWord = true
          hints.push(`The question says "${explained.term}", and the company has written down what it means: ${explained.note.slice(0, 400)} Does query count that, and nothing else in its place? When it does, count again as it is.`)
        }
        if (!isToldOfLeftIn && leftIn.length > 0) {
          isToldOfLeftIn = true
          hints.push(`${leftIn.join(' ')} When the question wants it left out, it is written in another way there, and is still in the number. Look at the different values of that column with look_with_map, and count again with what you find. When nothing of the kind stands there, count again as it is.`)
        }
        if (!isToldOfUnlike && unlike !== null) {
          isToldOfUnlike = true
          hints.push(`"${unlike.all.as}" counts every row that is left by WHERE, and "${unlike.some.as}" only those with ${unlike.some.only.slice(0, 200)}. When both are about the same ones, such as credit notes and their amount, put this condition into WHERE, or into FILTER of both. When each is about its own, count again as it is.`)
        }
        if (!isToldOfOne && isOne !== null) {
          isToldOfOne = true
          hints.push(`${isOne} When only these were asked for, count again as it is.`)
        }
        if (!isToldOfOrder && isInOrder !== null) {
          isToldOfOrder = true
          hints.push(`${isInOrder} The largest are wanted of one alone: choose it in WHERE and say which one in because. For several, put the column that names it first in ORDER BY, and show it. When a number of the company changes all of them into one, take that. When the question wants the lines as they are, count again as it is.`)
        }
        if (!isToldOfFirst && isUnsorted !== null) {
          isToldOfFirst = true
          hints.push(`${isUnsorted} When the question wants the largest or the smallest, put them in order by the number: ORDER BY … DESC, or without DESC. When it wants all of them, row is "all". When it wants this one, count again as it is.`)
        }
        if (!isToldOfGone && isGone !== null) {
          isToldOfGone = true
          hints.push(`${isGone} When everybody of that time was asked for, count them without this number: count(DISTINCT …) by their key, with the time in WHERE, and with the other conditions of the number. When only those who are still there were asked for, count again as it is.`)
        }
        const twice = ofTodayAt === null || isToldOfItsEnd ? null : takesItTwice(query, numbers.map((name) => ({ name, line: rawLineOf(map!.text, name) })))
        if (twice !== null) {
          isToldOfItsEnd = isToldOfAnother = true
          hints.push(twice)
        } else if (!isToldOfAnother && ofTodayAt !== null) {
          isToldOfAnother = true
          hints.push(goesByToday(ofTodayAt, query, numbers.map((number) => rawLineOf(map!.text, number))))
        } else if (then !== null) {
          isToldOfAnother = true
          hints.push(then)
        }
        const allForNow = isToldOfAllForNow || !asksMoreThanAt(question) ? null : countsAllForNow(query, numbers.map((number) => rawLineOf(map!.text, number)), dayIn(now(), q.timeZone))
        if (allForNow !== null) {
          isToldOfAllForNow = true
          hints.push(allForNow)
        }
        const early = isToldOfEarly ? null : endsTooEarly(map!.text, query)
        if (early !== null) {
          isToldOfEarly = true
          hints.push(early)
        }
        if (!isToldOfCame && isCameThen !== null) {
          isToldOfCame = true
          hints.push(wasThereBefore(isCameThen))
        }
        if (!isToldOfEveryLine && isEveryLine !== null) {
          isToldOfEveryLine = true
          hints.push(`${isEveryLine} When only these rows are meant ("only gas", "of product A"), leave EXISTS out, and put its condition into WHERE of the query itself, with the name of their table: then only they are counted, and their table is brought along. When everything is meant that belongs to what has such a row ("the turnover of customers who …", "orders with a lamp in them"), count again as it is.`)
        }
        if (!isToldOfTimes && isEveryTime !== null) {
          isToldOfTimes = true
          hints.push(`${isEveryTime} When the question is about now, or names a day, choose the rows of that day, also in check_query. When every time is meant, count again as it is.`)
        }
        if (!isToldOfNames && !isToldOfMuch && isElsewhere !== null) {
          isToldOfNames = true
          answered = query
          answeredBy = args
          hints.push(`${isElsewhere} When these fit the question better, such as its language or a name in it, group by that column in place of this one. When not, or when this cannot be counted by it, count again as it is.`)
        }
        // people have approved a number of the company as it is: nobody takes rows out of it because a code is not explained. The card says that it is not
        const isAsApproved = numbers.length > 0 && !addsUp(query, numbers)
        if (!isToldOfCodes && isUnclear.length > 0 && !isAsApproved) {
          isToldOfCodes = true
          isOfAll = [stands.codes, stands.guessed, stands.open, stands.named].every((all) => all.length === 0)
          hints.push(`${isUnclear.join(' ')} Such a column can say that a row was deleted, was cancelled, is a credit note or is long gone, and then the number is wrong. Look with look_with_map which values stand there and how often. Leave out what certainly does not belong to the question, and say in the title what you left out. Guess nothing: when it is not certain what a value means, count again as it is.`)
        }
        if (!isToldOfLimit && stands.inCents.length > 0) {
          isToldOfLimit = true
          const [{ title, cents }] = stands.inCents as [CentsLimit]
          hints.push(`"${title}" is in cents, and query holds it against ${cents}: that is ${(cents / 100).toFixed(2)} in the currency itself. For the ${cents} of the question write ${cents * 100}, or divide the amount by 100 there, also in check_query. When the question means cents, count again as it is.`)
        }
        if (!isToldOfCents && isInCents.length > 0) {
          isToldOfCents = true
          hints.push(`${isInCents.join(' ')} People read an amount in the currency itself. Divide it by 100 in query, as in sum(x) / 100 or turnover / 100, also in check_query, and say the currency as its unit when the map or the question names it. When cents are asked for, count again as it is.`)
        }
        const against = isAsApproved ? isPast.filter((note) => !isOnlyCredit(note)) : isPast
        if (!isToldOfPast && against.length > 0) {
          isToldOfPast = true
          hints.push(`${against.join(' ')} What the map says holds, also when the question does not say it. Leave out in WHERE the rows of which it says that they do not count, were cancelled or deleted by mistake, or are not what is asked for, also in check_query, and take off what it says is taken off. Say in the title what you left out. When all of them are meant, count again as it is.`)
        }
        if (!isToldOfTotals && isTotal.length > 0) {
          isToldOfTotals = true
          hints.push(`${isTotal.join(' ')} Such a line adds up what the others say, so a sum, an average, a share and the largest one of them come out wrong. Leave these lines out in WHERE, also in check_query, or take nothing but them. When they are no totals, but say what they say of something of this name, count again as it is.`)
        }
        // as for the codes above: a number that people have approved stays as it is, and the card says it
        if (!isToldOfMarked && isMarked.length > 0 && !isAsApproved) {
          isToldOfMarked = true
          hints.push(`${isMarked.join(' ')} Whoever asks how many there are, for a sum of them or for a list does not mean what was deleted or cancelled, or what is a test, a duplicate or a draft. Leave these rows out in WHERE, also in check_query, and say so in the title. When the question names them, or means all of them, count again as it is.`)
        }
        if (!isToldOfNothing && isNothing.length > 0) {
          isToldOfNothing = true
          hints.push(`${isNothing.join(' ')} People and programs write them into a field that has to be filled in, for "not known", "none" or "no end". When they mean that here, treat them like an empty field: leave these rows out in WHERE, or count them among those without, also in check_query, and say so in the title. When the question means them as they stand, count again as it is.`)
        }
        const namesakes = isToldOfNamesakes ? undefined : card.says?.find((one) => one.includes(SHARE_A_NAME))
        if (namesakes !== undefined) {
          isToldOfNamesakes = true
          hints.push(`${namesakes} So different ones are added up as if they were one. Group by something more that tells them apart, so that each has a line of its own: by their number (GROUP BY c.customer_no, c.name), or by the town or the postal code where nothing may be grouped by the number. Where it is how many there are, count the number and not the name. When the question means everything with this name together, count again as it is.`)
        }
        const waysIn = (one: string): string[] => (one.includes(OTHER_LETTERS) ? [...one.slice(one.indexOf(OTHER_LETTERS)).matchAll(/"([^"]*)" \d+/g)].map(([, way]) => way!) : [])
        // a condition inside a number of the company stays as people have approved it, and the card says what it leaves out
        const ofQuery = isOtherWay.filter((one) => !one.includes(OTHER_LETTERS) || waysIn(one).some((way) => hasWords(query, way)))
        if (!isToldOfWays && ofQuery.length > 0) {
          isToldOfWays = true
          const others = ofQuery.flatMap(waysIn).map((way) => `'${way.replaceAll("'", "''")}'`)
          const hasIn = (part: string): boolean => ofQuery.some((one) => one.includes(part))
          hints.push(`${ofQuery.join(' ')} People write one thing in several ways, and for the source each is another one. ${[
            ...(others.length > 0 ? [`Name them in the condition too, also in check_query: with IN beside what stands there already, ${others.join(', ')}. Blanks count, so copy them. Keep all the rest of query as it is, such as the number of the company.`] : []),
            ...(hasIn(A_LINE) ? ["When the question is about one of them, or which is the first, put its ways together, also in check_query: CASE WHEN town IN ('Berlin', 'BERLIN', 'berlin ') THEN 'Berlin' ELSE 'others' END. When it wants a list of all, count again as it is: the sentence then stands beside the list."] : []),
            ...(hasIn(ONE_MORE) ? [hasIn(WRITTEN_ALIKE) && Number(card.value) <= MOST_TOGETHER
              ? 'To count each thing once, count the lines of a list, in which all its ways are one line, also in check_query: SELECT town FROM customer GROUP BY town, with row: how_many. Keep the conditions of query.'
              : 'Count again as it is: how many there are when they are written alike then stands beside the number.'] : []),
          ].join(' ')} When they are different things, count again as it is.`)
        }
        // also beside a number of the company: that one names no group, and the query does
        const below = isBelow.filter((one) => one.endsWith(`${EACH_ALONE}.`) || [...one.slice(0, one.indexOf(' of "')).matchAll(/"([^"]*)"/g)].some(([, name]) => hasWords(query, name!)))
        if (!isToldOfBelow && below.length > 0) {
          isToldOfBelow = true
          hints.push(`${below.join(' ')} Whoever asks for a group means, as a rule, all that lies in it. ${[
            ...(below.some((one) => one.includes(LIES_BELOW)) ? ["Write inside(g.title, 'Garden') in place of g.title = 'Garden': it takes the group with everything below it."] : []),
            ...(below.some((one) => one.endsWith(`${EACH_ALONE}.`)) ? ['For a line for each main group, write level(g.title, 1) in place of g.title, in SELECT and in GROUP BY, and level(g.title, 2) for the groups right below those.'] : []),
          ].join(' ')} Do so in check_query too. When only the group itself is meant, or a line for each one alone, count again as it is.`)
        }
        if (!isToldOfKinds && (stands.named.length > 0 || stands.open.length > 0)) {
          isToldOfKinds = true
          hints.push(stands.named.length > 0 ? `The question says so: ${stands.named.map(({ tell }) => tell).join(' ')} When only these are meant, choose them in WHERE, also in check_query. When all rows are meant, count again as it is.`
            : `${stands.open.join(' ')} query does not look there. When the question means only some of them, in its own words or language, choose them in WHERE, also in check_query, and say so in the title. When it names none of them, count again as it is.`)
        }
        else if (!isToldOfKinds && !isToldOfCodes && stands.codes.length > 0) {
          isToldOfKinds = true
          hints.push(`${stands.codes.join(' ')} query does not look there, and nobody has explained these values. When a word of the question can mean some of these rows only, such as "companies" among the customers, choose them in WHERE, also in check_query, and say so in the title. Do not guess what a value stands for: when neither the question nor a note nor the map says which one is meant, ask with ask_back, and name the values. When the question means all of them, count again as it is.`)
        }
        if (!isToldOfGuess && stands.guessed.length > 0) {
          isToldOfGuess = true
          hints.push(`${stands.guessed.join(' ')} When the question, a note or the map does not say which value is meant, ask with ask_back, and name the values of that column. When it is certain, count again as it is.`)
        }
        // (0 for a word that the source writes in another way is said below)
        if (!isToldOfWords && stands.words.length > 0 && !(card.kind === 'number' && Number(card.value) === 0)) {
          isToldOfWords = true
          hints.push(`${stands.words.slice(0, 3).map(({ table, column, values, isOut }) => `query ${isOut ? 'leaves out what has' : 'takes only what has'} ${values.map((value) => `'${value}'`).join(' or ')} as ${column} of ${table}, and the question does not say so.`).join(' ')} It takes a number of the company, and that says itself which rows count. Leave this condition out, also in check_query. When the question says just this in its own language or words, count again as it is.`)
        }
        if (!isToldOfLate && stands.late !== null) {
          isToldOfLate = true
          hints.push(`The question asks for all that is not paid, and "${stands.late}" counts only what is late: what is not due yet is not paid either. Take another number of the company, or count by hand what has no day of payment, with the conditions of that number but the one on the days, also in check_query. When only what is late is meant, count again as it is.`)
        }
        if (!isToldOfDay && stands.day !== null) {
          isToldOfDay = true
          hints.push(stands.day)
        }
        if (!isToldOfWorkingDays && stands.isOfEveryDay && !LASTS.test(query)) {
          // it says what to divide by, and who stays with their query after that hears nothing more about it
          isToldOfWorkingDays = isToldOfPerDay = true
          hints.push(withoutWeekends(days, dayIn(now(), q.timeZone), map!.workingDays ?? []))
        } else if (!isToldOfPerDay && stands.perDay !== null && (stands.perDay.by === 'rows' || leavesDaysOut(stands.perDay, query, card.says ?? []))) {
          isToldOfPerDay = true
          hints.push(perDay(stands.perDay, question, days, dayIn(now(), q.timeZone), map!.workingDays ?? []))
        }
        if (!isToldOfInPlace && stands.inPlace !== null) {
          isToldOfInPlace = true
          hints.push(`${stands.inPlace.tell} When the question wants one of them, or a line for each, nobody can give a name: call cannot_answer with why "hidden", and not with something else in its place. When it asks for what query groups by, in its own words or language, count again as it is.`)
        }
        if (!isToldOfLead && stands.led !== null) {
          isToldOfLead = true
          const { table, column, title, of, thing, field, from } = stands.led
          hints.push(`query takes ${column} from ${table}, and that is what one system has typed in. The company has decided that the ${title} of ${from} is the one that counts, and ${thing}.${field} has it. Take ${thing} in place of ${table}, also in JOIN: it has each of them once. Only when the question asks for what stands in "${of}" itself, count again as it is.`)
        }
        const judged = stands.judged !== null && !map!.notes.items.some(({ term, note }) => hasWords(`${term} ${note}`, stands.judged!)) ? stands.judged : null
        const flags = stands.flags.filter(({ isUsual }) => !isUsual)
        if (!isToldOfFlags && (judged !== null || flags.length > 0)) {
          isToldOfFlags = true
          const all = flags.slice(0, 3).map(({ table, column, title, description }) => `${column} of ${table} ("${title}"${description === null ? '' : `: ${description.slice(0, 200)}`})`)
          const only = all.length === 0 ? '' : ` query takes only the rows with yes at ${all.join(' and ')}, and the question does not name it.`
          hints.push(judged !== null
            ? `The question says "${judged}", and nobody has written down what that means here.${only} Each person has another picture of it, so a number would be a guess: end with cannot_answer, meaning. When the question itself says by what, count again as it is.`
            : `${only.trim()} When the question says just this in its own language or words, count again as it is. When its word is another one, nobody has said that it means this: end with cannot_answer, meaning.`)
        }
        if (!isToldOfCurrency && stands.currencies.length > 0) {
          isToldOfCurrency = true
          hints.push(`query adds up amounts of several currencies as if they were one: ${stands.currencies.join(' ')} When a column there says what one unit is worth, change each amount with it inside of sum(), and look first which way it is meant. When there is none, take one currency and say so in the title, or group by the currency. When neither can be done, count again as it is.`)
        }
        if (!isToldOfUnits && isOfUnits.length > 0) {
          isToldOfUnits = true
          hints.push(`${isOfUnits.join(' ')} Kilograms and pieces are no one number. When the question names a unit, or something that has only one, choose it in WHERE, also in check_query, and say the unit in the title. Otherwise GROUP BY the unit with row all, so that there is a row for each. When a column there says how much of another unit one of them is, change each quantity with it inside of sum(). When none of it can be done, count again as it is.`)
        }
        if (!isToldOfOff && isOffTwice.length > 0) {
          isToldOfOff = true
          hints.push(`${isOffTwice.join(' ')} Less a number below zero is more. Add it in place of taking it off, also in check_query. Where credit notes and refunds have their minus, sum(amount) over all rows is right.`)
        }
        if (!isToldOfAlike && isAlike.length > 0) {
          isToldOfAlike = true
          hints.push(`${isAlike.join(' ')} Take off what counts the other way round, such as credit notes, money that went back, or the other side of an account: sum(amount) FILTER (WHERE kind <> 'credit_note') - sum(amount) FILTER (WHERE kind = 'credit_note'), also in check_query. What is in a warehouse is what came in less what went out. When the question is about one side only, choose it in WHERE and say so in the title. When both are really meant to be added up, count again as it is.`)
        }
        if (!isToldOfAgain && isAgain.length > 0) {
          isToldOfAgain = true
          hints.push(`${isAgain.join(' ')} What came and what was planned, an offer with its order and its invoice, and two versions of one budget are no one number. Choose one of them in WHERE, also in check_query, and say it in the title: what came, and for a turnover the invoices, unless the question asks for the plan, the offers or the orders. A question about two of them needs a number for each: sum(amount) FILTER (WHERE …). When nobody has said which version counts, GROUP BY it with row all, so that there is a row for each. When all of them are really meant to be added up, count again as it is.`)
        }
        if (!isToldOfPer && isPerMany.length > 0) {
          isToldOfPer = true
          hints.push(`${isPerMany.join(' ')} Divide each price by it inside of sum(): sum(quantity * price / price_unit), also in check_query. When that column means something else, count again as it is.`)
        }
        if (!isToldOfTwice && isTwice !== null) {
          isToldOfTwice = true
          hints.push(`${isTwice} When these numbers themselves are meant, count again as it is.`)
        }
        const isTurned = isToldOfSpan ? null : turnedAround(look.question, query)
        if (isTurned !== null) {
          isToldOfSpan = true
          hints.push(`What is ${isTurned === 'min' ? 'oldest or longest has the most days, and query takes min() of them, which is the newest or shortest one. Take max(days_between(…)).' : 'newest or shortest has the fewest days, and query takes max() of them, which is the oldest or longest one. Take min(days_between(…)).'} When that one is meant, count again as it is.`)
        }
        if (!isToldOfOneLine && ofOneLine(query, card.says ?? [])) {
          isToldOfOneLine = true
          hints.push("The SELECT behind FROM gives one line alone, so its average or median is that line itself. Group there by what there are many of: date_trunc('month') for an average month, the number of each customer or of each order for the average or the middle one of them. When there is only one, count again as it is.")
        }
        const same = isToldOfSame ? undefined : card.says?.find((one) => one.endsWith(SAME_NUMBER))
        if (same !== undefined) {
          isToldOfSame = true
          hints.push(`${same} Each column of query has the time and the conditions of WHERE, whatever its name says. When the two are meant to be of two times, or of two kinds, take that out of WHERE and give each column its own, behind it: FILTER (WHERE …), with during of its own day or period. A number that looks back by itself takes one day there, also that of a year before.`)
        }
        if (!isToldOfBegun && stands.begun !== null) {
          isToldOfBegun = true
          const { table, ends, begins } = stands.begun
          hints.push(`query takes what ${ends} of ${table.name} says has not ended, and never looks at ${begins.name} (${begins.title}), so what only begins later counts too. What runs on a day has begun by then: add ${begins.name} <= the same day there, also in check_query. When what begins later is meant as well, count again as it is.`)
        }
        if (!isToldOfRound && stands.round !== null) {
          isToldOfRound = true
          const { looked, by, to, on } = stands.round
          hints.push(`query looks for ${looked.name} by way of ${by.name}, so each ${looked.name} without ${by.name}, or with a wrong one, is missing. The map has a link of its own from ${looked.name} to ${to.name}: ${on}. Hold the two together by that inside of EXISTS, without ${by.name}, and keep all the rest of query. When only those with ${by.name} are meant, count again as it is.`)
        }
        if (!isToldOfWeight && ofSameWeight(card.says ?? [])) {
          isToldOfWeight = true
          hints.push("Each line counts the same in the average of query, and each line is a share or an average itself: a month with 10 orders counts as much there as one with 10,000. For the number of everything together, such as the rate of a whole year, take the same number once, without the SELECT behind FROM and its GROUP BY. When the question asks for an average month, or for the average of whatever else the lines are, count again as it is.")
        }
        if (!isToldOfShared && card.says?.includes(SHARED_PLACE)) {
          isToldOfShared = true
          sharedAt = linesOf(query)
          hints.push('Others have the same number as the last line of query, and the LIMIT leaves them out. So that one is not the first alone. Take a larger LIMIT, such as 20, with row all, and name all that share the place, or say how many they are. When a few out of many are enough, count again as it is.')
        } else if (sharedAt !== null) {
          const end = endOfPlace(sharedAt, card.points?.series[0]?.values ?? [])
          if (end !== null) {
            hints.push(`Before, query had LIMIT ${sharedAt}, and now it gives ${card.points!.labels.length} lines. ${end === sharedAt ? `More share the place of line ${sharedAt} than anybody names` : `The place of line ${sharedAt} ends with line ${end}`}. Count again with LIMIT ${end}, and change nothing else. When the question does want more of them, count again as it is.`)
            sharedAt = null
          }
        }
        if (!isToldOfNone && card.says?.includes(WITHOUT_NONE)) {
          isToldOfNone = true
          hints.push('Who or what has none at all has no row where query looks, so it has no line, though it has the least. When the question means them too ("fewer than three orders", "what sells least"), begin with their own table, FROM customer c LEFT JOIN order o ON … with the conditions of the orders behind ON, and count(o.order_no): then they have 0. Or count them by themselves with NOT EXISTS, and name both. When only those with at least one are meant, when there are none without, or when each line is a day or a weekday, which have no table of their own, count again as it is.')
        }
        const average = isToldOfAverage ? null : averageOfOther(map!.text, map!.names, look.question, query, numbers)
        if (average !== null) {
          isToldOfAverage = true
          hints.push(`The question asks what one ${average.each} has on average, and ${average.name} is an average for each ${average.of}. For each ${average.each}: SELECT avg(turnover) FROM (SELECT number_of_the_${average.each}, turnover FROM … WHERE … GROUP BY number_of_the_${average.each}), with the number that the average is made of and the column that says which ${average.each} it is, and not the name, which two can have. When the average for each ${average.of} is meant, count again as it is.`)
        }
        const worked = isToldOfWorked ? null : notWorkedOut(look.question, query, numbers.flatMap((number) => [lineOf(map!.text, number) ?? [], map!.formulas?.get(number) ?? []].flat()))
        // for the average of the months there have to be months
        const isList = (card.points?.labels.length ?? 0) > 1 && worked === null && asksForOne(look.question) && secondAsked(look.question) === null && !isByUnit && timesIn(look.question) < 2
        if (!isToldOfEach && (isEach.length > 0 || isList)) {
          isToldOfEach = true
          hints.push(isEach.length > 0 ? `${isEach.slice(0, 5).join(', ')} beside the number splits it: there is one row for each, and no total. When the question wants one number, leave ${isEach.length === 1 ? 'it' : 'them'} out of SELECT. When it wants a row for each, count again with row all, and name label_column.`
            : 'The question asks for one number, and query gives one for each of several lines. Leave out GROUP BY and what it stands for, and one number of everything comes. When it was asked for each of them after all, count again as it is.')
        }
        const split = isToldOfSplit ? null : splitNotIn(look.question, query, { told: map!.text, isSplit: (card.points?.labels.length ?? 0) > 1 || /\bgroup\s+by\b/i.test(query) })
        // "nach Polen" is where the parcels went, and a working day has hints of its own
        if (split !== null && countriesIn(split).length === 0 && !speaksOfWorkingDays(split)) {
          isToldOfSplit = true
          hints.push(`The question wants a number for each "${split}", and nothing in query is called so. Something near it is not the same. Look whether the map has it, or says that nobody has decided it. When it has none, end with cannot_answer. When query has it under another name, count again as it is.`)
        }
        // "how much of the target did we reach?" is answered with a part of a hundred and with an amount
        if (!isToldOfPercent && (card.unit === '%' || OUT_OF_A_HUNDRED.test(query)) && asksHowMany(question) && !asksForPartOf(question)) {
          isToldOfPercent = true
          hints.push('The question asks how many or how much, and query gives a part of a hundred. Count them themselves, with the same conditions in WHERE. By how many or how much something changed is a difference: turnover FILTER (WHERE during(\'2026\')) - turnover FILTER (WHERE during(\'2025\')). When a share is what was asked for, count again as it is.')
        }
        // "In which month do we sell the most?", and the card showed "1", the number of the month
        if (!isToldOfLine && isOfLine !== null) {
          isToldOfLine = true
          hints.push(`value_column names "${isOfLine}", and that says which line it is: query groups by it. Name ${besides.slice(0, 3).map((one) => `"${one}"`).join(' or ')} there, and "${isOfLine}" in label_column. When "${isOfLine}" alone was asked for, count again as it is.`)
        }
        if (!isToldOfNot && (stands.none !== null || takesThoseThatHave(question, query))) {
          isToldOfNot = true
          hints.push('The question asks for those that have none or did not, and query shows those that have or did. Choose the others from their own table: WHERE NOT EXISTS (SELECT 1 FROM … WHERE …), with the link to that table and the time of the question inside. When no line comes back, there is none, and the same query with row: how_many gives 0. When query says it in other words, such as a state that means it, count again as it is.')
        }
        // "More in December than in November?", and the card showed what both bought together
        if (!isToldOfTwo && card.kind === 'number' && !card.points && besides.length === 0 && ((asksWhichIsMore(question) && timesIn(question) > 1) || (!card.change && asksMoreThanAt(question))) && !WORKS_OUT.test(query.replace(/'[^']*'|"[^"]*"/g, ''))) {
          isToldOfTwo = true
          hints.push("The question holds two times against each other, and the card would show one number alone. Give what lies between them, turnover FILTER (WHERE during('2026-12')) - turnover FILTER (WHERE during('2026-11')), or each in a column of its own, with row all and without value_column. \"Than three months ago\" holds that day against now, so each of the two columns has the conditions of its own day, and for now that is only: ended IS NULL. When both together are meant, count again as it is.")
        }
        // "Which product groups make more than 10 percent?" is not answered by "6 product groups". Nobody reads a list of hundreds, and then their number says more.
        if (!isToldOfWhich && plan.isCount === true && Number(card.value) > 0 && Number(card.value) <= NAMED_AT_MOST && asksWhichOnes(question) && !asksWho(look.question)) {
          isToldOfWhich = true
          hints.push(`The question asks which ones, and this answer says only that there are ${card.value}. Show them: count the same query with row: all, its name in label_column and its number in value_column. When only how many there are was asked for, count again as it is.`)
        }
        const each = isToldOfFirstOnes ? null : firstOfAll(question, query)
        if (each !== null) {
          isToldOfFirstOnes = true
          hints.push(`The question says "${each}", and LIMIT takes the first lines of all of them together: they can all be of one. The first three of each region are QUALIFY rank() OVER (PARTITION BY region ORDER BY turnover DESC) <= 3, behind GROUP BY region, product, and no LIMIT. When the first ones of everything are meant, count again as it is.`)
        }
        if (!isToldOfShare && asksForShare(look.question) && card.unit !== '%' && !DIVIDED.test(query)) {
          isToldOfShare = true
          hints.push("The question asks for a share or a change in percent, and query gives amounts or counts. Work it out in query: 100 * turnover FILTER (WHERE …) / turnover for the share of some rows, 100 * (now - before) / before for a change. What each line has of all of them is 100 * turnover / sum(turnover) OVER (), and what the ten largest have together is SELECT sum(share) FROM (SELECT name, 100 * turnover / sum(turnover) OVER () AS share FROM … GROUP BY name ORDER BY share DESC LIMIT 10). When an amount was asked for after all, count again as it is.")
        }
        if (worked !== null) {
          isToldOfWorked = true
          hints.push(`${WORKED[worked]} When the question means something else, count again as it is.`)
        }
      }
      if (hints.length > 0) {
        askedAboutOnly = args
        return { tell: hints.join('\n') }
      }
      if (isWrittenDown(countedIn(query, plan.isCount === true).isCount ? `select count(*) from (${countedIn(query, true).query})` : countsOf(query, numbers), card.value, null)) { isUnsure = true; return { tell: 'The number stands in your query itself, so nothing was counted. Let the sources count it.' } }
      if (!isToldOfZero && !isLast && never.length > 0) {
        isToldOfZero = true
        return { tell: `${never.join(' ')} It can be written in another way there. Look at the different values of that column with look_with_map, such as those with LIKE '%…%', and count again with what you find. When nothing is called so and 0 is right, count again as it is.` }
      }
      const unseen = !isToldOfZero && card.kind === 'number' && Number(card.value) === 0 ? unseenIn(query.replace(/\bduring\s*\([^)]*\)/gi, ' '), seen) : []
      if (unseen.length > 0) {
        isToldOfZero = true
        return { tell: `It counts to 0. That can be right. It also comes out when ${unseen.map((word) => `"${word}"`).join(', ')} is written in another way. Look at the different values of that column with look_with_map, then call count_with_map again, with the same query when 0 is right.` }
      }
      const both = !isLast && !isToldOfZero && card.kind === 'number' && Number(card.value) === 0 ? twoAtOnce(query) : null
      if (both !== null) {
        isToldOfZero = true
        return { tell: `It counts to 0, because each row that counts would have to lie in ${both[0]} and in ${both[1]} at once. For who has something in each of these times, FROM the table of who it is, and in WHERE one EXISTS (SELECT 1 FROM … WHERE … during('${both[0]}')) AND another one for each time. For all that lies in one of these times, write OR between them.` }
      }
      const ofToday = !isToldOfZero && !isToldOfAnother && card.kind === 'number' && Number(card.value) === 0 && isTimed ? numbers.find((number) => isOfToday(map!.text, number)) : undefined
      if (ofToday !== undefined) {
        isToldOfZero = true
        // it is told to leave the time out, and must not hear next that one is missing
        hadTime = false
        return { tell: `It counts to 0. ${ofToday} says how things are today already, and with a time in WHERE only what has its day in this time is left of it. When the question is about now or about today, leave the time out. When 0 is right, count again as it is.` }
      }
      const ahead = !isToldOfZero && card.kind === 'number' && Number(card.value) === 0 ? notYetCome(days, dayIn(now(), q.timeZone)) : null
      if (ahead !== null) {
        isToldOfZero = true
        return { tell: `It counts to 0, because nothing of ${ahead} has happened yet: today is ${dayIn(now(), q.timeZone)}. What will be stands in no source, and 0 would be read as an answer. End with cannot_answer, future. When something is asked for that is fixed already and 0 is right, count again as it is.` }
      }
      // the program knows which days "last month" are, and the time on the card may name them
      const saidTime = shown(args.period, 120, 'time', time.add(days), chain)
      const period = saidTime !== null && /\d/.test(saidTime) && !isTimed ? null : (saidTime ?? (isTimed && saidIn(args)('period') === null ? timeOfCard(days, languageOf(question) === null ? chain : question) : null))
      const lookNow = { ...(card.look ?? look), period }
      await inOrg('plan_look', (tx) => asked.putPlan(tx, id, by, { connectionId: null, plan: { ...plan, ...(hasNoCheck && { checkStatement: null }), look: lookNow, days }, notes: mark }))
      return { ending: { result: 'card', card: oneNumber({ ...card, period, look: lookNow }) } }
    }
  }
}

/** Who says one of these before they have tried to count hears once what is counted all the same. A small model gives up early: a question for the first three was a list for it, and who has left was missing. Who misses a meaning, or asks which one is meant, is never told to go on: it then counts what nobody can know. */
const TRY_FIRST: Partial<Record<MapAskReason, string>> = {
  list: 'The first few by a number are no list, such as the three with the largest amount: they are counted, with one row for each, ORDER BY and LIMIT. "What did they buy" is no list either, as long as nobody says "which products": it asks how much, so count the turnover of theirs in that time, as one number.',
  missing: 'You have not tried to count it yet. What is asked for needs no number of its own: often it is a column, a condition on one, whether a day stands there or not, or the span between two days. Look at the columns of the tables that are about it, and count it with them. Do so only when they say the very thing that the question asks, such as where something happened: a number near it, with that part left out, is a wrong one.',
}
/** What the question names and the query does not give. */
const WORKED: Readonly<Record<WorkedOut, string>> = {
  share_of_all: 'The question asks how it is for a share of them, such as nine of ten, and query does not say it: an average and a count are other answers. How long nine of ten wait at most is percentile_cont(0.9) WITHIN GROUP (ORDER BY days_between(first_day, last_day)), for all of them or for each region with GROUP BY region. percentile_disc(0.9) gives a value that one of them has, such as a whole number of days.',
  usual: 'The question asks how it usually is, or how it is for most of them, and query gives an average: a few that lie for weeks make it long for all the others. median(days_between(first_day, last_day)) is the one in the middle, so half of them have no more than that. It takes the place of avg(…), also with GROUP BY. When something holds for nine of ten, it is percentile_cont(0.9) WITHIN GROUP (ORDER BY days_between(first_day, last_day)).',
  median: 'The question asks for the median, the one in the middle, and query has none. An average is another number. Of the orders it is the median of what each order has, so the SELECT inside groups by the number of the order: SELECT median(turnover) FROM (SELECT order_no, turnover FROM … WHERE … GROUP BY order_no). The same with the number of each customer, or the month. Of a plain column: SELECT median(weight) FROM … WHERE …, and for each region with GROUP BY region.',
  so_far: "The question asks for a sum that grows from line to line, and query gives each line by itself. All lines up to this one: SELECT date_trunc('month') AS month, sum(turnover) OVER (ORDER BY month) AS so_far FROM … WHERE … GROUP BY 1 ORDER BY 1.",
  average: "The question asks for an average, and query gives sums or counts. Of the months, weeks or days: SELECT avg(turnover) FROM (SELECT date_trunc('month') AS month, turnover FROM … WHERE … GROUP BY 1). Of the customers it is the same with the column that says which customer it is, and not with the name, which two can have. Of the rows: avg(net_amount). With a number for each line the other way round: turnover / orders.",
}
/** How a query says what the question says in digits. */
const WRITTEN_AS = {
  year: ", such as during(ordered_on, '2025'), or during('2025') by the day of the number itself. A day before 2026 alone takes all the years before it too",
  month: ", such as during('2026-12') for a month and during('2026-Q4') for a quarter. When the question names no year, take the last one of them that there was",
  code: ', as a value of the column that has it. When you do not know how it is written there, look with look_with_map', number: ', or into HAVING when a number of each line is held against it', share: ', or into HAVING when a share of each line is held against it. A number in % is 78 there, and not 0.78',
  limit: ', or into HAVING when a number of each one is held against it, such as SELECT count(*) FROM (SELECT customer.no FROM … GROUP BY customer.no HAVING … < 3)', span: ": between two days of a row it is days_between(first_day, last_day) <= 14, and up to today during('last 14 days')" } as const
/** `100 * orders FILTER (…) / orders`: a share, also when nobody says its unit. */
const WORKS_OUT = /[-/]|\bover\b/i
/** So many months, or years, a question names. */
const timesIn = (question: string): number => Math.max(new Set(monthsIn(question).map(({ month }) => month)).size, new Set(question.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g)).size)
/** A share written out is one number over another: "/ 100" makes an amount of a share again. */
const DIVIDED = /\/(?!\s*100(?:\.0+)?(?![\d.]))/
const OUT_OF_A_HUNDRED = /(?<![\d.])100(?:\.0+)?\s*\*[^,]*\//
const writtenAsCountry = ({ said, code }: { said: string; code: string }): string =>
  `, such as country = '${code}' or as the source writes it, and count ${said} alone. The column stands in the table, or in one that it leads to. A region or an office that only lies near it is not the same. When the map has no country for it, end with cannot_answer, missing`
/** The line of the map about a number. */
const lineOf = (told: string, number: string): string | undefined => { const line = rawLineOf(told, number); return line && withoutToday(line) }
/** The same with what it says of another day. */
const rawLineOf = (told: string, number: string): string | undefined => told.split('\n').find((line) => line.startsWith(`- ${number}`) && !/[\w-]/.test(line[number.length + 2] ?? ''))
/** Whether a number of the map says how things are on this day, such as what runs: its line says by which condition it counts. */
const isOfToday = (told: string, number: string): boolean => { const line = rawLineOf(told, number); return line !== undefined && (line !== withoutToday(line) || line.includes('today()')) }
const wordsIn = (query: string): string[] => [...new Set(query.replace(/'(?:[^']|'')*'/g, ' ').toLowerCase().match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [])]
/** Over how many days a number counts, when only its sentence says so, such as who bought something in the last 90 days. One that looks back by itself (`looks_back`) is asked for the last day alone. */
function daysMeant(told: string, number: string): number | null {
  const line = lineOf(told, number) ?? ''
  const many = line.includes(COUNTS_BACK) ? 0 : Number(/\b(\d{1,3})[\s-](?:days|tagen?|jours|d[ií]as|giorni|dagen|dni)\b/i.exec(line)?.[1])
  return many > 1 ? many : null
}
/** Whether every time in a query is a single day. */
const asksForSingleDays = (query: string): boolean => {
  const times = [...query.matchAll(/\bduring\s*\(([^)]*)\)/gi)]
  return times.length > 0 && times.every(([, inside]) => /'\s*(?:today|yesterday|\d{4}-\d\d-\d\d)\s*(?:,[^']*)?'/i.test(inside!))
}

/** What a model wrote under a name, when it is a text. */
const saidIn = (args: Record<string, unknown>) => (key: string): string | null => (typeof args[key] === 'string' && args[key].trim() !== '' ? args[key].trim() : null)
const rowOf = ({ row }: Record<string, unknown>): DataAnswerLook['row'] => (row === 'first' || row === 'all' ? row : 'last')
/** A number of the company is a count, and what is done with it beside it is looked at as with every other one (`isWrittenDown`): `turnover * 0 + 42`. */
const countsOf = (query: string, numbers: readonly string[]): string => query.replace(/'(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_]*/gu, (word) => (numbers.includes(word.toLowerCase()) ? 'sum(x)' : word))

/** The look of a page that somebody else keeps, with those of its words that could stand on a card of a model too. */
function ownWords({ look, statement, checkStatement }: asked.Plan, question: string): DataAnswerLook {
  const known = new Known().add(question, statement, checkStatement)
  return {
    ...look, question: question.replace(/\s+/g, ' ').slice(0, 300), why: null, unit: shown(look.unit, 40, 'none', known, question), period: shown(look.period, 120, 'time', known, question),
    checkedHow: shown(look.checkedHow, 300, 'said', known, question), because: look.because === null ? null : (shown(look.because, 300, 'said', known, question) ?? ''),
  }
}

/** A card whose number was written into the statement, or that no table stands behind. */
function problemOf(card: DataAnswerCard, statement: string): string | null {
  if (card.tables.length === 0) return 'Your statement reads no table, so it counts nothing.'
  if (isWrittenDown(statement, card.value, card.look?.valueColumn ?? null)) return 'The number stands in your statement itself, so nothing was counted. Let the source count it.'
  return null
}

/** There is no number now, and this is why. */
const endingOf = ({ note, source }: { note: KeptNote; source: Source }): Ending => ({ result: 'no', no: noAnswerNow(note), connection: note.scope === undefined ? placeOf(source) : null })
/** Through the map no single source has the question: its card names all of them. */
const placeOf = (source: Source | null) => source && { id: source.row.id, name: source.row.name }
const nearest = (offers: readonly Offer[]) => offers.filter(({ score }) => score > 0).slice(0, MAP_ASK_LIMITS.closest).map(exampleOf)
const itIs = ({ said, is }: { said: string; is: string }): string => `"${said}" is ${is} as far as it has come, and never the one before.`
const dayIn = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
const todayIn = (at: Date, timeZone: string): string => `${new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long' }).format(at)}, ${dayIn(at, timeZone)}`
