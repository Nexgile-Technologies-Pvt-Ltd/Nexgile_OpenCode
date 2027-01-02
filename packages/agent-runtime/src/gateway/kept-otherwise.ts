/**
 * The business system says "done", and something else stands there than what was sent: a text that it has cut, an amount that it has rounded, a day that its clock has moved
 * (docs/agents/kept-otherwise.md). The read that looks whether an action has happened has the record in its hand anyway, so what was sent is held against it. What is pure of it
 * is in this file.
 *
 * By the name alone nobody knows that two fields mean the same: the `amount` of a refund is not that of its invoice. So a field of the same name counts only when the one value
 * is clearly made of the other. Where the package says what has to be the same (`check.same`), and where `check.expect` compares a field itself, every difference counts.
 */
import { shortText } from '@nexgile/agent-spec/cut'
import { type CheckedExpression, type Expr, evaluate, type ExprValues } from '@nexgile/agent-spec/expr'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, KeptHow, KeptOtherwise } from '../contracts/index.ts'
import { canonicalJson, compareAmounts, isAmount } from '../ledger/index.ts'
import { at, comparedWith } from './changed-back.ts'
import { lettersOf, unified } from './text-end.ts'

/** What a field is, for what follows from a difference: about money, a day and the number of something a person is asked to look. */
type Kind = 'money' | 'number' | 'day' | 'moment' | 'hour' | 'code' | 'text' | 'truth' | 'list'

export interface FieldKept extends KeptOtherwise {
  /** What stands there now, for whoever looks at it. Null: nothing, or nobody may see it. */
  now: string | null
}

export interface KeptThere {
  fields: FieldKept[]
  /** The texts that stand there whole, with their lengths: a system that once cut them takes more now. */
  whole: Array<{ field: string; letters: number }>
}

/** A shorter text that begins like a longer one can be another word. */
const LEAST_LETTERS = 4
/** Who keeps a text of this length whole says nothing about where it cuts. */
const WORTH_KNOWING = 10
const MOST_SHOWN = 200
const MOST_FIELDS = 50
const FACTORS = [100, 1_000] as const
const HOUR = 60
/** Between the time zones with the greatest distance. */
const MOST_HOURS = 14
/** What a number of a computer holds exactly. */
const EXACT_DIGITS = 15

/** What the package says about the read after an action. */
export interface Compared {
  input: ObjectData
  expect: Expr
  same: ReadonlyMap<string, CheckedExpression>
  mayDiffer: ReadonlySet<string>
}

/**
 * `sent`: what the system got. `seen`: what the read shows of it. `signed`: the same with signs in place of hidden values, null when nobody may see it. `isDone: false`: the
 * check says that it is not there, so a field that the package compares can just be the old one, and only clear signs count.
 */
export function keptThere({ input, expect, same, mayDiffer }: Compared, values: ExprValues & { input: JsonObject; output: Json }, signed: Json, { timeZone, isDone }: { timeZone: string; isDone: boolean }): KeptThere {
  const { input: sent, output: seen } = values
  const found: KeptThere = { fields: [], whole: [] }
  const named = new Map(comparedWith(expect).map(({ input: field, output }) => [field.join('.'), output]))
  const hold = (field: string, schema: DataSchema, value: Json, now: Json | undefined, shown: Json | undefined, isNamed: boolean, currency: string | null): void => {
    if (found.fields.length >= MOST_FIELDS || now === undefined || value === null || value === '') return
    const one = compared(schema, value, now, { isNamed, timeZone, currency })
    // before it is done there, nothing stands there yet
    if (!isDone && one !== null && one !== 'same' && one.how === 'empty') return
    if (one === 'same') {
      if (typeof value === 'string' && kindOf(schema, value, currency) === 'text' && value.length >= WORTH_KNOWING) found.whole.push({ field, letters: lettersOf(value) })
    } else if (one !== null) found.fields.push({ field, how: one.how, by: one.by ?? null, isForPerson: one.isForPerson, now: shownAs(shown) })
  }
  const walk = (schema: ObjectData, value: JsonObject, now: Json | undefined, shown: Json | undefined, path: readonly string[], depth: number): void => {
    for (const [name, one] of Object.entries(schema.properties)) {
      const given = Object.hasOwn(value, name) ? value[name]! : null
      const field = [...path, name].join('.')
      if (given === null || (path.length === 0 && mayDiffer.has(name))) continue
      const currency = currencyOf(one, value)
      const by = path.length === 0 ? same.get(name) : undefined
      if (by) {
        hold(field, one, given, valueOf(by, values), signed === null ? null : valueOf(by, { ...values, output: signed }), isDone, currency)
        continue
      }
      const compared = named.get(field)
      if (compared !== undefined) hold(field, one, given, there(seen, compared), signed === null ? null : there(signed, compared), isDone, currency)
      else if (one.type === 'object') {
        if (depth < 3 && isObject(given) && isObject(own(now, name))) walk(one, given, own(now, name), own(shown, name), [...path, name], depth + 1)
      } else if (one.type !== 'array' && isDone) hold(field, one, given, own(now, name), own(shown, name), false, currency)
    }
  }
  walk(input, sent, recordIn(seen, input), signed === null ? null : recordIn(signed, input), [], 0)
  return found
}

