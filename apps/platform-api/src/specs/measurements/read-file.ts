/**
 * IMP-8: what was measured of today's system, out of the CSV file a person brings (docs/specs/measurements.md). Pure.
 *
 * - The columns are `name`, `value`, `unit`, `period` and, if there is one, `source`. The separator is found as for knowledge
 *   files (`csvRows`). Numbers with a decimal comma are read as such only when the person said so: 1.200 is a different value
 *   in the two ways, and nothing here guesses.
 * - A unit, a value or a period that cannot be read refuses the file: a value that is left out would make an average nobody can
 *   check. So does a name that has values of two kinds of unit.
 * - **No person.** A column that is not known is refused, and names or sources that look like people or email addresses with that
 *   reason (`personalColumn`). This is a guard against mistakes, not a proof.
 * - A fault names the column and the row, never a value of it.
 */
import { MEASUREMENT_COLUMNS, MEASUREMENT_LIMITS as LIMITS, type MeasurementColumn, type MeasurementFault } from '@nexgile/platform-client'
import { personalColumn } from '@nexgile/shared/personal-data'
import { readPeriod, readUnit, readValue, type DecimalMark } from '@nexgile/spec-model/measurement-values'
import { dayOrderOf, type DayOrder } from '@nexgile/spec-model/written-days'
import { measurementKey, mixedRow, seriesOf, type MeasuredRow, type MeasuredSeries } from '@nexgile/spec-model/measurements'
import { csvRows, rowOfWidth } from '@nexgile/file-readers/csv'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { readTableText } from '../table-text/thread.ts'

export interface MeasurementFaultDetails {
  column?: string
  /** The row of the file, the header being row 1. */
  row?: number
  most?: number
}
export class MeasurementFileFault extends Error {
  constructor(
    readonly fault: MeasurementFault,
    readonly details: MeasurementFaultDetails = {},
  ) {
    super(fault)
  }
}

export interface MeasurementFile {
  rows: number
  from: string
  to: string
  series: MeasuredSeries[]
  /** The same for the same values, in whatever order and units they come. */
  digest: string
}

const UNWANTED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/
const EMAIL = /[^\s@<>,;]@[^\s@<>,;]+\.\p{L}{2,}/u
const hasEmail = (value: string): boolean => value.includes('@') && EMAIL.test(value)

const CHARS: Record<MeasurementColumn, number> = { name: LIMITS.nameChars, value: 40, unit: 40, period: 80, source: LIMITS.sourceChars }
/** Rows after which a column that is not known is judged, and rows read before others have a turn. */
const ROWS_LOOKED_AT = 500
const TURN = 5_000
/** The markup of a workbook's sheet, unpacked: about three times what 50,000 rows need. */
const PART_BYTES = 64 * 1024 * 1024

interface Header {
  at: Map<MeasurementColumn, number>
  width: number
  /** Where the columns are that every row has to have. */
  needed: number[]
  /** Columns that are not known, with the values that are looked at and the row of each. */
  others: Array<{ title: string; index: number; values: string[]; rows: number[] }>
}

function readHeader(cells: readonly string[]): Header {
  const titles = cells.map((c) => c.replace(/^\ufeff/, '').trim())
  const header: Header = { at: new Map(), width: titles.length, needed: [], others: [] }
  for (const [index, title] of titles.entries()) {
    const known = MEASUREMENT_COLUMNS.find((c) => c === title.toLowerCase())
    if (!known) header.others.push({ title: title.slice(0, LIMITS.nameChars), index, values: [], rows: [] })
    else if (header.at.has(known)) throw new MeasurementFileFault('column_twice', { column: known })
    else header.at.set(known, index)
  }
  const missing = MEASUREMENT_COLUMNS.find((c) => c !== 'source' && !header.at.has(c))
  if (missing) throw new MeasurementFileFault('column_missing', { column: missing })
  header.needed = [...header.at].flatMap(([column, index]) => (column === 'source' ? [] : [index]))
  return header
}

/** Data of people: the first row with an email address, or the column alone when all of it looks like names of people. */
function refusePeople(column: string, heading: string, values: readonly string[], rows: readonly number[]): void {
  const at = values.findIndex(hasEmail)
  if (at >= 0) throw new MeasurementFileFault('personal_data', { column, row: rows[at]! })
  if (personalColumn(heading, values)) throw new MeasurementFileFault('personal_data', { column })
}

/** An empty title with nothing under it is the separator that a program wrote at the end of each line. */
function refuseOthers({ others }: Header): void {
  const wrong = others.filter((o) => o.title !== '' || o.values.length > 0)
  for (const { title, values, rows } of wrong) refusePeople(title, title, values, rows)
  if (wrong[0]) throw new MeasurementFileFault('column_unknown', { column: wrong[0].title })
}

