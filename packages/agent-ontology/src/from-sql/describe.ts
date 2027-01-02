/**
 * What a database says about itself, in one shape for every engine. The readers write it (postgres.ts, oracle.ts, …), and everything else
 * in this folder only reads it.
 *
 * It holds no value of a row, except in `examples`, and those are only there when the setting of the area allows it.
 */

import type { WrittenDay } from '@nexgile/agent-spec/schema'
import type { FoundRate, RateAnswer, RateQuestion } from './rates.ts'
import type { TreeShape } from './trees.ts'
import type { DayAnswer, DayQuestion } from './written-days.ts'

/** Those that are asked in SQL. Only they answer a query that a person wrote, or a question in plain language. */
export const SQL_ENGINES = ['postgresql', 'sqlserver', 'oracle', 'mysql', 'mariadb', 'snowflake', 'databricks', 'bigquery', 'redshift'] as const
export type SqlEngine = (typeof SQL_ENGINES)[number]
/** Those that keep documents, each with fields of its own (documents.ts). */
export const DOCUMENT_ENGINES = ['mongodb', 'dynamodb'] as const
export type DocumentEngine = (typeof DOCUMENT_ENGINES)[number]
/** They are no database: a program of ours makes their records look like tables, and asks the system (`apps.ts`). */
export const APP_ENGINES = ['salesforce', 'sap', 'servicenow', 'dynamics'] as const
export type AppEngine = (typeof APP_ENGINES)[number]
/** All that are asked in SQL: the databases, and the systems for which our program works the answer out. */
export type AskedEngine = SqlEngine | AppEngine
export const isAppEngine = (engine: string): engine is AppEngine => (APP_ENGINES as readonly string[]).includes(engine)
export const DATABASE_ENGINES = [...SQL_ENGINES, ...DOCUMENT_ENGINES, ...APP_ENGINES] as const
export type DatabaseEngine = (typeof DATABASE_ENGINES)[number]

export interface TableName {
  schema: string
  name: string
}

/** How many rows there are. `statistics`: what the database believes, without looking. It costs nothing and can be wrong. */
export interface RowCount {
  count: number | null
  how: 'statistics' | 'counted' | 'unknown'
}

/** One line of the list from which a person chooses. */
export interface TableListing extends TableName {
  kind: 'table' | 'view'
  columns: number
  rows: RowCount
  /** False when the account may not read it. Then it can be chosen, but only its names are known. */
  readable: boolean
  comment?: string
}

/** What a column holds, whatever word the database has for it. */
export const COLUMN_KINDS = ['text', 'integer', 'decimal', 'boolean', 'date', 'moment', 'time', 'uuid', 'json', 'binary', 'list', 'other'] as const
export type ColumnKind = (typeof COLUMN_KINDS)[number]

export interface ColumnDescription {
  name: string
  kind: ColumnKind
  /** As the database writes it: `character varying(40)`. */
  type: string
  nullable: boolean
  /** Characters of a text, when there is a limit. */
  maxLength?: number
  /** Of a text in MySQL and MariaDB that is not kept in the whole of Unicode: its set of letters and their order, `latin1` and `latin1_german1_ci`. */
  signs?: { set: string; order: string }
  /** Of a text: for the database, big and small letters are the same in every comparison with it. So its index finds an address, however somebody wrote it. */
  anyCase?: true
  /** For `integer`: it can hold more digits than a JSON number, 8 bytes and more. */
  big?: boolean
  /** For `decimal`: the digits behind the point, when there are more of them than an amount of a package can have. */
  digits?: number
  /** The database counts it up by itself, so its values say nothing: 1, 2, 3 are in every such column. */
  counted?: boolean
  comment?: string
  /** Every question with its name in it is refused, whoever asks. So it stays out of those about several columns, or the others would get no answer either. */
  notAsked?: true
  /** The only values that the database allows: an enum or a check. They are a part of the description, not values of rows. For `list`: of one item. */
  choices?: string[]
  /** For `list`: what one item is. */
  items?: ColumnKind
  /** Different values of rows, only when the area allows it. Never of a column that looks personal. */
  examples?: string[]
  /**
   * It holds days, though its type is one for numbers or texts (written-days.ts): how they are written, how many of the rows that were looked at hold something, and in how many of those no day
   * stands.
   */
  written?: { as: WrittenDay; filled: number; odd: number }
  /** It is the exchange rate of its row, and its rows say which way round it is (rates.ts). Null: it looks like one, and only a person can say it. */
  rate?: FoundRate | null
  /** Its values say who somebody is, or it points at a column that does, whatever its name is. */
  aboutPerson?: boolean
  /**
   * The database has a mask for it: it shows this account something else in the place of the value, such as 0 or "xxxx". `shown`: only in what comes back, and a condition still goes by the real value.
   * `everywhere`: in a condition too. `maybe`: it says that there is a mask, and not what the mask does for this account.
   */
  masked?: 'shown' | 'everywhere' | 'maybe'
  /** Of a field of documents: what was noticed in those that were looked at. Absent: each of them has it, with a value of one kind. */
  seen?: SeenInDocuments
}

