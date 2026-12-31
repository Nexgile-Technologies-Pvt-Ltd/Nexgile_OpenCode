/** How each database writes what a check needs, and nothing that one of them does not have (RDY-4). */
import type { SqlName } from './types.ts'

export interface DatabaseWay {
  /** A name as it stands in a statement. */
  q(name: string): string
  /** Behind a select without a table. */
  dual: string
  /** `<whole number> times <text>` and so on, for the 100,000 rows. */
  textOf(number: string): string
  /** The type of a text with up to 200 signs, and of a whole number, for the tables of the check. */
  text: string
  number: string
  /** Behind the type of a column that is the key of its table, where that makes a read faster. */
  key: string
  /** A text with so many letters. */
  repeated(letter: string, times: number): string
  /** How many questions with this mark still run for this account. Null: the system does not say it to an account that only reads. */
  running: ((mark: string) => string) | null
  /** Makes the place for the tables, and gives it away again with all that is in it. */
  makePlace(name: string): string[]
  dropPlace(name: string, tables: readonly string[]): string[]
  /** Lets the account of the connection read the tables. */
  grant(name: string, tables: readonly string[], reader: string): string[]
  /** Makes the database show a person only their own rows, where it can. `setting`: the name under which it gets the person. */
  rowRules: ((name: string, table: string, reader: string, setting: string) => string[]) | null
}

const quoted = (sign: string) => (name: string): string => `${sign}${name.replaceAll(sign, sign + sign)}${sign}`
const none = { dual: '', key: '', running: null, rowRules: null }
const at = (q: DatabaseWay['q'], name: string, table: string): string => `${q(name)}.${q(table)}`

const [double, back] = [quoted('"'), quoted('`')]
const likePostgres = {
  q: double, dual: '', text: 'varchar(200)', number: 'integer',
  textOf: (number: string) => `'row ' || cast(${number} as varchar(20))`,
  repeated: (letter: string, times: number) => `repeat('${letter}', ${times})`,
  makePlace: (name: string) => [`create schema ${double(name)}`],
  dropPlace: (name: string) => [`drop schema if exists ${double(name)} cascade`],
  grant: (name: string, _: readonly string[], reader: string) => [`grant usage on schema ${double(name)} to ${double(reader)}`, `grant select on all tables in schema ${double(name)} to ${double(reader)}`],
}
const mysql: DatabaseWay = {
  ...none, q: back, text: 'varchar(200)', number: 'int', key: ' primary key',
  textOf: (number) => `concat('row ', ${number})`,
  repeated: (letter, times) => `repeat('${letter}', ${times})`,
  // an account sees its own questions there, and only those
  running: (mark) => `select count(*) as running from information_schema.processlist where command = 'Query' and id <> connection_id() and info like '%${mark}%'`,
  makePlace: (name) => [`create database ${back(name)} character set utf8mb4`],
  dropPlace: (name) => [`drop database if exists ${back(name)}`],
  grant: (name, _, reader) => [`grant select on ${back(name)}.* to '${reader.replaceAll("'", "''")}'@'%'`],
}

const bracketed = (name: string): string => `[${name.replaceAll(']', ']]')}]`
const letters = (text: string): string => `'${text.replaceAll("'", "''")}'`

