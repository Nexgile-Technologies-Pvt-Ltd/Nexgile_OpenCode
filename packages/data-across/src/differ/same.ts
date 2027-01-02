/**
 * Whether two systems say the same about one thing (ONE-5, #2445). The count of what differs, the list of it and every answer ask here, so that none of them calls a difference what another one
 * calls the same. The values come as the plan of a question over several sources gives them: a number with all its digits, a day as `2026-03-01`, a time as `2026-03-01 08:15` by the clock of its table.
 * Pure.
 */
import { clockAt, compare, momentOf, parseDay, parseExact, writeDay } from '@nexgile/agent-spec/expr'
import { isSameUnit, type Columns } from '@nexgile/agent-spec/meanings'
import { even } from '../match/clean/letters.ts'
import { isNoValue, isOnlySpelling } from './spelled.ts'

export type Sort = 'text' | 'number' | 'flag' | 'day' | 'time'
/** What a field of one part holds. */
export interface Held {
  sort: Sort
  /** All amounts are in this one, and all quantities in this unit. Of a field whose rows say it themselves it comes with the value. */
  currency: string | null
  /** It is counted in a unit, such as kg, and no money. */
  isInUnits?: true
  /** By whose clock its times are written. Null: that of UTC. */
  zone: string | null
}
/**
 * `spelling`: the same, written in two ways. `apart`: amounts in two currencies or quantities in two units, of which nobody can say whether they are the same without changing one of them.
 */
export type Said = 'same' | 'spelling' | 'different' | 'apart'

type Field = Columns[string]
/** The column beside it that says in which currency or in which unit each row is. */
export const holderIn = (field: Field | undefined): string | undefined => (field?.type === 'string' ? (field.currency_field ?? field.unit_field) : field?.type === 'integer' ? field.unit_field : undefined)
/** Null: it holds several values in one, or something else that nobody compares, such as an amount whose currency stands in another table. */
export function heldIn(field: Field, zone: string | null): Held | null {
  const plain = { currency: null, zone }
  if (holderIn(field)?.includes('.')) return null
  const ofUnit = (field.type === 'integer' || field.type === 'string') && (field.unit !== undefined || field.unit_field !== undefined) ? { currency: field.unit ?? null, isInUnits: true as const } : {}
  switch (field.type) {
    case 'boolean': return { ...plain, sort: 'flag' }
    case 'integer': return { ...plain, sort: 'number', ...ofUnit }
    case 'string': return {
      ...plain, sort: field.format === 'decimal' ? 'number' : field.format === 'date' ? 'day' : field.format === 'date-time' ? 'time' : 'text', ...(field.format === 'decimal' && { currency: field.currency ?? null, ...ofUnit }),
    }
    default: return null
  }
}

/** Null for what is no value: empty, blanks alone, and what people type into a field that has to be filled. */
export const valueIn = (text: string | null | undefined, sort: Sort): string | null => {
  if (text === null || text === undefined) return null
  if (sort !== 'text') return text === '' ? null : text
  const said = text.trim()
  return said === '' || isNoValue(said) ? null : said
}

const YES: ReadonlySet<string> = new Set(['true', 'yes', 'ja', 'oui', 'tak', 'y', 'j', 't', 'x', '1'])
const NO: ReadonlySet<string> = new Set(['false', 'no', 'nein', 'non', 'nie', 'n', 'f', '0'])
const flagOf = (text: string): boolean | null => { const said = even(text).trim(); return YES.has(said) ? true : NO.has(said) ? false : null }

