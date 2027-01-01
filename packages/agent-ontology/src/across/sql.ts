/** What a question about keys needs of each database beside `QuestionSql`: a key as a text whose letters count one by one, without the blanks around it. */
import { bigquerySql } from '../from-sql/bigquery.ts'
import { databricksSql } from '../from-sql/databricks.ts'
import { mysqlSql } from '../from-sql/mysql.ts'
import { oracleSql } from '../from-sql/oracle.ts'
import { tableIn, type ColumnSort, type PlainSql } from '../from-sql/plain.ts'
import { redshiftSql } from '../from-sql/redshift.ts'
import { snowflakeSql } from '../from-sql/snowflake.ts'
import { type AppEngine, APP_ENGINES, type AskedEngine, isAppEngine } from '../from-sql/describe.ts'
import { isDayOfOracle } from '../questions/key-sql.ts'
import { QUESTION_SQL } from '../questions/sql.ts'

/** Nobody writes a longer key, and a column with texts of a megabyte is not to go through the memory of anybody. */
export const LONGEST_KEY = 200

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
  /** The first letters of it. */
  first(key: string, letters: number): string
  /** Whether it is made of the signs of a keyboard alone, without a blank. */
  plain(key: string): string
  /** Something to put keys into an order that says nothing about them, and that is the same each time. */
  mixed(key: string): string
}

/** How each system writes a whole number that lies in a column for numbers with a point: as it is, and not as `4711.0` or `4.7E+003`. A spreadsheet that was read in leaves a customer number there. */
const WHOLE: Readonly<Record<Exclude<AskedEngine, AppEngine> | 'app', { type: RegExp; as: string }>> = {
  postgresql: { type: /^(?:real|double|float)/i, as: 'bigint' }, mysql: { type: /^(?:float|double|real)/i, as: 'signed' }, mariadb: { type: /^(?:float|double|real)/i, as: 'signed' },
  sqlserver: { type: /^(?:float|real)/i, as: 'decimal(19, 0)' }, oracle: { type: /^(?:BINARY_|FLOAT)/i, as: 'number(19)' }, snowflake: { type: /^float/i, as: 'number(19, 0)' },
  databricks: { type: /^(?:float|double)/i, as: 'bigint' }, bigquery: { type: /^FLOAT/i, as: 'int64' }, redshift: { type: /^(?:real|double)/i, as: 'bigint' },
  app: { type: /^(?:double|float)$/i, as: 'bigint' },
}
const text = (engine: AskedEngine) => (name: string, sort: ColumnSort): string => {
  const asText = (what: string, of: ColumnSort) => QUESTION_SQL[engine].text(what, of)
  const whole = WHOLE[isAppEngine(engine) ? 'app' : engine]
  return whole.type.test(sort.type) ? `case when ${name} = floor(${name}) and abs(${name}) < 1e18 then ${asText(`cast(${name} as ${whole.as})`, { kind: 'integer', type: whole.as })} else ${asText(name, sort)} end` : asText(name, sort)
}
const usual = (key: KeySql['key'], length: string, position: (key: string, place: string) => string, mixed: KeySql['mixed']): KeySql => ({
  key, mixed,
  filled: (one) => `${one} <> ''`,
  letters: (one) => `${length}(${one})`,
  end: (one, letters) => `upper(right(${one}, ${letters}))`,
  before: (one, place) => `case when ${position(one, place)} > 0 then left(${one}, ${position(one, place)} - 1) else ${one} end`,
  first: (one, letters) => `left(${one}, ${letters})`,
  plain: (one) => `regexp_replace(${one}, '[^!-~]', '') = ${one}`,
  cut: (one, letters) => `left(${one}, case when ${length}(${one}) > ${letters} then ${length}(${one}) - ${letters} else 0 end)`,
})
const warehouse = (engine: 'snowflake' | 'databricks' | 'bigquery' | 'redshift', order: string): KeySql => usual((name, sort) => `collate(trim(${text(engine)(name, sort)}), '${order}')`, engine === 'redshift' ? 'len' : 'length', QUESTION_SQL[engine].position, (key) => `md5(${key})`)

const mysqlKey = (name: string, sort: ColumnSort) => `trim(convert((${text('mysql')(name, sort)}) using utf8mb4) collate utf8mb4_bin)`
const mysql = usual(mysqlKey, 'char_length', (key, place) => `locate(${place}, ${key})`, (key) => `sha2(${key}, 256)`)

