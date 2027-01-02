/**
 * The key rules of the map (CMP-2, #2434) as SQL: what `commonKeyMaker` of `@nexgile/agent-spec/key-rules` makes of a row, each database makes too,
 * byte for byte. So two sources can be put together by a key that neither of them has, and only the keys and the sums leave them.
 *
 * It is one expression over the columns of the key. Null: this row has no key. Three things to know about it:
 *
 *  - The rule of a package is never written into the text. Each text of it gets its place beside the query, once for each time that it is asked.
 *  - For that reason the same expression written twice is not the same one to a database. Work the key out in a query of its own, and group by its
 *    name there: `select k, count(*) from (select <key> as k from …) as t group by k`. SQL Server takes it in no other way.
 *  - Letters count one by one, whatever order of letters the column has. An index of the column does not help.
 *
 * Each step is written around the one before it, so a step that mentions its text twice makes the expression twice as long. Few steps do that. On SQL
 * Server more of them would, so it gets a small query inside of the expression, in which the text has a name.
 */
import { BLANKS, CAPITAL_LETTERS, LONGEST_KEY, OTHER_DIGITS, ruleOfField, SIGNS, SMALL_LETTERS, UNSEEN, type KeyReading, type KeyRule } from '@nexgile/agent-spec/key-rules'
import type { ColumnSort } from '../from-sql/plain.ts'
import type { AskedEngine, ColumnKind } from '../from-sql/describe.ts'
import { QUESTION_SQL } from './sql.ts'

/** DuckDB is the closed process that puts the parts of a question together (`@nexgile/data-across`), and that works out what a system says that is no database. */
export type KeyEngine = AskedEngine | 'duckdb'

export interface KeyColumn {
  /** How the map calls the field. `by_field` of a rule speaks of it. */
  field: string
  /** The column as it stands in the query, in the quotes of the database: `c."KUNNR"`. */
  name: string
  sort: ColumnSort
}

/** What can be a key. A time, a yes or no and a document are none, and a number with a floating point only where it is a whole one. */
const KEY_KINDS: ReadonlySet<ColumnKind> = new Set(['text', 'integer', 'decimal', 'uuid', 'date'])
/** Oracle has no type for a day alone: a `DATE` has a time too, which is midnight when somebody meant a day. */
export const isDayOfOracle = ({ kind, type }: ColumnSort): boolean => kind === 'moment' && type.toUpperCase() === 'DATE'
export const canBeKey = (sort: ColumnSort): boolean => KEY_KINDS.has(sort.kind) || isDayOfOracle(sort)

/** A column that is no key. The check of the map says so before a question does. */
export class NoKeyColumn extends Error {
  override name = 'NoKeyColumn'
  constructor(readonly field: string, readonly kind: ColumnKind) { super(`The field "${field}" cannot be a part of a key: its column holds ${HOLDS[kind] ?? 'something else than a text, a number or a day'}.`) }
}
const HOLDS: Partial<Record<ColumnKind, string>> = { boolean: 'yes or no', moment: 'points in time', time: 'times of a day', json: 'documents', binary: 'bytes', list: 'lists' }

/** What is taken for a sign that has to go, where a system can only put one sign in the place of another. No key has it: it is one of `UNSEEN`. */
const MARK = '\u0001'
/** Notes a text that has to stand beside the query, and gives what stands for it in the expression until that is complete. */
type Text = (value: string) => string

interface KeyDialect {
  /** A text, a day or a number as a text whose letters count one by one. Of a number without the zeros behind its point, and null for one that is no key. */
  column(name: string, sort: ColumnSort): string
  /** How many letters it has, without the blanks at its end. */
  letters(text: string): string
  /** It is read as every key is, and with `capitals` its letters are large. */
  read(text: string, capitals: boolean, put: Text): string
  trim(text: string): string
  /** The sign that no key has. */
  mark: string
  /** Null where one of them is null. */
  joined(...parts: string[]): string
  without(text: string, what: string): string
  /** What stands behind the first of these signs, or in front of it. Without the sign, all of it. */
  behind(text: string, sign: string): string
  before(text: string, sign: string): string
  digits(text: string, put: Text): string
  noSigns(text: string, put: Text): string
  /** At least one of them stays. */
  noZeros(text: string): string
  /** `zeros`: so many that the key is long enough with them. */
  withZeros(text: string, zeros: string): string
  /** A text of ours or of the rule, as the system compares it with a key. */
  value(place: string): string
  /** Null for a text without a letter. */
  filled(text: string): string
  /** The parts of a key, each of them null where it is missing. */
  together(parts: string[], join: string): string
  /** For a system in which a step needs its text more than twice: it is worked out once. */
  once?(text: string, then: (text: string) => string): string
}

