/**
 * PRV-2 (#2477): a question of Ask that is counted with the names of the company map, over as many sources as it needs (docs/cloud/company-map-ask.md). There is no second way to a source and no
 * second meaning of a number: what the model hears of the map is `tellMap`, and what it asks goes through `askAcross`, as in a chat. Here is only what Ask makes of it: the card, and the word for
 * why there is none.
 */
import { createHash } from 'node:crypto'
import { ADDED_ALIKE, AS_OF_ONE_DAY, CAME_THEN, CENTS, type CheckedColumn, CHOSEN_BY, type ChosenWords, COUNT_TOO, COUNTED_ALWAYS, COUNTED_MORE, COUNTED_NUMBERS, countsNeverMeant, COUNTS_FEWER, EACH_ALONE, EVERY_LINE, EVERY_TIME, FILL_EMPTY, GONE_SINCE, HOLDS_TOTALS, IN_CENTS, type InDays, IN_ORDER_OF, inWords, isNoUnit, LIES_BELOW, LOOKED_IN_MORE, LOOKS_PAST, namesRows, NOT_TAKEN_OFF, ONE_CURRENCY, ONE_LINE, OTHER_LETTERS, SEVERAL_WAYS, ONE_UNIT, OVER_TOO, OWN_NAMES, OWN_NUMBER, parseQuery, PRICED_PER, queryName, SAME_AGAIN, TAKEN_OFF_TWICE, UNEXPLAINED, WHATEVER_UNIT } from '@nexgile/agent-spec/asked'
import { isCurrency, isInCurrency, isUnitColumn } from '@nexgile/agent-spec/names'
import type { OrgTx } from '@nexgile/db'
import { DATA_LIMITS, DATA_REASONS, type DataAnswerCard, type DataAnswerLook, type DataNoAnswer, type DataReason } from '@nexgile/platform-client'
import { bytesOf, sourcesOf, usdOf } from '@nexgile/shared/databases'
import { ANSWER_LIMITS, type AnswerCard, type AnswerSource, LINE_CYCLES, makeAnswer } from '@nexgile/shared/databases/answer'
import { ASKS_MORE, beginsLaterToo, DAYS_WITH_ROWS, EACH_ROW, EVERY_DAY, heldInCents, judged, leadsElsewhere, notKnownBefore, notNamed, notOfTime, ofAllDaysAlone, ofLastLine, ofOtherRows, onlyLate, onlyOne, onlyYes } from '@nexgile/shared/databases/answer-notes'
import { BESIDE, isInTime } from '@nexgile/shared/databases/answer-words'
import { monthsIn, timeIn } from '@nexgile/shared/databases/asked-in'
import { asksForOne, asksOnAverage, asksWho, missesEach, otherTimeIn, yearOverIn } from '@nexgile/shared/databases/model-words'
import { secondAsked } from '@nexgile/shared/databases/second-asked'
import { NO_NUMBER, notesNow, whyNoAnswer } from '../../data-connections/answers.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import type { RowsPart } from '../../data-connections/ask.ts'
import { connectionsFor } from '../../data-connections/store.ts'
import { type AcrossAnswer, askAcross, type AskedAcross, askerNow, SAY_SO } from '../across/ask.ts'
import { answerFor } from '../across/runner-routes.ts'
import { type LooksFor, tellMap, type ToldMap } from '../across/told.ts'
import { headThatCounts } from '../store.ts'
import { type MapAt, markOfTried } from '../tried.ts'
import type { AcrossRow } from '../across/asked.ts'
import { saysByCalendar } from './business-year.ts'
import { countsEachDay } from './working-days.ts'
import { type Asker, notesMark, type Source } from './sources.ts'
import { isOfSomeTime, isOneAtTimes } from './its-time.ts'
import { countsOtherRows, type OtherRows } from './other-rows.ts'
import { neverLeft, neverThere, withoutLine } from './never-there.ts'
import { isAboutToday } from './on-another-day.ts'
import { fewerLines, hasWords, type SeenThere, type StandsThere, whatStandsThere } from './what-stands-there.ts'
import { leavesDaysOut } from './working-days.ts'
import { type Counted, firstDayOfAll, lastDayOf } from './since.ts'
import { HOW_MANY } from './store.ts'

/** What an answer says it came from, in a follow-up: a name for a model. */
export const THE_MAP = 'the company map'

export interface AskingMap extends Asker {
  orgId: string
  /** USE-3: it goes to others than this person, such as a channel. */
  isForOthers?: boolean | undefined
  /** What counted at this moment, for a measurement of a version that does not count yet. */
  mapAt?: MapAt | undefined
}
/** What words mean for whoever asks (across/chosen.ts). A measurement is for everybody, and goes without it. */
type Chosen = ChosenWords | undefined
/** What this person may hear of the map. Null: there is nothing in it for them, and a question goes to one source in its own SQL. */
export async function toldOfMap(env: DataEnv, tx: OrgTx, { mapAt, ...asker }: AskingMap, looksFor: LooksFor, chosen?: Chosen): Promise<ToldMap | null> {
  const who = env.mapIsOn(tx.orgId) ? await askerNow(tx, asker) : null
  return who && tellMap(env, tx, who, looksFor, { mapAt, chosen })
}
/** What a question was counted by: the map as it stands, what people wrote beside it, and what words mean for whoever asks. With another one it is worked out anew. */
export async function markOfMap(tx: OrgTx, sources: readonly Source[], mapAt: MapAt | undefined, chosen?: Chosen): Promise<string> {
  const counts = mapAt === undefined ? (await headThatCounts(tx)).version : markOfTried(mapAt)
  return createHash('sha256').update(JSON.stringify([counts, ...(chosen && chosen.size > 0 ? [[...chosen].sort(([a], [b]) => (a < b ? -1 : 1))] : []), ...sources.map(({ row, notes }) => [row.id, notesMark(notes)]).sort(([a], [b]) => (a! < b! ? -1 : 1))])).digest('hex')
}

