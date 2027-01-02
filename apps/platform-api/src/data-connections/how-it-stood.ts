/**
 * What an agent reads of a table before it writes SQL: the comment of the database, and beside it what the key and the columns say about its days (#2481). A stock of each day and the versions of a
 * customer look like any other table, and whoever adds them up counts the same pallet and the same customer again and again.
 */
import { saysOfItsDays } from '@nexgile/agent-spec/asked'
import type { TableRow } from './store.ts'

export function aboutWithDays({ name, about, columns, hidden, primaryKey }: Pick<TableRow, 'name' | 'about' | 'columns' | 'hidden' | 'primaryKey'>): string | null {
  const said = saysOfItsDays({ name, primaryKey, columns: columns.map((column) => ({ name: column.name, type: column.type, isHidden: Object.hasOwn(hidden, column.name) })) })
  if (said === null) return about
  return about ? `${about.replace(/[.\s]+$/, '')}. ${said}` : said
}