const DIGITS = '0123456789'
const ZEROS = (length: number): string => `'${'0'.repeat(length)}'`
/**
 * From these signs to those, and the signs that go stand at the end of the first list. `withNothing`: with the sign 0, for a system that surely takes it
 * in a value. PostgreSQL and Redshift have none in a text. Of Snowflake, Databricks and BigQuery no document says it, and a question that fails is
 * worse than one key that is not found.
 */
function lists(capitals: boolean, withNothing: boolean): { from: string; to: string; gone: string } {
  return { from: BLANKS + OTHER_DIGITS + (capitals ? SMALL_LETTERS : ''), to: ' '.repeat(BLANKS.length) + DIGITS.repeat(3) + (capitals ? CAPITAL_LETTERS : ''), gone: withNothing ? UNSEEN : UNSEEN.replace('\u0000', '') }
}
/**
 * The lists that stand beside a query of PostgreSQL. `from`: each sign becomes the one at its place in `to`, and those behind the end of `to` go. A database with an alphabet of its own refuses them
 * as they are, so whoever asks it leaves out what it does not have (alphabet.ts).
 */
export const SIGN_LISTS: ReadonlyArray<{ from: string; to: string }> = [
  ...[false, true].map((capitals) => { const { from, to, gone } = lists(capitals, false); return { from: from + gone, to } }), { from: SIGNS, to: '' },
]
const isFloat = (type: string): boolean => /^(?:real|double|float|binary_)/i.test(type)
/** A whole number in a column with a floating point, up to which each of them is exact: 2 to the power of 53. */
const wholeOnly = (name: string, as: string): string => `case when ${name} = floor(${name}) and abs(${name}) < 9007199254740992 then ${as} end`

/** What most systems share. `text`: a column as a text, in an order of letters that compares bytes. */
interface Usual { text(name: string, sort: ColumnSort): string; number(name: string, sort: ColumnSort): string; length?: string; trim?: string; withNothing?: boolean; digits?: string }
const usual = ({ text, number, length = 'length', trim = 'trim', withNothing = false, digits = "''" }: Usual): KeyDialect => {
  const dialect: KeyDialect = {
    column: (name, sort) => (sort.kind === 'integer' || sort.kind === 'decimal' ? number(name, sort) : text(name, sort)),
    letters: (one) => `${length}(rtrim(${one}))`,
    read: (one, capitals, put) => { const { from, to, gone } = lists(capitals, withNothing); return dialect.trim(`translate(${one}, ${put(from + gone)}, ${put(to)})`) },
    trim: (one) => `${trim}(${one})`,
    mark: 'chr(1)',
    joined: (...parts) => parts.join(' || '),
    without: (one, what) => `replace(${one}, ${what}, '')`,
    behind: (one, sign) => `substring(${one}, strpos(${one}, ${sign}) + 1, ${LONGEST_KEY})`,
    before: (one, sign) => `left(${one}, strpos(${one} || ${sign}, ${sign}) - 1)`,
    digits: (one) => `regexp_replace(${one}, '[^0-9]', ${digits})`,
    noSigns: (one, put) => `translate(${one}, ${put(SIGNS)}, '')`,
    noZeros: (one) => `coalesce(nullif(ltrim(${one}, '0'), ''), case when ${one} <> '' then '0' end)`,
    withZeros: (one, zeros) => `substring(${zeros}, ${length}(${one}) + 1, 40) || nullif(${one}, '')`,
    value: (place) => place,
    filled: (one) => `nullif(${one}, '')`,
    together: (parts, join) => parts.join(` || ${join} || `),
  }
  return dialect
}
/** A number with a fixed point whose system writes all zeros behind it. */
const withoutZeros = (name: string, whole: string, written: string): string => `case when ${name} = floor(${name}) then ${whole} else rtrim(${written}, '0') end`

