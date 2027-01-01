/**
 * What the gateway gives to a database for a question in plain language (DAT-5, docs/agents/questions.md). The model wrote a query over the names of the
 * business map; the gateway has read it, held each part of it against the map and made this tree of it. No text of the model goes further than that.
 */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { Columns } from '@nexgile/agent-spec/meanings'
import type { KeyReading } from '@nexgile/agent-spec/schema'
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

/**
 * This is one part of a question over several sources (docs/agents/questions-across.md). Its rows go to whoever takes them (`ToolCall.rowsInto`), and somebody puts them together with those of
 * the others. So it gives all of its rows or none.
 */
export interface AskedPart {
  /** Only the rows that belong to these keys, which another source has given. `moved`: the column with the new number of a row that got one. Null: each row. */
  among: { columns: readonly string[]; rule: KeyReading | null; moved?: string; keys: readonly string[] } | null
  /** Only its first rows were asked for, so there may be more of them. */
  isFirstRows: boolean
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
  part?: AskedPart
  person?: 'row_rules'
  behind?: string
}

/** What the record says in the place of the keys. They are what stands in the rows of another source, so nobody keeps them. */
export const keysInWords = ({ columns, keys }: NonNullable<AskedPart['among']>): string => `/* only what belongs to one of ${keys.length.toLocaleString('en-US')} ${keys.length === 1 ? 'key' : 'keys'} in ${columns.join(', ')} */`

export const isAskedOperation = (operation: JsonObject): boolean => 'asks' in operation
