/** A report of the use as a file for Excel (SEE-4, #2197): amounts are numbers and days are days, so that it can be added up and sorted. */
import { writeRows } from '@nexgile/agent-spec/file-templates'
import type { CsvLanguage, UseTable } from '@nexgile/agent-runtime/usage'
import { HttpError } from '../http/errors.ts'

const TYPES = { text: { kind: 'text' }, day: { kind: 'date' }, number: { kind: 'decimal' } } as const
const NAMES: Record<CsvLanguage, string> = { en: 'Use', de: 'Nutzung' }

export function reportSheet({ heads, rows }: UseTable, { language, timeZone }: { language: CsvLanguage; timeZone: string }): Uint8Array<ArrayBuffer> {
  // Excel keeps fifteen digits of a number. A cost with more of them would stand there as a text, which no sum takes
  const written = writeRows('xlsx', {
    name: NAMES[language],
    rows: Array.from(rows, (row) => Object.fromEntries(row.map((cell, index) => [`c${index}`, typeof cell === 'object' && cell !== null ? Number(cell.decimal) : cell]))),
    fields: heads.map(({ title, kind }, index) => ({ field: `c${index}`, heading: title, type: TYPES[kind] })),
  }, { language, timeZone })
  if (!written.ok) throw new HttpError('unprocessable', `This report does not fit into a file for Excel. Save it as CSV, or ask for fewer days. ${written.message}`, { reason: 'too_large_for_excel' })
  return written.bytes as Uint8Array<ArrayBuffer>
}