const inPostgresql = usual({
  text: (name, { kind }) => `(${kind === 'date' ? `to_char(${name}, 'YYYY-MM-DD')` : `${name}::text`}) collate "C"`,
  // "NaN" and "Infinity" are numbers there
  number: (name, { kind, type }) => `(${kind === 'integer' ? `${name}::text` : isFloat(type) ? wholeOnly(name, `${name}::bigint::text`) : type === 'money' ? withoutZeros(`${name}::numeric`, `trunc(${name}::numeric)::text`, `${name}::numeric::text`)
    : `case when ${name} = trunc(${name}) then substring(trunc(${name})::text from '^-?[0-9]+$') else rtrim(${name}::text, '0') end`}) collate "C"`,
  trim: 'btrim', digits: "'', 'g'",
})
const postgresql: KeyDialect = {
  ...inPostgresql,
  // `translate` goes through its first list for each letter, and a list with odd signs is made anew for each row: seven seconds for a million keys. Nearly each key is made of the signs of a
  // keyboard, and for them there is nothing to do: one second. In this order of letters `upper` changes the letters of the keyboard and no other
  read: (one, capitals, put) => inPostgresql.trim(`case when ${one} ~ '^[ -~]*$' then ${capitals ? `upper(${one})` : one} else ${inPostgresql.read(one, capitals, put)} end`),
  // the sign is only looked for here, so a database that is not kept in UTF-8 can do it with one that it does not have (alphabet.ts)
  before: (one, sign) => `split_part(${one}, ${sign}, 1)`,
  noZeros: (one) => `regexp_replace(${one}, '^0+(?=.)', '')`,
}

