/**
 * A table of a made-up system: said once, and made in PostgreSQL, SQL Server or MySQL. The rows are written as text, which each of the three reads faster than
 * statements: five million of them in seconds.
 */
export type Dialect = 'postgresql' | 'sqlserver' | 'mysql'
/** `text:80` and `char:10` have a length. `utc`: a moment, in UTC. `moment`: the same where the database does not know of which clock it is. `money`: two digits behind the point. `rate`: four. */
export type Kind = 'int' | 'money' | 'rate' | 'date' | 'time' | 'utc' | 'moment' | 'flag' | `text:${number}` | `char:${number}`
export interface Column { name: string; kind: Kind; /** What somebody wrote beside it in the database. Most have nothing. */ note?: string; isNeeded?: boolean }
/** One row: a text for each column, in their order. Null: nothing stands there. */
export type Put = (...values: ReadonlyArray<string | number | null>) => void
export interface Table {
  schema: string
  name: string
  note?: string
  columns: readonly Column[]
  key: readonly string[]
  /** Foreign keys that the database knows. Many links have none, as in real life. */
  links?: ReadonlyArray<{ columns: readonly string[]; to: string; toColumns: readonly string[] }>
  indexes?: ReadonlyArray<readonly string[]>
  /** So many orders (or invoices) its rows are made of. They are then written in pieces, and never lie in the memory all at once. */
  pieces?: number
  rows(put: Put, from: number, until: number): void
}

/** `name!` is always there, `name: a note`. */
export const columns = (given: Readonly<Record<string, Kind | readonly [Kind, string]>>): Column[] => Object.entries(given).map(([name, kind]) => ({
  name: name.replace(/!$/, ''), kind: typeof kind === 'string' ? kind : kind[0], isNeeded: name.endsWith('!'), ...(typeof kind === 'string' ? {} : { note: kind[1] }),
}))

const TYPES: Readonly<Record<Dialect, Readonly<Record<string, (length: number) => string>>>> = {
  postgresql: { int: () => 'integer', money: () => 'numeric(15,2)', rate: () => 'numeric(9,4)', date: () => 'date', time: () => 'time(0)', utc: () => 'timestamptz(0)', moment: () => 'timestamp(0)', flag: () => 'boolean', text: () => 'text', char: (n) => `char(${n})` },
  sqlserver: { int: () => 'int', money: () => 'decimal(15,2)', rate: () => 'decimal(9,4)', date: () => 'date', time: () => 'time(0)', utc: () => 'datetime2(0)', moment: () => 'datetime2(0)', flag: () => 'bit', text: (n) => `nvarchar(${n})`, char: (n) => `char(${n})` },
  mysql: { int: () => 'int', money: () => 'decimal(15,2)', rate: () => 'decimal(9,4)', date: () => 'date', time: () => 'time', utc: () => 'datetime', moment: () => 'datetime', flag: () => 'tinyint(1)', text: (n) => `varchar(${n})`, char: (n) => `char(${n})` },
}
/** The same in the words of Snowflake, whose made-up copy lies on a PostgreSQL and is filled like one. */
export const makingInSnowflake = ({ schema, name, columns: all, key }: Table): string => `create table ${schema}.${name} (${all.map(({ name: column, kind, isNeeded }) => {
  const [word = '', length] = kind.split(':')
  const type = { int: 'number(10, 0)', money: 'number(15, 2)', rate: 'number(9, 4)', date: 'date', time: 'time', utc: 'timestamp_tz', moment: 'timestamp_ntz', flag: 'boolean' }[word] ?? `varchar(${length})`
  return `${column} ${type}${isNeeded || key.includes(column) ? ' not null' : ''}`
}).join(', ')})`
export const typeOf = (kind: Kind, dialect: Dialect): string => { const [word = '', length] = kind.split(':'); return TYPES[dialect][word]!(Number(length)) }
const QUOTES: Readonly<Record<Dialect, readonly [string, string]>> = { postgresql: ['"', '"'], sqlserver: ['[', ']'], mysql: ['`', '`'] }
export const quoted = (name: string, dialect: Dialect): string => QUOTES[dialect][0] + name + QUOTES[dialect][1]
const textIn = (text: string, dialect: Dialect): string => `${dialect === 'sqlserver' ? 'N' : ''}'${text.replaceAll("'", "''")}'`
/** In MySQL a schema is a database, and the connection names it. */
export const placeOf = ({ schema, name }: Pick<Table, 'schema' | 'name'>, dialect: Dialect): string => (dialect === 'mysql' ? quoted(name, dialect) : `${quoted(schema, dialect)}.${quoted(name, dialect)}`)

