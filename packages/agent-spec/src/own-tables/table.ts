/**
 * A table of a package as its business object describes it: the texts of its files, row by row, each value held against the type of its field. The check
 * of a package asks whether everything fits, and the Runtime takes the values.
 */
import { MOST_FILE_ROWS } from '../data-step/rows.ts'
import { parseDay, parseMoment } from '../expr/dates.ts'
import type { DataSchema } from '../schema/data.ts'
import type { ColumnType } from '../schema/workflows.ts'
import { linesOfTable } from './csv.ts'

/** The fields of a business object. `column`: the heading in the file, when it is another one than the name of the field. */
export type TableFields = Readonly<Record<string, DataSchema & { column?: string }>>

export interface TableOfFiles {
  /** The texts of its files, by the number of the part. */
  parts: ReadonlyMap<number, string>
  fields: TableFields
  /** The fields that make a row different from all others. */
  key?: readonly string[]
}

export type TableFileProblem =
  | { why: 'no_part'; part: number }
  | { why: 'no_heading'; part: number; line: number; place: number }
  | { why: 'same_heading'; part: number; line: number; heading: string }
  /** The first line is not that of the first part. */
  | { why: 'other_headings'; part: number }
  | { why: 'open_quote'; part: number; line: number }
  | { why: 'cells'; part: number; line: number; cells: number; headings: number }
  | { why: 'too_many_rows'; part: number; line: number }
  | { why: 'no_column'; field: string; heading: string; headings: readonly string[] }
  /** A list or an object: a cell holds one value. */
  | { why: 'no_type'; field: string }
  | { why: 'value'; part: number; line: number; field: string; shown: string; type: ColumnType }
  | { why: 'empty_key'; part: number; line: number; field: string }
  | { why: 'same_key'; part: number; line: number; first: { part: number; line: number }; key: readonly string[] }

/** What a cell for this field holds. Null: no cell can hold it. */
export function columnTypeOf(field: Pick<DataSchema, 'type'> & { format?: string }): ColumnType | null {
  if (field.type === 'boolean') return 'boolean'
  if (field.type === 'integer') return 'whole'
  if (field.type !== 'string') return null
  return field.format === 'decimal' ? 'decimal' : field.format === 'date' ? 'date' : field.format === 'date-time' ? 'time' : 'text'
}

const WHOLE = /^-?\d{1,30}$/
const DECIMAL = /^-?\d{1,30}(?:\.\d{1,30})?$/
const FITS: Readonly<Record<ColumnType, (text: string) => boolean>> = {
  text: () => true,
  whole: (text) => WHOLE.test(text),
  decimal: (text) => DECIMAL.test(text),
  date: (text) => /^\d{4}-\d\d-\d\d$/.test(text) && parseDay(text) !== null,
  time: (text) => /[Zz]$|[+-]\d\d:\d\d$/.test(text) && parseMoment(text) !== null,
  boolean: (text) => text === 'true' || text === 'false',
}

export const fitsColumn = (type: ColumnType, text: string): boolean => FITS[type](text)

/** Many times the same mistake is one. */
const MOST_PROBLEMS = 20

/**
 * Reads all files. `take` gets each row with the values of `names`, in their order: null is a value that is missing. It is only called for rows that are
 * right, and with a problem nobody takes the table. `names`: which fields somebody wants, or all.
 */
export function readTable({ parts, fields, key = [] }: TableOfFiles, take: (row: Array<string | null>) => void = () => {}, names: readonly string[] = Object.keys(fields)): { headings: string[]; rows: number; problems: TableFileProblem[] } {
  const problems: TableFileProblem[] = []
  const isFull = (): boolean => problems.length >= MOST_PROBLEMS
  const last = Math.max(1, ...parts.keys())
  let headings: string[] = []
  let wanted: Array<{ name: string; at: number; type: ColumnType; fits: (text: string) => boolean }> = []
  let keyAt: Array<{ name: string; at: number }> = []
  const seen = new Map<string, { part: number; line: number }>()
  let rows = 0
  for (let part = 1; part <= last && !isFull(); part++) {
    const text = parts.get(part)
    if (text === undefined) {
      problems.push({ why: 'no_part', part })
      if (part === 1) break
      continue
    }
    let isHead = true
    for (const { line, cells, isBroken } of linesOfTable(text)) {
      if (isBroken) {
        problems.push({ why: 'open_quote', part, line })
        break
      }
      if (isHead) {
        isHead = false
        if (part > 1) {
          if (cells.length === headings.length && cells.every((cell, at) => cell === headings[at])) continue
          problems.push({ why: 'other_headings', part })
          break
        }
        cells.forEach((cell, place) => {
          if (cell === null || cell.trim() === '') problems.push({ why: 'no_heading', part, line, place: place + 1 })
          else if (cells.indexOf(cell) !== place) problems.push({ why: 'same_heading', part, line, heading: cell })
        })
        headings = cells.map((cell) => cell ?? '')
        for (const [name, field] of Object.entries(fields)) {
          const type = columnTypeOf(field as { type: DataSchema['type']; format?: string })
          const heading = field.column ?? name
          const at = headings.indexOf(heading)
          if (type === null) problems.push({ why: 'no_type', field: name })
          else if (at < 0) problems.push({ why: 'no_column', field: name, heading, headings })
          else wanted.push({ name, at, type, fits: FITS[type] })
        }
        keyAt = key.flatMap((name) => wanted.filter((one) => one.name === name).map(({ at }) => ({ name, at })))
        if (problems.length > 0) return { headings, rows, problems }
        wanted = names.map((name) => wanted.find((one) => one.name === name)!)
        continue
      }
      if (cells.length !== headings.length) {
        problems.push({ why: 'cells', part, line, cells: cells.length, headings: headings.length })
        if (isFull()) break
        continue
      }
      if (++rows > MOST_FILE_ROWS) {
        problems.push({ why: 'too_many_rows', part, line })
        return { headings, rows, problems }
      }
      const row: Array<string | null> = []
      let isRight = true
      for (const { name, at, type, fits } of wanted) {
        const cell = cells[at]!
        row.push(cell)
        if (cell === null || type === 'text' || fits(cell)) continue
        isRight = false
        problems.push({ why: 'value', part, line, field: name, shown: [...cell].slice(0, 40).join(''), type })
      }
      if (keyAt.length > 0) {
        const values = keyAt.map(({ at }) => cells[at]!)
        const missing = values.findIndex((value) => value === null)
        const own = JSON.stringify(values)
        const first = seen.get(own)
        if (missing >= 0) problems.push({ why: 'empty_key', part, line, field: keyAt[missing]!.name })
        else if (first) problems.push({ why: 'same_key', part, line, first, key: keyAt.map(({ name }) => name) })
        else seen.set(own, { part, line })
      }
      if (isFull()) break
      if (isRight) take(row)
    }
    if (isHead && !isFull()) problems.push({ why: 'no_heading', part, line: 1, place: 1 })
  }
  return { headings, rows, problems: problems.slice(0, MOST_PROBLEMS) }
}
