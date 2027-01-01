/**
 * One CSV cell of an audit export, shared by the desktop export (`export.ts`) and the cloud export (PLT-10). Browser
 * and server safe (no imports), as `@nexgile/shared/audit/csv`.
 */

/** Starts a formula in a spreadsheet: also the full-width forms, and after spaces. */
const FORMULA = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/
const PLAIN_NUMBER = /^[+-]?(?:\d[\d.,]*|\.\d+)(?:e[+-]?\d+)?\s*%?$/i

/**
 * A text of a table that people take into a spreadsheet, with a leading `'` when the spreadsheet would run it as a
 * formula. Numbers ("-12.5", "+3 %") stay numbers, unlike in `csvCell`, whose columns hold names and ids.
 */
export function spreadsheetText(value: string): string {
  return FORMULA.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value
}

/**
 * `null` and `undefined` give an empty cell; anything else becomes text (objects as JSON). A cell starting with `=`,
 * `+`, `-`, `@` (also in their full-width forms, which some versions of Excel read as the same, and after spaces), or
 * with a tab or a line break gets a leading `'` so a spreadsheet does not run it as a formula (CSV injection), and a
 * cell with a quote, comma or line break is quoted with its quotes doubled. A number that is one (and no text) starts no formula: -12.5 stays it.
 */
