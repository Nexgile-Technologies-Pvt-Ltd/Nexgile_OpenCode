/**
 * The rows of a table that came as a text (CSV), as the objects that the package names. A table does not say of itself which columns it has in
 * which order, so nothing is guessed: a title that is not there, a row with too many values and a title that stands there twice are no answer.
 * The messages name what the package wrote, and never what the system did. (docs/agents/xml.md)
 */
import { csvRows, type CsvRow } from '@nexgile/agent-spec/expr'
import type { CsvAnswer, DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { fieldOfName, valueOfText } from '@nexgile/agent-spec/xml'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'

export interface Rows {
  rows: JsonObject[]
  /** There are more than the package wants. */
  more: boolean
}

/** Spreadsheet programs write the sign between two values into a line of its own, for each other. */
const SEPARATOR_LINE = /^\ufeff?sep=.\r?\n/i
const titleOf = (cell: string): string => cell.replaceAll(/[\s\u00a0]+/g, ' ').trim()

export function* rowsOf(text: string, { separator = ',', columns, decimal_sign = '.', limit }: CsvAnswer, schema: DataSchema | null, system: string): Generator<void, Rows> {
  const bad = (what: string) => new CallFailure('unusable', 'bad_answer', `The answer of ${system} is not the table that the package names: ${what}.`)
  const row: ObjectData | null = schema?.type === 'array' && schema.items.type === 'object' ? schema.items : null
  const work = csvRows(text.replace(SEPARATOR_LINE, ''), separator === 'tab' ? '\t' : separator)
  const next = (): CsvRow | null => {
    const { done, value } = work.next()
    if (!done) return value
    if (value !== null) throw bad(value)
    return null
  }

  const isAsked = (name: string) => row === null || Object.hasOwn(row.properties, name)
  /** For each column in its order the fields that it gives. Nobody has to ask for one, and two fields can take the same. */
  let fields: string[][]
  if (Array.isArray(columns)) fields = columns.map((name) => (isAsked(name) ? [name] : []))
  else {
    const titles = next()?.cells.map(titleOf)
    // a file without anything in it has no rows
    if (!titles) return { rows: [], more: false }
    if (columns === undefined) {
      const names = titles.map(fieldOfName)
      const twice = names.find((name, index) => isAsked(name) && names.indexOf(name) !== index)
      if (twice !== undefined) throw bad(`more than one column is called "${twice}"`)
      fields = names.map((name) => (isAsked(name) ? [name] : []))
    } else {
      fields = titles.map(() => [])
      for (const [name, wanted] of Object.entries(columns)) {
        const places = titles.flatMap((title, index) => (title === titleOf(wanted) ? [index] : []))
        if (places.length !== 1) throw bad(places.length === 0 ? `it has no column "${wanted}"` : `more than one column is called "${wanted}"`)
        fields[places[0]!]!.push(name)
      }
    }
  }

  const rows: JsonObject[] = []
  for (;;) {
    if (rows.length === limit) {
      let isMore: boolean
      try {
        isMore = next() !== null
      } catch {
        // there is something, and nobody asked for it
        isMore = true
      }
      return { rows, more: isMore }
    }
    const one = next()
    if (one === null) return { rows, more: false }
    const extra = one.cells.length - fields.length
    // a comma within an amount without quotes moves everything behind it to another column
    if (extra > 0 && one.cells.slice(-extra).some((cell) => cell.trim() !== '')) throw bad(`the row in line ${one.line} has ${one.cells.length} values for ${fields.length} ${fields.length === 1 ? 'column' : 'columns'}`)
    const value: JsonObject = {}
    fields.forEach((names, index) => {
      const cell = one.cells[index]
      if (cell === undefined) return
      for (const name of names) {
        const field = row?.properties[name]
        const found: Json | undefined = field ? valueOfText(plainNumber(cell, field, decimal_sign), field) : cell
        if (found !== undefined) Object.defineProperty(value, name, { value: found, enumerable: true, configurable: true, writable: true })
      }
    })
    rows.push(value)
    if (rows.length % 200 === 0) yield
  }
}

/** Between the thousands stand a point, a comma, a space or an apostrophe, always with three digits behind it. */
const NUMBER = { '.': /^([+-]?)(\d{1,3}(?:([,'\u2019 \u00a0\u202f])\d{3})(?:\3\d{3})*|\d*)(?:\.(\d*))?(-?)$/, ',': /^([+-]?)(\d{1,3}(?:([.'\u2019 \u00a0\u202f])\d{3})(?:\3\d{3})*|\d*)(?:,(\d*))?(-?)$/ } as const

/** `1.234,50` as `1234.50`, where a number belongs. A text that is no such number stays, and does not fit. Some programs write the minus at the end. */
function plainNumber(cell: string, schema: DataSchema, sign: '.' | ','): string {
  const isNumber = schema.type === 'integer' || (schema.type === 'string' && schema.format === 'decimal')
  if (!isNumber) return cell
  const [, before = '', whole = '', , fraction, behind = ''] = NUMBER[sign].exec(cell.trim()) ?? []
  if (whole === '' && !fraction) return cell.trim() === '' ? '' : unread(cell, sign)
  if (before !== '' && behind !== '') return unread(cell, sign)
  return `${before || behind}${whole.replaceAll(/\D/g, '') || '0'}${fraction ? `.${fraction}` : ''}`
}

/** With "," in front of the cents, "1.5" is no number, and it must not be taken for one and a half. */
const unread = (cell: string, sign: '.' | ','): string => (sign === ',' && /^[+-]?[\d.]+$/.test(cell.trim()) ? `"${cell.trim()}"` : cell)
