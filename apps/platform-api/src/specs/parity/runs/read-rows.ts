/**
 * RPL-6: the differences of a run out of what a customer sends, CSV or JSON (docs/specs/parallel-runs.md). Pure.
 *
 * - The columns are `case`, `field`, `old`, `new` and, if there is one, `group`. CSV: the separator is found as for knowledge files
 *   (`csvRows`); amounts with a decimal comma are read as such only when the person said so. JSON: `{ "rows": [ … ] }` or the
 *   list alone, amounts as texts, because a number of JSON is floating point.
 * - **No person.** The key of a case is a number or a code. A column that is not known is refused, and one that looks like
 *   names, email addresses or other personal data with that reason (`personalColumn`), also when it is the group or the
 *   values of one field. This is a guard against mistakes, not a proof.
 * - A fault names the column, the field or the row, never a value of it.
 * - Rows whose two values are the same amount or the same words are counted (`same`) and left out.
 */
import { PARITY_RUN_COLUMNS, PARITY_RUN_LIMITS as LIMITS, type ParityRunColumn, type ParityRunFault } from '@nexgile/platform-client'
import { personalColumn } from '@nexgile/shared/personal-data'
import { sameValue } from '@nexgile/spec-model/run-differences'
import { csvRows, rowOfWidth } from '@nexgile/file-readers/csv'
import { isPowerOfTen } from '@nexgile/file-readers/long-numbers'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { readTableText } from '../../table-text/thread.ts'

export interface RunRow {
  case: string
  field: string
  old: string | null
  new: string | null
  group: string | null
}
export interface FaultDetails {
  column?: string
  field?: string
  /** The row of the file, the header being row 1; of JSON the place in the list, from 1. */
  row?: number
  most?: number
}
export class RunFault extends Error {
  constructor(
    readonly fault: ParityRunFault,
    readonly details: FaultDetails = {},
  ) {
    super(fault)
  }
}

const UNWANTED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/
/** A number or a code: no space, and a digit in it. */
const CASE_KEY = /^(?=.*\p{N})[\p{L}\p{N}][\p{L}\p{N}._/#:-]*$/u
/** An address anywhere in a value: one is enough. */
const EMAIL = /[^\s@<>,;]@[^\s@<>,;]+\.\p{L}{2,}/u
const hasEmail = (value: string): boolean => value.includes('@') && EMAIL.test(value)

const COMMA_AMOUNT = /^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/
const withPoint = (value: string): string => (COMMA_AMOUNT.test(value) ? value.replaceAll('.', '').replace(',', '.') : value)

interface Raw {
  row: number
  case: string
  field: string
  old: string
  new: string
  group: string
}

/** Rows after which a column that is not known is judged. */
const ROWS_LOOKED_AT = 500

function* fromCsv(text: string): Generator<Raw> {
  const lines = csvRows(text)
  if (!lines) throw new RunFault('not_a_table')
  let at: Map<ParityRunColumn, number> | null = null
  let width = 0
  let needed: number[] = []
  const others: Array<{ title: string; index: number; values: string[] }> = []
  /** An empty title with nothing under it is the separator that a program wrote at the end of each line. */
  const refuseOthers = () => {
    const wrong = others.filter((o) => o.title !== '' || o.values.length > 0)
    const personal = wrong.find((o) => o.values.some(hasEmail) || personalColumn(o.title, o.values))
    if (personal) throw new RunFault('personal_data', { column: personal.title })
    if (wrong[0]) throw new RunFault('column_unknown', { column: wrong[0].title })
  }
  let row = 0
  for (const fields of lines) {
    row += 1
    if (fields.every((c) => c.trim() === '')) continue
    if (!at) {
      const titles = fields.map((c) => c.replace(/^\ufeff/, '').trim())
      at = new Map()
      width = titles.length
      for (const [index, title] of titles.entries()) {
        const known = PARITY_RUN_COLUMNS.find((c) => c === title.toLowerCase())
        if (!known) others.push({ title: title.slice(0, LIMITS.fieldChars), index, values: [] })
        else if (at.has(known)) throw new RunFault('column_twice', { column: known })
        else at.set(known, index)
      }
      const missing = PARITY_RUN_COLUMNS.find((c) => c !== 'group' && !at!.has(c))
      if (missing) throw new RunFault('column_missing', { column: missing })
      needed = [...at].flatMap(([column, index]) => (column === 'group' ? [] : [index]))
      continue
    }
    const cells = rowOfWidth(fields, width, needed)
    if (!cells) throw new RunFault('cells', { row })
    if (others.length > 0) {
      for (const o of others) {
        const value = cells[o.index]!.trim()
        if (value !== '') o.values.push(value)
      }
      if (row === ROWS_LOOKED_AT) refuseOthers()
    }
    const cell = (column: ParityRunColumn): string => (at!.has(column) ? cells[at!.get(column)!]!.trim() : '')
    yield { row, case: cell('case'), field: cell('field'), old: cell('old'), new: cell('new'), group: cell('group') }
  }
  if (!at) throw new RunFault('not_a_table')
  refuseOthers()
}

function* fromJson(text: string): Generator<Raw> {
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\ufeff/, ''))
  } catch {
    throw new RunFault('not_a_table')
  }
  const list = Array.isArray(value) ? value : value !== null && typeof value === 'object' && Object.keys(value).every((k) => k === 'rows') ? (value as { rows?: unknown }).rows : null
  if (!Array.isArray(list)) throw new RunFault('not_a_table')
  const known = (key: string) => (PARITY_RUN_COLUMNS as readonly string[]).includes(key)
  for (const [index, item] of list.entries()) {
    const row = index + 1
    if (item === null || typeof item !== 'object' || Array.isArray(item)) throw new RunFault('not_a_table', { row })
    const given = item as Record<string, unknown>
    const other = Object.keys(given).find((key) => !known(key))
    if (other !== undefined) {
      const values = list.slice(0, ROWS_LOOKED_AT).flatMap((r) => (typeof r?.[other] === 'string' ? [r[other] as string] : []))
      throw new RunFault(values.some(hasEmail) || personalColumn(other, values) ? 'personal_data' : 'column_unknown', { column: other.slice(0, LIMITS.fieldChars) })
    }
    const cell = (column: ParityRunColumn): string => {
      const v = given[column]
      if (v === undefined && column !== 'group') throw new RunFault('column_missing', { column, row })
      if (v === null || v === undefined) return ''
      if (column === 'case' && Number.isSafeInteger(v)) return String(v)
      if (typeof v !== 'string') throw new RunFault('not_text', { column, row })
      return v.trim()
    }
    yield { row, case: cell('case'), field: cell('field'), old: cell('old'), new: cell('new'), group: cell('group') }
  }
}

