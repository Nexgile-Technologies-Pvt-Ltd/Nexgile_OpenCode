/**
 * What a condition or a formula over the rows of a table needs of each database. Everything here is an expression, and no value of a package is
 * ever written into one: `part` and `same` get the place of a text, and days and numbers are put together from their digits.
 *
 * What the parts mean is the same for all of them and stands in `write.ts`. A new system is one more object of this kind.
 */
import type { ColumnSort } from '../from-sql/plain.ts'
import type { AskedEngine } from '../from-sql/describe.ts'
import { dayOfOldCalendar, type DayRead } from './clock.ts'
import { countedInTexts } from './counted.ts'
import { APP_SQL } from './duckdb.ts'
import { bigqueryDay, databricksDay, type DayOfWritten, mysqlDay, oracleDay, postgresDay, redshiftDay, snowflakeDay, sqlserverDay } from './written-day.ts'

/** By which clock a column writes its times. `instant`: it knows its zone. `local`: it has the time of a wall clock. `day`: it holds days alone. */
export type TimeSort = 'instant' | 'local' | 'day'

/** Gives a text its place beside the query. Each call is a place of its own, because some systems count the places and not the names. */
export type PlaceText = () => string

export interface QuestionSql {
  quoted(name: string): string
  /** The place of a value, counted from 1. */
  place(at: number): string
  /** A column as a text, whatever it holds. */
  text(name: string, sort: ColumnSort): string
  /** Whether something stands in a column. A text without a letter is nothing. */
  hasValue(name: string, sort: ColumnSort): string
  /**
   * Whether a column of this sort can hold what is not empty and still no value, such as the number `NaN` or the day "0000-00-00". `hasValue` says no to it. It takes a whole sum with it, some functions
   * end the question, and it stands where an order has the empty ones, or at both ends. Without this, no column of the system holds such a thing.
   */
  holdsNone?(sort: ColumnSort): 'beside the empty' | 'at both ends' | null
  /**
   * Whether a column holds this text: what the database takes as equal, as long as the letters are the same ones. With an accent or without, it
   * is another word. Capital letters are left to the database, so that this gives the rows that the reports of the company count.
   */
  same(name: string, sort: ColumnSort, text: PlaceText): string
  /**
   * The text as a value of the type that the column really has, so that its index finds the row: `same` makes a text of an id for each row of the table. "column = value" stands in front of `same`, which
   * says to the letter what is the same. Undefined: nothing in such a column is ever written so. Null: `same` asks the index already, or only it can say.
   */
  ownType?(sort: ColumnSort, text: string, place: PlaceText): string | null | undefined
  /**
   * Whether the value of `ownType` is the same as this text to the letter, so that `same` behind it says nothing more. It is not only longer: PostgreSQL knows how many rows have `"SPRAS" = 'E'`, and takes
   * one of 200 for `"SPRAS"::text = 'E'` behind it, because nothing is known of what is worked out. With a 200th of the rows it chose a way for a few, and a question of 0.1 s ended after a minute (#2481).
   */
  isToTheLetter?(sort: ColumnSort, text: string): boolean
  /** That a column is one of these values of `ownType`, for a system in which a type of a column has an equal sign of its own. */
  isOne?(name: string, sort: ColumnSort, values: readonly string[]): string | null
  /** The same for two columns, which can have different orders of letters. */
  sameColumns(left: string, right: string): string
  /** The same, and capitals never count: for an address of a person. */
  sameAddress(name: string, sort: ColumnSort, text: PlaceText): string
  /** A text by which its different values are told apart, in the way of `same`. */
  apart(text: string): string
  /** A text whose signs count one by one, as a program outside of the database compares them. Not there: they do so already. */
  exactly?(text: string): string
  /** Where a text begins in another one, counted from 1, or 0. */
  position(whole: string, part: string): string
  /** What stands in front of `position` for the beginning of a text in whatever capitals, so that an index of the company finds the rows. Null, or not there: no index can, and each row is read. */
  begins?(name: string, sort: ColumnSort, text: string, place: (pattern: string) => string): string | null
  /** A column with numbers, so that nothing is lost when it is added up or multiplied. */
  number(name: string, sort: ColumnSort): string
  /**
   * A column with numbers beside this fixed number, or beside a number of the same row (null), where the column as it is says something else or is refused. Null, or not there: it stays as it is, so
   * that its index is used.
   */
  beside?(name: string, sort: ColumnSort, number: string | null): string | null
  /** A hundredth of a number, or another part of this kind: `by` is `100`. Not there: `* 0.01`, and nothing of it is rounded. Null: the same for this sort of column. */
  partOf?(number: string, by: string, sort: ColumnSort): string | null
  /** How many rows have something here. */
  count(what: string): string
  /** For a system that keeps too few digits when it multiplies two numbers as they are. */
  times?(left: string, right: string): string
  /** Divided by nothing or by zero it is no value. */
  divided(left: string, right: string): string
  /** What 1 divided by this is, where `divided` is dear or has room for six digits only: an exchange rate that is written the other way round. 15 digits are more than a rate has. */
  reciprocal?(number: string): string
  /** An exchange rate with 15 digits behind the point, where a database takes digits away from a number that it finds in several forms, or from one that is divided by it. */
  rate?(number: string): string
  /** Whether a column says yes. */
  yes(name: string, sort: ColumnSort): string
  timeSort(sort: ColumnSort): TimeSort
  /** `infinity`, days after the year 9999 and days before the year 1 can stand in its columns. They count as the last day and the first one there is, and nobody can subtract or write them. */
  isEndless?: true
  /** The day of a column that keeps it in digits, such as 20270331. No value where they are no day of the calendar. */
  writtenDay: DayOfWritten
  /** A text in such a column is neither smaller nor larger than another one. */
  hasNoOrder?(type: string): boolean
  /** `2027-03-31` as a day. */
  fixedDay(day: string): string
  /** `2027-03-31 22:00:00` as a time that is compared with this column. Of an `instant` it is the time in UTC. */
  fixedTime(time: string, sort: ColumnSort): string
  /** The time of an `instant` column by the clock of UTC. */
  inUtc(name: string): string
  /** A time by the clock of a zone, for a database that surely knows each zone of the world by its name. `isInstant`: else it is a time of UTC without a zone. */
  inZone?(name: string, isInstant: boolean, zone: string): string
  later(time: string, minutes: string): string
  dayOf(time: string): string
  daysBetween(from: string, to: string): string
  /** The day that it writes, of the number of days it has counted. Without it, it counts all of them by the calendar of today. */
  dayRead?: DayRead
  /** 1440, where the minutes of 4,000 years are more than the usual whole number of the database holds. Without it, 1440 is enough. */
  minutesOfDay?: string
  /** The minutes of a time by the clock of UTC since 1970, with the time written only once. Without it they are put together from its day, its hour and its minute. */
  minuteOf?(time: string): string
  /** How many whole weeks these days are, and those before the first one are -1. Not there: `floor(days / 7.0)`, which is exact everywhere. */
  weeksIn?(days: string): string
  /** How many of these whole numbers are not above a number that the row has. They are some hundreds, the smallest first, and no list of conditions (`counted.ts`). */
  upTo(number: string, sorted: readonly number[]): string
  /** A number of the answer as a text with all its digits. */
  written(number: string): string
  /** Of a day or a time, as a whole number. */
  part(unit: 'year' | 'month' | 'day' | 'hour' | 'minute', time: string): string
  /** A text in which big and small letters are the same, for `position`. */
  anyCase(text: string): string
  /** The first rows of a query that has an order, or `anyOrder` in place of one. */
  limited(query: string, rows: number): string
  /** What stands there when the order does not matter, for a system that takes the first rows of an order alone. */
  anyOrder: string
  /** A text as the order of letters of a language sees it, for a system that has none of its own. Where two are the same there, the texts themselves decide. */
  inOrder?(text: string): string
  /**
   * For a system that takes the first rows of an order from an index of the company: where the rows without a value stand when it counts up, or null when an index does not
   * have them, and the condition that leaves them out.
   */
  byIndex?: { empty: 'first' | 'last' | null; filled(name: string, sort: ColumnSort): string }
}

