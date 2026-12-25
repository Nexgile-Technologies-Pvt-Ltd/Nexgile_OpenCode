/**
 * The tables of an instance and their columns, as `sys_db_object` and `sys_dictionary` name them. ServiceNow ignores a wrong name in a query
 * and in a list of fields without a word, and gives too much. So each name is looked up here before anything is asked.
 */
import { CallFailure } from '../failure.ts'

export const COLUMN_NAME = /^[a-z][a-z0-9_]*$/
/** Behind the name of a column: what a person sees in place of what is stored, such as `state.display_value`. */
const DISPLAY = '.display_value'
/** ServiceNow follows at most three references in one name. */
const MOST_REFERENCES = 3
/** A table that extends another one, which extends another one. More than this is a circle. */
const MOST_PARENTS = 10

const FRESH_MS = 24 * 3_600_000
/** A name that is not known can be new. So often is looked again. */
const LOOK_AGAIN_MS = 60_000

/** `moment`: a day with its time, stored in UTC. `journal`: text is added to it, and it gives none back. */
export type ColumnKind = 'text' | 'whole' | 'decimal' | 'truth' | 'moment' | 'day' | 'reference' | 'journal'

export interface Column {
  name: string
  kind: ColumnKind
  /** The table that a reference leads to. */
  to: string | null
  /** The longest text. A longer one is cut by the system without a word. */
  most: number | null
  isReadOnly: boolean
}

/** A column that a read or an action names. */
export interface NamedColumn {
  /** As it is sent to the system: `caller_id.email`. */
  path: string
  isDisplay: boolean
  column: Column
}

/** Rows of a table, each value as it is stored. */
export type ReadRows = (table: string, query: string, fields: readonly string[]) => Promise<Array<Record<string, string>>>

type Columns = ReadonlyMap<string, Column>

const KINDS: Readonly<Record<string, ColumnKind>> = {
  integer: 'whole', longint: 'whole', long: 'whole', count: 'whole', order_index: 'whole',
  decimal: 'decimal', float: 'decimal', percent_complete: 'decimal', currency: 'decimal', currency2: 'decimal', price: 'decimal', double: 'decimal',
  boolean: 'truth',
  glide_date_time: 'moment', due_date: 'moment', datetime: 'moment',
  glide_date: 'day', date: 'day',
  reference: 'reference', document_id: 'reference', domain_id: 'reference',
  journal: 'journal', journal_input: 'journal', journal_list: 'journal',
}

export class Dictionary {
  private readonly tables = new Map<string, { at: number; columns: Columns | null }>()

  constructor(private readonly now: () => Date) {}

  /** The columns that these names mean, in the same order. `place` tells one instance from another. */
  async find(place: string, table: string, names: readonly string[], read: ReadRows): Promise<NamedColumn[]> {
    const found: NamedColumn[] = []
    for (const name of names) found.push(await this.one(place, table, name, read))
    return found
  }

  /** Whether the table has this column. */
  async has(place: string, table: string, name: string, read: ReadRows): Promise<boolean> {
    return (await this.columnsOf(place, table, read, name)).has(name)
  }

  private async one(place: string, table: string, name: string, read: ReadRows): Promise<NamedColumn> {
    const isDisplay = name.endsWith(DISPLAY)
    const path = isDisplay ? name.slice(0, -DISPLAY.length) : name
    const parts = path.split('.')
    if (parts.length > MOST_REFERENCES + 1 || !parts.every((part) => COLUMN_NAME.test(part))) throw unknownColumn(name, table)
    let at = table
    for (const [index, part] of parts.entries()) {
      const column = (await this.columnsOf(place, at, read, part)).get(part)
      if (!column) throw unknownColumn(part, at)
      if (index === parts.length - 1) return { path, isDisplay, column }
      if (column.kind !== 'reference' || column.to === null) throw new CallFailure('refused', 'unknown_column', `"${name}" goes through "${part}", and this column of "${at}" is no reference to another table.`)
      at = column.to
    }
    throw new Error('unreachable')
  }

  private async columnsOf(place: string, table: string, read: ReadRows, wanted: string): Promise<Columns> {
    const key = JSON.stringify([place, table])
    const known = this.tables.get(key)
    const age = known ? this.now().getTime() - known.at : Infinity
    if (known && (known.columns?.has(wanted) ? age < FRESH_MS : age < LOOK_AGAIN_MS)) return known.columns ?? noTable(table)
    const columns = await load(table, read)
    this.tables.set(key, { at: this.now().getTime(), columns })
    return columns ?? noTable(table)
  }
}

const unknownColumn = (name: string, table: string) =>
  new CallFailure('refused', 'unknown_column', `The table "${table}" has no column "${name}". ServiceNow would ignore this name without a word and give too much, so nothing was asked.`)

function noTable(table: string): never {
  throw new CallFailure('refused', 'unknown_table', `The system has no table "${table}", or its account may not read the lists of tables and columns ("sys_db_object" and "sys_dictionary").`)
}

/** The columns of a table and of the tables that it extends. Null when there is no such table. */
async function load(table: string, read: ReadRows): Promise<Columns | null> {
  if (!COLUMN_NAME.test(table)) return null
  const chain: string[] = []
  for (let at = table; at !== ''; ) {
    const [row] = await read('sys_db_object', `name=${at}`, ['name', 'super_class.name'])
    // a query with a wrong part gives any table
    if (row?.['name'] !== at) {
      if (chain.length === 0) return null
      break
    }
    chain.push(at)
    const parent = row['super_class.name'] ?? ''
    if (chain.includes(parent) || chain.length === MOST_PARENTS || !COLUMN_NAME.test(parent)) break
    at = parent
  }
  const rows = await read('sys_dictionary', `nameIN${chain.join(',')}^elementISNOTEMPTY`, ['name', 'element', 'internal_type', 'reference', 'max_length', 'read_only'])
  const columns = new Map<string, Column>()
  // what the table itself says about a column holds before what the table above says
  for (const owner of chain) {
    for (const row of rows) {
      const { name, element = '', internal_type = '', reference = '', max_length = '', read_only } = row
      if (name !== owner || !COLUMN_NAME.test(element) || columns.has(element)) continue
      columns.set(element, { name: element, kind: KINDS[internal_type] ?? 'text', to: COLUMN_NAME.test(reference) ? reference : null, most: /^[1-9]\d{0,8}$/.test(max_length) ? Number(max_length) : null, isReadOnly: read_only === 'true' })
    }
  }
  if (columns.size === 0) throw new CallFailure('refused', 'no_dictionary', `The account of the connection may not read which columns the table "${table}" has ("sys_dictionary"). Without them a wrong name would not be noticed, so nothing was asked.`)
  return columns
}
