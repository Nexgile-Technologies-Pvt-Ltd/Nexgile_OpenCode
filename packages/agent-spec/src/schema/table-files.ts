/** `tables/<id>.csv` (DAT-6): the rows of a table that somebody brought as a file. What stands in the text, ../own-tables reads. */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { characterCount, idProblem, textProblem } from './text.ts'

/** A file has at most 1 MB, so a long table goes on in further ones: `sales.csv`, then `sales.2.csv` to `sales.99.csv`. */
export const MOST_PARTS = 99
const PART = /^(.*?)(?:\.([1-9]\d{0,2}))?$/s

/** What the name of such a file says: `sales.12` is part 12 of the table `sales`. Null: a table has no such file. */
export function partOfTable(id: string): { table: string; part: number } | null {
  const [, table = '', part] = PART.exec(id)!
  if (idProblem(table) !== null || part === '1' || Number(part ?? 1) > MOST_PARTS) return null
  return { table, part: Number(part ?? 1) }
}
export const nameOfPart = (table: string, part: number): string => (part === 1 ? table : `${table}.${part}`)

export function tableFileProblem(id: string): string | null {
  if (partOfTable(id) !== null) return null
  return idProblem(id.replace(/\.\d+$/, '')) ?? `A table goes on in files with a number from 2 to ${MOST_PARTS}: "sales.csv", then "sales.2.csv".`
}

export const TableFileSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (value.trim() === '') ctx.addIssue({ code: 'custom', message: 'This file is empty. Its first line holds the names of the columns.' })
    // the bytes have a limit of their own, and no text has more characters than bytes
    if (value.length > PACKAGE_LIMITS.fileBytes && characterCount(value) > PACKAGE_LIMITS.fileBytes) ctx.addIssue({ code: 'custom', message: `This text has more than ${PACKAGE_LIMITS.fileBytes} characters. Let the table go on in a second file.` })
    const problem = textProblem(value, 'many')
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
    if (value.startsWith('\uFEFF')) ctx.addIssue({ code: 'custom', message: 'This text begins with the invisible mark U+FEFF. Take it out.' })
  })
  .meta({ id: 'TableFile', title: 'Rows of a table' })