export interface SeenInDocuments {
  documents: number
  /** So many have no such field, or nothing in it. */
  missing: number
  /** Kinds of values that fewer of them have. */
  others: { kind: ColumnKind; count: number }[]
  /** What nearly all of the values are, or can be read as: an amount that some documents have as a text. A question reads all of them so. */
  mostly?: ColumnKind
}

export interface ForeignKey {
  name: string
  columns: string[]
  to: TableName
  toColumns: string[]
}

export interface TableDescription extends TableName {
  kind: 'table' | 'view'
  comment?: string
  columns: ColumnDescription[]
  /** The columns of the primary key, in its order. */
  primaryKey: string[] | null
  /** Other columns that are unique together. */
  uniqueKeys: string[][]
  foreignKeys: ForeignKey[]
  rows: RowCount
  readable: boolean
  /** The table has rules for its rows, and the database shows this account only those that they let through. What is counted there is about those only. */
  someRowsOnly?: true
  /**
   * This is a list inside of documents, and each of its items is a row: `orders.lines[]` is the list `lines[]` in the documents of `orders`. Its columns are places in
   * the document: `lines[].sku`, and also the fields above it. `keys`: fields that no two of these documents have alike. `documents`: so many there are, when somebody knows it.
   */
  list?: { of: string; path: string; keys: string[][]; documents: number | null }
  /** For documents: out of so many of them the fields are known. */
  looked?: number
  /** For documents: fields that no query can name, because their names hold a point or begin with a dollar sign. */
  unnamed?: string[]
  /** For documents: the lists in them that can be asked as tables of their own. */
  lists?: string[]
  /** For documents: the fields of each index, in its order. */
  indexes?: string[][]
}

/** Columns that could mean the same thing in two tables. With `when`, only the rows in which another column has this value are looked at. */
export interface LinkQuestion {
  from: TableName & { columns: string[] }
  to: TableName & { columns: string[] }
  when?: { column: string; equals: string }
}

/** Numbers only. The database counts, and no value leaves it. */
export interface Matches {
  /** Different values that were looked at, at most as many as the reader's limit. */
  values: number
  /** How many of them are also on the other side. */
  found: number
  /** False: only a part of the rows was looked at. */
  all: boolean
  /** How many of the values looked at are no accident when they stand in two places (`TELLING`). */
  telling?: number
}

/** Where else the values of a column are: a few of them are looked for in the keys of many tables. */
export interface SearchQuestion {
  from: TableName & { column: string }
  to: (TableName & { column: string })[]
}

export interface SearchAnswer {
  /** Different values that were looked for. */
  values: number
  /** For each table of the question, how many of them are there. */
  found: number[]
  /** As in `Matches`. */
  telling?: number
}

export interface KeyQuestion extends TableName {
  columns: string[]
}

/** Whether columns are different in each row. Numbers only. */
export interface KeyAnswer {
  rows: number
  different: number
  /** Rows in which one of the columns is empty. */
  empty: number
  all: boolean
}

/** What the account may do beside reading. */
export interface AccountReport {
  name: string
  /** Sentences for a person. None: it can only read. */
  tooMuch: string[]
}

/** Something that the reader could not read. The others are read all the same. */
export interface NotRead {
  table: TableName
  /** `no_right`, `too_slow`, `gone`, or `failed` with the sentence of the database. */
  why: 'no_right' | 'too_slow' | 'gone' | 'failed'
  message: string
}

/**
 * Reads one database. Every method only reads, and has a limit of time for each query in the database itself.
 *
 * When the connection breaks, a method throws `ConnectionLost`. `draftFromDatabase` keeps what it had and goes on from there.
 */
/**
 * Where the name of a table leads, as a read finds it: a table or a view, by its own place, or `elsewhere`: something of another database, or of
 * the database itself, about which nobody here can tell anything.
 */