/** A number that somebody typed: "1.234,50 €", "1,234.50", "12 000". Null: it is none, or it can be two different ones ("1,234"). */
export function typedNumber(text: string): string | null {
  const said = even(text).replace(/[\s'’\u00a0]|[€$£]|\b(?:eur|usd|gbp|chf|pln)\b/gu, '')
  if (/^-?\d+(?:\.\d+)?$/.test(said) && !/^-?\d{1,3}\.\d{3}$/.test(said)) return said
  if (/^-?\d{1,3}(?:\.\d{3})+,\d+$/.test(said) || /^-?\d+,(?:\d{1,2}|\d{4,})$/.test(said) || /^-?\d{1,3}(?:\.\d{3}){2,}$/.test(said)) return said.replaceAll('.', '').replace(',', '.')
  if (/^-?\d{1,3}(?:,\d{3})+\.\d+$/.test(said) || /^-?\d{1,3}(?:,\d{3}){2,}$/.test(said)) return said.replaceAll(',', '')
  return null
}
const isSameNumber = (one: string, other: string): boolean => { const [a, b] = [parseExact(one), parseExact(other)]; return a !== null && b !== null && compare(a, b) === 0 }

/** "01.03.2020", "3/1/2020": of two ways to read it both count, because nobody can say which one was meant. */
function daysTyped(text: string): string[] {
  const iso = /^\s*(\d{4})-?(\d{2})-?(\d{2})(?:[T\s].*)?$/.exec(text)
  if (iso) return [`${iso[1]}-${iso[2]}-${iso[3]}`]
  const other = /^\s*(\d{1,2})[./\s-](\d{1,2})[./\s-](\d{4})(?:\s.*)?$/.exec(text)
  if (!other) return []
  const [one, two] = [other[1]!.padStart(2, '0'), other[2]!.padStart(2, '0')]
  return [`${other[3]}-${two}-${one}`, `${other[3]}-${one}-${two}`]
}

const TIME = /^(\d{4,}-\d\d-\d\d) (\d\d):(\d\d)$/
const MINUTE = 60_000_000_000n
const clockOf = (zone: string | null): string => zone ?? 'UTC'
/** Minutes since 1970, by the clock on the wall. */
function wallOf(time: string): bigint | null {
  const found = TIME.exec(time)
  const day = found && parseDay(found[1]!)
  return day === null || day === undefined ? null : BigInt(day) * 1_440n + BigInt(Number(found![2]) * 60 + Number(found![3]))
}
/** So many minutes the clock of this zone is before that of UTC at this time of it. */
function aheadAt(wall: bigint, zone: string | null): bigint {
  if (zone === null || zone === 'UTC') return 0n
  const day = wall >= 0n ? wall / 1_440n : (wall - 1_439n) / 1_440n
  return wall - momentOf({ day: Number(day), time: (wall - day * 1_440n) * MINUTE }, zone).moment / MINUTE
}
function times(one: string, other: string, [from, to]: readonly [string | null, string | null]): Said {
  const [a, b] = [wallOf(one), wallOf(other)]
  if (a === null || b === null) return 'different'
  const [aheadOfA, aheadOfB] = [aheadAt(a, from), aheadAt(b, to)]
  if (a - aheadOfA === b - aheadOfB) return 'same'
  // one of them keeps the time of a clock and does not say of which
  const apart = a - b
  return [0n, aheadOfA, -aheadOfA, aheadOfB, -aheadOfB].includes(apart) ? 'spelling' : 'different'
}
/** A day and a time of it: the same when it is that day by one of the clocks. */
function dayAndTime(day: string, time: string, zone: string | null, zoneOfDay: string | null): Said {
  if (time.slice(0, time.indexOf(' ')) === day) return 'same'
  const wall = wallOf(time)
  if (wall === null) return 'different'
  const moment = (wall - aheadAt(wall, zone)) * MINUTE
  return ['UTC', clockOf(zoneOfDay)].some((one) => writeDay(clockAt(moment, one).day) === day) ? 'spelling' : 'different'
}

/** Two values, neither of them empty (`valueIn`), and the currency or the unit that stands beside each in its row. */
export type Compare = (one: string, other: string, currencies?: readonly [string | null, string | null]) => Said

/** To be made once for two fields, and called for each of their records. */
export function comparing(left: Held, right: Held): Compare {
  const zones = [left.zone, right.zone] as const
  const sorts = new Set([left.sort, right.sort])
  const textIn = (one: string, other: string): string => (left.sort === 'text' ? one : other)
  const otherIn = (one: string, other: string): string => (left.sort === 'text' ? other : one)
  const plain = ((): ((one: string, other: string) => Said) => {
    if (sorts.size === 1) {
      switch (left.sort) {
        case 'number': return (one, other) => (isSameNumber(one, other) ? 'same' : 'different')
        case 'time': return (one, other) => times(one, other, zones)
        case 'text': return (one, other) => (one.normalize('NFC') === other.normalize('NFC') ? 'same' : isOnlySpelling(one, other) ? 'spelling' : 'different')
        default: return () => 'different'
      }
    }
    if (sorts.has('day') && sorts.has('time')) return (one, other) => (left.sort === 'day' ? dayAndTime(one, other, right.zone, left.zone) : dayAndTime(other, one, left.zone, right.zone))
    if (sorts.has('flag')) return (one, other) => { const [a, b] = [flagOf(one), flagOf(other)]; return a !== null && a === b ? 'spelling' : 'different' }
    if (sorts.has('number') && sorts.has('text')) return (one, other) => { const number = typedNumber(textIn(one, other)); return number !== null && isSameNumber(number, otherIn(one, other)) ? 'spelling' : 'different' }
    if (sorts.has('text')) return (one, other) => (daysTyped(textIn(one, other)).includes(otherIn(one, other).slice(0, 10)) ? 'spelling' : 'different')
    return () => 'different'
  })()
  const isMoney = left.sort === 'number' && right.sort === 'number'
  const isOne = left.isInUnits || right.isInUnits ? isSameUnit : (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase()
  return (one, other, currencies) => {
    if (isMoney) {
      const [a, b] = [currencies?.[0] ?? left.currency, currencies?.[1] ?? right.currency]
      if (a !== null && b !== null && !isOne(a, b)) return 'apart'
    }
    return one === other ? 'same' : plain(one, other)
  }
}
