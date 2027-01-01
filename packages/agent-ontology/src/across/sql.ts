/** What a question about keys needs of each database beside `QuestionSql`: a key as a text whose letters count one by one, without the blanks around it. */
import type { ColumnSort } from '../from-sql/plain.ts'
import type { SqlEngine } from '../from-sql/describe.ts'
import { QUESTION_SQL } from '../questions/sql.ts'

export interface KeySql {
  key(name: string, sort: ColumnSort): string
  /** Whether something stands in a key that came out of `key()`. */
  filled(key: string): string
  letters(key: string): string
  /** The last letters of it, in capitals. */
  end(key: string, letters: number): string
  /** What stands in front of this text. Without the text in it, the key itself. */
  before(key: string, place: string): string
  /** The key without its last letters. */
  cut(key: string, letters: number): string
  /** Something to put keys into an order that says nothing about them, and that is the same each time. */
  mixed(key: string): string
}

/** How each system writes a whole number that lies in a column for numbers with a point: as it is, and not as `4711.0` or `4.7E+003`. A spreadsheet that was read in leaves a customer number there. */
const WHOLE: Readonly<Record<SqlEngine, { type: RegExp; as: string }>> = {
  postgresql: { type: /^(?:real|double|float)/i, as: 'bigint' }, mysql: { type: /^(?:float|double|real)/i, as: 'signed' }, mariadb: { type: /^(?:float|double|real)/i, as: 'signed' },
  sqlserver: { type: /^(?:float|real)/i, as: 'decimal(19, 0)' }, oracle: { type: /^(?:BINARY_|FLOAT)/i, as: 'number(19)' }, snowflake: { type: /^float/i, as: 'number(19, 0)' },
  databricks: { type: /^(?:float|double)/i, as: 'bigint' }, bigquery: { type: /^FLOAT/i, as: 'int64' }, redshift: { type: /^(?:real|double)/i, as: 'bigint' },
}
const text = (engine: SqlEngine) => (name: string, sort: ColumnSort): string => {
  const asText = (what: string, of: ColumnSort) => QUESTION_SQL[engine].text(what, of)
  const whole = WHOLE[engine]
  return whole.type.test(sort.type) ? `case when ${name} = floor(${name}) and abs(${name}) < 1e18 then ${asText(`cast(${name} as ${whole.as})`, { kind: 'integer', type: whole.as })} else ${asText(name, sort)} end` : asText(name, sort)
}
const usual = (key: KeySql['key'], length: string, position: (key: string, place: string) => string, mixed: KeySql['mixed']): KeySql => ({
  key, mixed,
  filled: (one) => `${one} <> ''`,
  letters: (one) => `${length}(${one})`,
  end: (one, letters) => `upper(right(${one}, ${letters}))`,
  before: (one, place) => `case when ${position(one, place)} > 0 then left(${one}, ${position(one, place)} - 1) else ${one} end`,
  cut: (one, letters) => `left(${one}, case when ${length}(${one}) > ${letters} then ${length}(${one}) - ${letters} else 0 end)`,
})
const warehouse = (engine: 'snowflake' | 'databricks' | 'bigquery' | 'redshift', order: string): KeySql => usual((name, sort) => `collate(trim(${text(engine)(name, sort)}), '${order}')`, engine === 'redshift' ? 'len' : 'length', QUESTION_SQL[engine].position, (key) => `md5(${key})`)

const mysqlKey = (name: string, sort: ColumnSort) => `trim(convert((${text('mysql')(name, sort)}) using utf8mb4) collate utf8mb4_bin)`
const mysql = usual(mysqlKey, 'char_length', (key, place) => `locate(${place}, ${key})`, (key) => `sha2(${key}, 256)`)

export const KEY_SQL: Readonly<Record<SqlEngine, KeySql>> = {
  postgresql: usual((name, sort) => `btrim((${text('postgresql')(name, sort)})::text) collate "C"`, 'length', QUESTION_SQL.postgresql.position, (key) => `sha256(convert_to(${key}, 'UTF8'))`),
  sqlserver: usual((name, sort) => `ltrim(rtrim(cast(${text('sqlserver')(name, sort)} as nvarchar(4000)))) collate Latin1_General_100_BIN2`, 'len', (key, place) => `charindex(${place}, ${key})`, (key) => `hashbytes('SHA2_256', ${key})`),
  mysql, mariadb: mysql,
  oracle: {
    key: (name, sort) => `trim(${text('oracle')(name, sort)}) collate binary`,
    // an empty text is nothing there
    filled: (key) => `${key} is not null`,
    letters: (key) => `length(${key})`,
    end: (key, letters) => `upper(substr(${key}, -${letters}))`,
    before: (key, place) => `case when instr(${key}, ${place}) > 0 then substr(${key}, 1, instr(${key}, ${place}) - 1) else ${key} end`,
    cut: (key, letters) => `substr(${key}, 1, greatest(length(${key}) - ${letters}, 0))`,
    mixed: (key) => `standard_hash(${key}, 'SHA256')`,
  },
  snowflake: warehouse('snowflake', ''),
  bigquery: warehouse('bigquery', ''),
  databricks: warehouse('databricks', 'UTF8_BINARY'),
  redshift: warehouse('redshift', 'cs'),
}