/** A column with whole numbers. Zeros in front and blanks behind are left to `same`, because a column can show them. */
const wholeIn = (text: string): string | null | undefined => {
  const digits = /^(-?)0*(\d{1,18}) *$/.exec(text)
  return digits ? `${digits[1]}${digits[2]}` : /^[-\d ]*$/.test(text) ? null : undefined
}
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
/** An id with a type of its own. It is put together from its digits, as a number is. */
const uuidIn = (text: string, type: string): string | null | undefined => (UUID.test(text) ? `cast('${text}' as ${type})` : UUID.test(text.trimEnd()) ? null : undefined)
/** Signs of a keyboard are the same in every set of letters. */
export const isPlain = (text: string, longest: number): boolean => text.length <= longest && /^[ -~]+$/.test(text)

/** The type of PostgreSQL for texts in which capitals do not count, with the schema in which a company installed it. */
const CITEXT = /^(?:("(?:[^"]|"")+"|[a-z_]\w*)\.)?citext$/
const isLongText = (type: string): boolean => /^(?:n?text|xml|json)\b/i.test(type)

/**
 * A number of four bytes holds seven digits, and what it makes of 17.1 is 17.1000003815 for everybody who reads more of them. Each system writes such a column as the number that somebody put in. A
 * number that fits exactly is compared with the column as it is.
 */
const isHeldExactly = (number: string | null): boolean => Math.fround(fixedIn(number)) === fixedIn(number)
/** NaN for a column, and for what is worked out. */
const fixedIn = (number: string | null): number => Number(number === null ? NaN : number.replace(/^\((.*)\)$/, '$1'))

/** The signs that mean something in a pattern count as they are. Oracle takes an escape only in front of a sign that needs it. */
const beginsWith = (text: string, special = /[!%_]/g): string => `${text.replace(special, '!$&')}%`
/** In some languages two letters are one, and then "c%" leaves out what begins with "ch". Behind a digit or a sign it is the same everywhere, and so end the numbers of a company. */
const endsAlike = (text: string): boolean => isPlain(text, 320) && !/[a-z]$/i.test(text)

/** A number that is one: `NaN` is larger than every other one, or fits no comparison, and both ends are endless. */
const within = (name: string, low: string, high: string): string => `(${name} > ${low} and ${name} < ${high})`