export type Found = (TableName & { readable: boolean }) | 'elsewhere'

/** What a rule of the database hides from the account in a table. `isText` is only said of a column whose mask is sure. */
export interface HiddenIn {
  someRows: boolean
  masked: { name: string; isText: boolean; masked: NonNullable<ColumnDescription['masked']> }[]
}

export interface DatabaseReader {
  readonly engine: DatabaseEngine
  /** The name of the connection or the database, for the source of each draft. Never an address, because that can hold a password. */
  readonly name: string
  account(): Promise<AccountReport>
  /** Every table and view that is not of the database itself, sorted by name. */
  list(): Promise<TableListing[]>
  /**
   * What a read finds with these names, each in its parts (`["finance", "invoices"]`). Without a schema the settings of the account say where to
   * look first. It also finds what `list` leaves out, because nobody would draft it: a part of a partitioned table, the table with the old rows
   * of another one, another name for a table (a synonym). Null: a read finds nothing.
   */
  find(names: ReadonlyArray<readonly string[]>): Promise<(Found | null)[]>
  /** Of tables in `list`, and of those that `find` gave. */
  describe(tables: readonly TableName[]): Promise<{ tables: TableDescription[]; notRead: NotRead[] }>
  /**
   * What its catalogue says about rules for rows and masks in these tables, in their order. It reads no row and runs no view, so it can be asked before each question; `describe` says more about views.
   * Not there: the system has neither, or says it in another way.
   */
  hides?(tables: readonly TableName[]): Promise<HiddenIn[]>
  /** Null when the database could not say it in time, or when the account may not read one of the two. */
  matches(question: LinkQuestion): Promise<Matches | null>
  search(question: SearchQuestion): Promise<SearchAnswer | null>
  isKey(question: KeyQuestion): Promise<KeyAnswer | null>
  /** Up to `limit` different values of a column as texts, or null when there are more. Only called when the area allows example values. */
  examples(table: TableName, column: string, limit: number): Promise<string[] | null>
  /** In which of these columns days stand, out of a part of the rows. Numbers only. Not there: the system has a type for a day, and everybody uses it. */
  writtenDays?(table: TableDescription, asked: readonly DayQuestion[]): Promise<DayAnswer[] | null>
  /** What the rows say about an exchange rate that stands in each of them: counts and averages, each of one currency. */
  exchangeRates?(table: TableDescription, asked: RateQuestion): Promise<RateAnswer | null>
  /** How the rows of a table lie in each other, by the column that names the larger one and the key of that. Null as above. */
  treeShape?(table: TableDescription, from: string, to: string): Promise<TreeShape | null>
}

export class ConnectionLost extends Error {
  override name = 'ConnectionLost'
}

/** `finance.invoices`: the place of a table as it stands in the source of an entry. */
/** An amount of a package has at most six digits behind the point. */
const MOST_DIGITS = 6
export const digitsOf = (kind: ColumnKind, scale: number | null): { digits?: number } => (kind === 'decimal' && scale !== null && scale > MOST_DIGITS ? { digits: scale } : {})

export const placeOf = (table: TableName): string => `${table.schema}.${table.name}`
/** A name that no other pair of names can make, also when a name has a point in it. */
export const tableKey = (table: TableName): string => JSON.stringify([table.schema, table.name])
export const columnsPlace = (side: TableName & { columns: readonly string[] }): string => (side.columns.length === 1 ? `${placeOf(side)}.${side.columns[0]}` : `${placeOf(side)}.(${side.columns.join(', ')})`)

/** True where the database says for sure that this account gets something else in the place of the value. */
export const isMasked = ({ masked }: Pick<ColumnDescription, 'masked'>): boolean => masked === 'shown' || masked === 'everywhere'
export const columnOf = (table: TableDescription, name: string): ColumnDescription | undefined => table.columns.find((column) => column.name === name)

/** True when these columns together are different in each row, because the database says so. */
export function isUnique(table: TableDescription, columns: readonly string[]): boolean {
  const within = (key: readonly string[]) => key.length > 0 && key.every((column) => columns.includes(column))
  return (table.primaryKey !== null && within(table.primaryKey)) || table.uniqueKeys.some(within)
}

/** Every description of a database in this file, looked up by its name. */
export function tableIndex(tables: readonly TableDescription[]): Map<string, TableDescription> {
  return new Map(tables.map((table) => [tableKey(table), table]))
}
