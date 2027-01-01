/** How a list finds something by its title: only the packages have titles, and a row has the id alone. */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { type AreaTx, partOf } from './internal.ts'

/** Something of a package whose title has the words that somebody looks for. */
export interface Titled {
  package: string
  of: 'package' | 'agent' | 'workflow' | 'tool'
  id: string
}

/** These as rows `n`, to stand behind `from`. */
export const titledRows = (tx: AreaTx, titled: readonly Titled[]): SqlFragment => partOf(tx)`jsonb_to_recordset(${JSON.stringify(titled)}::text::jsonb) as n (package text, "of" text, id text)`
