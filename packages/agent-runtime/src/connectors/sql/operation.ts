/**
 * What the gateway gives to a database for a question in plain language (DAT-5, docs/agents/questions.md). The model wrote a query over the names of the
 * business map; the gateway has read it, held each part of it against the map and made this tree of it. No text of the model goes further than that.
 */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { Columns } from '@nexgile/agent-spec/meanings'
import type { JsonObject } from '../../contracts/index.ts'
import type { PlaceOfTable } from '../../own-tables/index.ts'

/** A table of the question, as the map describes it. */
export interface AskedTable {
  /** The id of its business object. */
  id: string
  /** Where it lies in the database, in the words of the package. */
  place: string
  key: readonly string[]
  fields: Columns
  /** By which clock a day begins. Null: the package does not say it. */
  zone: string | null
  /** The rows that this person may see. `where: null`: every one of them. */
  seen: { where: Expr | null }
  /** It lies in a file that this person has added to the case, and not in a database. Only the connection of the kind `tables` has such ones. */
  given?: PlaceOfTable
}

/** The `operation` of the call. */
export interface AskedOperation {
  asks: CheckedQuestion
  /** Each table that the question names, once. */
  tables: readonly AskedTable[]
  /** Who asks. The rules about rows can name them. */
  asker: { id: string; email: string | null }
  /** As the package says it for this read. */
  limit: number
  person?: 'row_rules'
  behind?: string
}

export const isAskedOperation = (operation: JsonObject): boolean => 'asks' in operation
