/**
 * Cells of a spreadsheet, the same for Google Sheets and Excel. A cell holds a text, a number or true and false. A date is a number of days with a
 * format, so whoever reads it needs both.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { timeIn } from './asking.ts'
import { DAY, dateOf, dayAt, dayOf, minuteAt } from './clock.ts'

/** `B` is 1. Null: this is no name of a column. */
export function columnNumber(name: string): number | null {
  if (!/^[A-Z]{1,3}$/i.test(name)) return null
  return [...name.toUpperCase()].reduce((sum, sign) => sum * 26 + sign.charCodeAt(0) - 64, 0) - 1
}
export const columnName = (column: number): string => (column >= 26 ? columnName(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26))

/** "A:F" out of an input, within a table that begins at `from` and has `count` columns. Without it, all of them. */
export function columnsIn(value: Json | undefined, count: number, from = 0): [number, number] {
  if (typeof value !== 'string' || value.trim() === '') return [from, from + count - 1]
  const [, one = '', other = one] = /^\s*([A-Za-z]{1,3})\s*(?::\s*([A-Za-z]{1,3})\s*)?$/.exec(value) ?? []
  const [first, last] = [columnNumber(one), columnNumber(other)]
  if (first === null || last === null || last < first) throw new BadInput('"columns" is such as "A:F".')
  if (first >= from + count || last < from) throw new BadInput(`Here are only the columns ${columnName(from)} to ${columnName(from + count - 1)}.`)
  return [Math.max(first, from), Math.min(last, from + count - 1)]
}

/** Days are counted since 1899-12-30, and the time is a part of the day: https://developers.google.com/workspace/sheets/api/guides/formats#about_date_time_values */
export const FIRST_DAY = 25_569
const two = (value: number): string => String(value).padStart(2, '0')
const clockOf = (seconds: number): string => `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`
/** What it counts with holds no more, and an amount that loses its cents is worse than none. */
const MOST_DIGITS = 15
/** A sheet shows fifteen digits. The rest comes only from counting with halves. */
export const numberOf = (value: number): string => {
  const plain = Number(value.toPrecision(MOST_DIGITS))
  return Math.abs(plain) >= 1e21 || (plain !== 0 && Math.abs(plain) < 1e-6) ? plain.toLocaleString('en', { useGrouping: false, maximumFractionDigits: 20 }) : String(plain)
}

/** What a number shows by its format: a day, a day with its time, a time, or itself. */
export type ShownAs = 'date' | 'moment' | 'time' | 'number'
/** The same text in every language of the sheet: `1234.5`, `2027-03-30`, `2027-03-30T14:00:00`. */
export function numberShown(value: number, as: ShownAs): string {
  const seconds = Math.round((value - Math.floor(value)) * 86_400)
  const day = Math.floor(value) + (seconds === 86_400 ? 1 : 0)
  if (as === 'date') return dateOf(day - FIRST_DAY)
  if (as === 'moment') return `${dateOf(day - FIRST_DAY)}T${clockOf(seconds % 86_400)}`
  if (as === 'time') return clockOf(Math.round(value * 86_400))
  return numberOf(value)
}

export type Kind = 'text' | 'number' | 'date' | 'moment' | 'yesNo'
const KINDS: readonly Kind[] = ['text', 'number', 'date', 'moment', 'yesNo']
/** The value of a cell in the input. A day and a moment are numbers here. Null: it has none, so the cell is to be empty. */
export type Given = { kind: 'text'; value: string } | { kind: 'number' | 'date' | 'moment'; value: number } | { kind: 'yesNo'; value: boolean } | { kind: null; value: null }

/** `where` names the cell for a person. `zone`: a cell knows no place, so a moment is what the clock there shows then. */
export function givenIn(cell: JsonObject, where: string, zone: string, mostSigns: number): Given {
  const given = KINDS.filter((kind) => cell[kind] !== undefined && cell[kind] !== null)
  if (given.length > 1) throw new BadInput(`${where} has more than one value: ${given.join(' and ')}.`)
  const [kind = null] = given
  switch (kind) {
    case null: return { kind, value: null }
    case 'text': {
      const text = String(cell.text)
      if (text.length > mostSigns) throw new BadInput(`${where} has ${text.length} signs, and a cell takes ${mostSigns}.`)
      return { kind, value: text }
    }
    case 'number': {
      const text = String(cell.number).trim()
      if (!/^-?\d+(\.\d+)?$/.test(text)) throw new BadInput(`${where} has no number. Write it with a point and nothing else, such as "1234.5".`)
      if (text.replace(/^-?0*\.?0*|\./g, '').length > MOST_DIGITS) throw new BadInput(`${where} has more than ${MOST_DIGITS} digits, and a spreadsheet keeps no more. Write it as "text".`)
      return { kind, value: Number(text) }
    }
    case 'yesNo': return { kind, value: cell.yesNo === true }
    case 'date': return { kind, value: dayOf(String(cell.date)) + FIRST_DAY }
    case 'moment': {
      const at = timeIn(cell.moment, where)
      return { kind, value: dayAt(at, zone) + FIRST_DAY + minuteAt(at, zone) / (DAY / 60_000) }
    }
  }
}

/** How an input names a column: by its head, or by its letter. `what`: 'The tab "Sheet1"', and `where`: "Row 1". */
export function columnFinder(titles: readonly string[], { width, from = 0, what, where }: { width: number; from?: number; what: string; where: string }): (name: string) => number {
  const known = titles.map((title) => title.trim().toLowerCase())
  return (name) => {
    const wanted = name.trim().toLowerCase()
    const found = known.flatMap((title, at) => (title === wanted && wanted !== '' ? [at] : []))
    if (found.length > 1) throw new BadInput(`Several columns have the name "${name}": ${found.map((at) => columnName(from + at)).join(', ')}. Write the letter of the one that is meant.`)
    const letter = columnNumber(name.trim())
    const column = found[0] ?? (letter === null ? null : letter - from)
    if (column === null || column < 0 || column >= width) throw new BadInput(`${what} has no column "${startOf(name, 100)}". ${where} has the names ${titles.filter((title) => title !== '').slice(0, 40).map((title) => `"${title}"`).join(', ') || 'of no column'}.`)
    return column
  }
}