export interface MapQuestion {
  title: string
  /** One SELECT over the names of the map. */
  query: string
  /** The same in another way. */
  checkQuery: string | null
  look: DataAnswerLook
  noteIds: readonly string[]
  /** The number is how many rows come back. */
  isCount?: boolean | undefined
  /** What was said of the numbers of before is not said of these. */
  isAgain: boolean
  /** A second way that is not understood is left out, and the card says that it was counted in one way: whoever wrote it has tried twice, and the number itself is there. */
  leavesOutCheck?: boolean
  /** The ids of both questions, when whoever asks has written them down before. */
  ids?: { asked: string; checked: string } | undefined
  /** What was seen of the columns of the sources for this answer already. */
  seen?: SeenThere | undefined
  /** What the sources have said for this answer already. */
  before?: SaidBefore | undefined
  /** The questions from which it goes on, when they counted the same. */
  goesOnFrom?: string | undefined
}
/**
 * What the sources have answered while one question of a person is worked on, by what they were asked. A model hears of its own count what may be wrong about it, and most often sends the same once more:
 * with a second way beside it, or as it is. Then nobody asks the sources a second time, and nobody pays for it twice. Nothing of it is kept any longer.
 */
export type SaidBefore = Map<string, AskedAcross>
/** `part`: of which sources only a part was counted. `numbers`: what of the map was used as it is, by its names in a question. `tell`: a model can put it right. */
export type MapAnswered =
  | { card: DataAnswerCard; part: RowsPart[]; /** The second way was not understood and is left out. It is not tried again when the same is counted once more. */ hasNoCheck: boolean; /** The tables of the map that the query and its numbers read. */ reads: string[]; numbers: string[]; /** What the query has beside the number that the card shows, and the card does not. */ besides: string[]; /** The column on the card says which line it is, and is no number of it. */ isOfLine: string | null; /** Two numbers were asked for, and they are not of the same rows. */ unlike: OtherRows | null; days: string; /** The numbers on the card are of the time that the query names, and not only another one beside them. */ isTimed: boolean; /** Its days were worked out from the business year of the company. */ isOfYear: boolean; /** Which days it counts, when it counts some. */ inDays: InDays; /** As it stands in the record. */ question: AcrossRow; /** What most numbers of the company leave out of the rows that were counted here, or looked for. */ isMore: string | null; /** That a time stands only where rows are looked for. */ isAlways: string | null; /** That a number with conditions of its own, held against a field, decides which lines there are. */ isChosenBy: string | null; /** The query names these columns beside its numbers, and nobody said that a row for each of them was wanted. */ isEach: string[]; /** That it counts numbers of a source, of which one customer can have two. */ isTwice: string | null; /** That amounts of one currency are in it, and those of another one are not. */ isOne: string | null; /** That its lines stand in the order of amounts in several currencies, or of quantities in several units. */ isInOrder: string | null; /** The one line of several that the card shows was not chosen by its number, in a sentence. */ isUnsorted: string | null; /** That the company has what the query works out by itself, and leaves rows out that are in here. */ ownNumber: string | null; /** That a number in it leaves out what has come to an end since the time of the query. */ isGone: string | null; /** That it adds up every row of a table that the query only looks for some rows of. */ isEveryLine: string | null; /** That a number in it goes by today, beside a time that is over. */ isOfToday: string | null; /** That it takes every row of a table that keeps one for each time. */ isEveryTime: string | null; /** That it takes only what began in some time, of those that had not ended by a day. */ isCameThen: string | null; /** What it lists has other names in another system. */ isElsewhere: string | null; /** Which codes nobody has explained, of each table that is counted. */ isUnclear: string[]; /** What the map says of rows that do not count, where nothing looks at it. */ isPast: string[]; /** Columns with yes or no that say of rows that count here that they were deleted or are a test. */ isMarked: string[]; /** Values such as "n/a" and 9999-12-31 that count for what they look like. */ isNothing: string[]; /** Lines that hold a total of the others, and count beside them. */ isTotal: string[]; /** One text that stands there in several ways of writing it. */ isOtherWay: string[]; /** That other groups lie below the one that was asked for, or below those of its lines, which are not in the number. */ isBelow: string[]; /** Quantities in several units that are one sum here, with the units. */ isOfUnits: string[]; /** That a price is for a hundred, and was taken times each piece. */ isPerMany: string[]; /** That credit notes, or both sides of a booking, are added up. */ isAlike: string[]; /** One table has the same several times, such as the plan beside what came, and all of it is added up. */ isAgain: string[]; /** That something is taken off that has its minus already. */ isOffTwice: string[]; /** It has a row for each unit or currency and for nothing else, because they cannot be one number. */ isByUnit: boolean; /** Amounts that are kept in cents, and that nobody divided by 100. */ isInCents: string[]; /** Why it counts to 0: texts of the query that stand in no row. */ never: string[]; /** What stands in the columns at which the query did not look. */ stands: StandsThere; /** The same of what it leaves out, for any other number. */ leftIn: string[] }
  | { no: DataNoAnswer; isForModel: boolean; isTooMuch?: true; /** Where it needs too many lines: what gives the same groups with fewer of them, in words for the model. */ fewer?: string; /** The question itself was understood, and the second way was not. */ isOfCheck?: true; hasChanged?: true; /** Why a source gave nothing. */ reason?: DataReason | null; /** Which source that was. */ broken?: string; /** Too many rows of one source are not in another one. */ isWithoutPartner?: true; /** It was counted in these days, and there was nothing yet. */ days?: string }

const wayTitle = (title: string): string => `${title.slice(0, DATA_LIMITS.titleChars - 14)} (second way)`
const TOO_MANY = `More than ${DATA_LIMITS.rowsMax.toLocaleString('en')} rows come back, or the query has a LIMIT or a CASE, so how many come back says nothing. Let the query give one row for each thing that fits, or count them with count(*).`
/** "Workshop costs by branch", answered with a list of 2,021 jobs and `how_many`, was €2,021 (#2519). */
const ROWS_ARE_NO_AMOUNT = (unit: string, rows: number): string => `With row: how_many the number is how many rows come back, and that is ${rows.toLocaleString('en')} and no amount in ${unit}. When an amount was asked for, add it up with sum(…), with GROUP BY for each one that was asked for, and say which row has it, or all. When you mean how many there are, say no currency as the unit.`
const ROWS_ARE_NO_AVERAGE = (rows: number): string => `The question asks what there is on average, and with row: how_many the number is how many rows come back, ${rows.toLocaleString('en')}. Work it out of these rows: SELECT avg(x) FROM (SELECT …, … AS x FROM … GROUP BY …), with the query as it was inside, a name behind AS for its number, and row: last.`
const LOST = 'The question was asked, and its answer was lost on the way. Ask once more.'

