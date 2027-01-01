/**
 * What people call the things of a table. Often that stands in another table than their number: the name of a product in one for its texts, and the name of a group in one for the groups. Whoever
 * asks, a model or a person, hears where.
 */
import { rightsOf } from '../meanings/index.ts'
import { openColumns, type Askable, type AskableTable } from './askable.ts'

/** What people call something is often in a column with this name. */
const NAMES = ['name', 'title', 'label', 'text']
const nameIn = (table: AskableTable): string | undefined => NAMES.find((one) => table.fields[one]?.type === 'string' && rightsOf(table.fields[one]).includes('group'))

export interface NamesElsewhere {
  table: AskableTable
  /** The column of it with the same number or code. */
  by: string
  name: string
  /** The rest of its key: with one name for each language it has several rows for one thing. */
  also: string[]
}
/** The table with the names of what this column holds. Null: they stand beside it, or nowhere. */
export function namesElsewhere({ links, tables }: Pick<Askable, 'links' | 'tables'>, table: AskableTable, column: string): NamesElsewhere | null {
  if (table.key.includes(column) ? table.key.length > 1 || nameIn(table) !== undefined : !rightsOf(table.fields[column]!).includes('group')) return null
  for (const { from, to } of links) {
    const other = from.table === table.id && from.fields.length === 1 && from.fields[0] === column ? to : to.table === table.id && to.fields.length === 1 && to.fields[0] === column ? from : null
    const names = other && tables.find(({ id }) => id === other.table)
    const by = other?.fields[0]
    const name = names && nameIn(names)
    if (!names || by === undefined || !name || !names.key.includes(by)) continue
    const open = openColumns(names)
    if ([name, ...names.key].every((one) => open.includes(one))) return { table: names, by, name, also: names.key.filter((one) => one !== by) }
  }
  return null
}
/** "JOIN product_name ON product_name.product_no = product.product_no, and group by product_name.name". */
export function sayNames({ table, by, name, also }: NamesElsewhere, called: string, column: string): string {
  const several = also.length === 0 ? '' : ` ${table.name} has one row for each ${also.join(' and ')}, so choose one in WHERE (${also.map((one) => `${table.name}.${one} = …`).join(' and ')}): of several languages the one of the question.`
  return `JOIN ${table.name} ON ${table.name}.${by} = ${called}.${column}, and group by ${table.name}.${name}.${several}`
}