const postgres: QuestionSql = {
  quoted: (name) => `"${name.replaceAll('"', '""')}"`,
  place: (at) => `$${at}`,
  text: (name, { type }) => (/^(?:text|character varying)/.test(type) ? name : `${name}::text`),
  hasValue: (name, sort) => {
    if (sort.kind === 'text') return `btrim(${name}::text) <> ''`
    if (!postgres.holdsNone!(sort)) return `${name} is not null`
    // a number with a fixed length can be NaN and not endless. Before version 14 no exact number was endless, so the word for it ends a question there, and no number has so many digits
    return sort.type.startsWith('numeric(') ? `${name} <> 'NaN'` : sort.type.startsWith('numeric') ? within(name, '-1e131071', '1e131071') : within(name, "'-Infinity'", "'Infinity'")
  },
  holdsNone: ({ type }) => (type.startsWith('numeric(') ? 'beside the empty' : /^(?:real|double precision|numeric)/.test(type) ? 'at both ends' : null),
  // whoever gave a column this type said that capitals do not count in it, and each report of the company counts it so
  same: (name, sort, text) => (CITEXT.test(sort.type) ? `lower(${postgres.text(name, sort)}) = lower(${text()})` : `${postgres.text(name, sort)} = ${text()}`),
  ownType: ({ kind, type }, text, place) => (kind === 'integer' ? wholeIn(text) : kind === 'uuid' ? uuidIn(text, 'uuid') : /^character\(/.test(type) ? `${place()}::text::bpchar` : CITEXT.test(type) ? `${place()}::text::${type}` : null),
  // 0017 is no 17, an id in capitals is another text, and the blanks behind a text with a fixed length are not there for the text, and are for the one that is looked for
  isToTheLetter: ({ kind, type }, text) => (kind === 'integer' ? /^(?:0|-?[1-9]\d{0,17})$/.test(text) : kind === 'uuid' ? text === text.toLowerCase() : /^character\(/.test(type) && !text.endsWith(' ')),
  // a question looks for nothing outside of the schemas that it names, and the equal sign of this type lives in the schema of the type
  isOne: (name, { type }, values) => {
    const schema = CITEXT.exec(type)?.[1]
    return schema === undefined ? null : `${name} operator(${schema}.=) any (array[${values.join(', ')}])`
  },
  sameColumns: (left, right) => `${left} collate "C" = ${right} collate "C"`,
  // in a database of the Turkish language the small letter of "I" is "ı". Everywhere else the server leaves the second part out before it begins, and an index is used as ever
  sameAddress: (name, sort, text) => {
    const [column, first, second] = [postgres.text(name, sort), text(), text()]
    return `(lower(${column}) = lower(${first}) or lower('I') <> 'i' and lower(${column} collate "C") = lower(${second} collate "C"))`
  },
  apart: (text) => text,
  position: (whole, part) => `strpos(${whole}, ${part})`,
  begins: (name, { type }, text, place) => (/^(?:text|character varying)/.test(type) ? `lower(${name}) like lower(${place(beginsWith(text))}) escape '!'` : null),
  // by itself it keeps only six digits of four bytes, and 123456.7 would be 123457
  number: (name, { type }) => (type === 'real' ? `${name}::text::numeric` : `${name}::numeric`),
  // a sum of money has an equal sign only for other sums of money
  beside: (name, sort, number) => (sort.type === 'money' || (sort.type === 'real' && !isHeldExactly(number)) ? postgres.number(name, sort) : null),
  count: (what) => `count(${what})`,
  // a whole number divided by another one, such as the average of days, would lose what is behind the point
  divided: (left, right) => `(${left})::numeric / nullif(${right}, 0)`,
  yes: (name, { kind }) => (kind === 'boolean' ? name : `${name} <> 0`),
  timeSort: ({ kind, type }) => (kind === 'date' ? 'day' : /with time zone|^timestamptz/.test(type) ? 'instant' : 'local'),
  writtenDay: (name, sort, written) => postgresDay(postgres.text)(name, sort, written),
  fixedDay: (day) => `date '${day}'`,
  fixedTime: (time, sort) => (postgres.timeSort(sort) === 'instant' ? `timestamptz '${time}+00'` : `timestamp '${time}'`),
  inUtc: (name) => `(${name} at time zone 'UTC')`,
  inZone: (name, isInstant, zone) => `(${isInstant ? name : `${name} at time zone 'UTC'`} at time zone '${zone}')`,
  later: (time, minutes) => `(${time} + ${minutes} * interval '1 minute')`,
  dayOf: (time) => `(${time})::date`,
  daysBetween: (from, to) => `(${to} - ${from})`,
  minutesOfDay: '1440::bigint',
  // without date_trunc the last moment of the year 9999 would be rounded up, for some versions count the seconds as a `double precision`
  minuteOf: (time) => `extract(epoch from date_trunc('minute', ${time}))::bigint / 60`,
  isEndless: true,
  // in its own exact numbers this took six times as long for three million rows, and no day is so far away that a double does not hold it
  weeksIn: (days) => `floor(${days} / 7::float8)::integer`,
  upTo: (number, sorted) => `width_bucket(${number}, '{${sorted.join(',')}}'::integer[])`,
  written: (number) => `(${number})::text`,
  part: (unit, time) => `extract(${unit} from ${time})`,
  anyCase: (text) => `lower(${text})`,
  limited: (query, rows) => `${query} limit ${rows}`,
  anyOrder: '',
  byIndex: { empty: 'last', filled: (name, sort) => postgres.hasValue(name, sort) },
}

/** The letters of a text without their size, one by one. Both ways, because "ı" is "I" in capitals and "İ" is "i" in small letters. */
const lettersOfMysql = (made: 'upper' | 'lower', text: string): string => `${made}(convert(${text} using utf8mb4)) collate utf8mb4_bin`
const sameInMysql = (left: string, right: () => string): string => (['upper', 'lower'] as const).map((made) => `${lettersOfMysql(made, left)} = ${lettersOfMysql(made, right())}`).join(' and ')

/**
 * A text in the letters of a column that does not have all of Unicode, so that its index is used and no letter is refused. What is lost on the way is found by the look at the letters. Without `cast`,
 * MySQL takes the value itself as one in these letters.
 */
const inLettersOf = ({ set, order }: NonNullable<ColumnSort['signs']>, text: string): string => (/^\w+$/.test(set) && /^\w+$/.test(order) ? `convert(cast(${text} as char) using ${set}) collate ${order}` : text)

const mysql: QuestionSql = {
  quoted: (name) => `\`${name.replaceAll('`', '``')}\``,
  place: () => '?',
  text: (name, { kind }) => (kind === 'text' ? name : `cast(${name} as char)`),
  hasValue: (name, { kind }) => (kind === 'text' ? `trim(${name}) <> ''` : kind === 'date' || kind === 'moment' ? `${name} >= date '0001-01-01'` : `${name} is not null`),
  // a day that is none is written "0000-00-00"
  holdsNone: ({ kind }) => (kind === 'date' || kind === 'moment' ? 'beside the empty' : null),
  // the first part finds it with an index, and the others look at the letters
  same: (name, sort, text) => `(${sort.signs ? '' : `${mysql.text(name, sort)} = ${text()} and `}${sameInMysql(mysql.text(name, sort), text)})`,
  // Only MariaDB has a type for ids. Where a number is shown with zeros in front, MySQL would put the number in the place of the column, and then no text with zeros is the same any more
  ownType: ({ kind, type, signs }, text, place) => (kind === 'integer' ? (/zerofill/i.test(type) ? null : wholeIn(text)) : kind === 'uuid' ? uuidIn(text, 'uuid') : signs ? inLettersOf(signs, place()) : null),
  sameColumns: (left, right) => `(${sameInMysql(left, () => right)})`,
  sameAddress: (name, sort, text) => `(${sameInMysql(mysql.text(name, sort), text)})`,
  apart: (text) => lettersOfMysql('upper', text),
  exactly: (text) => `convert(${text} using utf8mb4) collate utf8mb4_bin`,
  begins: (name, { anyCase, signs }, text, place) => {
    if (!anyCase || !endsAlike(text)) return null
    const pattern = place(beginsWith(text))
    return `${name} like ${signs ? inLettersOf(signs, pattern) : pattern} escape '!'`
  },
  position: (whole, part) => `locate(${lettersOfMysql('upper', part)}, ${lettersOfMysql('upper', whole)})`,
  number: (name, { kind, type }) =>
    /^float/i.test(type) ? `cast(round(${name}, coalesce(greatest(6 - floor(log10(nullif(abs(${name}), 0))), 1), 1)) as decimal(65, 15))`
    : /^(?:double|real)/i.test(type) ? `cast(${name} as decimal(65, 15))`
    : kind === 'integer' || kind === 'boolean' ? `cast(${name} as decimal(30, 0))`
    : name,
  // one or two digits beside a YEAR are a year of our time for the database, and a year for which the type has no room is none
  beside: (name, sort, number) => ((/^year/i.test(sort.type) && number !== null && !(fixedIn(number) > 1900 && fixedIn(number) < 2156 && /^\d+$/.test(number))) || (/^float/i.test(sort.type) && !isHeldExactly(number)) ? mysql.number(name, sort) : null),
  count: (what) => `count(${what})`,
  // it has only four digits more than the first number, and MariaDB takes the digits of the next factor away for the ones of a long quotient: times 1.19 is then times 1
  divided: (left, right) => `cast(cast(${left} as decimal(65, 20)) / nullif(${right}, 0) as decimal(65, 20))`,
  rate: (number) => `cast(${number} as decimal(28, 15))`,
  yes: (name) => `${name} <> 0`,
  timeSort: ({ kind, type }) => (kind === 'date' ? 'day' : /^timestamp/i.test(type) ? 'instant' : 'local'),
  writtenDay: mysqlDay,
  fixedDay: (day) => `date '${day}'`,
  // the session has the clock of UTC
  fixedTime: (time) => `timestamp '${time}'`,
  inUtc: (name) => name,
  later: (time, minutes) => `(${time} + interval ${minutes} minute)`,
  dayOf: (time) => `cast(${time} as date)`,
  daysBetween: (from, to) => `datediff(${to}, ${from})`,
  upTo: (number, sorted) => `interval(${number}, ${sorted.join(', ')})`,
  written: (number) => `cast(${number} as char)`,
  part: (unit, time) => `extract(${unit} from ${time})`,
  // "position" makes them the same already
  anyCase: (text) => text,
  limited: (query, rows) => `${query} limit ${rows}`,
  anyOrder: '',
  byIndex: { empty: 'first', filled: (name, sort) => mysql.hasValue(name, sort) },
}

const wide = (text: string): string => `cast(${text} as nvarchar(max)) collate Latin1_General_100_CI_AS`
const letters = (text: string): string => `upper(${wide(text)}) collate Latin1_General_100_BIN2`

const sqlserver: QuestionSql = {
  quoted: (name) => `[${name.replaceAll(']', ']]')}]`,
  place: (at) => `@p${at}`,
  text: (name, { kind, type }) => (kind === 'text' && !isLongText(type) ? name : `cast(${name} as nvarchar(max))`),
  hasValue: (name, sort) => (sort.kind === 'text' ? `${sqlserver.text(name, sort)} <> ''` : `${name} is not null`),
  same: (name, sort, text) => `(${sqlserver.text(name, sort)} = ${text()} and ${letters(name)} = ${letters(text())})`,
  // with the older orders of letters, an index of a `varchar` does not find a value in Unicode
  ownType: ({ kind, type }, text, place) => (kind === 'integer' ? wholeIn(text) : kind === 'uuid' ? uuidIn(text, 'uniqueidentifier') : /^(?:var)?char\b/i.test(type) && isPlain(text, 8000) ? `cast(${place()} as varchar(8000))` : null),
  sameColumns: (left, right) => `${letters(left)} = ${letters(right)}`,
  sameAddress: (name, _, text) => `${letters(name)} = ${letters(text())}`,
  apart: letters,
  exactly: (text) => `cast(${text} as nvarchar(max)) collate Latin1_General_100_BIN2`,
  begins: (name, { anyCase, type }, text, place) => {
    if (!anyCase || !endsAlike(text)) return null
    const pattern = place(beginsWith(text, /[!%_[]/g))
    return `${name} like ${/^(?:var)?char\b/i.test(type) ? `cast(${pattern} as varchar(8000))` : pattern} escape '!'`
  },
  position: (whole, part) => `charindex(${part}, ${wide(whole)})`,
  number: (name, { kind, type }) =>
    /^real/i.test(type) ? `cast(round(cast(${name} as float), coalesce(case when abs(${name}) < 100000 then 6 - cast(floor(log10(nullif(abs(cast(${name} as float)), 0))) as int) end, 1)) as decimal(38, 10))`
    : /^float/i.test(type) ? `cast(${name} as decimal(38, 10))`
    : /money/i.test(type) ? `cast(${name} as decimal(19, 4))`
    : kind === 'integer' || kind === 'boolean' ? `cast(${name} as decimal(19, 0))`
    : name,
  beside: (name, sort, number) => (/^real/i.test(sort.type) && !isHeldExactly(number) ? sqlserver.number(name, sort) : null),
  count: (what) => `count_big(${what})`,
  divided: (left, right) => `cast(${left} as decimal(38, 12)) / nullif(${right}, 0)`,
  reciprocal: (number) => `cast(cast(1 as float) / ${number} as decimal(28, 15))`,
  rate: (number) => `cast(${number} as decimal(28, 15))`,
  yes: (name) => `${name} = 1`,
  timeSort: ({ kind, type }) => (kind === 'date' ? 'day' : /^datetimeoffset/i.test(type) ? 'instant' : 'local'),
  writtenDay: (name, sort, written) => sqlserverDay(sqlserver.text)(name, sort, written),
  hasNoOrder: isLongText,
  fixedDay: (day) => `cast('${day}' as date)`,
  fixedTime: (time, sort) => (sqlserver.timeSort(sort) === 'instant' ? `cast('${time.replace(' ', 'T')}+00:00' as datetimeoffset(0))` : `cast('${time.replace(' ', 'T')}' as datetime2(0))`),
  inUtc: (name) => `cast(switchoffset(${name}, 0) as datetime2)`,
  later: (time, minutes) => `dateadd(minute, ${minutes}, cast(${time} as datetime2))`,
  dayOf: (time) => `cast(${time} as date)`,
  // the days of a million rows are more than its usual whole number holds
  daysBetween: (from, to) => `cast(datediff(day, ${from}, ${to}) as bigint)`,
  upTo: (number, sorted) => countedInTexts(number, sorted, (text, from, length) => `cast(substring('${text}', cast(${from} as int), ${length}) as int)`),
  written: (number) => `cast(${number} as varchar(80))`,
  part: (unit, time) => `datepart(${unit}, ${time})`,
  // the order of letters of "position" does it
  anyCase: (text) => text,
  limited: (query, rows) => `${query} offset 0 rows fetch next ${rows} rows only`,
  anyOrder: 'order by (select null)',
  byIndex: { empty: 'first', filled: (name, sort) => sqlserver.hasValue(name, sort) },
}

const isClob = (type: string): boolean => /^N?CLOB/i.test(type)

const oracle: QuestionSql = {
  quoted: (name) => `"${name.replaceAll('"', '""')}"`,
  place: (at) => `:${at}`,
  // a CHAR is as long as its column says, whatever stands in it
  text: (name, { type }) => (/^N?CHAR\b/i.test(type) ? `rtrim(${name})` : isClob(type) ? `dbms_lob.substr(${name}, 1000, 1)` : /^N?VARCHAR/i.test(type) ? name : `to_char(${name})`),
  hasValue: (name, sort) => (sort.kind === 'text' ? `trim(${oracle.text(name, sort)}) is not null` : oracle.holdsNone!(sort) ? within(name, '-binary_double_infinity', 'binary_double_infinity') : `${name} is not null`),
  holdsNone: ({ type }) => (/^BINARY_/i.test(type) ? 'at both ends' : null),
  same: (name, sort, text) => `${oracle.text(name, sort)} = ${text()}`,
  // two of the type CHAR are the same without the blanks at their ends, however long each is
  ownType: ({ kind, type }, text, place) => (kind === 'integer' ? wholeIn(text) : /^N?CHAR\b/i.test(type) && isPlain(text, 1000) ? `cast(${place()} as ${/^N/i.test(type) ? 'nchar(1000)' : 'char(2000)'})` : null),
  sameColumns: (left, right) => `to_nchar(${left}) collate binary = to_nchar(${right}) collate binary`,
  sameAddress: (name, sort, text) => `lower(${oracle.text(name, sort)}) = lower(${text()})`,
  apart: (text) => text,
  position: (whole, part) => `instr(${whole}, ${part})`,
  begins: (name, { type }, text, place) => (/^N?VARCHAR/i.test(type) ? `lower(${name}) like lower(${place(beginsWith(text))}) escape '!'` : null),
  number: (name, { type }) => (/^BINARY_FLOAT/i.test(type) ? `round(cast(${name} as number), case when abs(${name}) >= 100000 or ${name} = 0 then 1 else 6 - floor(log(10, abs(cast(${name} as number)))) end)` : /^(?:BINARY_|FLOAT)/i.test(type) ? `cast(${name} as number)` : /^BOOLEAN/i.test(type) ? `to_number(${name})` : name),
  count: (what) => `count(${what})`,
  divided: (left, right) => `${left} / nullif(${right}, 0)`,
  rate: (number) => `cast(${number} as number(28, 15))`,
  yes: (name, { type }) => (/^BOOLEAN/i.test(type) ? name : `${name} <> 0`),
  // `DATE` has a time there
  timeSort: ({ type }) => (/ZONE/i.test(type) ? 'instant' : 'local'),
  writtenDay: (name, sort, written) => oracleDay(oracle.text)(name, sort, written),
  hasNoOrder: isClob,
  fixedDay: (day) => `date '${day}'`,
  fixedTime: (time, sort) => (oracle.timeSort(sort) === 'instant' ? `timestamp '${time} +00:00'` : /^DATE/i.test(sort.type) ? `to_date('${time}', 'YYYY-MM-DD HH24:MI:SS')` : `timestamp '${time}'`),
  inUtc: (name) => `sys_extract_utc(${name})`,
  later: (time, minutes) => `(${time} + numtodsinterval(${minutes}, 'MINUTE'))`,
  dayOf: (time) => `trunc(cast(${time} as date))`,
  daysBetween: (from, to) => `(${to} - ${from})`,
  dayRead: dayOfOldCalendar,
  upTo: (number, sorted) => countedInTexts(number, sorted, (text, from, length) => `to_number(substr('${text}', ${from}, ${length}))`),
  written: (number) => `to_char(${number}, 'TM9')`,
  part: (unit, time) => `extract(${unit} from ${unit === 'hour' || unit === 'minute' ? `cast(${time} as timestamp)` : time})`,
  anyCase: (text) => `lower(${text})`,
  limited: (query, rows) => `${query} fetch first ${rows} rows only`,
  anyOrder: '',
  byIndex: { empty: null, filled: (name, sort) => (sort.kind === 'text' ? `${name} is not null and ${oracle.hasValue(name, sort)}` : `${name} is not null`) },
}

const snowflake: QuestionSql = {
  quoted: (name) => `"${name.replaceAll('"', '""')}"`,
  place: () => '?',
  text: (name, { kind }) => (kind === 'text' ? name : kind === 'json' ? `to_json(${name})` : `to_varchar(${name})`),
  hasValue: (name, sort) => (sort.kind === 'text' ? `trim(${name}) <> ''` : snowflake.holdsNone!(sort) ? within(name, "cast('-inf' as float)", "cast('inf' as float)") : `${name} is not null`),
  holdsNone: ({ type }) => (/^float/i.test(type) ? 'at both ends' : null),
  same: (name, sort, text) => `${snowflake.text(name, sort)} = ${text()}`,
  // a column can have an order of letters of its own, and two different ones cannot be compared
  sameColumns: (left, right) => `collate(${left}, '') = collate(${right}, '')`,
  sameAddress: (name, sort, text) => `lower(${snowflake.text(name, sort)}) = lower(${text()})`,
  apart: (text) => text,
  exactly: (text) => `collate(${text}, '')`,
  position: (whole, part) => `charindex(${part}, ${whole})`,
  number: (name, { kind, type }) => (/^float/i.test(type) ? `cast(${name} as number(38, 10))` : kind === 'boolean' ? `cast(${name} as number(1, 0))` : name),
  count: (what) => `count(${what})`,
  divided: (left, right) => `cast(${left} as number(38, 12)) / nullif(${right}, 0)`,
  rate: (number) => `cast(${number} as decimal(28, 15))`,
  yes: (name, { kind }) => (kind === 'boolean' ? name : `${name} <> 0`),
  timeSort: ({ kind, type }) => (kind === 'date' ? 'day' : /^timestamp_l?tz/i.test(type) ? 'instant' : 'local'),
  writtenDay: snowflakeDay,
  fixedDay: (day) => `date '${day}'`,
  fixedTime: (time, sort) => (snowflake.timeSort(sort) === 'instant' ? `cast('${time} +00:00' as timestamp_tz)` : `cast('${time}' as timestamp_ntz)`),
  inUtc: (name) => `cast(convert_timezone('UTC', ${name}) as timestamp_ntz)`,
  later: (time, minutes) => `dateadd(minute, ${minutes}, ${time})`,
  dayOf: (time) => `cast(${time} as date)`,
  daysBetween: (from, to) => `datediff(day, ${from}, ${to})`,
  upTo: (number, sorted) => countedInTexts(number, sorted, (text, from, length) => `cast(substr('${text}', cast(${from} as integer), ${length}) as integer)`),
  written: (number) => `to_varchar(${number})`,
  part: (unit, time) => `extract(${unit} from ${time})`,
  anyCase: (text) => `lower(${text})`,
  limited: (query, rows) => `${query} limit ${rows}`,
  anyOrder: '',
}

const databricks: QuestionSql = {
  quoted: mysql.quoted,
  place: (at) => `:p${at}`,
  // a CHAR is as long as its column says, whatever stands in it
  text: (name, { kind, type }) => (/^char\b/i.test(type) ? `rtrim(${name})` : kind === 'text' ? name : kind === 'json' ? `to_json(${name})` : `cast(${name} as string)`),
  hasValue: (name, sort) => (sort.kind === 'text' ? `trim(${name}) <> ''` : databricks.holdsNone!(sort) ? within(name, "cast('-Infinity' as double)", "cast('Infinity' as double)") : `${name} is not null`),
  holdsNone: ({ type }) => (/^(?:float|double)/i.test(type) ? 'at both ends' : null),
  same: (name, sort, text) => `${databricks.text(name, sort)} = ${text()}`,
  // a column can have an order of letters of its own, and two different ones cannot be compared
  sameColumns: (left, right) => `collate(${left}, 'UTF8_BINARY') = collate(${right}, 'UTF8_BINARY')`,
  sameAddress: (name, sort, text) => `lower(${databricks.text(name, sort)}) = lower(${text()})`,
  apart: (text) => text,
  exactly: (text) => `collate(${text}, 'UTF8_BINARY')`,
  position: (whole, part) => `locate(${part}, ${whole})`,
  // a whole number of 32 bits times another one can be too large for 32 bits
  number: (name, { kind, type }) => (/^float/i.test(type) ? `cast(cast(${name} as string) as decimal(38, 10))` : /^double/i.test(type) ? `cast(${name} as decimal(38, 10))` : kind === 'boolean' || /int$/i.test(type) ? `cast(${name} as decimal(20, 0))` : name),
  count: (what) => `count(${what})`,
  divided: (left, right) => `cast(${left} as decimal(38, 12)) / nullif(${right}, 0)`,
  reciprocal: (number) => `cast(cast(1 as double) / ${number} as decimal(28, 15))`,
  rate: (number) => `cast(${number} as decimal(28, 15))`,
  yes: (name, { kind }) => (kind === 'boolean' ? name : `${name} <> 0`),
  timeSort: ({ kind, type }) => (kind === 'date' ? 'day' : /^timestamp(?!_ntz)/i.test(type) ? 'instant' : 'local'),
  writtenDay: (name, sort, written) => databricksDay(databricks.text)(name, sort, written),
  fixedDay: (day) => `date '${day}'`,
  fixedTime: (time, sort) => (databricks.timeSort(sort) === 'instant' ? `cast('${time}Z' as timestamp)` : `cast('${time}' as timestamp_ntz)`),
  inUtc: (name) => `convert_timezone('UTC', ${name})`,
  later: (time, minutes) => `(${time} + ${minutes} * interval '1' minute)`,
  dayOf: (time) => `cast(${time} as date)`,
  daysBetween: (from, to) => `datediff(${to}, ${from})`,
  minutesOfDay: 'cast(1440 as bigint)',
  upTo: (number, sorted) => countedInTexts(number, sorted, (text, from, length) => `cast(substr('${text}', cast(${from} as int), ${length}) as int)`),
  written: (number) => `cast(${number} as string)`,
  part: (unit, time) => `extract(${unit} from ${time})`,
  anyCase: (text) => `lower(${text})`,
  limited: (query, rows) => `${query} limit ${rows}`,
  anyOrder: '',
}

const bigquery: QuestionSql = {
  quoted: (name) => `\`${name.replace(/[\\`]/g, '\\$&')}\``,
  place: (at) => `@p${at}`,
  text: (name, { kind }) => (kind === 'text' ? name : kind === 'json' ? `to_json_string(${name})` : `cast(${name} as string)`),
  hasValue: (name, sort) => (sort.kind === 'text' ? `trim(${name}) <> ''` : bigquery.holdsNone!(sort) ? within(name, "cast('-inf' as float64)", "cast('inf' as float64)") : `${name} is not null`),
  holdsNone: ({ type }) => (/^FLOAT/i.test(type) ? 'at both ends' : null),
  same: (name, sort, text) => `${bigquery.text(name, sort)} = ${text()}`,
  // a column can have an order of letters of its own, and two different ones cannot be compared
  sameColumns: (left, right) => `collate(${left}, '') = collate(${right}, '')`,
  sameAddress: (name, sort, text) => `lower(${bigquery.text(name, sort)}) = lower(${text()})`,
  apart: (text) => text,
  exactly: (text) => `collate(${text}, '')`,
  position: (whole, part) => `strpos(${whole}, ${part})`,
  // a sum of whole numbers with 64 bits would fail at the first one that is too large
  number: (name, { kind, type }) => (/^FLOAT/i.test(type) ? `round(cast(${name} as bignumeric), 10)` : kind === 'boolean' ? `cast(${name} as int64)` : `cast(${name} as bignumeric)`),
  // 0.01 is a number of 64 bits there, and with it the sum would be one too
  partOf: (number, by) => `${number} / ${by}`,
  count: (what) => `count(${what})`,
  divided: (left, right) => `cast(${left} as bignumeric) / nullif(${right}, 0)`,
  yes: (name, { kind }) => (kind === 'boolean' ? name : `${name} <> 0`),
  timeSort: ({ kind, type }) => (kind === 'date' ? 'day' : /^TIMESTAMP/i.test(type) ? 'instant' : 'local'),
  writtenDay: bigqueryDay,
  fixedDay: (day) => `date '${day}'`,
  fixedTime: (time, sort) => (bigquery.timeSort(sort) === 'instant' ? `timestamp '${time}+00:00'` : `datetime '${time}'`),
  inUtc: (name) => `datetime(${name}, 'UTC')`,
  later: (time, minutes) => `(${time} + interval (${minutes}) minute)`,
  dayOf: (time) => `date(${time})`,
  daysBetween: (from, to) => `date_diff(${to}, ${from}, day)`,
  upTo: (number, sorted) => `range_bucket(${number}, [${sorted.join(', ')}])`,
  written: (number) => `cast(${number} as string)`,
  part: (unit, time) => `extract(${unit} from ${time})`,
  anyCase: (text) => `lower(${text})`,
  limited: (query, rows) => `${query} limit ${rows}`,
  anyOrder: '',
}