/** Rows read before others have a turn. */
const TURN = 5_000
/** The markup of a workbook's sheet, unpacked: about twice what 100,000 rows need. */
const PART_BYTES = 128 * 1024 * 1024

export async function readRunRows(bytes: Uint8Array, opts: { json: boolean; decimal: 'point' | 'comma' }): Promise<{ rows: RunRow[]; same: number }> {
  let text: string
  try {
    text = await readTableText(bytes, { columns: [['case', 'field', 'old', 'new']], decimal: opts.decimal, marksRounded: true, rows: LIMITS.rows, partBytes: PART_BYTES })
  } catch (err) {
    if (!(err instanceof TableFileFault)) throw err
    throw new RunFault(err.fault === 'empty' || err.fault === 'one_column' ? 'not_a_table' : err.fault)
  }
  const rows: RunRow[] = []
  const fields = new Map<string, string[]>()
  const groups = new Set<string>()
  let [same, count] = [0, 0]
  for (const raw of opts.json ? fromJson(text) : fromCsv(text)) {
    count += 1
    if (count % TURN === 0) await Bun.sleep(0)
    if (count > LIMITS.rows) throw new RunFault('too_many_rows', { most: LIMITS.rows })
    const { row } = raw
    for (const column of PARITY_RUN_COLUMNS) {
      if (UNWANTED.test(raw[column])) throw new RunFault('characters', { column, row })
      const most = column === 'case' ? LIMITS.caseChars : column === 'field' ? LIMITS.fieldChars : column === 'group' ? LIMITS.groupChars : LIMITS.valueChars
      if (raw[column].length > most) throw new RunFault('too_long', { column, row, most })
    }
    // another case than the one that was compared, and perhaps the same as its neighbour
    if (isPowerOfTen(raw.case)) throw new RunFault('rounded', { column: 'case', row })
    if (!CASE_KEY.test(raw.case)) throw new RunFault(hasEmail(raw.case) || personalColumn('name', [raw.case]) ? 'personal_data' : 'case_key', { column: 'case', row })
    if (raw.field === '') throw new RunFault('field_missing', { column: 'field', row })
    if (hasEmail(raw.field)) throw new RunFault('personal_data', { column: 'field' })
    const [old, now] = opts.decimal === 'comma' ? [withPoint(raw.old), withPoint(raw.new)] : [raw.old, raw.new]
    let values = fields.get(raw.field)
    if (!values) {
      if (fields.size === LIMITS.fields) throw new RunFault('too_many_fields', { most: LIMITS.fields })
      fields.set(raw.field, (values = []))
    }
    if (old !== '') values.push(old)
    if (now !== '') values.push(now)
    if (raw.group !== '') groups.add(raw.group)
    const difference: RunRow = { case: raw.case, field: raw.field, old: old || null, new: now || null, group: raw.group || null }
    if (sameValue(difference.old, difference.new)) {
      // they differ in the digits that the spreadsheet has dropped, or the file would not name them
      if (isPowerOfTen(raw.old)) throw new RunFault('rounded', { column: 'old', row })
      same += 1
    }
    else rows.push(difference)
  }
  for (const [name, values] of fields) if (values.some(hasEmail) || personalColumn(name, values)) throw new RunFault('personal_data', { field: name })
  if ([...groups].some(hasEmail) || personalColumn('group', [...groups])) throw new RunFault('personal_data', { column: 'group' })
  return { rows, same }
}

/** The same for the same differences, in whatever order and form they come. */
export function runDigest(rows: readonly RunRow[], cases: number): string {
  const hash = new Bun.CryptoHasher('sha256').update(`${cases}\n`)
  for (const line of rows.map((r) => JSON.stringify([r.case, r.field, r.old, r.new, r.group])).sort()) hash.update(`${line}\n`)
  return hash.digest('hex')
}