export function csvCell(value: unknown): string {
  return written(value, /[",\n\r]/)
}

function written(value: unknown, quoted: RegExp, separator: CsvSeparator = 'comma', keepsNumbers = false): string {
  if (value === undefined || value === null) return ''
  // a number is never a formula, nor a day: only a text that looks like one is
  const isNumber = value instanceof CsvNumber || Number.isFinite(value)
  const text = value instanceof CsvNumber ? value.text : isNumber ? csvNumber(value as number, separator) : typeof value === 'string' ? value : JSON.stringify(value)
  const isDay = DAYS[separator]
  // Neutralize spreadsheet formulas (CSV injection) and quote when needed
  const isGuarded = !isNumber && ((FORMULA.test(text) && !(keepsNumbers && PLAIN_NUMBER.test(text))) || isDay?.test(text))
  const safe = isGuarded ? `'${text}` : text
  return quoted.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** A number of such a table. "-12.5" is one there, and no formula. */
export class CsvNumber {
  constructor(readonly text: string) {}
}

/**
 * The text of a cell out of a table that somebody brings back: without the `'` that `csvCell`, `csvLines` and `csvName` put before it, so that
 * "+49 30 1234" is no other telephone number afterwards. Every other `'` stays.
 */
export function csvText(cell: string): string {
  const inside = cell.slice(1)
  return cell.startsWith("'") && (FORMULA.test(inside) || DAYS.semicolon!.test(inside) || DAYS.semicolon_point!.test(inside) || NAME_TAKEN.test(inside) || TEXT_TAKEN.test(inside)) ? inside : cell
}

/**
 * What stands between two cells of a file that people open in a spreadsheet. Excel takes the character that the computer's
 * region has for lists: a semicolon wherever a number is written 1,5, and in Switzerland, where it is written 1.5
 * (`semicolon_point`). There it puts a line with commas into one single cell.
 */
export type CsvSeparator = 'comma' | 'semicolon' | 'semicolon_point'

/** Where a number is written 1.5 and a list has semicolons all the same. */
const POINT_AND_SEMICOLON = /-(?:CH|LI)\b/i

/** What stands there for somebody whose browser has this language: a page cannot read the region of the computer. A language that nobody knows is read as English. */
export function separatorOf(language: string): CsvSeparator {
  if (POINT_AND_SEMICOLON.test(language)) return 'semicolon_point'
  try {
    return new Intl.NumberFormat(language).format(1.5).includes(',') ? 'semicolon' : 'comma'
  } catch {
    return 'comma'
  }
}

/**
 * What a spreadsheet takes for a day where people write 1.2.2026: a control `5.1` becomes the 5th of January, and a release `1.2.0` the 1st of
 * February 2000. A day that somebody wrote with its whole year is one. A number has a comma there (`csvNumber`), or in Switzerland one point.
 */
const DAYS: Record<CsvSeparator, RegExp | undefined> = { comma: undefined, semicolon: /^\d{1,2}\.\d{1,2}(?:\.\d{0,3})?$/, semicolon_point: /^\d{1,2}\.\d{1,2}\.\d{0,3}$/ }

export interface CsvOptions {
  /** The cells are values of a database and not names or ids: "-12.5" is a number there, and no formula. */
  keepsNumbers?: boolean
}

/** Lines of a table for a spreadsheet, each with CRLF at its end. A text stays a text, and a number (not one that came as a text: `csvNumber`) is one that this region reads. */
export function csvLines(rows: readonly (readonly unknown[])[], separator: CsvSeparator = 'comma', { keepsNumbers }: CsvOptions = {}): string {
  const [between, quoted] = separator === 'comma' ? [',', /[",\n\r]/] as const : [';', /[";,\n\r]/] as const
  return rows.map(cells => `${cells.map(cell => written(cell, quoted, separator, keepsNumbers)).join(between)}\r\n`).join('')
}

/** The byte order mark at the beginning of such a file: without it, Excel reads "Zoë" as "ZoÃ«". */
export const CSV_BEGIN = '\uFEFF'

/** A whole table for a spreadsheet. */
export const csvFile = (rows: readonly (readonly unknown[])[], separator?: CsvSeparator, options?: CsvOptions): string => CSV_BEGIN + csvLines(rows, separator, options)

/** The names of the months in the languages of the app, short and whole. */
const MONTH = [
  'jan(?:v|uary|uar|vier|eiro)?|ene(?:ro)?|gen(?:naio)?', 'feb(?:ruary|ruar|rero|braio)?|f[eé]v(?:r|rier|ereiro)?', 'm[aä]r(?:ch|z|s|zo|ço)?|mrz', 'apr(?:il|ile)?|a[bv]r(?:il)?',
  'ma[iy]|mayo|maio|mag(?:gio)?', 'june?|juni[ho]?|junio|juin|giu(?:gno)?', 'july?|juli[ho]?|julio|juil(?:let)?|lug(?:lio)?', 'aug(?:ust)?|ago(?:sto)?|ao[uû]t',
  'sept?(?:ember|embre|tiembre)?|set(?:tembre|embro)?', 'o[ck]t(?:ober|obre|ubre)?|ott(?:obre)?|out(?:ubro)?', 'nov(?:ember|embre|iembre|embro)?', 'de[cz](?:ember|embro)?|dic(?:iembre|embre)?|d[eé]c(?:embre)?',
].join('|')
/** `5.10` is the number 5.1 to a spreadsheet, `007` the number 7, `3-4` and `1/2` are days, and so are `MAR-1` and `DEC-12`; of 16 digits it keeps 15. */
const NAME_TAKEN = new RegExp(`^(?:\\d+\\.\\d+|0\\d+|\\d{16,}|\\d+e\\d+|\\d{1,4}[-/]\\d{1,4}(?:[-/]\\d{1,4})?|(?:${MONTH})[- ]?\\d{1,4})$`, 'i')

/**
 * A name in such a table that looks like a number or a day: a control `5.10`, a release `2.0`, a work item `MAR-1`. A spreadsheet changes it when
 * it opens the file, and says nothing. With the `'` that a formula gets too it stays as somebody wrote it.
 */
export const csvName = (name: string): string => (NAME_TAKEN.test(name) ? `'${name}` : name)

/** What else it makes something of: `10:30` is a time, `3 %` and `€ 12` lose how they were written, `1,250` and `1'250` their sign, `12.5.2026` and `3. Mai` are days. */
const TEXT_TAKEN = new RegExp(`^(?:\\d{1,2}(?::\\d{1,2}){1,2}|[$€£¥]?\\s?\\d+(?:[.,'’\\s]\\d{3})*(?:[.,]\\d+)?\\s?(?:[%$€£¥]|CHF|EUR|USD)?|\\.\\d+|\\d+\\.|\\d{1,2}\\.\\s?\\d{1,2}\\.\\s?\\d{2,4}|\\([\\d.,]+\\)|\\d{1,2}\\.?\\s?(?:${MONTH})\\.?(?:\\s?\\d{2,4})?)$`, 'i')
/** Words that somebody typed and that come back with the table (`csvText`): a cost centre `004711` is no 4711, and a room `3-4` no day in March. A whole number that stays one is left alone. */
export const csvWords = (text: string): string => (!/^(?:0|[1-9]\d{0,14})$/.test(text) && (NAME_TAKEN.test(text) || TEXT_TAKEN.test(text)) ? `'${text}` : text)

/** `1,125` is a thousand for some people, and one and a bit for others. One more digit says which. */
const THREE_BEHIND = /^([+-]?[1-9]\d{0,2}[.,]\d{3})$/
/** A number of such a table, that can be taken in again as the same one. */
export const csvAmount = (value: number | string, separator: CsvSeparator = 'comma'): CsvNumber => new CsvNumber(csvNumber(value, separator).replace(THREE_BEHIND, '$10'))

/** A number of such a table as the spreadsheet reads it, also one that came as text ("4.50"): where people write 4,5 Excel takes `4.5` for the 4th of May. */
export const csvNumber = (value: number | string, separator: CsvSeparator = 'comma'): string => (separator === 'semicolon' ? String(value).replace('.', ',') : String(value))

/**
 * The times of such a table, `2027-01-01 11:17:12` by the clock of whoever saves it: a spreadsheet takes that for a time, and
 * `2027-01-01T10:17:12.721Z` for a text. Without a time zone the file is for a program, and a time stays as it is.
 */
export function csvTimes(timeZone: string | undefined): (at: string | null | undefined) => string {
  if (timeZone === undefined) return at => at ?? ''
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' })
  return at => (at ? clock.format(new Date(at)) : '')
}

/** The head of a column of times says whose clock it is: nobody can see that in the times. */
export const csvTimeHead = (head: string, timeZone: string | undefined): string => (timeZone === undefined ? head : `${head} (${timeZone})`)