/** What an expression gives. Undefined: it cannot be worked out, as with a part of a record that the system leaves out. */
function valueOf(by: CheckedExpression, values: ExprValues & { output: Json }): Json | undefined {
  if (by.expr.kind === 'reference' && by.expr.reference.root === 'output') return plainOf(there(values.output, by.expr.reference.path))
  const found = evaluate(by, values)
  return found.ok ? plainOf(found.value as Json) : undefined
}
/** The field at this place, or undefined when the answer has none there. */
const there = (value: Json, path: readonly string[]): Json | undefined => path.reduce<Json | undefined>((now, name) => own(now, name), value)

const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (value: Json | undefined, name: string): Json | undefined => (isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined)
/** A money of an expression is an amount with its currency. */
const plainOf = (value: Json | undefined): Json | undefined => (isObject(value) && Object.keys(value).length === 2 && typeof value.amount === 'string' && typeof value.currency === 'string' ? value.amount : value)
const shownAs = (value: Json | undefined): string | null => {
  if (value === undefined || value === null || value === '') return null
  const text = typeof value === 'string' ? value : canonicalJson(value)
  return shortText(text, MOST_SHOWN)
}

/** The record in the answer: itself, or the one thing in it, as in `{ invoice: { … } }` and in `{ items: [{ … }] }`. Of several nobody can tell which one it is. */
function recordIn(seen: Json, input: ObjectData): Json | undefined {
  if (!isObject(seen)) return Array.isArray(seen) && seen.length === 1 ? seen[0] : undefined
  if (Object.keys(input.properties).some((name) => Object.hasOwn(seen, name))) return seen
  const inside = Object.values(seen).filter((one) => isObject(one) || (Array.isArray(one) && one.some(isObject)))
  const [only] = inside
  return inside.length !== 1 ? seen : Array.isArray(only) ? (only.length === 1 ? only[0] : undefined) : only
}

function currencyOf(schema: DataSchema, beside: JsonObject): string | null {
  if (schema.type !== 'string') return null
  const named = schema.currency ?? (schema.currency_field === undefined ? undefined : beside[schema.currency_field])
  return typeof named === 'string' ? named : schema.currency_field === undefined ? null : ''
}

/** Nobody writes a telephone number or an account as a number that is counted with. */
const IS_CODE = /^(?=(?:.*\d){4})[\p{L}\d][\p{L}\d ./_-]*$/u

function kindOf(schema: DataSchema, value: Json, currency: string | null): Kind | null {
  switch (schema.type) {
    case 'integer': return 'number'
    case 'boolean': return 'truth'
    case 'array': return 'list'
    case 'string': break
    default: return null
  }
  if (typeof value !== 'string') return null
  switch (schema.format) {
    case 'decimal': return currency === null ? 'number' : 'money'
    case 'date': return 'day'
    case 'date-time': return 'moment'
    case 'time': return 'hour'
    case 'file': case 'sql': case 'openapi': return null
    case 'uri': return 'text'
    case undefined: return IS_CODE.test(value) && !/\p{L}{3}.*\p{L}{3}/u.test(value) ? 'code' : 'text'
    // an address, and the numbers that have a check of their own, such as an IBAN
    default: return 'code'
  }
}

interface Difference {
  how: KeptHow
  by?: number
  isForPerson: boolean
}
interface Around {
  isNamed: boolean
  timeZone: string
  currency: string | null
}