type Looking = Pick<MapQuestion, 'title' | 'query' | 'isCount'> & { id?: string | undefined }
/** One small question with the names of the map, whose rows a model looks at. */
export const lookInMap = (env: DataEnv, { orgId, userId, readers, mapAt, isProgram, isForOthers }: AskingMap, { title, query, isCount = false, id = Bun.randomUUIDv7() }: Looking, signal: AbortSignal): Promise<AskedAcross> =>
  askAcross(env, { orgId, id, userId, isForOthers, workspaceId: null, sessionId: null, title: title.slice(0, DATA_LIMITS.titleChars), question: query, mapAt, isProgram, ...(isCount && { isForCount: true }), ...(readers && { readers }) }, signal)

/** The same, when nobody has asked it for this answer yet. What is there already is given only while whoever asks may have it. */
export async function lookOnce(env: DataEnv, asking: AskingMap, before: SaidBefore | undefined, question: Looking, signal: AbortSignal): Promise<AskedAcross> {
  const asks = JSON.stringify([question.query, question.isCount ?? false])
  const there = before?.get(asks)
  if (await there?.isStillTheirs?.()) return there!
  const answered = await lookInMap(env, asking, question, signal)
  if (answered.answer !== null) before?.set(asks, answered)
  return answered
}

/** Throws `forbidden` when they may not ask any more. */
export async function askMapForAnswer(env: DataEnv, asking: AskingMap, { title, query: said, checkQuery, look, noteIds, isCount: isOfRows = false, isAgain, leavesOutCheck = false, ids, seen = new Map(), before, goesOnFrom }: MapQuestion, signal: AbortSignal): Promise<MapAnswered> {
  const lookNow = (question: Looking): Promise<AskedAcross> => lookOnce(env, asking, before, question, signal)
  const own = countedIn(said, isOfRows)
  const { query } = own
  const second = checkQuery === null ? null : countedIn(checkQuery, isOfRows)
  // both end before anything is thrown: a question that goes on alone would be waited for by nobody
  const [once, twice] = await Promise.allSettled([lookNow({ title, ...own, id: ids?.asked }), second && lookNow({ title: wayTitle(title), ...second, id: ids?.checked })])
  if (once.status === 'rejected') throw once.reason
  if (twice.status === 'rejected') throw twice.reason
  const asked = once.value
  const isCount = own.isCount && !isOneLine(asked)
  const other = second && { ...second, isCount: second.isCount && !(twice.value && isOneLine(twice.value)) }
  // what people approved is used as it is: what a model counts beside it says nothing about it, and can only take a right number away
  const isNeedless = asked.answer !== null && !isCount && isApproved(asked.answer, query, look)
  // as many rows as the query itself lets through, or as it makes up, are counted by nobody
  const isNoCount = (answered: AskedAcross, isOfLines: boolean | undefined): boolean => isOfLines === true && answered.answer !== null && (answered.answer.isCut || isWhole(answered) || makesUpRows(answered.question.question))
  const isWrong = twice.value !== null && (twice.value.question.state === 'ok' ? isNoCount(twice.value, other?.isCount) : noNumber(twice.value).isForModel)
  const hasNoCheck = leavesOutCheck && isWrong
  const checked = isNeedless || hasNoCheck ? null : twice.value
  for (const one of [asked, checked]) {
    if (!one || one.question.state === 'ok') continue
    const no = noNumber(one)
    const fewer = no.isTooMuch ? await fewerLines(env, asking, one === checked ? second!.query : query) : null
    return { ...no, ...(fewer !== null && { fewer }), ...(one === checked && { isOfCheck: true as const }) }
  }
  if (asked.answer === null || (checked && checked.answer === null)) return { no: { why: 'away', message: LOST }, isForModel: false }

  if (isCount && look.unit !== null && isInCurrency(look.unit)) return { no: { why: 'other', message: ROWS_ARE_NO_AMOUNT(look.unit, asked.answer.rows.length) }, isForModel: true }
  // "kWh for each customer on average" as 155, which is how many customers there were
  if (isCount && asksOnAverage(look.question)) return { no: { why: 'other', message: ROWS_ARE_NO_AVERAGE(asked.answer.rows.length) }, isForModel: true }
  if (isNoCount(asked, isCount)) return { no: { why: 'other', message: TOO_MANY }, isForModel: true }
  if (checked && isNoCount(checked, other?.isCount)) return { no: { why: 'other', message: TOO_MANY }, isForModel: true, isOfCheck: true }
  const numbers = asked.question.uses.flatMap(({ kind, id }) => (kind === 'number' ? [id] : []))
  const stands = await whatStandsThere(env, asking, { query: asked.question.question, asking: look.question, goesOnFrom, unit: look.unit, numbers, notes: asked.answer.notes, seen }, (small) => lookNow({ title: `${title} (what stands there)`, query: small }))
  const asksMore = secondAsked(look.question) !== null
  const beside = isCount ? null : numbersBeside(asked.answer, look, query, { isAgain, asksMore })
  // the model says one unit, and "54 credit notes" says nothing about their amount. The same number at two times has one
  const isOfSeveral = beside !== null && (!isOfOneUnit(asked.answer, beside) || (asksMore && asked.answer.columns[beside[0]!]!.unit == null && !isOneAtTimes(query, beside)))
  const byName = withNames(look, asked, checked)
  const named = { ...(isCount ? { ...look, valueColumn: HOW_MANY, labelColumn: null, seriesColumn: null, row: 'last' as const } : byName), checkColumn: checked && (other?.isCount ? HOW_MANY : byName.checkColumn) }
  const { notes, stopped } = noteIds.length === 0 ? { notes: [], stopped: null } : await env.db.withOrg(asking.orgId, async (tx) => notesNow(tx, env, { connectionId: (await connectionsFor(tx, asking)).map(({ id }) => id), userId: asking.userId, readers: asking.readers }, noteIds), { name: 'map_ask.notes_of_map' })
  if (stopped) return { no: stopped, isForModel: false }
  const wanted = beside === null ? named : { ...named, labelColumn: NAMES, seriesColumn: null, valueColumn: VALUES, row: 'all' as const, checkColumn: checked && VALUES, ...(isOfSeveral && { unit: null }) }
  const { columns } = asked.answer
  const called = (column: CheckedColumn): string => spoken(column, columns, asked.question)
  const sources = [sourceOf(asked, asking, isCount), checked && sourceOf(checked, asking, other?.isCount === true)] as const
  // the map knows no currency, and the model wrote what the rows are: no turnover is so many orders
  const worked = columns.filter(({ from }) => 'formula' in from)
  const counted = worked.find(({ title }) => title === wanted.valueColumn) ?? (worked.length === 1 ? worked[0] : undefined)
  // a table of each day can have a column with its orders, and then the number "Orders" adds up orders
  const titles = (sources[0].uses ?? []).flatMap(({ kind, title }) => (kind === 'number' && counted?.kind === 'whole' ? [] : [title]))
  const ofRow = unitOfRow(asked.answer, wanted)
  const isNone = wanted.unit !== null && (isNoUnit(wanted.unit) || (counted !== undefined && 'formula' in counted.from && namesRows(wanted.unit, counted.from.formula, titles)))
  const unit = ofRow !== undefined ? ofRow : isNone ? null : wanted.unit
  const inRows = (one: AnswerSource): AnswerSource => (beside === null ? one : besideEachOther(one, columns.length, beside.map((at) => ({ at, name: `${called(columns[at]!)}${isOfSeveral && columns[at]!.unit != null ? ` (${columns[at]!.unit})` : ''}` }))))
  const [source, again] = [inRows(sources[0]), sources[1] && inRows(sources[1])]
  const made = makeAnswer({ look: checked === null ? { ...wanted, unit, checkColumn: null, checkedHow: null, because: wanted.because ?? '' } : { ...wanted, unit }, asked: source, checked: again, notes, isAgain })
  const days = daysOf(asked.answer)
  const beginsAt = (): Promise<string | null> => beginsLater(env, asking, { title, question: asked.question.question, numbers, days }, lookNow)
  // the sum of a year before the first row is empty, and a count of it 0: both say nothing about that year
  if ('problem' in made && made.code) { const begins = await beginsAt(); if (begins !== null) return { no: { why: 'no_rows', message: notKnownBefore(begins) }, isForModel: false, days } }
  if ('problem' in made) return made.code ? { no: { why: made.code, message: NO_NUMBER[made.code] }, isForModel: true } : { no: { why: 'other', message: [made.problem, made.problem.startsWith('The two ways') ? (noted(asked, COUNTED_MORE) ?? (checked && noted(checked, COUNTED_MORE))) : null].filter(Boolean).join(' ').slice(0, 2_000) }, isForModel: true }
  const part = partOf(asked)
  const shownOne = made.card.look?.valueColumn ?? null
  const at = isCount || beside !== null || shownOne === null ? -1 : columns.findIndex(({ title }) => title === shownOne)
  const others = at < 0 ? [] : columns.filter(({ from, title, kind }) => !('key' in from) && (kind === 'number' || kind === 'whole') && title !== shownOne)
  const isZero = made.card.kind === 'number' && Number(made.card.value) === 0
  if (isZero) {
    const begins = await beginsAt()
    if (begins !== null) return { no: { why: 'no_rows', message: notKnownBefore(begins) }, isForModel: false, days }
  }
  const today = new Date(env.now()).toISOString()
  const otherTime = stands.isOfToday ? otherTimeIn(look.question, today) : null
  const over = isOfSomeTime(query) ? null : (yearOverIn(look.question, today) ?? (otherTime && `"${otherTime}"`))
  const { inQuery, inNumbers } = isZero ? await neverThere(env, asking, asked.question.question, (small) => lookNow({ title: `${title} (what its words are)`, query: small })) : { inQuery: [], inNumbers: [] }
  const never = [...inQuery, ...inNumbers]
  const leftIn = isZero ? [] : await neverLeft(env, asking, asked.question.question, (small) => lookNow({ title: `${title} (what its words are)`, query: small }))
  const isOfYear = asked.isOfYear ?? false
  const inDays = asked.inDays ?? null
  const ofYear = await saysByCalendar(env, asking, look.question, { query, days, isOfYear })
  // a list answers more than one thing, and a number with a name beside it too: "which customer paid the most, and how much?"
  const isHalf = (asksMore || missesEach(look.question, query) || asksWho(look.question)) && made.card.kind === 'number' && !made.card.points
  const unlike = asksMore && !isCount ? countsOtherRows(query) : null
  const isTimed = beside === null ? isOfSomeTime(query, at < 0 ? null : at) : beside.every((one) => isOfSomeTime(query, one))
  // `claims AS claims_2026, turnover FILTER (WHERE during('2026'))`: the one that is shown is of all days, whatever its name says
  const isAnyTimed = timeIn(look.question) !== null && isOfSomeTime(query)
  const namesTime = (name: string): boolean => timeIn(name) !== null || monthsIn(name).length > 0
  const ofAllDays = !isAnyTimed ? [] : beside === null ? (at >= 0 && !isTimed && !('key' in columns[at]!.from) ? [at] : []) : beside.filter((one) => namesTime(called(columns[one]!)) && !isOfSomeTime(query, one))
  // a line for each month, and the last one stands there for the whole year
  const lines = made.card.points?.labels ?? []
  const lastOf = made.card.kind === 'number' && look.row === 'last' && lines.length > 1 && asksForOne(look.question) ? lines.at(-1)! : null
  const says = [...ofAllDays.map((one) => ofAllDaysAlone(called(columns[one]!))), ...(lastOf === null ? [] : [ofLastLine(lastOf)]), ...(isHalf ? [ASKS_MORE] : []), ...(unlike === null ? [] : [ofOtherRows(called(columns[unlike.all.at]!), called(columns[unlike.some.at]!))]), ...ofYear, ...(stands.unsaid === null || otherTime?.includes(stands.unsaid) || over?.includes(stands.unsaid) ? [] : [notNamed(stands.unsaid)]), ...(stands.part?.isSure ? [notNamed(stands.part.said)] : []), ...(stands.theirs === null ? [] : [stands.theirs.says]), ...(stands.begun === null ? [] : [beginsLaterToo(stands.begun.begins.title, stands.begun.table.title)]), ...stands.inCents.map(({ title, cents }) => heldInCents(title, cents)), ...(stands.own === null ? [] : [`${OWN_NUMBER}: ${stands.own.name} (${stands.own.title}).`]), ...(stands.led === null ? [] : [leadsElsewhere(stands.led.title, stands.led.of, stands.led.from)]), ...(stands.judged === null || notes.some(({ about, note }) => hasWords(`${about} ${note}`, stands.judged!)) ? [] : [judged(stands.judged)]), ...stands.flags.map(({ title, of }) => onlyYes(title, of)), ...(others.length > 0 ? [onlyOne(called(columns[at]!), others.map(called))] : []), ...(over === null ? [] : [notOfTime(over)]), ...never, ...leftIn, ...withoutLine(query, asked.answer), ...(stands.inPlace === null ? [] : [stands.inPlace.says]), ...stands.named.map((one) => one.says), ...stands.guessed, ...stands.wordsOut, ...(stands.daySaid === null ? [] : [stands.daySaid]), ...(stands.isOfEveryDay || countsEachDay(look.question, inDays) ? [EVERY_DAY] : []), ...(stands.workingDays === null ? [] : [stands.workingDays]), ...(stands.perDay?.by === 'rows' ? [EACH_ROW] : leavesDaysOut(stands.perDay, query, asked.answer.notes) ? [DAYS_WITH_ROWS] : []), ...(stands.late === null ? [] : [onlyLate(stands.late)])]
  // the unit beside the number says it already, and a column that the card does not show is no matter of it
  const shown = [...says, ...(made.card.says ?? []).filter((note) => !isAboutToday(note, look.question) && ((beside !== null && made.card.unit !== CENTS) || !note.endsWith(`${IN_CENTS}.`)))]
  // the sources say it with their names before it, and the card says it as of one source (ACR-5)
  const { says: _, ...whole } = isCount || beside !== null ? made.card : withTheRest(made.card, columns, source.rows.rows)
  const card = { ...whole, ...(shown.length > 0 && { says: shown.slice(0, 20) }), connection: made.card.connection.slice(0, 200), ...(part.length > 0 && { ownRows: true as const }) } as DataAnswerCard
  // a page that asks again finds the same row, and puts its numbers below each other again
  if (beside !== null && card.look) card.look = { ...card.look, labelColumn: null, valueColumn: null }
  const names = numbers.map(queryName)
  const isEach = isCount || asked.answer.rows.length < 2 || (look.labelColumn !== null && look.row !== 'last') ? [] : eachIn(query, names, look.row === 'last')
  const reads = asked.question.uses.flatMap(({ kind, id }) => (kind === 'object' || kind === 'thing' ? [queryName(id)] : []))
  return { card, part, hasNoCheck, reads, numbers: names, besides: others.map(called), isOfLine: at >= 0 && 'key' in columns[at]!.from && others.length > 0 ? called(columns[at]!) : null, unlike, days, isTimed, isOfYear, inDays, question: asked.question, isMore: allNoted(asked, COUNTED_MORE, LOOKED_IN_MORE), isAlways: noted(asked, COUNTED_ALWAYS), isChosenBy: noted(asked, CHOSEN_BY), isEach, isTwice: noted(asked, COUNTED_NUMBERS), isOne: noted(asked, ONE_CURRENCY, ONE_UNIT), isInOrder: noted(asked, IN_ORDER_OF), isUnsorted: isCount || beside !== null ? null : unsorted(asked.answer, wanted.row, query), ownNumber: fewerThan(asked.answer.notes), isGone: asked.answer.notes.find((note) => note.endsWith(GONE_SINCE)) ?? null, isEveryLine: asked.answer.notes.find((note) => note.endsWith(EVERY_LINE)) ?? null, isOfToday: asked.answer.notes.find((note) => AS_OF_ONE_DAY.test(note) && !isAboutToday(note, look.question)) ?? null, isEveryTime: noted(asked, EVERY_TIME), isCameThen: asked.answer.notes.find((note) => note.endsWith(CAME_THEN)) ?? null, isElsewhere: asked.answer.notes.find((note) => note.includes(OWN_NAMES)) ?? null, isUnclear: asked.answer.notes.filter((note) => note.startsWith(UNEXPLAINED) || note.endsWith(OVER_TOO)), isInCents: isCount ? [] : asked.answer.notes.filter((note) => note.endsWith(`${IN_CENTS}.`)), isPast: asked.answer.notes.filter((note) => [LOOKS_PAST, COUNT_TOO, NOT_TAKEN_OFF].some((one) => note.includes(one))), isMarked: asked.answer.notes.filter(countsNeverMeant), isNothing: asked.answer.notes.filter((note) => note.includes(FILL_EMPTY)), isTotal: asked.answer.notes.filter((note) => note.includes(HOLDS_TOTALS)), isOtherWay: asked.answer.notes.filter((note) => note.includes(OTHER_LETTERS) || (note.includes(SEVERAL_WAYS) && !note.includes(ONE_LINE))), isBelow: asked.answer.notes.filter((note) => note.includes(LIES_BELOW) || note.endsWith(`${EACH_ALONE}.`)), isOfUnits: asked.answer.notes.filter((note) => note.includes(WHATEVER_UNIT)), isPerMany: asked.answer.notes.filter((note) => note.includes(PRICED_PER)), isAlike: asked.answer.notes.filter((note) => note.includes(ADDED_ALIKE)), isAgain: asked.answer.notes.filter((note) => note.includes(SAME_AGAIN)), isOffTwice: asked.answer.notes.filter((note) => note.endsWith(TAKEN_OFF_TWICE)), isByUnit: isSplitByUnit(query, columns), never: inQuery, stands, leftIn }
}

