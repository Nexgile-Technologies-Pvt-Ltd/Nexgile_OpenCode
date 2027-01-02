/**
 * ONE-2 (#2442), DRF-1 (#2446): a question of our own code with its values. Everywhere else a value stands beside the query, and the query has a place for it. The way to a warehouse
 * takes one text, so each value is written into it here, as the system writes a text: it ends where it should, whatever stands in it.
 *
 * The statement check refuses signs that nobody sees, so that nobody reads another statement than the one that is asked. A key rule takes such signs out of a key, and for that
 * it names them. About a quote and a `\` in a text the kinds of SQL disagree, so behind one the check no longer knows where the text ends (`isTangled`). A value with any of them is
 * written in hexadecimal digits: everybody sees them, and nothing in them can end a text.
 */
import { ofApps, WRITING, type SystemKind } from './systems.ts'

/** What the statement check refuses in a statement. */
export const UNSEEN_SIGN = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const KEYBOARD = /^[\x20-\x7e]*$/

const hex = (value: string): string => Buffer.from(value, 'utf8').toString('hex')
/**
 * From the vendors' pages of each function, read on 1 January 2027.
 *
 * PostgreSQL gives a text the order of the texts that it is made of, and the name of an encoding is of the type `name`, whose order is that of the bytes. Without `::text` a name behind O'Neil was
 * looked for in another order than the one in which the rows come, and a column with an order of its own was not compared with such a value at all.
 */
const IN_DIGITS: Readonly<Record<SystemKind, (value: string) => string>> = {
  postgresql: (value) => `convert_from(decode('${hex(value)}', 'hex'), 'UTF8'::text)`,
  redshift: (value) => `from_varbyte(from_hex('${hex(value)}'), 'utf8')`,
  snowflake: (value) => `hex_decode_string('${hex(value)}')`,
  bigquery: (value) => `safe_convert_bytes_to_string(from_hex('${hex(value)}'))`,
  databricks: (value) => `decode(unhex('${hex(value)}'), 'UTF-8')`,
  sqlserver: (value) => `convert(nvarchar(4000), convert(varbinary(8000), '0x${Buffer.from(value, 'utf16le').toString('hex')}', 1))`,
  ...ofApps((value: string) => `decode(from_hex('${hex(value)}'))`),
}

const PLAIN = /^[^\p{Cc}\p{Cf}\u2028\u2029'\\]*$/u
/** SQL Server takes a text between simple quotes in the letters of the database, which may not have all of them. */
export const valueOf = (system: SystemKind, value: string): string => (PLAIN.test(value) && (system !== 'sqlserver' || KEYBOARD.test(value)) ? WRITING[system].text(value) : IN_DIGITS[system](value))

/** Texts and names of the statement itself, in which nothing is a place, and then the places as `QUESTION_SQL` of the package writes them. */
const SIMPLE = String.raw`'(?:[^']|'')*'`
const WITH_BACKSLASH = String.raw`'(?:[^'\\]|\\[^]|'')*'`
const PARTS: Readonly<Record<SystemKind, RegExp>> = {
  postgresql: new RegExp(String.raw`${SIMPLE}|"(?:[^"]|"")*"|\$(\d+)`, 'g'),
  redshift: new RegExp(String.raw`${WITH_BACKSLASH}|"(?:[^"]|"")*"|\$(\d+)`, 'g'),
  snowflake: new RegExp(String.raw`${WITH_BACKSLASH}|"(?:[^"]|"")*"|(\?)`, 'g'),
  bigquery: new RegExp(String.raw`${WITH_BACKSLASH}|\`(?:[^\`\\]|\\[^])*\`|@p(\d+)`, 'g'),
  databricks: new RegExp(String.raw`${WITH_BACKSLASH}|\`(?:[^\`]|\`\`)*\`|:p(\d+)`, 'g'),
  sqlserver: new RegExp(String.raw`${SIMPLE}|\[(?:[^\]]|\]\])*\]|@p(\d+)`, 'g'),
  ...ofApps(new RegExp(String.raw`${SIMPLE}|"(?:[^"]|"")*"|\$(\d+)`, 'g')),
}

export function withValues(system: SystemKind, text: string, values: readonly string[]): string {
  let at = 0
  return text.replace(PARTS[system], (part, place?: string) => {
    if (place === undefined) return part
    const value = values[place === '?' ? at++ : Number(place) - 1]
    if (value === undefined) throw new Error('A question has a place without its value.')
    return valueOf(system, value)
  })
}