/** A text of ours in hexadecimal digits: it reads the same with every setting for quotes and backslashes. */
const inMysql = (text: string): string => `_utf8mb4 0x${[...new TextEncoder().encode(text)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
const classOf = (signs: string): string => `[${[...signs].map((sign) => `\\x{${sign.charCodeAt(0).toString(16)}}`).join('')}]`
const replacedOne = (text: string, from: string, to: string): string => [...from].reduce((all, sign, at) => `replace(${all}, ${inMysql(sign)}, ${inMysql(to[at]!)})`, text)
const mysql: KeyDialect = {
  ...usual({ text: () => '', number: () => '', length: 'char_length' }),
  column: (name, { kind, type }) => {
    const asText = (what: string) => `convert(cast(${what} as char) using utf8mb4) collate utf8mb4_bin`
    if (kind === 'text') return `convert(${name} using utf8mb4) collate utf8mb4_bin`
    if (kind === 'date') return asText(`date_format(${name}, '%Y-%m-%d')`)
    // a column can have been told to show zeros in front
    const number = /zerofill/i.test(type) ? `(${name} + 0)` : name
    if (kind === 'decimal') return isFloat(type) ? wholeOnly(name, asText(`cast(${name} as signed)`)) : `case when ${number} = floor(${number}) then ${asText(`truncate(${number}, 0)`)} else trim(trailing '0' from ${asText(number)}) end`
    return asText(number)
  },
  // it has no `translate`. Nearly each key is made of the signs of a keyboard, and for them there is nothing to do
  read: (one, capitals) => {
    const { from, to, gone } = lists(capitals, true)
    const [blanks, others] = [classOf(BLANKS), from.slice(BLANKS.length)]
    const unusual = replacedOne(`regexp_replace(regexp_replace(${one}, ${inMysql(classOf(gone))}, ''), ${inMysql(blanks)}, ' ')`, others, to.slice(BLANKS.length))
    return `trim(case when ${one} not regexp '[^ -~]' then ${capitals ? `upper(${one})` : one} else ${unusual} end)`
  },
  mark: inMysql(MARK),
  joined: (...parts) => `concat(${parts.join(', ')})`,
  behind: (one, sign) => `substring(${one}, locate(${sign}, ${one}) + 1)`,
  before: (one, sign) => `left(${one}, locate(${sign}, concat(${one}, ${sign})) - 1)`,
  noSigns: (one) => `regexp_replace(${one}, ${inMysql(classOf(SIGNS))}, '')`,
  noZeros: (one) => `regexp_replace(${one}, '^0+(?=.)', '')`,
  withZeros: (one, zeros) => `concat(substring(${zeros}, char_length(${one}) + 1), nullif(${one}, ''))`,
  together: (parts, join) => `concat(${parts.join(`, ${join}, `)})`,
}

/** Counts a sign outside of the first 65,536 as one, and not as two. */
const lengthOnSqlServer = (text: string): string => `len((${text}) collate Latin1_General_100_CI_AS_SC)`
const unicode = (signs: string): string => `concat(${[...signs].map((sign) => `nchar(${sign.charCodeAt(0)})`).join(', ')})`
const sqlserver: KeyDialect = {
  column: (name, { kind, type, maxLength }) => {
    // a text without a limit is handled as a document there, which takes longer
    const length = kind === 'text' && !(maxLength !== undefined && maxLength > 0 && maxLength <= 4000) ? 'max' : 4000
    const wide = (what: string, rest = '') => `convert(nvarchar(${length}), ${what}${rest}) collate Latin1_General_100_BIN2`
    if (kind === 'date') return wide(name, ', 23')
    if (kind !== 'decimal') return wide(name)
    if (isFloat(type)) return wholeOnly(name, wide(`cast(${name} as bigint)`))
    // as money it is written with two digits behind the point, and it has four
    const number = /money/i.test(type) ? `cast(${name} as decimal(19, 4))` : name
    return `case when ${number} = floor(${number}) then ${wide(`cast(${number} as decimal(38, 0))`)} else replace(rtrim(replace(${wide(number)}, N'0', N' ')), N' ', N'0') end`
  },
  letters: lengthOnSqlServer,
  // both lists have to be of one length
  read: (one, capitals, put) => { const { from, to, gone } = lists(capitals, true); return sqlserver.trim(sqlserver.without(`translate(convert(nvarchar(4000), ${one}), ${put(from + gone)}, ${put(to + MARK.repeat(gone.length))})`, sqlserver.mark)) },
  trim: (one) => `ltrim(rtrim(${one}))`,
  mark: 'nchar(1)',
  joined: (...parts) => parts.join(' + '),
  without: (one, what) => `replace(${one}, ${what}, N'')`,
  behind: (one, sign) => `substring(${one}, charindex(${sign}, ${one}) + 1, 4000)`,
  before: (one, sign) => `left(${one}, charindex(${sign}, ${one} + ${sign}) - 1)`,
  // what is no digit in the key itself is the list of the signs that go
  digits: (one) => {
    const others = `translate(${one}, N'${DIGITS}', replicate(nchar(1), 10))`
    return sqlserver.without(`translate(${one}, ${others}, replicate(nchar(1), len(${one} + N'.') - 1))`, sqlserver.mark)
  },
  noSigns: (one, put) => sqlserver.without(`translate(${one}, ${put(SIGNS)}, replicate(nchar(1), ${SIGNS.length}))`, sqlserver.mark),
  // zeros and blanks change places for a moment, because only blanks can be taken off in front. Where nothing is left, a zero stands between two marks
  noZeros: (one) => {
    const rest = `ltrim(translate(${sqlserver.filled(one)}, N'0 ', N' ' + nchar(1)))`
    return `translate(replace(replace(nchar(2) + ${rest} + nchar(2), nchar(2) + nchar(2), N'0'), nchar(2), N''), N' ' + nchar(1), N'0 ')`
  },
  withZeros: (one, zeros) => `substring(N${zeros}, ${lengthOnSqlServer(one)} + 1, 40) + ${sqlserver.filled(one)}`,
  value: (place) => place,
  // a text that has no first letter is null for "stuff". With "nullif" the whole key would be worked out twice
  filled: (one) => `stuff(${one}, 1, 0, N'')`,
  together: (parts, join) => parts.join(` + ${join} + `),
  once: (one, then) => `(select ${then('k.x')} from (select ${one} as x) as k)`,
}

/** In the letters that each Oracle has beside those of its own set. */
const inOracle = (text: string): string => `unistr('${[...text].map((sign) => `\\${sign.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')}')`
const oracle: KeyDialect = {
  // `length` counts a sign outside of the first 65,536 as two
  ...usual({ text: () => '', number: () => '', length: 'length4' }),
  column: (name, sort) => {
    const text = (what: string) => `to_nchar(${what}) collate binary`
    if (isDayOfOracle(sort)) return `case when ${name} = trunc(${name}) then ${text(`to_char(${name}, 'YYYY-MM-DD')`)} end`
    if (sort.kind !== 'integer' && sort.kind !== 'decimal') return text(QUESTION_SQL.oracle.text(name, sort))
    const digits = (what: string) => `to_char(${what}, 'TM9', 'NLS_NUMERIC_CHARACTERS=''.,''')`
    return /^binary_/i.test(sort.type) ? wholeOnly(name, text(digits(`cast(${name} as number(19))`))) : text(`regexp_replace(${digits(name)}, '^(-?)[.]', '\\10.')`)
  },
  read: (one, capitals) => { const { from, to, gone } = lists(capitals, true); return `trim(translate(${one}, ${inOracle(from + gone)}, ${inOracle(to)}))` },
  mark: inOracle(MARK),
  behind: (one, sign) => `substr(${one}, instr(${one}, ${sign}) + 1)`,
  before: (one, sign) => `substr(${one}, 1, instr(${one} || ${sign}, ${sign}) - 1)`,
  // an empty text is no text there, and with no text in it `translate` gives none
  noSigns: (one) => `translate(${one}, ${inOracle(MARK + SIGNS)}, ${inOracle(MARK)})`,
  noZeros: (one) => `regexp_replace(${one}, '^0+(.)', '\\1')`,
  withZeros: (one, zeros) => `nvl2(${one}, substr(${zeros}, length4(${one}) + 1) || ${one}, null)`,
  value: (place) => `to_nchar(${place})`,
  filled: (one) => one,
  together: (parts, join) => `case when ${parts.map((part) => `${part} is not null`).join(' and ')} then ${parts.join(` || ${join} || `)} end`,
}

