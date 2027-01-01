/**
 * The tables in the CSV, Excel and JSON files that somebody has added to a conversation, or given with a run (docs/agents/questions.md, "Tables from files"). A
 * question asks them in the same way as those of a package: here they become tables with a name, columns and the ways to join them. Nobody has described
 * them, so all of it comes from the file, and a model reads it as data and never as a part of its instructions.
 */
import { type Askable, type AskableLink, type AskableTable, queryName } from '@nexgile/agent-spec/asked'
import { startOf } from '@nexgile/agent-spec/cut'
import { type FoundColumn, isJsonName, tableId } from '@nexgile/agent-spec/own-tables'
import { type AgentPackage, type ColumnRight, type ObjectField, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { FoundSheet } from '../documents/index.ts'

/** Where such a table lies. `sheet`: the first one is 1, also for a text, which has only one. */
export interface PlaceOfTable {
  caseId: string
  file: string
  sheet: number
}
export interface GivenTable extends Omit<FoundSheet, 'csv'> {
  place: PlaceOfTable
  fileName: string
  /** How many sheets of this file are tables. */
  ofSheets: number
  csv: string
}
/** `without`: the files and sheets of which there is no table, and why. */
export interface GivenTables {
  tables: GivenTable[]
  without: Array<{ fileName: string; sheet: string | null; why: string }>
}

/** Whose tables they are: whoever asks, and by which clock a day with a time in them is meant. */
export interface GivenTablesQuestion {
  areaId: string
  caseId: string
  /** Null: nobody asks for a person, and then there is no table. */
  personId: string | null
  timeZone: string
}
/**
 * - Repeat: the same tables, and those of files that came meanwhile behind them. A file never changes.
 * - Restart: the files are read again.
 * - Cancel: rejects with the reason of `signal`.
 */
export interface ReadsGivenTables {
  givenTables(question: GivenTablesQuestion, signal?: AbortSignal): Promise<GivenTables>
}

/** So many of its values a model is told, as an idea of what stands in a column. */
const MOST_EXAMPLES = 12
const LONGEST_EXAMPLE = 40

/** What a table of a file is never called: a name that means something else in the business map, also where a question cannot be about it. */
export const namesInMap = ({ objects, numbers }: Pick<AgentPackage, 'objects' | 'numbers'>): string[] => [...Object.keys(objects), ...Object.keys(numbers)]

export interface AskableGiven {
  askable: Askable
  /** By the id of the table in the question. */
  places: ReadonlyMap<string, PlaceOfTable>
}

/** `taken`: ids that mean something else in the package. */
export function askableGiven(given: readonly GivenTable[], taken: readonly string[], zone: string): AskableGiven {
  const ids = new Set(taken)
  const named = given.map((table) => {
    const id = tableId(table.ofSheets > 1 && table.sheet ? `${table.fileName.replace(/\.\w+$/, '')} ${table.sheet}` : table.fileName, ids)
    ids.add(id)
    return { id, table }
  })
  const tables = named.map(({ id, table }): AskableTable => ({
    id, name: queryName(id), title: titleOf(table), description: descriptionOf(table), also: [], place: id, key: [], fields: Object.fromEntries(table.columns.map((column) => [column.name, fieldOf(column)])),
    connection: 'tables', zone, seen: { where: null },
  }))
  return { askable: { tables, links: linksBetween(named), numbers: [], examples: [] }, places: new Map(named.map(({ id, table }) => [id, table.place])) }
}

export const titleOf = ({ fileName, sheet, ofSheets }: Pick<GivenTable, 'fileName' | 'sheet' | 'ofSheets'>): string => (ofSheets > 1 && sheet ? `${fileName}, ${isJsonName(fileName) ? 'list' : 'sheet'} "${sheet}"` : fileName)
const descriptionOf = ({ count, notes }: GivenTable): string => [`${count.toLocaleString('en-US')} ${count === 1 ? 'row' : 'rows'} of a file that the person has added.`, ...notes].join(' ')

function fieldOf({ heading, type, unit, hasGaps, values }: FoundColumn): ObjectField {
  const rights: ColumnRight[] = type === 'decimal' || type === 'whole' ? ['show', 'group', 'add_up', 'join'] : type === 'text' ? ['show', 'group', 'join'] : ['show', 'group']
  const about = { ...(heading !== null && { title: startOf(heading, PACKAGE_LIMITS.title) }), agents_may: rights, ...(hasGaps && { nullable: true }), ...(unit === '%' ? { description: 'A percentage, as a part of one: 0.05 is 5 %.' } : unit !== null && currencyOf(unit) === null && { description: `In ${unit}.` }) }
  switch (type) {
    case 'whole': return { type: 'integer', ...about }
    case 'boolean': return { type: 'boolean', ...about }
    case 'date': return { type: 'string', format: 'date', ...about }
    case 'time': return { type: 'string', format: 'date-time', ...about }
    case 'decimal': return { type: 'string', format: 'decimal', ...(currencyOf(unit) && { currency: currencyOf(unit)! }), ...about }
    case 'text': {
      const examples = (values ?? []).filter((value) => value.length <= LONGEST_EXAMPLE).slice(0, MOST_EXAMPLES)
      return { type: 'string', ...about, ...(examples.length > 0 && { examples }) }
    }
  }
}
/** Of the signs, only those that one currency has. */
const SIGNS: Readonly<Record<string, string>> = { '€': 'EUR', '£': 'GBP' }
const CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'))
const currencyOf = (unit: string | null): string | null => (unit === null ? null : (SIGNS[unit] ?? (CURRENCIES.has(unit) ? unit : null)))

/**
 * Two tables belong together by a column that is called the same in both, when each of its values stands only once in one of them: the number of a customer
 * in the list of customers and in that of orders. A person who has both in one workbook means it that way. A list inside of the rows of another one, in JSON, belongs
 * to them by itself.
 */
function linksBetween(named: ReadonlyArray<{ id: string; table: GivenTable }>): AskableLink[] {
  const links: AskableLink[] = []
  for (const [at, one] of named.entries()) {
    for (const other of named.slice(at + 1)) {
      const inside = insideOf(other, one)
      if (inside) {
        links.push(inside)
        continue
      }
      for (const { name, type } of one.table.columns) {
        const same = other.table.columns.find((column) => column.name === name)
        if (same === undefined || !joins(type) || !joins(same.type) || (type === 'text') !== (same.type === 'text')) continue
        const [isOne, isOther] = [one.table.unique.includes(name), other.table.unique.includes(name)]
        if (!isOne && !isOther) continue
        const [from, to] = isOther ? [one, other] : [other, one]
        links.push({ id: `${from.id}-${to.id}-${name.replaceAll('_', '-')}`, from: { table: from.id, fields: [name] }, to: { table: to.id, fields: [name] }, many: isOne && isOther ? 'none' : 'from', when: null })
      }
    }
  }
  return links
}
/** The list `lines` of each order: its rows name the order themselves, whatever else is called the same in both. */
function insideOf({ id, table: { place, within } }: { id: string; table: GivenTable }, above: { id: string; table: GivenTable }): AskableLink | null {
  const { caseId, file, sheet } = above.table.place
  if (!within || within.sheet !== sheet || place.file !== file || place.caseId !== caseId) return null
  return { id: `${id}-${above.id}`, from: { table: id, fields: [within.column] }, to: { table: above.id, fields: [within.of] }, many: 'from', when: null }
}
const joins = (type: FoundColumn['type']): boolean => type === 'text' || type === 'whole'

/** What a package lets somebody ask, with the tables that this person has added. */
export const withGiven = (askable: Askable, { askable: given }: AskableGiven): Askable => ({ ...askable, tables: [...askable.tables, ...given.tables], links: [...askable.links, ...given.links] })
