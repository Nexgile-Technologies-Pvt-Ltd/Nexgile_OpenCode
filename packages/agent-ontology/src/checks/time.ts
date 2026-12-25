/**
 * Which columns say when a row was written. A database does not say it, so the names have to.
 *
 * A column with the time of the last change can say that nobody uses a table any more. Any other day can only say the opposite: a warehouse
 * that was opened in 1889 is not out of date, but a count of last week shows that somebody works here.
 */
import type { TableDescription } from '../from-sql/describe.ts'
import { wordsOf } from '../from-sql/names.ts'
import { looksPersonal } from '../from-sql/personal.ts'

/** What somebody did with the row. */
const WRITTEN = new Set([
  'created', 'updated', 'modified', 'changed', 'inserted', 'added', 'entered', 'recorded', 'logged', 'saved', 'synced', 'imported', 'loaded', 'booked', 'posted', 'moved', 'received', 'ordered', 'shipped', 'sent', 'paid', 'closed', 'submitted', 'approved', 'processed',
  'angelegt', 'erstellt', 'erfasst', 'geandert', 'geaendert', 'aenderung', 'anderung', 'anlage', 'gebucht', 'buchung', 'eingang', 'timestamp', 'zeitstempel',
])
/** The same in the short names of SAP. */
const CODES = new Set(['aedat', 'erdat', 'laeda', 'aedtm', 'erstda', 'budat', 'cpudt', 'cpdat', 'erfda'])
/** A plan, or an end. */
const LATER = new Set(['valid', 'until', 'till', 'expires', 'expiry', 'expiration', 'due', 'planned', 'scheduled', 'deadline', 'end', 'ends', 'next', 'expected', 'estimated', 'from', 'start', 'starts', 'gueltig', 'gultig', 'bis', 'ab', 'von', 'fallig', 'faellig', 'geplant', 'ende'])

export interface TimeColumns {
  /** The time of the row itself. */
  written: string[]
  /** Some other day of the row. */
  other: string[]
}

export function timeColumns(table: TableDescription): TimeColumns {
  const found: TimeColumns = { written: [], other: [] }
  for (const column of table.columns) {
    if (column.kind !== 'date' && column.kind !== 'moment') continue
    const words = wordsOf(column.name)
    if (looksPersonal(table, column) || words.some((word) => LATER.has(word))) continue
    const isWritten = CODES.has(column.name.toLowerCase()) || words.some((word) => WRITTEN.has(word))
    ;(isWritten ? found.written : found.other).push(column.name)
  }
  return found
}

/** A table that keeps old rows on purpose, such as an archive: nobody has to hear that it is old. */
export const keepsOldRows = ({ schema, name }: Pick<TableDescription, 'schema' | 'name'>): boolean => /archiv|histor/i.test(`${schema}.${name}`)

/** Whole days from one day to the next, both as year-month-day. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
