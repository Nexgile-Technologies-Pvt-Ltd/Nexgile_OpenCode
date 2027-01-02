/** Tables of a database whose days say more than when something came in: a row for each version of a customer, and a row for how the stock stood on each day (#2481). */
import { historyOf, periodsIn, standingOf } from '@nexgile/agent-spec/asked'
import type { ObjectField } from '@nexgile/agent-spec/schema'
import type { TableDescription } from './describe.ts'

const FORMATS: Readonly<Record<string, string>> = { date: 'date', moment: 'date-time', decimal: 'decimal' }
function fieldsOf({ columns }: Pick<TableDescription, 'columns'>): Record<string, ObjectField> {
  return Object.fromEntries(columns.map(({ name, kind }) => {
    const type = kind === 'integer' || kind === 'boolean' ? { type: kind } : { type: 'string', ...(Object.hasOwn(FORMATS, kind) && { format: FORMATS[kind] }) }
    return [name, { ...type, agents_may: ['show', 'group', 'add_up'] } as unknown as ObjectField]
  }))
}

/** The days between which a row held, and the number of what it is about. */
export const versionsIn = (table: TableDescription): ReturnType<typeof historyOf> => historyOf({ name: table.name, key: table.primaryKey ?? [], fields: fieldsOf(table) })

/** The columns that say how much there was on a day: whoever adds up the containers of all places on one day has the containers. */
export function amountsOfDays(table: TableDescription): ReadonlySet<string> {
  const standing = standingOf({ name: table.name, title: table.name, key: table.primaryKey ?? [], fields: fieldsOf(table) })
  // a copy of an order has whole numbers that count nothing, such as its priority
  return new Set(standing?.isCopy ? [] : standing?.amounts)
}

/** The columns that say together of which month a row is, as a bookkeeping has them: people ask for a line for each of them, also where they are a part of the key. */
export const periodsOf = (table: TableDescription): ReadonlySet<string> => new Set(periodsIn(table.columns.map(({ name }) => name), fieldsOf(table))?.names)