export const WAYS: Readonly<Record<SqlName, DatabaseWay>> = {
  postgresql: {
    ...none, ...likePostgres, key: ' primary key',
    running: (mark) => `select count(*) as running from pg_stat_activity where state = 'active' and pid <> pg_backend_pid() and query like '%${mark}%'`,
    rowRules: (name, table, reader, setting) => [
      `alter table ${at(double, name, table)} enable row level security`,
      `create policy own_rows on ${at(double, name, table)} for select to ${double(reader)} using ("owner" = current_setting(${letters(setting)}, true))`,
    ],
  },
  redshift: { ...none, ...likePostgres },
  mysql,
  mariadb: mysql,
  sqlserver: {
    ...none, q: bracketed, text: 'nvarchar(200)', number: 'int', key: ' primary key',
    textOf: (number) => `concat('row ', ${number})`,
    repeated: (letter, times) => `replicate(cast('${letter}' as varchar(max)), ${times})`,
    makePlace: (name) => [`create schema ${bracketed(name)}`],
    dropPlace: (name, tables) => [
      `drop security policy if exists ${at(bracketed, name, 'own_rows')}`, `drop function if exists ${at(bracketed, name, 'is_own')}`,
      ...tables.map((table) => `drop table if exists ${at(bracketed, name, table)}`), `drop schema if exists ${bracketed(name)}`,
    ],
    grant: (name, _, reader) => [`grant select on schema::${bracketed(name)} to ${bracketed(reader)}`],
    rowRules: (name, table, reader, setting) => [
      `create function ${at(bracketed, name, 'is_own')}(@owner nvarchar(200)) returns table with schemabinding as return select 1 as is_own where @owner = cast(session_context(N${letters(setting)}) as nvarchar(200))`,
      `create security policy ${at(bracketed, name, 'own_rows')} add filter predicate ${at(bracketed, name, 'is_own')}([owner]) on ${at(bracketed, name, table)} with (state = on)`,
      `grant view definition on object::${at(bracketed, name, 'own_rows')} to ${bracketed(reader)}`,
    ],
  },
  oracle: {
    ...none, q: double, dual: ' from dual', text: 'varchar2(200 char)', number: 'number(10)', key: ' primary key',
    textOf: (number) => `'row ' || ${number}`,
    repeated: (letter, times) => `rpad('${letter}', ${times}, '${letter}')`,
    // a schema of Oracle is an account. This one can sign in nowhere
    makePlace: (name) => [`create user ${double(name)} no authentication quota unlimited on users`],
    // the newest Oracle alone has "if exists" for it
    dropPlace: (name) => [`begin execute immediate ${letters(`drop user ${double(name)} cascade`)}; exception when others then if sqlcode <> -1918 then raise; end if; end;`],
    grant: (name, tables, reader) => tables.map((table) => `grant select on ${at(double, name, table)} to ${double(reader.toUpperCase())}`),
    rowRules: (name, table) => [
      `create function ${at(double, name, 'is_own')}(s varchar2, t varchar2) return varchar2 is begin return '"owner" = sys_context(''USERENV'', ''CLIENT_IDENTIFIER'')'; end;`,
      `begin dbms_rls.add_policy(${letters(double(name))}, ${letters(double(table))}, 'own_rows', ${letters(double(name))}, '"is_own"', 'select'); end;`,
    ],
  },
  snowflake: {
    ...none, q: double, text: 'varchar(200)', number: 'integer',
    textOf: (number) => `'row ' || cast(${number} as varchar(20))`,
    repeated: (letter, times) => `repeat('${letter}', ${times})`,
    makePlace: (name) => [`create schema ${double(name)}`],
    dropPlace: (name) => [`drop schema if exists ${double(name)} cascade`],
    grant: (name, _, reader) => [`grant usage on schema ${double(name)} to role ${double(reader)}`, `grant select on all tables in schema ${double(name)} to role ${double(reader)}`],
  },
  databricks: {
    ...none, q: back, text: 'string', number: 'int',
    textOf: (number) => `concat('row ', cast(${number} as string))`,
    repeated: (letter, times) => `repeat('${letter}', ${times})`,
    makePlace: (name) => [`create schema ${back(name)}`],
    dropPlace: (name) => [`drop schema if exists ${back(name)} cascade`],
    grant: (name, _, reader) => [`grant use schema, select on schema ${back(name)} to ${back(reader)}`],
  },
  bigquery: {
    ...none, q: (name) => `\`${name.replace(/[\\`]/g, '\\$&')}\``, text: 'string', number: 'int64',
    textOf: (number) => `concat('row ', cast(${number} as string))`,
    repeated: (letter, times) => `repeat('${letter}', ${times})`,
    makePlace: (name) => [`create schema ${back(name)}`],
    dropPlace: (name) => [`drop schema if exists ${back(name)} cascade`],
    grant: (name, _, reader) => [`grant \`roles/bigquery.dataViewer\` on schema ${back(name)} to "serviceAccount:${reader}"`],
  },
}

/** The numbers from 0 to 99,999, in the words that every system knows. The name of the table is `numbers`, and its column `n`. */
export function numbersWith({ dual }: Pick<DatabaseWay, 'dual'>): string {
  const digits = Array.from({ length: 10 }, (_, digit) => `select ${digit}${digit === 0 ? ' as n' : ''}${dual}`).join(' union all ')
  return `with digits as (${digits}), numbers as (select a.n + 10 * b.n + 100 * c.n + 1000 * d.n + 10000 * e.n as n from digits a cross join digits b cross join digits c cross join digits d cross join digits e)`
}