/** The ends of a text that the services write with a fixed number of digits behind the point. */
const snowflake: KeyDialect = {
  ...usual({
    text: (name, { kind }) => `collate(${kind === 'date' ? `to_varchar(${name}, 'YYYY-MM-DD')` : kind === 'text' ? name : `to_varchar(${name})`}, '')`,
    number: (name, { kind, type }) => (kind === 'integer' ? `to_varchar(${name})` : isFloat(type) ? wholeOnly(name, `to_varchar(cast(${name} as number(38, 0)))`) : withoutZeros(name, `to_varchar(cast(${name} as number(38, 0)))`, `to_varchar(${name})`)),
  }),
  behind: (one, sign) => `substr(${one}, charindex(${sign}, ${one}) + 1)`,
  before: (one, sign) => `left(${one}, charindex(${sign}, ${one} || ${sign}) - 1)`,
  withZeros: (one, zeros) => `substr(${zeros}, length(${one}) + 1) || nullif(${one}, '')`,
}
const databricks: KeyDialect = {
  ...usual({
    text: (name, { kind }) => `collate(${kind === 'date' ? `date_format(${name}, 'yyyy-MM-dd')` : kind === 'text' ? name : `cast(${name} as string)`}, 'UTF8_BINARY')`,
    number: (name, { kind, type }) => (kind === 'integer' ? `cast(${name} as string)` : isFloat(type) ? wholeOnly(name, `cast(cast(${name} as bigint) as string)`) : `case when ${name} = floor(${name}) then cast(cast(${name} as decimal(38, 0)) as string) else rtrim('0', cast(${name} as string)) end`),
  }),
  behind: (one, sign) => `substr(${one}, locate(${sign}, ${one}) + 1)`,
  before: (one, sign) => `left(${one}, locate(${sign}, ${one} || ${sign}) - 1)`,
  // the signs to take off stand in front there
  noZeros: (one) => `coalesce(nullif(ltrim('0', ${one}), ''), case when ${one} <> '' then '0' end)`,
  withZeros: (one, zeros) => `substr(${zeros}, length(${one}) + 1) || nullif(${one}, '')`,
}
const bigquery: KeyDialect = {
  ...usual({
    text: (name, { kind }) => `collate(${kind === 'text' ? name : `cast(${name} as string)`}, '')`,
    // no document says whether it writes the zeros behind a point
    number: (name, { kind, type }) => (kind === 'integer' ? `cast(${name} as string)` : isFloat(type) ? wholeOnly(name, `cast(cast(${name} as int64) as string)`) : `case when strpos(cast(${name} as string), '.') > 0 then rtrim(rtrim(cast(${name} as string), '0'), '.') else cast(${name} as string) end`),
  }),
  letters: (one) => `length(rtrim(${one}, ' '))`,
  trim: (one) => `trim(${one}, ' ')`,
  mark: 'code_points_to_string([1])',
  behind: (one, sign) => `substr(${one}, strpos(${one}, ${sign}) + 1)`,
  withZeros: (one, zeros) => `substr(${zeros}, length(${one}) + 1) || nullif(${one}, '')`,
}
const redshift = usual({
  text: (name, { kind, type }) => `collate(${kind === 'date' ? `to_char(${name}, 'YYYY-MM-DD')` : QUESTION_SQL.redshift.text(name, { kind, type })}, 'cs')`,
  number: (name, { kind, type }) => `collate(${kind === 'integer' ? `${name}::varchar` : isFloat(type) ? wholeOnly(name, `${name}::bigint::varchar`) : withoutZeros(name, `${name}::decimal(38, 0)::varchar`, `${name}::varchar`)}, 'cs')`,
  length: 'len', trim: 'btrim',
})
const inDuckdb = usual({
  // a column for which capitals do not count says so to each step that reads it
  text: (name, { kind }) => (kind === 'date' ? `strftime(${name}, '%Y-%m-%d')` : `(cast(${name} as varchar) collate "binary")`),
  number: (name, { kind, type }) => (kind === 'integer' ? `cast(${name} as varchar)` : isFloat(type) ? wholeOnly(name, `cast(cast(${name} as bigint) as varchar)`) : withoutZeros(name, `cast(cast(${name} as decimal(38, 0)) as varchar)`, `cast(${name} as varchar)`)),
  digits: "'', 'g'", withNothing: true,
})
const duckdb: KeyDialect = {
  ...inDuckdb,
  // `translate` reads its two lists anew for each row. Nearly each key is made of the signs of a keyboard, and for them there is nothing to do
  read: (one, capitals, put) => inDuckdb.trim(`case when regexp_full_match(${one}, '[ -~]*') then ${capitals ? `upper(${one})` : one} else ${inDuckdb.read(one, capitals, put)} end`),
  noZeros: (one) => `regexp_replace(${one}, '^0+(.)', '\\1')`,
}