/** `today`: nothing was measured after it (a day of grace, because the day begins earlier elsewhere). */
export async function readMeasurementFile(bytes: Uint8Array, opts: { decimal: DecimalMark; today: string }): Promise<MeasurementFile> {
  let text: string
  try {
    text = await readTableText(bytes, { columns: [['name', 'value', 'unit', 'period']], decimal: opts.decimal, rows: LIMITS.rows, partBytes: PART_BYTES })
  } catch (err) {
    if (!(err instanceof TableFileFault)) throw err
    throw new MeasurementFileFault(err.fault === 'one_column' ? 'not_a_table' : err.fault)
  }
  const lines = csvRows(text)
  if (!lines) throw new MeasurementFileFault('not_a_table')
  const latest = new Date(Date.parse(`${opts.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  let header: Header | null = null
  let order: DayOrder | undefined
  // Excel writes a day as the region of the computer does, which only the whole column can tell
  const orderOfDays = () => (order ??= dayOrderOf([...csvRows(text)!].map((cells) => cells[header!.at.get('period')!]?.trim() ?? '')))
  const rows: MeasuredRow[] = []
  const rowAt: number[] = []
  const names = new Map<string, { name: string; row: number }>()
  const sources = new Map<string, number>()
  let row = 0
  for (const fields of lines) {
    row += 1
    if (fields.every((c) => c.trim() === '')) continue
    if (!header) {
      header = readHeader(fields)
      continue
    }
    const { at, width, needed, others } = header
    const cells = rowOfWidth(fields, width, needed)
    if (!cells) throw new MeasurementFileFault('cells', { row })
    if (rows.length === LIMITS.rows) throw new MeasurementFileFault('too_many_rows', { most: LIMITS.rows })
    for (const o of others) if (o.values.length < ROWS_LOOKED_AT && cells[o.index]!.trim() !== '') {
      o.values.push(cells[o.index]!.trim())
      o.rows.push(row)
    }
    const cell = (column: MeasurementColumn): string => {
      const value = at.has(column) ? cells[at.get(column)!]!.trim() : ''
      if (UNWANTED.test(value)) throw new MeasurementFileFault('characters', { column, row })
      if (value.length > CHARS[column]) throw new MeasurementFileFault('too_long', { column, row, most: CHARS[column] })
      return value
    }
    const [name, source] = [cell('name'), cell('source')]
    const key = measurementKey(name)
    if (key === '') throw new MeasurementFileFault('name_missing', { column: 'name', row })
    const unit = readUnit(cell('unit'))
    if (!unit) throw new MeasurementFileFault('unit_unknown', { column: 'unit', row })
    const value = readValue(cell('value'), unit, opts.decimal)
    if (value === null) throw new MeasurementFileFault('value_not_read', { column: 'value', row })
    const written = cell('period')
    const period = readPeriod(written) ?? readPeriod(written, orderOfDays())
    if (!period) throw new MeasurementFileFault('period_not_read', { column: 'period', row })
    if (period.from > latest) throw new MeasurementFileFault('period_ahead', { column: 'period', row })
    if (!names.has(key)) {
      if (names.size === LIMITS.names) throw new MeasurementFileFault('too_many_names', { most: LIMITS.names })
      names.set(key, { name, row })
    }
    if (source !== '' && !sources.has(source)) sources.set(source, row)
    rows.push({ name, dimension: unit.dimension, value, ...period, source: source || null })
    rowAt.push(row)
    if (rows.length % TURN === 0) await Bun.sleep(0)
  }
  if (!header) throw new MeasurementFileFault('not_a_table')
  refuseOthers(header)
  if (rows.length === 0) throw new MeasurementFileFault('empty')
  refusePeople('name', '', [...names.values()].map((n) => n.name), [...names.values()].map((n) => n.row))
  refusePeople('source', '', [...sources.keys()], [...sources.values()])
  const mixed = mixedRow(rows)
  if (mixed >= 0) throw new MeasurementFileFault('units_mixed', { column: 'unit', row: rowAt[mixed]! })
  const series = seriesOf(rows)
  return {
    rows: rows.length,
    from: series.reduce((day, s) => (s.from < day ? s.from : day), series[0]!.from),
    to: series.reduce((day, s) => (s.to > day ? s.to : day), series[0]!.to),
    series,
    digest: digestOf(rows),
  }
}

export function digestOf(rows: readonly MeasuredRow[]): string {
  const hash = new Bun.CryptoHasher('sha256')
  for (const line of rows.map((r) => JSON.stringify([measurementKey(r.name), r.dimension, r.value, r.from, r.to, r.source])).sort()) hash.update(`${line}\n`)
  return hash.digest('hex')
}
