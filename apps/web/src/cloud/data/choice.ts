/**
 * What somebody chooses about a database before it is saved (WIS-4): the schemas and tables that may be seen, the columns that are hidden, and the views that
 * somebody has looked at. They go to the platform together, so that no table is open for a moment with a column that should be hidden.
 */
import { dataShownBy, isDataRuleFor, type DataConnection, type DataHidden, type DataShown, type DataTableName } from '@nexgile/platform-client'

export interface Choice {
  seen: DataConnection['seen']
  hidden: readonly DataHidden[]
  trustedViews: DataConnection['trustedViews']
}
export const choiceOf = ({ seen, hidden, trustedViews }: DataConnection): Choice => ({ seen, hidden, trustedViews })

const isTable = (one: DataTableName, other: DataTableName): boolean => one.schema === other.schema && one.name === other.name
const low = (name: string): string => name.toLowerCase()
const isPlace = (one: DataHidden, other: Pick<DataHidden, 'schema' | 'table' | 'column'>): boolean => one.schema === other.schema && one.table === other.table && low(one.column) === low(other.column)
const said = ({ seen, hidden, trustedViews }: Choice): { seen: Set<string>; hidden: Set<string>; views: Set<string> } => ({
  seen: new Set([...seen.schemas.map((schema) => JSON.stringify([schema])), ...seen.tables.map(({ schema, name }) => JSON.stringify([schema, name]))]),
  hidden: new Set(hidden.map(({ schema, table, column, shown }) => JSON.stringify([schema, table, column, shown]))),
  views: new Set(trustedViews.map(({ schema, name, mark }) => JSON.stringify([schema, name, mark]))),
})
const apart = (one: ReadonlySet<string>, other: ReadonlySet<string>): number => [...one].filter((word) => !other.has(word)).length + [...other].filter((word) => !one.has(word)).length
/** Of what something was changed. */
export function changesIn(choice: Choice, before: Choice): Array<'seen' | 'hidden' | 'views'> {
  const [now, then] = [said(choice), said(before)]
  return (['seen', 'hidden', 'views'] as const).filter((part) => apart(now[part], then[part]) > 0)
}

/** How a table is among what may be seen. */
export const chosenBy = ({ seen }: Pick<Choice, 'seen'>, table: DataTableName): 'schema' | 'table' | null => (seen.schemas.includes(table.schema) ? 'schema' : seen.tables.some((one) => isTable(one, table)) ? 'table' : null)
/** With a schema come all its tables, so none of them is chosen by itself any more. */
export const withSchema = (choice: Choice, schema: string, isSeen: boolean): Choice => ({
  ...choice,
  seen: { schemas: [...choice.seen.schemas.filter((one) => one !== schema), ...(isSeen ? [schema] : [])], tables: isSeen ? choice.seen.tables.filter((one) => one.schema !== schema) : choice.seen.tables },
})
export const withTable = (choice: Choice, { schema, name }: DataTableName, isSeen: boolean): Choice => ({
  ...choice, seen: { ...choice.seen, tables: [...choice.seen.tables.filter((one) => !isTable(one, { schema, name })), ...(isSeen ? [{ schema, name }] : [])] },
})

export const rulesFor = ({ hidden }: Pick<Choice, 'hidden'>, table: DataTableName): DataHidden[] => hidden.filter((rule) => isDataRuleFor(rule, table))
/** What a chat gets of a column by these rules. Undefined: none says anything. */
export function shownOf(choice: Pick<Choice, 'hidden'>, table: DataTableName, column: string): DataShown | 'all' | undefined {
  const shown = dataShownBy(rulesFor(choice, table), column)
  return shown === null ? 'all' : shown
}
export const withRule = (choice: Choice, rule: DataHidden): Choice => ({ ...choice, hidden: [...choice.hidden.filter((one) => !isPlace(one, rule)), rule] })
/** Another answer for a rule that is there, which stays where it stands in the list. */
export const withAnswer = (choice: Choice, rule: DataHidden, shown: DataHidden['shown']): Choice => ({ ...choice, hidden: choice.hidden.map((one) => (isPlace(one, rule) ? { ...one, shown } : one)) })
export const withoutRule = (choice: Choice, rule: DataHidden): Choice => ({ ...choice, hidden: choice.hidden.filter((one) => !isPlace(one, rule)) })
/** A column of one table. No rule of its own is kept when the wider ones say the same. `usual`: what a chat gets of it when no rule says anything. */
export function withShown(choice: Choice, { schema, name }: DataTableName, column: string, shown: DataShown | 'all', usual: DataShown | 'all' = 'all'): Choice {
  const rule = { schema, table: name, column, shown }
  const without = withoutRule(choice, rule)
  return (shownOf(without, { schema, name }, column) ?? usual) === shown ? without : { ...without, hidden: [...without.hidden, rule] }
}

export const isTrusted = ({ trustedViews }: Pick<Choice, 'trustedViews'>, table: DataTableName, mark: string): boolean => trustedViews.some((one) => isTable(one, table) && one.mark === mark)
export const withTrust = (choice: Choice, { schema, name }: DataTableName, mark: string, isAllowed: boolean): Choice => ({
  ...choice, trustedViews: [...choice.trustedViews.filter((one) => !isTable(one, { schema, name })), ...(isAllowed ? [{ schema, name, mark }] : [])],
})

/**
 * A hidden column of this table has another name now, or is gone (`next`: null). A rule that holds for the tables of this name in every schema goes on for the
 * others: `schemas` are those that there are.
 */
export function withNewName(choice: Choice, table: DataTableName, lost: string, next: string | null, schemas: readonly string[]): Choice {
  const hidden = choice.hidden.flatMap((rule): DataHidden[] => {
    if (rule.table === null || low(rule.column) !== low(lost) || !isDataRuleFor(rule, table)) return [rule]
    const others = rule.schema === null ? schemas.filter((schema) => schema !== table.schema).map((schema) => ({ ...rule, schema })) : []
    return next === null ? others : [...others, { schema: table.schema, table: table.name, column: next, shown: rule.shown }]
  })
  return { ...choice, hidden: hidden.filter((rule, at) => hidden.findIndex((one) => isPlace(one, rule)) === at) }
}
