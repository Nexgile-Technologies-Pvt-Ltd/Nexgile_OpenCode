/**
 * WIS-4 (#2366): what of a database a chat gets to see. Out of what is in it and of what somebody chose comes for each table whether it can be asked, and what of
 * each of its columns is shown. It is worked out again whenever one of the two changes (catalogue.ts), so a question looks it up and decides nothing.
 *
 * A column that is hidden stays hidden under each name that the database itself knows for it:
 *
 * - in the tables that stand below another one and share its rows (`inherits`, partitions), the rules of that one hold too;
 * - a column that the database makes out of a hidden one is hidden;
 * - a view over a table with hidden columns, over one that nobody here knows, or with a function that could read by itself, is not asked before somebody has
 *   looked at it. When it changes afterwards, somebody looks at it again;
 * - when a hidden column is not there any more it may have another name now, so nobody asks its table until somebody has said which.
 *
 * Where each person sees only their own rows (ACR-5, rows-of-person.ts), a table of which nobody has said whose rows they are is closed: also a view and a part of a table that has a rule.
 *
 * A copy that a program of the company makes is a table of its own: a rule for every table holds there too, and one for a single table does not.
 */
import { createHash } from 'node:crypto'
import { type DataHidden, type DataRowRules, type DataShown, type DataTableName, dataShownBy, isDataRuleFor } from '@nexgile/platform-client'
import { accessTo, NOTHING_KNOWN } from './rows-of-person.ts'
import type { Uses } from './statement/uses.ts'

export interface KnownTable extends DataTableName {
  kind: 'table' | 'view'
  columns: ReadonlyArray<{ name: string; type: string; madeOf: string | null }>
  /** The names of columns that the account may not read. */
  others: readonly string[]
  definition: string | null
  /** Of a view. Null: it cannot be said. */
  uses: Uses | null
  isPartOf: readonly DataTableName[]
}
export interface Rules {
  seen: { schemas: readonly string[]; tables: readonly DataTableName[] }
  hidden: readonly DataHidden[]
  /** `mark`: what the view was when somebody looked at it. */
  trustedViews: ReadonlyArray<DataTableName & { mark: string }>
  /** ACR-5: whose rows a question gets. */
  rowRules: DataRowRules
}
export type TableState = 'seen' | 'not_chosen' | 'look_at_view' | 'lost_rule' | 'own_rows' | 'rows_not_set'
/** A chat can ask it, and gets all of its rows or those of its person. */
export const isAskedState = (state: TableState): boolean => state === 'seen' || state === 'own_rows'
export interface Standing {
  state: TableState
  hidden: Record<string, DataShown>
  /** Columns that a rule for this table hides and that are not there. */
  lost: string[]
}

export const keyOf = ({ schema, name }: DataTableName): string => `${schema}\0${name}`
const low = (name: string): string => name.toLowerCase()

/** What a view is: another one with the same name is another view. */
export const markOf = ({ definition, columns }: Pick<KnownTable, 'definition' | 'columns'>): string => createHash('sha256').update(JSON.stringify([definition, columns.map(({ name }) => name)])).digest('base64url')