/** The statement that makes a table without its rows. What is checked for each row (keys, links) comes after the rows: `finishing`. */
export function making(table: Table, dialect: Dialect): string {
  const lines = table.columns.map(({ name, kind, note, isNeeded }) => `${quoted(name, dialect)} ${typeOf(kind, dialect)}${isNeeded || table.key.includes(name) ? ' not null' : ' null'}${dialect === 'mysql' && note ? ` comment ${textIn(note, dialect)}` : ''}`)
  return `create table ${placeOf(table, dialect)} (${lines.join(', ')})${dialect === 'mysql' ? `${table.note ? ` comment ${textIn(table.note, dialect)}` : ''} character set utf8mb4` : ''}`
}
export function finishing(table: Table, dialect: Dialect): string[] {
  const place = placeOf(table, dialect)
  const list = (names: readonly string[]): string => names.map((name) => quoted(name, dialect)).join(', ')
  const notes = [...(table.note ? [[null, table.note] as const] : []), ...table.columns.flatMap(({ name, note }) => (note ? [[name, note] as const] : []))]
  const noteOf = (column: string | null, note: string): string => (dialect === 'postgresql'
    ? `comment on ${column === null ? `table ${place}` : `column ${place}.${quoted(column, dialect)}`} is ${textIn(note, dialect)}`
    : `exec sys.sp_addextendedproperty @name = N'MS_Description', @value = ${textIn(note, dialect)}, @level0type = N'SCHEMA', @level0name = ${textIn(table.schema, dialect)}, @level1type = N'TABLE', @level1name = ${textIn(table.name, dialect)}${column === null ? '' : `, @level2type = N'COLUMN', @level2name = ${textIn(column, dialect)}`}`)
  return [
    `alter table ${place} add ${dialect === 'mysql' ? '' : `constraint ${quoted(`PK_${table.name}`, dialect)} `}primary key (${list(table.key)})`,
    ...(table.indexes ?? []).map((names, at) => `create index ${quoted(`${table.name}_${at + 1}`, dialect)} on ${place} (${list(names)})`),
    ...(dialect === 'mysql' ? [] : notes.map(([column, note]) => noteOf(column, note))),
  ]
}
/** Keys to other tables, when all tables are there. */
export const linking = (table: Table, dialect: Dialect): string[] => (table.links ?? []).map(({ columns: names, to, toColumns }, at) => {
  const list = (some: readonly string[]): string => some.map((name) => quoted(name, dialect)).join(', ')
  return `alter table ${placeOf(table, dialect)} add constraint ${quoted(`FK_${table.name}_${at + 1}`, dialect)} foreign key (${list(names)}) references ${placeOf({ schema: table.schema, name: to }, dialect)} (${list(toColumns)})`
})

const PIECE = 40_000
/**
 * The rows as text, a tab between two columns and a line for each row. `COPY` of PostgreSQL and `LOAD DATA` of MySQL read `\N` as nothing, `BULK INSERT` of SQL
 * Server reads nothing as nothing. No value of this company holds a tab, a line end or a backslash, and a test looks for one.
 */
export function* textOf(table: Table, dialect: Dialect): Generator<string> {
  const none = dialect === 'sqlserver' ? '' : '\\N'
  const isFlagDigit = dialect !== 'postgresql' && table.columns.some(({ kind }) => kind === 'flag')
  const all = table.pieces ?? 1
  const step = table.pieces === undefined ? 1 : PIECE
  for (let from = 0; from < all; from += step) {
    let text = ''
    table.rows((...values) => {
      for (let at = 0; at < values.length; at++) {
        const value = values[at]
        if (at > 0) text += '\t'
        text += value === null || value === undefined ? none : isFlagDigit && table.columns[at]!.kind === 'flag' ? (value === 't' ? 1 : 0) : value
      }
      text += '\n'
    }, from, Math.min(all, from + step))
    if (text) yield text
  }
}