/** Nothing in 2025 is no 0 when the first row is of 2026. Null: it can be a 0. */
async function beginsLater(env: DataEnv, asking: AskingMap, { title, ...counted }: Counted & { title: string }, look: (question: Looking) => Promise<AskedAcross>): Promise<string | null> {
  const last = lastDayOf(counted)
  if (last === null) return null
  const first = await firstDayOfAll(env, asking, counted, (query) => look({ title: `${title} (since when there are rows)`, query }))
  return first !== null && last < first ? first : null
}

/**
 * Whether the number is how many rows come back. `SELECT count(*) FROM (…)` says so itself, and its rows are asked for without it. And a query that counts already gives one row with the number, also
 * when somebody said that the rows are to be counted.
 */
export function countedIn(query: string, isOfRows: boolean): { query: string; isCount: boolean } {
  const inside = /^\s*select\s+count\s*\(\s*\*\s*\)(?:\s+(?:as\s+)?[\w"]+)?\s+from\s*\(\s*(select\b[\s\S]*)\)\s*(?:(?:as\s+)?[\w"]+\s*)?(?:;\s*)?$/i.exec(query)?.[1]
  if (inside !== undefined) return { query: inside.trim(), isCount: true }
  return { query, isCount: isOfRows && !(/^\s*select\s+(?:round\s*\(\s*)?count\s*\(/i.test(query) && !/\bgroup\s+by\b/i.test(query)) }
}

/** Why there is no number, in the words of Ask. What a model wrote wrongly is for the model; what stands in the way of everybody ends the question. */
function noNumber({ question: { state, reason, message, parts }, instead }: AskedAcross): Extract<MapAnswered, { no: unknown }> {
  const no = (why: DataNoAnswer['why']): DataNoAnswer => ({ why, message: message ?? '', ...(instead && { instead: instead as DataNoAnswer['instead'] }) })
  // CMP-8: it was asked for by its right name, and gives no answer now. The person reads why, and no model looks for another way
  if (message?.endsWith(SAY_SO)) return { no: { ...no('stopped'), message: message.slice(0, -SAY_SO.length) }, isForModel: false, ...(reason === 'no_partner' && { isWithoutPartner: true as const }) }
  switch (reason) {
    case 'not_understood': case 'not_possible': return { no: no('other'), isForModel: true }
    case 'too_much': return { no: no('limit'), isForModel: true, isTooMuch: true }
    case 'rights': return { no: no('closed'), isForModel: false }
    case 'map_changed': return { no: no('changed'), isForModel: false, hasChanged: true }
    case 'part': {
      const broken = parts.find((part) => !part.isExtra && DATA_REASONS.includes(part.reason as DataReason))
      const own = (broken?.reason ?? null) as DataReason | null
      // no part was asked at all: a source does not show any more what the map says of it
      const why = own === null ? (state === 'refused' ? 'changed' : 'away') : own === 'no_column' || own === 'no_table' ? 'changed' : whyNoAnswer(own)
      return { no: { ...no(why), ...(why === 'away' && broken && { source: broken.name }) }, isForModel: false, reason: own, ...(broken && { broken: broken.name }) }
    }
    case 'failed': return { no: no('other'), isForModel: false }
    default: return { no: no('away'), isForModel: false }
  }
}

/** The number of the company that leaves rows out which the query has. Null: there is none, or another one counts the same as the query. */
function fewerThan(notes: readonly string[]): string | null {
  const own = notes.filter((note) => note.startsWith(OWN_NUMBER))
  return own.every((note) => note.includes(COUNTS_FEWER)) ? (own[0] ?? null) : null
}
/** A line for each text of a CASE: how many there are says what the query wrote, and no source. A CASE inside of a sum makes up none. What nobody can read may make up some. */
function makesUpRows(query: string): boolean {
  if (!/\bcase\b/i.test(query)) return false
  const parsed = parseQuery(query, { mayChoose: true, mayWorkOn: true })
  return !parsed.ok || parsed.query.around !== undefined || [...parsed.query.items.map(({ expr }) => expr), ...parsed.query.groupBy].some(({ kind }) => kind === 'case')
}
/** `SELECT avg(turnover) FROM (SELECT …)`: one line, made of all lines of the query inside. */
function isOfLines(query: string): boolean {
  if (!/\bfrom\s*\(|^\s*with\b|\bmedian\b|\bpercentile_/i.test(query)) return false
  const parsed = parseQuery(query, { mayChoose: true, mayWorkOn: true })
  return parsed.ok && parsed.query.around !== undefined
}
/** One line with numbers of everything, as a query without GROUP BY gives it. It is the answer itself, also when somebody said that its lines are to be counted: there is always one. */
const isOneLine = ({ question: { question }, answer }: AskedAcross): boolean => answer !== null && answer.columns.every(({ from }) => !('key' in from)) && (!/\bgroup\s+by\b/i.test(question) || isOfLines(question))

/** "The five largest": whoever asks for five gets all that they asked for, also when there are more. */
const isWhole = ({ question: { question }, answer }: AskedAcross): boolean => answer!.rows.length >= Number(/\blimit\s+(\d{1,6})\s*;?\s*$/i.exec(question)?.[1] ?? Infinity)

function sourceOf(asked: AskedAcross, { userId, manages, readers }: AskingMap, isCount: boolean): AnswerSource {
  const answer = answerFor(asked, { userId, manages: manages && !readers })
  const { rows: { rows: lines, isCut, ...rest } } = answer as typeof answer & { rows: NonNullable<typeof answer.rows> }
  return {
    id: answer.id, connection: sourcesOf(answer).join(', '), statement: asked.question.question, at: asked.question.at.toISOString(), tables: [], bytes: bytesOf(answer), usd: usdOf(answer), across: { id: answer.id },
    rows: isCount ? { ...rest, columns: [{ name: HOW_MANY, kind: 'integer', unit: null }], rows: [[String(lines.length)]], isCut: false }
      : { ...rest, rows: inWords(asked.answer!.columns, asked.answer!.rows), isCut: isCut && !isWhole(asked) },
    uses: answer.uses, mapAt: answer.mapAt,
  }
}
const [NAMES, VALUES] = ['what', 'number']
/** "54 credit notes, and 11,414,244" stand beside each other, and a sentence says which of them is in cents (`aboutCents`). */
const withoutCents = ({ unit }: { unit?: string | null }): string | null => (unit === CENTS ? null : unit ?? null)
/**
 * `now` and `before` in one row: both were asked for, and a card with the first one alone would say half of it. Also where the row has the name of what was asked about, such as France, which a model
 * writes into it of its own accord. And where it names one of them, but they are the same number at two times. Null: there is one number, or they are not of one kind, and then whoever asks says
 * which one is meant. `asksMore`: both were asked for with words of their own, such as "how many, and over what amount", and each says its unit.
 */
function numbersBeside({ columns, rows }: AcrossAnswer, { valueColumn, labelColumn, row }: DataAnswerLook, query: string, { isAgain, asksMore }: { isAgain: boolean; asksMore: boolean }): number[] | null {
  const hasKey = columns.some(({ from }) => 'key' in from)
  if (rows.length !== 1 || (isAgain && valueColumn !== null)) return null
  const numbers = columns.flatMap(({ from }, at) => ('key' in from ? [] : [at]))
  // a model can call the 270 orders the name of their 33,715 euros
  const isOfBoth = asksMore && !hasKey && numbers.length === 2
  if (row !== 'all' && !isOfBoth && (hasKey || labelColumn !== null || valueColumn !== null) && !isOneAtTimes(query, numbers)) return null
  return numbers.length > 1 && numbers.every((at) => columns[at]!.kind === 'whole' || columns[at]!.kind === 'number') && (asksMore || isOfOneUnit({ columns }, numbers)) ? numbers : null
}
const isOfOneUnit = ({ columns }: Pick<AcrossAnswer, 'columns'>, numbers: readonly number[]): boolean => new Set(numbers.map((at) => withoutCents(columns[at]!))).size < 2
/** The same numbers, each with its name, one below the other: `now`, or `FR, now` where the row has a name. `of`: so many columns the numbers were found in. */
function besideEachOther(source: AnswerSource, of: number, numbers: ReadonlyArray<{ at: number; name: string }>): AnswerSource {
  const { columns, rows } = source.rows
  if (rows.length !== 1 || columns.length !== of) return source
  const [row] = rows
  const [own, first] = [numbers.map(({ at }) => columns[at]!), columns[numbers[0]!.at]!]
  const whose = row!.filter((value, at) => value !== null && !numbers.some((one) => one.at === at))
  return {
    ...source, rows: {
      ...source.rows, columns: [{ name: NAMES, kind: 'text' }, { name: VALUES, kind: first.kind, unit: own.every(({ unit }) => unit === first.unit) ? first.unit : null, ...(own.every(({ number }) => number != null && number === first.number) && { number: first.number }) }],
      rows: numbers.map(({ at, name }) => [[...whose, name].join(', '), row![at]!]),
    },
  }
}
/** Where a source keeps the rows apart by itself, nobody knows here which ones they are. */
const partOf = ({ question: { parts }, answer }: AskedAcross): RowsPart[] => (answer!.part.length > 0 ? answer!.part : parts.filter(({ ownRows }) => ownRows).map(({ title }) => ({ table: title, column: null, values: null })))
/** The days that "last month" stood for: words of the program, for the time on the card. */
const daysOf = ({ facts }: AcrossAnswer): string => facts.filter((fact) => /^"[^"]*" is (?:19|20)\d\d-\d\d-\d\d/.test(fact)).join(' ')

/** Whether the number of the answer is one of the company, as it stands in the map. */
function isApproved({ columns }: AcrossAnswer, query: string, { valueColumn, labelColumn, seriesColumn }: DataAnswerLook): boolean {
  const beside = [labelColumn, seriesColumn].map((name) => nameIn({ columns }, name, query))
  const numbers = columns.filter(({ from, title }) => !('key' in from) && !beside.includes(title))
  const named = nameIn({ columns }, valueColumn, query)
  return (named === null ? (numbers.length === 1 ? numbers[0]! : null) : columns.find(({ title }) => title === named))?.number != null
}
/** What people call a column: a number of the company by its title, unless it stands there twice, and what a model named without its underscores. */
function spoken({ title, number }: CheckedColumn, columns: readonly CheckedColumn[], { uses }: AcrossRow): string {
  const own = number === null || columns.some((other) => other.title !== title && other.number === number) ? undefined : uses.find(({ kind, id }) => kind === 'number' && id === number)
  return own?.title ?? (title.replace(/_+/g, ' ').trim() || title)
}
const keyOf = (name: string): string => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
/**
 * The name that a column has in the answer, for what a model calls it: `sales_office` for "Sales office", a number by its id, and `group` of the query for "Product group". `region` is `region.name` too,
 * when nothing else of that table stands there. What nobody knows stays, so that somebody is told.
 */
function nameIn({ columns }: Pick<AcrossAnswer, 'columns'>, said: string | null, query: string): string | null {
  if (said === null) return null
  const last = said.split('.').at(-1)!
  const found = columns.find(({ title }) => title === said) ?? columns.find(({ title, number }) => keyOf(title) === keyOf(last) || (number !== null && keyOf(number) === keyOf(last)))
  const own = namesIn(query)
  const ofTable = own.flatMap(({ table }, at) => (table !== null && keyOf(table) === keyOf(last) ? [at] : []))
  return (found ?? columns[own.findIndex(({ name }) => name !== null && keyOf(name) === keyOf(last))] ?? (ofTable.length === 1 ? columns[ofTable[0]!] : undefined))?.title ?? (columns.length === 1 ? columns[0]!.title : said)
}
/** What an answer says of itself, that begins with one of these. */
const noted = ({ answer }: AskedAcross, ...begins: string[]): string | null => answer?.notes.find((note) => begins.some((begin) => note.startsWith(begin))) ?? null
/** One for each table. Whoever hears of the first one alone leaves the second as it is. */
const allNoted = ({ answer }: AskedAcross, ...begins: string[]): string | null => answer?.notes.filter((note) => begins.some((begin) => note.startsWith(begin))).join(' ') || null
/** Whether the lines of an answer are the units of a quantity, or the currencies of an amount. The query names the column, or the map its title. */
function isSplitByUnit(query: string, columns: readonly CheckedColumn[]): boolean {
  const isUnit = (name: string): boolean => isUnitColumn(name) || isCurrency(name)
  const keys = columns.filter(({ from }) => 'key' in from)
  const parsed = parseQuery(query, { mayChoose: true, mayWorkOn: true })
  const by = parsed.ok ? parsed.query.groupBy : []
  return (keys.length > 0 && keys.every(({ title }) => isUnit(title))) || (by.length > 0 && by.every((expr) => expr.kind === 'name' && isUnit(expr.name)))
}
/** The columns beside the numbers of a query that says nothing of GROUP BY, or that asks for one number all the same. Rows in an order are wanted as they are. */
function eachIn(query: string, numbers: readonly string[], isOfOne: boolean): string[] {
  const parsed = parseQuery(query, { mayChoose: true, mayWorkOn: true })
  if (!parsed.ok || parsed.query.around || (parsed.query.groupBy.length > 0 && !isOfOne) || parsed.query.isDistinct || parsed.query.orderBy.length > 0) return []
  return parsed.query.items.flatMap(({ expr }) => (expr.kind !== 'name' || numbers.includes(expr.name.toLowerCase()) ? [] : [expr.table === null ? expr.name : `${expr.table}.${expr.name}`]))
}
/** What the query itself calls its columns, in their order, and the tables that it writes in front of them. */
function namesIn(query: string): Array<{ name: string | null; table: string | null }> {
  const parsed = parseQuery(query, { mayChoose: true, mayWorkOn: true })
  return parsed.ok ? (parsed.query.around?.items ?? parsed.query.items).map(({ as, expr }) => ({ name: as ?? (expr.kind === 'name' ? expr.name : null), table: expr.kind === 'name' ? expr.table : null })) : []
}
/** What each row is does not have to be said: these are the columns by which the question groups. Of two, one is the colour. */
function withNames(look: DataAnswerLook, { answer: given, question: { question } }: AskedAcross, check: AskedAcross | null): DataAnswerLook {
  const answer = given!
  const isThere = (name: string | null): boolean => answer.columns.some(({ title }) => title === name)
  // a name that nobody knows, where only one column is left that it can mean
  const orOnly = (name: string | null, left: readonly string[]): string | null => (name === null || isThere(name) || left.length !== 1 ? name : left[0]!)
  const value = orOnly(nameIn(answer, look.valueColumn, question), answer.columns.flatMap(({ from, title }) => ('key' in from ? [] : [title])))
  // in a list of records nothing is added up: the amount in it is the number that is asked for and no group, or else the whole number behind what says which record it is
  const isList = value === null && answer.columns.every(({ from }) => 'key' in from)
  const amounts = answer.columns.filter(({ kind }) => kind === 'number')
  const numbers = !isList ? [] : amounts.length > 0 ? amounts : answer.columns.filter(({ kind }, at) => kind === 'whole' && (at > 0 || answer.columns.length === 1))
  const groups = answer.columns.filter((column) => 'key' in column.from && column.title !== value && !numbers.includes(column)).map(({ title }) => title)
  // one row that says who or what it is was asked for with that, unless the query itself names it: "in France" is no news
  const isNews = answer.rows.length === 1 && answer.rows[0]!.some((text, at) => text !== null && groups.includes(answer.columns[at]!.title) && !question.includes(text))
  const [saidLabel, saidSeries] = [nameIn(answer, look.labelColumn, question), nameIn(answer, look.seriesColumn, question)]
  const label = orOnly(saidLabel, groups.filter((one) => one !== saidSeries)) ?? (groups.length > 0 && (answer.rows.length > 1 || look.row === 'all' || isNews) ? groups[0]! : null)
  const series = orOnly(saidSeries, groups.filter((one) => one !== label)) ?? (look.row === 'all' && groups.length === 2 ? (groups.find((one) => one !== label) ?? null) : null)
  // ten customers with the city of each: the cities are no colours, they stand beside the names
  const values = (name: string): Set<string | null> => { const at = answer.columns.findIndex(({ title }) => title === name); return new Set(answer.rows.map((row) => row[at]!)) }
  const isEachOnce = (name: string): boolean => answer.rows.length > 1 && values(name).size === answer.rows.length
  const isBeside = label !== null && series !== null && series !== label && values(label).size > 1 && values(series).size > 1 && (isEachOnce(label) || isEachOnce(series))
  const names = isBeside ? { labelColumn: isEachOnce(label) ? label : series, seriesColumn: null } : { labelColumn: label, seriesColumn: series === label ? null : series }
  // "how many, and of what amount": the model wrote the currency of the one beside the other, and 54 credit notes are no 54 euros
  const how = answer.columns.find(({ title }) => title === value)?.how
  const unit = look.unit !== null && (how === 'count' || how === 'count_different') && isInCurrency(look.unit) ? null : look.unit
  return { ...look, ...names, unit, valueColumn: value, checkColumn: check && nameIn(check.answer!, look.checkColumn, check.question.question) }
}
/**
 * In what the number of the card is counted, where each row names it: "93.94 EUR" for the largest invoice. Null: its rows name several, or nothing in the answer says it, whatever a model wrote.
 * Undefined: the map says nothing of the kind.
 */
function unitOfRow({ columns, rows }: Pick<AcrossAnswer, 'columns' | 'rows'>, { valueColumn, row }: Pick<DataAnswerLook, 'valueColumn' | 'row'>): string | null | undefined {
  const numbers = columns.filter(({ kind }) => kind === 'number' || kind === 'whole')
  const of = numbers.find(({ title }) => title === valueColumn) ?? (numbers.length === 1 ? numbers[0]! : undefined)
  const by = of?.unitFrom ?? of?.currencyFrom
  if (by === undefined) return undefined
  const at = columns.findIndex(({ namesFor }) => namesFor === by)
  const said = at < 0 ? [] : [...new Set((row === 'all' ? rows : row === 'first' ? rows.slice(0, 1) : rows.slice(-1)).map((one) => one[at]?.trim() || null))]
  return said.length === 1 ? said[0]! : null
}
const TIMES: ReadonlySet<string> = new Set(['year', 'quarter', 'month', 'week', 'day', ...LINE_CYCLES])
/**
 * "In which month of the year do we sell the most?", and the card took the first of 36 lines that nothing had put in an order: it was the oldest month. The last line of a time is the newest one, and that
 * is often what is asked for.
 */
function unsorted({ columns, rows }: Pick<AcrossAnswer, 'columns' | 'rows'>, row: DataAnswerLook['row'], query: string): string | null {
  const by = columns.find(({ from }) => 'key' in from)
  const parsed = row === 'all' || rows.length < 2 || by === undefined ? null : parseQuery(query, { mayChoose: true, mayWorkOn: true })
  if (!parsed?.ok || (parsed.query.around ?? parsed.query).orderBy.length > 0) return null
  if (row === 'last' && TIMES.has(by!.kind) && !LINE_CYCLES.some((one) => one === by!.kind)) return null
  return `There are ${rows.length} lines in the order of "${by!.title}", and "row" takes the ${row} of them, whatever its number is.`
}
/**
 * What was asked for beside the name of a row, such as the city of each customer, stands there with it: a card shows one name and one number for each row. A chart over time stays one, unless each line is
 * somebody else's: the best month of each region says nothing without the region, and it stands in front.
 */
function withTheRest(all: AnswerCard, columns: readonly CheckedColumn[], rows: AnswerSource['rows']['rows']): AnswerCard {
  const { points, look } = all
  if (!points || !look || look.labelColumn === null || look.seriesColumn !== null) return all
  const isTime = isInTime(points, 'all')
  const isOneForAll = (at: number): boolean => points.labels.every((_, row) => rows[row]![at] === rows[0]![at])
  const rest = columns.flatMap(({ from, title, kind }, at) => ('key' in from && title !== look.labelColumn && title !== look.valueColumn && !(isTime && (TIMES.has(kind) || isOneForAll(at))) ? [at] : []))
  if (rest.length === 0) return all
  const labels = points.labels.map((label, row) => { const beside = rest.map((at) => rows[row]![at]?.trim() ?? ''); return (isTime ? [...beside, label] : [label, ...beside]).filter((text, at) => at === 0 || text !== '').join(BESIDE).slice(0, ANSWER_LIMITS.labelChars) })
  return { ...all, points: { ...points, labels } }
}