/** The name stands in it as a word of its own, in quotes or not. */
const names = (text: string, column: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_$])${column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_$])`, 'iu').test(text)

/** With a rule about rows a table can be asked only when somebody has said whose they are. Who asks is not known here (ask.ts looks again, for them). */
function rowsOf(table: KnownTable, rules: DataRowRules): TableState {
  const access = accessTo(rules, table, { facts: NOTHING_KNOWN, manages: false })
  return access.sees === 'all' ? 'seen' : access.sees === 'none' && access.why === 'rows_not_set' ? 'rows_not_set' : 'own_rows'
}

export function whatIsSeen(tables: readonly KnownTable[], { seen, hidden: rules, trustedViews, rowRules }: Rules): Map<string, Standing> {
  const byKey = new Map(tables.map((table) => [keyOf(table), table]))
  const byName = Map.groupBy(tables, ({ name }) => low(name))
  const schemas = new Set(seen.schemas)
  const chosen = new Set(seen.tables.map(keyOf))
  const trusted = new Map(trustedViews.map((view) => [keyOf(view), view.mark]))

  /** The table with all those that stand above it. */
  const withParents = (table: KnownTable): DataTableName[] => {
    const all = new Map<string, DataTableName>([[keyOf(table), table]])
    for (const one of all.values()) for (const parent of byKey.get(keyOf(one))?.isPartOf ?? []) if (!all.has(keyOf(parent))) all.set(keyOf(parent), parent)
    return [...all.values()]
  }
  const hiddenIn = (table: KnownTable): Record<string, DataShown> => {
    const family = withParents(table)
    const own = rules.filter((rule) => family.some((one) => isDataRuleFor(rule, one)))
    if (own.length === 0) return {}
    const found: Record<string, DataShown> = {}
    const says = new Map(table.columns.map(({ name }) => [name, dataShownBy(own, name)]))
    const isHidden = [...says].filter(([, shown]) => shown).map(([name]) => name)
    // one that the account may not read can stand behind one that it may
    const behind = [...isHidden, ...table.others.filter((name) => dataShownBy(own, name))]
    for (const { name, madeOf } of table.columns) {
      const shown = says.get(name)
      if (shown) found[name] = shown
      else if (shown === undefined && madeOf !== null && behind.length > 0 && (madeOf === '' || behind.some((one) => names(madeOf, one)))) found[name] = 'nothing'
    }
    return found
  }
  const standings = new Map(tables.map((table) => [keyOf(table), hiddenIn(table)]))

  /** Whether a view can show what is hidden. One that is asked for while it is looked at stands in a circle, which no database has. */
  const looked = new Map<string, boolean>()
  const isOpenView = (view: KnownTable): boolean => {
    const key = keyOf(view)
    const before = looked.get(key)
    if (before !== undefined) return before
    looked.set(key, true)
    const is = trusted.get(key) !== markOf(view) && (view.uses === null || view.uses.tables.some((path) => mayShow(path, view.uses!.own, view)))
    looked.set(key, is)
    return is
  }
  const mayShow = (path: readonly string[], own: readonly string[], from: KnownTable): boolean => {
    const [name, schema] = path.toReversed()
    const same = (byName.get(low(name!)) ?? []).filter((table) => schema === undefined || low(table.schema) === low(schema))
    // with a database in front it is another one, or nobody here can say that it is this one
    if (same.length === 0) return !(path.length === 1 && own.includes(low(name!)))
    return same.some((table) => Object.keys(standings.get(keyOf(table))!).length > 0 || (table !== from && table.kind === 'view' && isOpenView(table)))
  }

  return new Map(tables.map((table): [string, Standing] => {
    const key = keyOf(table)
    const hidden = standings.get(key)!
    if (!schemas.has(table.schema) && !chosen.has(key)) return [key, { state: 'not_chosen', hidden, lost: [] }]
    const there = new Set([...table.columns.map(({ name }) => low(name)), ...table.others.map(low)])
    const lost = [...new Set(rules.filter((rule) => rule.table !== null && rule.shown !== 'all' && isDataRuleFor(rule, table) && !there.has(low(rule.column))).map(({ column }) => column))]
    if (lost.length > 0) return [key, { state: 'lost_rule', hidden, lost }]
    // where nothing is hidden, no view can show it
    const isHiding = rules.some(({ shown }) => shown !== 'all')
    return [key, { state: isHiding && table.kind === 'view' && isOpenView(table) ? 'look_at_view' : rowsOf(table, rowRules), hidden, lost }]
  }))
}

/** Of a view that somebody has to look at: those behind it whose columns are hidden, and those that nobody here knows. */
export function behindView(view: KnownTable, tables: readonly KnownTable[], standings: ReadonlyMap<string, Pick<Standing, 'hidden' | 'state'>>): DataTableName[] {
  if (view.uses === null) return []
  return view.uses.tables.flatMap((path): DataTableName[] => {
    const [name, schema] = path.toReversed()
    const same = tables.filter((table) => low(table.name) === low(name!) && (schema === undefined || low(table.schema) === low(schema)))
    if (same.length === 0) return view.uses!.own.includes(low(name!)) && path.length === 1 ? [] : [{ schema: schema ?? '', name: name! }]
    return same.filter((table) => { const standing = standings.get(keyOf(table)); return standing !== undefined && (Object.keys(standing.hidden).length > 0 || standing.state === 'look_at_view') }).map(({ schema: inSchema, name: called }) => ({ schema: inSchema, name: called }))
  })
}
