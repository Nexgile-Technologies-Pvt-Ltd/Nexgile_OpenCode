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

/** Words that have another meaning in one system. */
const OWN: Partial<Record<DatabaseEngine, Readonly<Record<string, ColumnKind>>>> = {
  sqlserver: { bit: 'boolean', timestamp: 'binary' },
  mysql: { bit: 'integer' },
  mariadb: { bit: 'integer' },
  // a day has a time there
  oracle: { date: 'moment' },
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

/** `other` for a type that no list knows, such as one that the company made. */
export function writtenType(type: string, engine: DatabaseEngine): WrittenType {
  const text = type.trim()
  if (engine === 'postgresql' && text.endsWith('[]')) return { kind: 'list', items: writtenType(text.slice(0, -2), engine).kind }
  if (FLAG[engine]?.test(text)) return { kind: 'boolean' }
  const [, before = '', inside, after = ''] = /^([^(<]*)(?:[(<]([\s\S]*?)[)>])?([^)>]*)$/.exec(text) ?? /^(\w+)/.exec(text) ?? []
  const base = `${before.trim()} ${after.trim()}`.trim().toLowerCase().replace(/ (?:unsigned|zerofill|signed)\b.*$/, '').replace(/\s+/g, ' ')
  const kind = OWN[engine]?.[base] ?? KINDS[base] ?? 'other'
  if (kind === 'decimal') {
    const [precision, scale] = (inside ?? '').split(',').map((one) => one.trim())
    const isExact = /^(?:numeric|decimal|number|bignumeric)$/.test(base)
    const isWhole = precision ? Number(scale ?? 0) <= 0 : WHOLE_BY_ITSELF[engine] === base
    return { kind: isExact && isWhole ? 'integer' : 'decimal' }
  }
  return kind === 'moment' ? { kind, hasZone: hasZone(base, engine) } : { kind }
}

/** These keep the moment itself when they write `timestamp`, and the others what the clock showed. */
const MOMENT_BY_ITSELF: ReadonlySet<DatabaseEngine> = new Set(['mysql', 'mariadb', 'databricks', 'bigquery'])
const hasZone = (base: string, engine: DatabaseEngine): boolean => /with (?:local )?time zone|_l?tz$|^datetimeoffset$/.test(base) || (base === 'timestamp' && MOMENT_BY_ITSELF.has(engine))