/** `same`: it stands there as it was sent. Null: it does not, and nobody can tell whether it should. */
function compared(schema: DataSchema, sent: Json, seen: Json, { isNamed, timeZone, currency }: Around): Difference | 'same' | null {
  const kind = kindOf(schema, sent, currency)
  if (kind === null) return null
  const isForPerson = kind !== 'text' && kind !== 'truth' && kind !== 'list'
  if (canonicalJson(sent) === canonicalJson(seen)) return 'same'
  if (seen === null || seen === '' || (Array.isArray(seen) && seen.length === 0)) return kind === 'truth' ? null : { how: 'empty', isForPerson: isForPerson && isNamed }
  const sign = kind === 'truth' || kind === 'list' ? null : signOf(kind, String(sent), typeof seen === 'object' ? null : String(seen), { timeZone, currency })
  // one piece and a hundred pieces are two numbers of the same name
  if (sign !== null && sign !== 'same' && kind === 'number' && !isNamed && (sign.how === 'larger' || sign.how === 'smaller') && digitsOf(String(sent)) < 2) return null
  if (sign !== null) return sign === 'same' ? 'same' : { isForPerson, ...sign }
  if (kind === 'list' && isSameList(sent, seen)) return 'same'
  return isNamed ? { how: 'other', isForPerson } : null
}

/** How many digits say something: 12 has two, and 1200 too. */
const digitsOf = (number: string): number => number.replace(/\D/g, '').replace(/^0+|0+$/g, '').length

/** In another order it is the same list. */
const isSameList = (sent: Json, seen: Json): boolean => Array.isArray(sent) && Array.isArray(seen) && canonicalJson(sent.map(canonicalJson).sort()) === canonicalJson(seen.map(canonicalJson).sort())

type Sign = { how: KeptHow; by?: number; isForPerson?: boolean } | 'same' | null

function signOf(kind: Kind, sent: string, seen: string | null, { timeZone, currency }: { timeZone: string; currency: string | null }): Sign {
  if (seen === null) return null
  switch (kind) {
    case 'money': case 'number': return numberSign(sent, seen, currency)
    case 'day': return daySign(sent, seen, timeZone)
    case 'moment': return momentSign(sent, seen, timeZone)
    case 'hour': return hourSign(sent, seen)
    case 'code': return codeSign(sent, seen)
    default: return textSign(sent, seen)
  }
}

// --- Numbers ---------------------------------------------------------------------------------------------------------------------------------

const size = (amount: string): string => amount.replace(/^[-+]/, '')
/** Moves the point: "12.5" by 2 is "1250", and by -2 "0.125". */
function moved(amount: string, places: number): string {
  const [whole = '0', part = ''] = amount.split('.')
  const digits = places > 0 ? `${whole}${part.padEnd(places, '0')}` : `${whole.padStart(1 - places, '0')}${part}`
  const point = places > 0 ? whole.length + places : digits.length - part.length + places
  return trimmed(`${digits.slice(0, point) || '0'}.${digits.slice(point)}`)
}
const trimmed = (amount: string): string => {
  const [whole = '0', part = ''] = amount.split('.')
  const rest = part.replace(/0+$/, '')
  return `${whole.replace(/^0+(?=\d)/, '')}${rest === '' ? '' : `.${rest}`}`
}

function numberSign(given: string, seen: string, currency: string | null): Sign {
  if (!isAmount(given)) return null
  const digits = asPlainNumber(seen)
  if (digits === null) return null
  // who refunds 5 says so with 5 or with -5
  const [sent, there] = [trimmed(size(given)), trimmed(size(digits))]
  if (sent === there) return 'same'
  for (const factor of FACTORS) {
    const places = String(factor).length - 1
    if (there !== '0' && moved(sent, places) === there) return { how: 'larger', by: factor }
    if (there !== '0' && moved(sent, -places) === there) return { how: 'smaller', by: factor }
  }
  const [decimals, kept] = [decimalsOf(sent), decimalsOf(there)]
  for (let places = kept; places < decimals; places++) if (roundedTo(sent, places).includes(there)) return { how: 'rounded', isForPerson: isMuch(sent, there, currency) }
  return null
}