const DIALECTS: Readonly<Record<KeyEngine, KeyDialect>> = { postgresql, sqlserver, oracle, mysql, mariadb: mysql, snowflake, databricks, bigquery, redshift, duckdb, salesforce: duckdb, sap: duckdb, servicenow: duckdb, dynamics: duckdb }

/** One field of the key by its rule. Not one letter of a rule is in it. */
function fieldSql(engine: KeyEngine, { field, name, sort }: KeyColumn, rule: KeyRule, put: Text): string {
  if (!canBeKey(sort)) throw new NoKeyColumn(field, sort.kind)
  const sql = DIALECTS[engine]
  const { capitals, strip, strip_end, after, before, only, zeros, values } = rule
  const given = (value: string) => sql.value(put(value))
  /** Where a step mentions its text more than once, and the system cannot have it so. */
  const once = (text: string, then: (text: string) => string): string => (sql.once ? sql.once(text, then) : then(text))
  const isNumber = sort.kind === 'integer' || sort.kind === 'decimal'
  let key = sql.column(name, sort)
  if (isNumber) { if (engine === 'sqlserver') key = `convert(nvarchar(4000), ${key})` } else {
    const isShort = sort.kind !== 'text' || (sort.maxLength ?? LONGEST_KEY + 1) <= LONGEST_KEY
    key = sql.read(isShort ? key : `case when ${sql.letters(key)} <= ${LONGEST_KEY} then ${key} end`, capitals === true, put)
  }
  if (strip !== undefined) key = sql.trim(sql.without(sql.without(sql.joined(sql.mark, key), sql.joined(sql.mark, given(strip))), sql.mark))
  if (strip_end !== undefined) key = sql.trim(sql.without(sql.without(sql.joined(key, sql.mark), sql.joined(given(strip_end), sql.mark)), sql.mark))
  if (after !== undefined) key = sql.trim(once(key, (text) => sql.behind(text, given(after))))
  if (before !== undefined) key = sql.trim(once(key, (text) => sql.before(text, given(before))))
  if (only !== undefined) key = only === 'digits' ? once(key, (text) => sql.digits(text, put)) : sql.noSigns(key, put)
  if (zeros !== undefined) key = once(key, (text) => (zeros === 'none' ? sql.noZeros(text) : sql.withZeros(text, ZEROS(zeros))))
  if (values !== undefined) key = once(key, (text) => `case ${text} ${values.map(({ from, to }) => `when ${given(from)} then ${given(to)}`).join(' ')} else ${text} end`)
  return sql.filled(key)
}