/** Where our program works the answer out, a column can say that capitals do not count, and for a key they do. */
const app = (engine: AppEngine): KeySql => usual((name, sort) => `(trim(${text(engine)(name, sort)}, ' ') collate "binary")`, 'length', QUESTION_SQL[engine].position, (key) => `sha256(${key})`)
const ofEachApp = <T>(make: (engine: AppEngine) => T): Record<AppEngine, T> => Object.fromEntries(APP_ENGINES.map((engine) => [engine, make(engine)])) as Record<AppEngine, T>

export const KEY_SQL: Readonly<Record<AskedEngine, KeySql>> = {
  postgresql: usual((name, sort) => `btrim((${text('postgresql')(name, sort)})::text) collate "C"`, 'length', QUESTION_SQL.postgresql.position, // a server with rules for its cryptography has no md5, and a text with a \ in it is no list of bytes
    (key) => `sha256(replace(${key}, chr(92), '/')::bytea)`),
  // it keeps room for the longest text that a type allows: with 4,000 letters for each of 200,000 keys the order of them took 32 seconds, and with one more than a key may have it takes 3
  sqlserver: { ...usual((name, sort) => `cast(ltrim(rtrim(cast(${text('sqlserver')(name, sort)} as nvarchar(4000)))) as nvarchar(${LONGEST_KEY + 1})) collate Latin1_General_100_BIN2`, 'len', (key, place) => `charindex(${place}, ${key})`, (key) => `hashbytes('SHA2_256', ${key})`), plain: (key) => `patindex(N'%[^!-~]%', ${key}) = 0` },
  mysql, mariadb: mysql,
  oracle: {
    // its days have an hour too, and only one without an hour is the key of a row
    key: (name, sort) => (isDayOfOracle(sort) ? `case when ${name} = trunc(${name}) then to_char(${name}, 'YYYY-MM-DD') end collate binary` : `trim(${text('oracle')(name, sort)}) collate binary`),
    // an empty text is nothing there
    filled: (key) => `${key} is not null`,
    letters: (key) => `length(${key})`,
    end: (key, letters) => `upper(substr(${key}, -${letters}))`,
    before: (key, place) => `case when instr(${key}, ${place}) > 0 then substr(${key}, 1, instr(${key}, ${place}) - 1) else ${key} end`,
    first: (key, letters) => `substr(${key}, 1, ${letters})`,
    plain: (key) => `regexp_replace(${key}, '[^!-~]', '') = ${key}`,
    cut: (key, letters) => `substr(${key}, 1, greatest(length(${key}) - ${letters}, 0))`,
    mixed: (key) => `standard_hash(${key}, 'SHA256')`,
  },
  snowflake: warehouse('snowflake', ''),
  bigquery: warehouse('bigquery', ''),
  databricks: warehouse('databricks', 'UTF8_BINARY'),
  redshift: warehouse('redshift', 'cs'),
  ...ofEachApp(app),
}

/** Some rows of a table with very many: a part by chance where the system can give one, and its newest rows where it cannot. */
export const PART_SQL: Readonly<Record<AskedEngine, PlainSql['part']>> = {
  postgresql: ({ columns, table, where, rows, large }) => `select ${columns} from ${tableIn(QUESTION_SQL.postgresql, table)} f${large ? ` tablesample system (${large.percent}) repeatable (1)` : ''}${where === null ? '' : ` where ${where}`} limit ${rows}`,
  sqlserver: ({ columns, table, where, rows, large }) => `select top (${rows}) ${columns} from ${tableIn(QUESTION_SQL.sqlserver, table)} as f${large ? ` tablesample system (${large.percent} percent) repeatable (1)` : ''}${where === null ? '' : ` where ${where}`}`,
  mysql: mysqlSql.part, mariadb: mysqlSql.part, oracle: oracleSql.part, snowflake: snowflakeSql.part, bigquery: bigquerySql.part,
  // the sample stands in front of the name here, and the statement check reads it only where there is none
  databricks: ({ table, large, ...part }) => (large === null ? databricksSql.part({ table, large, ...part }) : `select ${part.columns} from (select * from ${tableIn(databricksSql, table)} tablesample (${large.percent} percent)) as f${part.where === null ? '' : ` where ${part.where}`} limit ${part.rows}`),
  // `random()` would be asked for each row of the table, and the statement check knows no function that gives another answer each time. The first rows come from every part of the cluster
  redshift: (part) => redshiftSql.part({ ...part, large: null }),
  ...ofEachApp((engine): PlainSql['part'] => ({ columns, table, where, rows }) => `select ${columns} from ${tableIn(QUESTION_SQL[engine], table)} f${where === null ? '' : ` where ${where}`} limit ${rows}`),
}
