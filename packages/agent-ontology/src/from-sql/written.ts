/**
 * What a column holds, by its type as the database writes it: `numeric(12,2)`, `NUMBER(38,0)`, `timestamp(3) with time zone`. A list of all tables of a
 * warehouse keeps only that text, and the readers of this folder ask for much more, for a few tables.
 */
import type { ColumnKind, DatabaseEngine } from './describe.ts'

const GROUPS: ReadonlyArray<readonly [ColumnKind, string]> = [
  ['text', 'char, character, character varying, varchar, varchar2, nvarchar, nvarchar2, nchar, bpchar, text, tinytext, mediumtext, longtext, ntext, string, name, citext, xml, sysname, clob, nclob, enum, set, inet4, inet6, time with time zone'],
  ['integer', 'smallint, integer, int, int64, bigint, tinyint, mediumint, year, byteint'],
  ['decimal', 'numeric, decimal, number, bignumeric, real, double precision, double, float, float64, money, smallmoney, binary_float, binary_double'],
  ['boolean', 'boolean, bool'],
  ['date', 'date'],
  ['moment', 'timestamp, timestamp without time zone, timestamp with time zone, timestamp with local time zone, timestamp_ntz, timestamp_ltz, timestamp_tz, datetime, datetime2, smalldatetime, datetimeoffset'],
  ['time', 'time, time without time zone'],
  ['uuid', 'uuid, uniqueidentifier'],
  ['json', 'json, jsonb, struct, map, array, variant, object, super, geography, geometry, vector'],
  ['binary', 'bytea, bytes, binary, varbinary, binary varying, varbyte, image, rowversion, tinyblob, blob, mediumblob, longblob, raw, long raw, bfile'],
]
const KINDS: Readonly<Record<string, ColumnKind>> = Object.fromEntries(GROUPS.flatMap(([kind, names]) => names.split(', ').map((name) => [name, kind] as const)))

const wordsOf = (kinds: Partial<Record<ColumnKind, string>>): Readonly<Record<string, ColumnKind>> =>
  Object.fromEntries(Object.entries(kinds).flatMap(([kind, names]) => names.split(', ').map((name) => [name, kind as ColumnKind] as const)))
/** Words that have another meaning in one system, or that it has alone. */
const OWN: Partial<Record<DatabaseEngine, Readonly<Record<string, ColumnKind>>>> = {
  sqlserver: { bit: 'boolean', timestamp: 'binary' },
  mysql: { bit: 'integer' },
  mariadb: { bit: 'integer' },
  // a day has a time there
  oracle: { date: 'moment' },
  salesforce: wordsOf({
    text: 'id, reference, textarea, email, phone, url, picklist, multipicklist, combobox, encryptedstring', integer: 'long', decimal: 'currency, percent',
  }),
  sap: wordsOf({ text: 'guid', integer: 'byte, sbyte, int16, int32, int64', decimal: 'single', time: 'timeofday' }),
  servicenow: wordsOf({
    integer: 'longint, long, count, order_index, auto_increment, glide_duration, timer', decimal: 'percent_complete, currency, price', moment: 'glide_date_time, due_date', date: 'glide_date', time: 'glide_time',
  }),
  dynamics: wordsOf({ text: 'memo, multiselectpicklist, lookup, customer, owner, uniqueidentifier', integer: 'picklist, state, status' }),
}
/** What these systems write for yes and no. */
const FLAG: Partial<Record<DatabaseEngine, RegExp>> = { mysql: /^(?:tinyint|bit)\(1\)/i, mariadb: /^(?:tinyint|bit)\(1\)/i }
/** Without a word about digits, such a number has none behind the point. */
const WHOLE_BY_ITSELF: Partial<Record<DatabaseEngine, string>> = { snowflake: 'number', databricks: 'decimal' }

export interface WrittenType {
  kind: ColumnKind
  /** Of a list: what one item is. */
  items?: ColumnKind
  /** Of a moment: whether the database knows which one it is, or only what a clock on some wall showed. */
  hasZone?: boolean
}

/**
 * The words of `enum('new', 'it''s paid')`, all that a column with such a type can hold. Undefined for every other type, and where the list was too long to be kept as a whole.
 */
export function wordsOfType(type: string): string[] | undefined {
  const inside = /^enum\((\s*'(?:[^']|'')*'(?:\s*,\s*'(?:[^']|'')*')*)\s*\)(?:\[\])*$/.exec(type)?.[1]
  return inside === undefined ? undefined : [...inside.matchAll(/'((?:[^']|'')*)'/g)].map(([, word]) => word!.replaceAll("''", "'"))
}

const OF_EXTENSION = /^(?:"(?:[^"]|"")+"|[a-z_]\w*)\.(?=(?:citext|geometry|geography|vector)\b)/
const NONE = /^$/

/** `other` for a type that no list knows, such as one that the company made. */
export function writtenType(type: string, engine: DatabaseEngine): WrittenType {
  // a type of an extension has the name of its schema in front when that is not in the path of the account
  const text = type.trim().replace(engine === 'postgresql' ? OF_EXTENSION : NONE, '')
  if (engine === 'postgresql' && text.endsWith('[]')) return { kind: 'list', items: writtenType(text.slice(0, -2), engine).kind }
  if (FLAG[engine]?.test(text)) return { kind: 'boolean' }
  const [, before = '', inside, after = ''] = /^([^(<]*)(?:[(<]([\s\S]*?)[)>])?([^)>]*)$/.exec(text) ?? /^(\w+)/.exec(text) ?? []
  const base = `${before.trim()} ${after.trim()}`.trim().toLowerCase().replace(/ (?:unsigned|zerofill|signed)\b.*$/, '').replace(/\s+/g, ' ')
  // Dynamics says with its times what they are
  const isDay = engine === 'dynamics' && base === 'datetime' && inside === 'DateOnly'
  // ServiceNow has a word for each thing that a text can be about, and a company adds others
  const kind = isDay ? 'date' : OWN[engine]?.[base] ?? KINDS[base] ?? (engine === 'servicenow' ? 'text' : 'other')
  if (kind === 'decimal') {
    const [precision, scale] = (inside ?? '').split(',').map((one) => one.trim())
    const isExact = /^(?:numeric|decimal|number|bignumeric)$/.test(base)
    const isWhole = precision ? Number(scale ?? 0) <= 0 : WHOLE_BY_ITSELF[engine] === base
    return { kind: isExact && isWhole ? 'integer' : 'decimal' }
  }
  return kind === 'moment' ? { kind, hasZone: engine === 'dynamics' ? inside !== 'TimeZoneIndependent' : hasZone(base, engine) } : { kind }
}

/** These keep the moment itself when they write `timestamp`, and the others what the clock showed. */
const MOMENT_BY_ITSELF: ReadonlySet<DatabaseEngine> = new Set(['mysql', 'mariadb', 'databricks', 'bigquery'])
const hasZone = (base: string, engine: DatabaseEngine): boolean => /with (?:local )?time zone|_l?tz$|^(?:datetimeoffset|glide_date_time|due_date)$/.test(base) || (base === 'timestamp' && MOMENT_BY_ITSELF.has(engine)) || (base === 'datetime' && engine === 'salesforce')
