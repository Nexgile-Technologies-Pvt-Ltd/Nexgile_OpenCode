/**
 * WIS-4 (#2366): which rule for a hidden column holds. The platform asks it for each column of a database, and the page asks it for what somebody chose and did
 * not save yet, so both say the same.
 */
import type { DataHidden, DataShown, DataTableName } from './schemas/data-connections.ts'

const low = (name: string): string => name.toLowerCase()
const isName = (rule: string | null, name: string): boolean => rule === null || low(rule) === low(name)

export const isDataRuleFor = (rule: Pick<DataHidden, 'schema' | 'table'>, table: DataTableName): boolean => isName(rule.schema, table.schema) && isName(rule.table, table.name)

/** What shows less comes first. */
const LESS: readonly DataShown[] = ['nothing', 'whether', 'last_four', 'behind_at']
/** A rule for one table says more than one for a schema, and that one more than one for everything. */
const weightOf = ({ schema, table }: DataHidden): number => (table === null ? 0 : 2) + (schema === null ? 0 : 1)

/** What the rules of a table (`isDataRuleFor`) say about a column. Null: it is shown as it is. Undefined: none of them says anything. */
export function dataShownBy(rules: readonly DataHidden[], column: string): DataShown | null | undefined {
  const own = rules.filter((rule) => low(rule.column) === low(column))
  if (own.length === 0) return undefined
  const most = Math.max(...own.map(weightOf))
  const says = own.filter((rule) => weightOf(rule) === most).map(({ shown }) => shown)
  return LESS.find((shown) => says.includes(shown)) ?? null
}
