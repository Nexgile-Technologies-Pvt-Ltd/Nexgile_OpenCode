/**
 * Does a number with one meaning come out? It is worked out over all rows of its table, and held against the answer that somebody knows to be
 * right. So whoever changes the formula, or the system changes what it books, this shows before an agent says it to anybody.
 */
import { NoLastTime, numberAtLastDays } from '@nexgile/agent-spec/asked'
import { NumberSchema, ObjectSchema, type PackageNumber } from '@nexgile/agent-spec/schema'
import { checkNumber, isNever } from '@nexgile/agent-spec/meanings'
import type { SaidDays } from '@nexgile/agent-spec/working-days'
import type { EntryContent } from '../entry/entry.ts'
import { KNOWN_ANSWER } from '../entry/rows-note.ts'
import type { TableDescription } from '../from-sql/describe.ts'
import { isAsWritten, minus, NotWritten, times, written, writeNumber, writeNumberPipeline, type Exact } from '../questions/index.ts'
import { failed, notRun, passed, whatIsWrong, WHY_NOT, withoutPapers, type Checked } from './look.ts'
import type { RowQuestions } from './rows.ts'
import { quote } from './say.ts'

/** Digits behind the point that a person reads of a number that nobody has rounded. */
const SHOWN_DIGITS = 6

export interface NumberNumbers {
  /** What it comes to: for the known answer, or over all rows when there is none. Null: nobody could work it out, or there is no number. */
  value: string | null
}
export interface NumberLook {
  results: Checked[]
  numbers: NumberNumbers
}

export interface NumberAt {
  /** The object over whose rows it goes. */
  object: EntryContent
  /** Its fields that say something about a person. */
  personal: ReadonlySet<string>
  table: TableDescription
  rows: RowQuestions
  /** By which clock the database writes a time without a zone. */
  zone: string
  /** What the words of the map say of working days. */
  days?: readonly SaidDays[]
}

/** `4,812,330.10` */
const grouped = (number: string): string => number.replace(/^(-?\d+)/, (whole) => whole.replace(/\B(?=(?:\d{3})+$)/g, ','))

/** It could not be worked out, so nothing could be held against its known answer. */
export const noNumber = ({ known }: EntryContent, result: Checked): NumberLook => ({ results: [result, ...(known === undefined ? [] : [notRun(KNOWN_ANSWER, 'The number could not be worked out.')])], numbers: { value: null } })

/** `examples` false: no value that comes out of the database is in the results. */
export async function checkNumberEntry(content: EntryContent, { object, personal, table, rows, zone, days = [] }: NumberAt, today: string, examples = true): Promise<NumberLook> {
  const none = (result: Checked): NumberLook => noNumber(content, result)
  const number = NumberSchema.safeParse(withoutPapers(content))
  if (!number.success) return none(failed('formula', [], whatIsWrong(number.error.issues)))
  const own = ObjectSchema.safeParse(withoutPapers(object))
  if (!own.success) return none(notRun('formula', `The object ${quote(object.title)} has a mistake, so nobody can count its rows. ${whatIsWrong(own.error.issues)}`))
  const { fields, questions } = own.data
  const checked = checkNumber(number.data, { fields }, days)
  const errors = checked.problems.filter(({ severity }) => severity === 'error')
  if (errors.length > 0) return none(failed('formula', [], whatIsWrong(errors)))

  const { known, day, unit } = number.data
  const asked = { alias: 'f', fields, table, clocks: { from: zone, to: questions?.time_zone ?? 'UTC' } }
  let answer: Awaited<ReturnType<RowQuestions['number']>>
  try {
    const which = known ? { known: true, ...(known.from !== undefined && known.to !== undefined && day !== undefined ? { days: { of: day, from: known.from, to: known.to } } : {}) } : {}
    // the stock of each day is never added up over the days, here as in an answer
    const last = numberAtLastDays(checked, { key: own.data.key ?? [], fields, title: own.data.title }, { today, ...which })
    answer = await rows.number({ write: (sql) => writeNumber(sql, asked, last, { today }, which), pipeline: () => writeNumberPipeline(asked, last, { today }, which) })
  } catch (error) {
    if (!(error instanceof NotWritten || error instanceof NoLastTime)) throw error
    return none(failed('formula', [], error.message))
  }
  if (!answer.ok) return none(notRun('formula', WHY_NOT[answer.why]))

  // a sum over the rows of a few people says something about them
  const isShown = examples && !checked.columns.some((name) => personal.has(name) || isNever(fields[name]))
  return comparedWith(known, answer.value, { unit, isShown })
}

/** What a number comes to, held against its known answer. `isShown`: it may stand in a sentence. */
export function comparedWith(known: PackageNumber['known'], value: Exact | null, { unit, isShown }: { unit: string | null | undefined; isShown: boolean }): NumberLook {
  const said = (one: string): string => `${grouped(one)}${unit == null ? '' : ` ${unit}`}`
  const comesTo = value === null ? null : written(value, known ? Math.max(SHOWN_DIGITS, digitsOf(known.is)) : SHOWN_DIGITS)
  const numbers: NumberNumbers = { value: comesTo }
  if (!known) {
    const now = value === null ? 'No row counts for it now, so there is no number.' : isShown ? `Over all rows it is ${said(comesTo!)} now.` : ''
    return { results: [passed('formula', [], `${now} Nobody has written down a known answer, so nobody notices when it changes.`.trim())], numbers }
  }
  if (value !== null && isAsWritten(value, known.is)) return { results: [passed('formula'), passed(KNOWN_ANSWER)], numbers }
  const text = value === null
    ? `The known answer is ${said(known.is)}, and there is no number: no row counts for it, or something is divided by zero.`
    : `The known answer is ${said(known.is)}, and it comes out ${isShown ? `at ${said(comesTo!)}` : howFar(value, known.is)}. Either the formula is not the one that gave it, or somebody has changed the data of that time.`
  return { results: [passed('formula'), failed(KNOWN_ANSWER, [{ code: 'other_answer', fields: ['known'], count: 1, of: 1, text }])], numbers }
}

const digitsOf = (number: string): number => number.split('.')[1]?.length ?? 0

/** How far a number is away from the known one, without saying it. */
function howFar(value: Exact, known: string): string {
  const [whole, fraction = ''] = known.replace('-', '').split('.')
  const said: Exact = { over: BigInt(`${whole}${fraction}`), under: 10n ** BigInt(fraction.length) }
  const difference = minus({ ...value, over: value.over < 0n ? -value.over : value.over }, said)
  const isLess = (percent: bigint) => {
    const share = times({ over: difference.over < 0n ? -difference.over : difference.over, under: difference.under }, { over: 100n, under: 1n })
    return share.over * said.under <= percent * said.over * share.under
  }
  const sameSign = value.over < 0n === known.startsWith('-') || value.over === 0n
  return `differently${!sameSign ? '' : isLess(1n) ? ', by less than 1%' : isLess(10n) ? ', by less than 10%' : ', by more than 10%'}`
}