/**
 * The common key of a row, as an expression of this database. `put` gives a text of the rule its place beside the query. It is called once for each
 * time that the text stands in the expression, from the beginning to the end, because some systems count the places. Where they have numbers, it may
 * give the same place to the same text. `moved`: the column with the new number of a row that got one. Where a key stands in it, that is the key of the row.
 */
export function commonKeySql(engine: KeyEngine, columns: readonly KeyColumn[], reading: KeyReading, put: (value: string) => string, moved?: KeyColumn): string {
  if (columns.length === 0) throw new Error('A key has at least one column.')
  if (moved !== undefined) { const first = commonKeySql(engine, [moved], reading, put); return `coalesce(${first}, ${commonKeySql(engine, columns, reading, put)})` }
  const [sql, texts] = [DIALECTS[engine], [] as string[]]
  // no name of a column has this sign in it, in no database
  const later: Text = (value) => `\0${texts.push(value) - 1}\0`
  const parts = columns.map((column) => fieldSql(engine, column, ruleOfField(reading, column.field), later))
  const whole = parts.length === 1 ? parts[0]! : sql.together(parts, sql.value(later(reading.join ?? '')))
  return whole.replace(/\0(\d+)\0/g, (_, at: string) => put(texts[Number(at)]!))
}

/**
 * Whether a common key is one of these, as a condition. `name` is the column of the query of its own in which the key was worked out. SQL Server would
 * write the whole expression once for each of the texts and then give up, so there the texts are a small table. They are put into their places in order.
 */
export function keyIsOneOf(engine: KeyEngine, name: string, keys: readonly string[], put: (value: string) => string): string {
  if (keys.length === 0) return '1 = 0'
  const places = keys.map(put)
  return engine === 'sqlserver' ? `${name} in (select w.one from (values ${places.map((place) => `(${place})`).join(', ')}) as w(one))` : `${name} in (${places.join(', ')})`
}