const decimalsOf = (amount: string): number => amount.split('.')[1]?.length ?? 0
/** Cut and rounded: some systems do the one, and some the other. */
function roundedTo(amount: string, places: number): string[] {
  const [whole = '0', part = ''] = amount.split('.')
  const below = `${whole}${part.slice(0, places)}`
  const above = String(BigInt(below) + 1n).padStart(below.length, '0')
  return [below, above].map((digits) => trimmed(places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`))
}

/** Of money, what somebody would miss: a cent. Of a number, a half of a hundredth of it. */
function isMuch(sent: string, there: string, currency: string | null): boolean {
  const [a, b] = [Number(sent), Number(there)]
  const distance = Math.abs(a - b)
  return currency === null ? distance > a / 200 : distance >= 10 ** -fractionOf(currency) * 0.999
}
function fractionOf(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/** "1.23457E+11" of a table, and a plain amount. Null: no number. */
function asPlainNumber(text: string): string | null {
  const bare = text.trim()
  if (isAmount(bare)) return bare
  return SCIENTIFIC.test(bare) && Math.abs(Number(bare)) < 1e21 ? BigInt(Math.round(Number(bare))).toString() : null
}
const SCIENTIFIC = /^[-+]?\d(?:[.,]\d+)?[eE]\+?\d{1,2}$/

// --- Days and times --------------------------------------------------------------------------------------------------------------------------

const DAY = /^(\d{4})-(\d\d)-(\d\d)/
const MOMENT = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(:\d\d)?(?:\.\d+)?\s?(Z|[+-]\d\d:?\d\d)?$/i
const dayMs = 86_400_000

const numberOfDay = (day: string): number => Date.parse(`${day}T00:00:00Z`) / dayMs

/** The days that a text can mean: the one that is written in it, and for a moment also the one that the clock of the run shows then. */
function daysOf(text: string, timeZone: string): string[] {
  const day = DAY.exec(text)?.[0]
  if (day === undefined) return []
  const moment = MOMENT.exec(text)
  if (!moment?.[4]) return [day]
  return [...new Set([day, localDay(text.replace(' ', 'T'), timeZone) ?? day])]
}
function localDay(moment: string, timeZone: string): string | null {
  const date = new Date(moment)
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function betweenDays(sent: string, days: readonly string[]): Sign {
  if (days.includes(sent)) return 'same'
  const swapped = sent.replace(DAY, '$1-$3-$2')
  if (swapped !== sent && days.includes(swapped)) return { how: 'day_month' }
  const apart = days.map((day) => numberOfDay(day) - numberOfDay(sent)).find((by) => Math.abs(by) === 1)
  return apart === undefined ? null : { how: 'day', by: apart }
}

function daySign(sent: string, seen: string, timeZone: string): Sign {
  const days = daysOf(seen.trim(), timeZone)
  if (!DAY.test(sent) || days.length === 0) return null
  // one that has a time was made of midnight in one zone and is read in another one: then the day of the run is the right one
  return betweenDays(sent, days)
}

function momentSign(sent: string, seen: string, timeZone: string): Sign {
  const [from, to] = [MOMENT.exec(sent), MOMENT.exec(seen.trim())]
  if (!from) return null
  if (!to) {
    const days = daysOf(seen.trim(), timeZone)
    const given = daysOf(sent, timeZone)
    return days.length !== 1 || seen.trim().length !== 10 ? null : given.includes(days[0]!) ? 'same' : betweenDays(given.at(-1)!, days)
  }
  const wall = (moment: RegExpExecArray): number => Date.parse(`${moment[1]}T${moment[2]}:00Z`) / 60_000
  const instant = (moment: RegExpExecArray): number => wall(moment) - offsetOf(moment[4])
  // without a zone it can be meant by the clock of the sender, by that of the run, or by Greenwich
  const meant = from[4] && to[4] ? [instant(from)] : from[4] ? [wall(from), instant(from), ...wallIn(sent, timeZone)] : [wall(from)]
  const there = from[4] && to[4] ? instant(to) : to[4] && !from[4] ? [wall(to), instant(to), ...wallIn(seen.trim(), timeZone)] : [wall(to)]
  const all = [there].flat()
  if (meant.some((one) => all.includes(one))) return 'same'
  const by = all[0]! - meant[0]!
  if (by % 15 !== 0 || Math.abs(by) > MOST_HOURS * HOUR) return to[1] !== undefined && from[1] !== undefined && from[2] === to[2] ? betweenDays(from[1], [to[1]]) : null
  return { how: 'time', by }
}
const offsetOf = (zone: string | undefined): number => {
  if (zone === undefined || zone.toUpperCase() === 'Z') return 0
  const [hours, minutes] = [Number(zone.slice(1, 3)), Number(zone.slice(-2))]
  return (zone.startsWith('-') ? -1 : 1) * (hours * HOUR + minutes)
}
/** What the clock of the run shows then, in minutes. */
function wallIn(moment: string, timeZone: string): number[] {
  const date = new Date(moment.replace(' ', 'T'))
  if (Number.isNaN(date.getTime())) return []
  const text = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
  const at = Date.parse(`${text.replace(' ', 'T')}:00Z`)
  return Number.isNaN(at) ? [] : [at / 60_000]
}

const CLOCK = /^(\d\d):(\d\d)/
function hourSign(sent: string, seen: string): Sign {
  const [from, to] = [CLOCK.exec(sent), CLOCK.exec(seen.trim())]
  if (!from || !to) return null
  const by = (Number(to[1]) - Number(from[1])) * HOUR + Number(to[2]) - Number(from[2])
  return by === 0 ? 'same' : by % HOUR === 0 && Math.abs(by) <= MOST_HOURS * HOUR ? { how: 'time', by } : null
}

// --- Texts ----------------------------------------------------------------------------------------------------------------------------------

const isSameText = (sent: string, seen: string): boolean => sent === seen || sent.toLowerCase() === seen.toLowerCase()

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
/** A system that keeps a text as a page gives it back as one. */
const withoutMarks = (text: string): string => unified(text.replace(/<br\s*\/?>|<\/p>/giu, '\n').replace(/<\/?[a-z][^<>]*>/giu, '').replace(/&(?:#(\d{1,6})|([a-z]+));/giu, (whole, number: string | undefined, name: string | undefined) => (number !== undefined ? String.fromCodePoint(Math.min(Number(number), 0x10ffff)) : (ENTITIES[name!.toLowerCase()] ?? whole))))

function textSign(given: string, there: string): Sign {
  const [sent, seen] = [unified(given), unified(there)]
  if (isSameText(sent, seen) || isSameText(withoutMarks(sent), withoutMarks(there))) return 'same'
  return isSpelledOut(sent, seen) ? 'same' : lostLetters(sent, seen) ? { how: 'letters' } : cutSign(sent, seen)
}

/** "…" that the system has put behind what it kept. */
const DOTS = /\s*(?:\.\.\.|…)$/u

function cutSign(sent: string, seen: string): Sign {
  const kept = [...(DOTS.test(seen) && !DOTS.test(sent) ? seen.replace(DOTS, '') : seen)]
  const whole = [...sent]
  if (kept.length < LEAST_LETTERS || kept.length >= whole.length) return null
  const begins = whole.slice(0, kept.length).join('')
  const text = kept.join('')
  return isSameText(begins, text) || (kept.length >= WORTH_KNOWING && lostLetters(begins, text)) ? { how: 'cut', by: kept.length } : null
}

const SPELLED: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', æ: 'ae', ø: 'oe', å: 'aa', œ: 'oe' }
/** "Juergen" for "Jürgen" is how many systems have to write it, and everybody reads it. */
const isSpelledOut = (sent: string, seen: string): boolean => sent.toLowerCase().replace(/[äöüßæøåœ]/gu, (letter) => SPELLED[letter]!) === seen.toLowerCase()

const LOST = new Set(['?', '\uFFFD', '¿', '□', '_', ' '])
const PLAIN = /^[\x20-\x7e]$/

/** Whether letters beyond those of English were lost or became others: "J?rgen", "JÃ¼rgen", "Jrgen", "Jurgen". */
export function lostLetters(sent: string, seen: string): boolean {
  const [whole, kept] = [[...sent], [...seen]]
  if (whole.every((letter) => PLAIN.test(letter))) return false
  if (whole.length === kept.length && whole.every((letter, index) => letter === kept[index] || (!PLAIN.test(letter) && LOST.has(kept[index]!)))) return true
  if (unified(whole.filter((letter) => PLAIN.test(letter)).join('')) === seen) return true
  if (sent.normalize('NFD').replace(/\p{M}/gu, '') === seen) return true
  return readWrongly(sent) === seen || readWrongly(sent, 'latin1') === seen
}
/** The bytes of a text, read with the table of another time. */
const readWrongly = (text: string, table: 'windows-1252' | 'latin1' = 'windows-1252'): string => unified(table === 'latin1' ? Buffer.from(text, 'utf8').toString('latin1') : new TextDecoder('windows-1252').decode(Buffer.from(text, 'utf8')))

// --- Numbers of something: an account, an order, an address --------------------------------------------------------------------------------------

const bare = (code: string): string => code.replace(/[\s./_-]+/gu, '').toUpperCase()

function codeSign(given: string, there: string): Sign {
  const [sent, seen] = [bare(given), bare(there)]
  if (sent === seen) return 'same'
  if (sent.replace(/^0+/, '') === seen || (/^0\d/.test(sent) && sent.replace(/^0+/, '') === seen.replace(/^0+/, ''))) return { how: 'zeros' }
  if (/^\d+$/.test(sent)) {
    const plain = SCIENTIFIC.test(there.trim()) ? asPlainNumber(there) : /^\d+$/.test(seen) ? seen : null
    if (plain !== null && plain.length === sent.length && plain !== sent) {
      if (SCIENTIFIC.test(there.trim()) && plain.slice(0, 3) === sent.slice(0, 3)) return { how: 'digits' }
      if (sent.length > EXACT_DIGITS && plain.slice(0, EXACT_DIGITS) === sent.slice(0, EXACT_DIGITS)) return { how: 'digits' }
    }
  }
  const cut = cutSign(unified(given), unified(there))
  return cut ?? (lostLetters(unified(given), unified(there)) ? { how: 'letters' } : null)
}

// --- What is known from before --------------------------------------------------------------------------------------------------------------------

/** One thing that a system does with a field of an action, as it was seen before. */
export interface KnownToKeep {
  field: string
  how: KeptHow
  by: number | null
  times: number
  lastAt: Date
}

/** Whether what is about to be sent would be kept otherwise too, as far as it can be told from the last times. `letters`: how many of them. */
export function wouldMeet(known: KnownToKeep, input: JsonObject): { letters: number } | null {
  const value = at(input, known.field.split('.'))
  if (value === null || value === '' || typeof value === 'object') return null
  const text = String(value)
  const letters = lettersOf(text)
  switch (known.how) {
    case 'cut': return known.by !== null && letters > known.by ? { letters } : null
    case 'letters': return [...text].some((letter) => !PLAIN.test(letter) && !/\s/u.test(letter)) ? { letters } : null
    case 'rounded': return isAmount(text) && decimalsOf(trimmed(size(text))) > 0 ? { letters } : null
    case 'zeros': return /^\D*0/.test(text) ? { letters } : null
    case 'digits': return /\d{12}/.test(bare(text)) ? { letters } : null
    case 'day_month': return DAY.test(text) && Number(text.slice(8, 10)) <= 12 && text.slice(5, 7) !== text.slice(8, 10) ? { letters } : null
    default: return { letters }
  }
}

// --- Words for an agent ---------------------------------------------------------------------------------------------------------------------------

const apart = (minutes: number): string => {
  const size = Math.abs(minutes)
  return size % HOUR === 0 ? `${size / HOUR} ${size === HOUR ? 'hour' : 'hours'}` : `${size} minutes`
}

/** One field, in words that hold no value of it. */
export function keptWords({ field, how, by }: KeptOtherwise): string {
  switch (how) {
    case 'cut': return `of "${field}" it has kept the first ${by} characters only`
    case 'letters': return `letters of "${field}" were lost or became others, such as ä or é`
    case 'rounded': return `"${field}" is rounded`
    case 'larger': return `"${field}" is ${by} times as large`
    case 'smaller': return `"${field}" is ${by} times smaller`
    case 'day': return `"${field}" is a day ${by !== null && by < 0 ? 'earlier' : 'later'}`
    case 'day_month': return `the day and the month of "${field}" have changed places`
    case 'time': return `"${field}" is ${apart(by ?? 0)} ${by !== null && by < 0 ? 'earlier' : 'later'}`
    case 'zeros': return `the zeros in front of "${field}" are gone`
    case 'digits': return `the last digits of "${field}" are others`
    case 'empty': return `"${field}" is empty`
    case 'other': return `"${field}" says something else`
  }
}

/** What an agent hears with the result: in one sentence, and what follows from it. */
export function noteOfKept(fields: readonly KeptOtherwise[]): string {
  return `It was done, and something else stands there than what was sent: ${fields.map(keptWords).join('; ')}. Say what stands there, and not what was sent. Put it right when you can.`
}
/** The same for an action of which the check says that it is not there. */
export const notThereWords = (fields: readonly KeptOtherwise[]): string => (fields.length === 0 ? '' : ` What it shows looks like a mistake on the way: ${fields.map(keptWords).join('; ')}.`)

/** What an agent hears before a text is sent of which the end would be lost. */
export function tellOfCut(cuts: ReadonlyArray<{ field: string; by: number; letters: number; day: string }>): string {
  const each = cuts.map(({ field, by, letters, day }) => `This system keeps only the first ${by} characters of "${field}", as it showed on ${day}, and yours has ${letters}.`)
  return `${each.join(' ')} Nothing has happened. Write it so that it fits, or so that what matters stands at the beginning. If it has to go as it is, ask for the same once more.`
}

export const WOULD_BE_CUT = 'would_be_cut'
