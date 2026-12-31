/** A look into a table among the files of a case, for whoever may open the file (`given-file.ts`): its first rows, before somebody saves the whole of it. */
import { isTable, WHY_UNREADABLE } from '@nexgile/agent-runtime/documents'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import { lookedInto } from './file-pages.ts'
import type { Found } from './given-file.ts'

const LOOK = { rows: 20, columns: 20, letters: 200 }

export const TableView = z.object({
  /** The names of the sheets that are shown. None: the file is a text and has one table. */
  sheets: z.array(z.string()),
  sheet: z.int(),
  /** The first ones, with what each cell shows. Null: a program that opens the file calculates this cell, and the file does not say what comes out. */
  rows: z.array(z.object({ number: z.int(), cells: z.array(z.string().nullable()) })),
  /** How many rows and columns there are in all. */
  count: z.int(),
  columns: z.int(),
  /** False: the file stays in its system and is long, so only the rows at its beginning are counted. */
  isWhole: z.boolean(),
})

export async function tableOf(runtime: Runtime, area: string, found: Found, sheet: number, signal: AbortSignal): Promise<z.input<typeof TableView>> {
  if (!isTable(found.file.type)) throw new HttpError('not_found', 'This file is no table.', { reason: 'no_table' })
  const { isWhole, ...read } = await lookedInto(runtime, area, found, found.file.type.startsWith('text/'), async (bytes, isWhole) => ({ isWhole, ...(await runtime.files.documents.begin(found.file.type, bytes, { sheet, ...LOOK }, signal)) }))
  if (read.ok) return { sheets: read.sheets, sheet, rows: read.rows, count: read.count, columns: read.columns, isWhole }
  if (read.why === 'no_sheet') throw new HttpError('not_found', 'The file has no such sheet.', { reason: 'no_sheet' })
  throw new HttpError('not_found', `The table cannot be shown. ${WHY_UNREADABLE[read.why]}`, { reason: 'not_readable' })
}