const redshift: QuestionSql = {
  quoted: postgres.quoted,
  place: postgres.place,
  // it makes no text of a yes or no by itself, and one of a JSON that is not there says "null"
  text: (name, { kind, type }) =>
    /^character(?! varying)/i.test(type) ? `rtrim(${name})` : kind === 'text' ? name : kind === 'json' ? `case when ${name} is not null then json_serialize(${name}) end` : kind === 'boolean' ? `case when ${name} then 'true' when not ${name} then 'false' end` : `cast(${name} as varchar)`,
  hasValue: (name, sort) => (sort.kind === 'text' ? `trim(${name}) <> ''` : redshift.holdsNone!(sort) ? within(name, "cast('-Infinity' as double precision)", "cast('Infinity' as double precision)") : `${name} is not null`),
  holdsNone: ({ type }) => (/^(?:real|double)/i.test(type) ? 'at both ends' : null),
  same: (name, sort, text) => `${redshift.text(name, sort)} = ${text()}`,
  // a column can be one whose capitals do not count, and two different ones cannot be compared
  sameColumns: (left, right) => `collate(${left}, 'cs') = collate(${right}, 'cs')`,
  sameAddress: (name, sort, text) => `lower(${redshift.text(name, sort)}) = lower(${text()})`,
  exactly: (text) => `collate(${text}, 'cs')`,
  // blanks at the end say nothing when it compares two texts
  apart: (text) => `rtrim(${text})`,
  position: (whole, part) => `strpos(${whole}, ${part})`,
  number: (name, { kind, type }) => (/^(?:real|double)/i.test(type) ? `cast(${name} as decimal(38, 10))` : kind === 'boolean' ? `case when ${name} then 1 when not ${name} then 0 end` : /int/i.test(type) ? `cast(${name} as decimal(19, 0))` : name),
  count: (what) => `count(${what})`,
  divided: (left, right) => `cast(${left} as decimal(38, 12)) / nullif(${right}, 0)`,
  reciprocal: (number) => `cast(cast(1 as float) / ${number} as decimal(28, 15))`,
  rate: (number) => `cast(${number} as decimal(28, 15))`,
  yes: (name, { kind }) => (kind === 'boolean' ? name : `${name} <> 0`),
  timeSort: ({ kind, type }) => (kind === 'date' ? 'day' : /with time zone|^timestamptz/i.test(type) ? 'instant' : 'local'),
  writtenDay: (name, sort, written) => redshiftDay(redshift.text)(name, sort, written),
  fixedDay: (day) => `cast('${day}' as date)`,
  fixedTime: (time, sort) => (redshift.timeSort(sort) === 'instant' ? `cast('${time}+00' as timestamptz)` : `cast('${time}' as timestamp)`),
  inUtc: (name) => `(${name} at time zone 'UTC')`,
  later: (time, minutes) => `dateadd(minute, cast(${minutes} as integer), ${time})`,
  dayOf: (time) => `cast(${time} as date)`,
  daysBetween: (from, to) => `datediff(day, ${from}, ${to})`,
  upTo: (number, sorted) => countedInTexts(number, sorted, (text, from, length) => `cast(substring('${text}', cast(${from} as integer), ${length}) as integer)`),
  written: (number) => `cast(${number} as varchar)`,
  part: (unit, time) => `extract(${unit} from ${time})`,
  anyCase: (text) => `lower(${text})`,
  limited: (query, rows) => `${query} limit ${rows}`,
  anyOrder: '',
}

export const QUESTION_SQL: Readonly<Record<AskedEngine, QuestionSql>> = { postgresql: postgres, sqlserver, oracle, mysql, mariadb: mysql, snowflake, databricks, bigquery, redshift, ...APP_SQL }

const { isOne: _, ...withoutOwnSign } = postgres
/**
 * For a program that reads each statement before it sends it, and lets nothing through that can have a function of the company behind it, as an equal sign of a schema can. A value without a type takes
 * the one of the column beside it, so PostgreSQL finds the sign of such a type by itself where its schema is in the path of the account. Where it is not, both are compared as texts.
 */
export const CHECKED_SQL: typeof QUESTION_SQL = { ...QUESTION_SQL, postgresql: { ...withoutOwnSign, ownType: (sort, text, place) => (CITEXT.test(sort.type) ? place() : postgres.ownType!(sort, text, place)) } }