/** What a keyboard has, but for its last sign. In a text of a statement "'" is written twice. */
const KEYBOARD = Array.from({ length: 94 }, (_, at) => String.fromCharCode(32 + at)).join('').replace("'", "''")
/** How a system finds a few letters in a text, and a sign that is not on a keyboard. Only those with a real server to try it on are here. The others work the key out for each row. */
const LOOKS: Partial<Record<KeyEngine, { has(text: string, part: string): string; isOdd(text: string): string; asked?(piece: string): string }>> = {
  // In UTF-8 a sign that is not in ASCII has more than one byte, and to count them is a quarter of the work. Where each sign has one byte, as this one has in such a database, the signs are looked at.
  // The bytes say nothing of a sign that nobody sees and that is in ASCII. It can stand between two others of the piece, so each of them is looked for behind the one before: `%4%7%1%1%`
  postgresql: { asked: (piece) => `%${[...piece].slice(-SIGNS_OF_A_PATTERN).map((sign) => sign.replace(/[!%_]/, '!$&')).join('%')}%`, has: (text, part) => `${text} like ${part} escape '!'`, isOdd: (text) => `(octet_length(${text}) <> char_length(${text}) or octet_length(chr(160)) = 1 and ${text} ~ '[^ -~]')` },
  mysql: { has: (text, part) => `locate(${part}, ${text}) > 0`, isOdd: (text) => `${text} regexp '[^ -~]'` },
  mariadb: { has: (text, part) => `locate(${part}, ${text}) > 0`, isOdd: (text) => `${text} regexp '[^ -~]'` },
  // by another order of letters, "Ä" would lie between two signs of a keyboard
  sqlserver: { has: (text, part) => `charindex(${part}, ${text}) > 0`, isOdd: (text) => `(${text}) collate Latin1_General_BIN2 like N'%[^ -~]%'` },
  oracle: { has: (text, part) => `instr(${text}, ${part}) > 0`, isOdd: (text) => `translate(${text}, '~${KEYBOARD}', '~') is not null` },
}
/** So many signs at most, and no text takes long to be held against them. */
const SIGNS_OF_A_PATTERN = 12
/** With more of them it is as much work as the keys themselves. */
const FEW_KEYS = 20
/** A shorter piece stands in nearly each key. */
const SHORTEST_PIECE = 3

/**
 * The longest piece of a key that its column has to hold letter by letter, when the column has nothing but the signs of a keyboard. A rule takes something away at the ends, writes zeros in front and
 * makes letters large, and all of that leaves this piece as it was. Null: with `only` and `values` nobody can say what stood there, or the piece is too short to choose anything.
 */
function pieceOf(key: string, { capitals, only, zeros, values }: KeyRule): string | null {
  if (only !== undefined || values !== undefined) return null
  const pieces = (zeros === undefined ? key : key.replace(/^0+/, '')).match(capitals ? /[!-@[-`{-~]+/g : /[!-~]+/g) ?? []
  const longest = pieces.reduce((best, one) => (one.length > best.length ? one : best), '')
  return longest.length < SHORTEST_PIECE ? null : longest
}

/**
 * A condition that each row with one of these keys fulfils and hardly another one, for a fraction of the work of `commonKeySql`. It stands in front of `keyIsOneOf` and never in its place: among 5 million
 * customers, the key is then worked out for one of them (#2502). A row with any sign that no keyboard has goes on, because such a sign may be read as another one. Null: nothing like it can be said.
 */
export function keyIsNear(engine: KeyEngine, columns: readonly KeyColumn[], reading: KeyReading, keys: readonly string[], put: (value: string) => string, moved?: KeyColumn): string | null {
  const looks = LOOKS[engine]
  if (looks === undefined || columns.length !== 1 || keys.length === 0 || keys.length > FEW_KEYS) return null
  const sql = DIALECTS[engine]
  const conditions: Array<() => string> = []
  for (const { field, name, sort } of moved === undefined ? columns : [moved, ...columns]) {
    const pieces = keys.map((key) => pieceOf(key, ruleOfField(reading, field)))
    if (!canBeKey(sort) || pieces.includes(null)) return null
    const text = sql.column(name, sort)
    conditions.push(...[...new Set(pieces as string[])].map((piece) => () => looks.has(text, sql.value(put(looks.asked?.(piece) ?? piece)))), ...(sort.kind === 'text' ? [() => looks.isOdd(text)] : []))
  }
  return `(${conditions.map((write) => write()).join(' or ')})`
}
