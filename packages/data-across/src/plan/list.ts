/**
 * The rows of one table as they stand there, for a program that reads a list and asks nothing else of it: the customers that documents name (#2475). It
 * is one part of a question whose rows go to somebody else, so each text and each number comes as its source has it, and the rows have no order.
 */
import type { AskableTable, CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { Group } from './groups.ts'
import { Part } from './parts.ts'

const AS = 't0'

/** What a column is called in it, for whoever asks for the rows of some keys alone. */
export const inList = (column: string): string => `${AS}.${column}`

/** In the order of `columns`, each of them once. `where`: over the names `t0.<column>`. */
export function listOf(table: Pick<AskableTable, 'id' | 'fields'>, columns: readonly string[], { where = null, limit, today }: { where?: Expr | null; limit: number; today: string }): CheckedQuestion {
  const group = { id: 'g0', tables: [{ as: AS, table }], where: where === null ? [] : [where], chosen: [] } as unknown as Group
  const part = new Part(group, 'rows', new Set())
  for (const column of new Set(columns)) part.column(inList(column))
  return part.asks({ today } as CheckedQuestion, limit)
}
