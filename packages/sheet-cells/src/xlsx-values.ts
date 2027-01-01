/**
 * Numbers of an Excel cell as Excel shows them (DRD-3.2): the cell holds `0.05`, its number format says `5%`.
 *
 * - Dates are written so that they mean one day everywhere: `2026-07-01`, `2026-07-01 14:30`, `2026-07` where the format
 *   shows no day. Times are `14:30`, and lengths of time `36:30`.
 * - Digits, decimals, thousands, currencies and words of the format are as Excel shows them. A negative number always
 *   has its `-`, also where Excel shows it in brackets or only in red.
 * - A number in a general, scientific or fraction format is written out: `1200000000000`, never `1.2E+12`.
 */
import type { CellFormat } from './xlsx-parts.ts'

/** The formats Excel names by a number alone (ECMA-376, 18.8.30). */
const BUILTIN: Readonly<Record<number, string>> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  5: '$#,##0',
  6: '$#,##0',
  7: '$#,##0.00',
  8: '$#,##0.00',
  9: '0%',
  10: '0.00%',
  14: 'yyyy-mm-dd',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm',
  19: 'h:mm:ss',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'yyyy-mm-dd h:mm',
  37: '#,##0',
  38: '#,##0',
  39: '#,##0.00',
  40: '#,##0.00',
  41: '#,##0',
  42: '$#,##0',
  43: '#,##0.00',
  44: '$#,##0.00',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
}
/** The dates of East Asian versions of Excel. */
const isBuiltinDate = (id: number) => (id >= 27 && id <= 36) || (id >= 50 && id <= 58)

const PLAIN = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 15, useGrouping: false })
/**
 * Every digit Excel keeps (15), without an exponent. Other spreadsheets store a whole number of 16 digits as well, and a computer holds it to the
 * last one: the number of a card or of an account is not rounded.
 */
const plain = (value: number) => (Number.isSafeInteger(value) ? String(value) : PLAIN.format(value))
export { plain as plainNumber }

/** The parts of a format for positive, negative and other numbers; a `;` in quotes parts nothing. */
const sectionsOf = (code: string) => code.match(/(?:"[^"]*"?|\\.|\[[^\]]*\]|[^;])+|(?<=;|^)(?=;|$)/gs) ?? ['']

function sectionFor(value: number, sections: string[]): string {
  const conditions = sections.map((section) => /\[(<=|>=|<>|<|>|=)\s*(-?[\d.]+)\]/.exec(section))
  if (conditions.some((c) => c)) {
    const holds: Record<string, (limit: number) => boolean> = { '<': (n) => value < n, '>': (n) => value > n, '<=': (n) => value <= n, '>=': (n) => value >= n, '=': (n) => value === n, '<>': (n) => value !== n }
    const at = conditions.findIndex((c) => !c || holds[c[1]!]!(Number(c[2])))
    return sections[at < 0 ? sections.length - 1 : at]!
  }
  if (value < 0 && sections.length > 1) return sections[1]!
  if (value === 0 && sections.length > 2) return sections[2]!
  return sections[0]!
}

/** What a format holds beside its words: `yyyy`, `[h]`, `0`, `#`, `.` and so on. */
const withoutWords = (section: string) =>
  section
    .replace(/"[^"]*"?|\\.|_.|\*.|General|AM\/PM|A\/P/gis, ' ')
    .replace(/\[(?!(?:h+|m+|s+)\])[^\]]*\]/gi, '')

const isDateFormat = (section: string) => /[ymdhs]/i.test(withoutWords(section)) && !/[0#?]/.test(withoutWords(section).replace(/s\.0+/gi, ''))

const two = (n: number) => String(n).padStart(2, '0')

/** A day's number as `2026-07-01`; null for one Excel has no day for. */
function dayOf(serial: number, since1904: boolean): string | null {
  if (serial < (since1904 ? 0 : 1) || serial > 2_958_465) return null
  // Excel counts a 29 February 1900 that never was, so the days before it are one off
  if (!since1904 && serial === 60) return '1900-02-29'
  const start = since1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30)
  return new Date(start + serial * 86_400_000).toISOString().slice(0, 10)
}

/** The day and the time in a number that shows one of them, to the second. `day` is null for one Excel has no day for, such as a time alone. */
export function dayAndTimeOf(value: number, since1904 = false): { day: string | null; time: string } {
  const seconds = Math.round(value * 86_400)
  const rest = ((seconds % 86_400) + 86_400) % 86_400
  return { day: dayOf((seconds - rest) / 86_400, since1904), time: `${two(Math.floor(rest / 3600))}:${two(Math.floor(rest / 60) % 60)}:${two(rest % 60)}` }
}

function dateText(value: number, section: string, since1904: boolean): string | null {
  const parts = withoutWords(section).match(/\[(?:h+|m+|s+)\]|y+|m+|d+|h+|s+/gi)?.map((part) => part.toLowerCase()) ?? []
  // `m` is minutes after hours or before seconds, else the month
  const kinds = parts.map((part, i) => (/^m/.test(part) && !(/h/.test(parts[i - 1] ?? '') || /s/.test(parts[i + 1] ?? '')) ? 'month' : part.startsWith('[') ? 'elapsed' : part[0]!))
  const has = (kind: string) => kinds.includes(kind)
  const seconds = Math.round(value * 86_400)
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  if (has('elapsed')) {
    if (value < 0) return null
    if (parts.some((part) => /^\[h/.test(part))) return `${h}:${two(m)}${has('s') ? `:${two(s)}` : ''}`
    return parts.some((part) => /^\[m/.test(part)) ? `${Math.floor(seconds / 60)}:${two(s)}` : String(seconds)
  }
  if (value < 0) return null
  const time = has('h') || has('m') || has('s') ? `${two(h % 24)}:${two(m)}${has('s') ? `:${two(s)}` : ''}` : ''
  if (!has('d') && !has('month') && !has('y')) return time
  const day = dayOf(Math.floor(seconds / 86_400), since1904)
  if (day === null) return null
  return `${has('d') ? day : has('month') ? day.slice(0, 7) : day.slice(0, 4)} ${time}`.trim()
}

type Token = { digit: string } | { text: string } | { sign: '.' | ',' | '%' }

function tokensOf(section: string): Token[] {
  const tokens: Token[] = []
  for (const m of section.matchAll(/"([^"]*)"?|\\(.)|_.|\*.|\[\$([^\]-]*)[^\]]*\]|\[[^\]]*\]|([0#?])|([.,%])|(.)/gs)) {
    const text = m[1] ?? m[2] ?? m[3] ?? m[6]
    if (text) tokens.push({ text })
    else if (m[4]) tokens.push({ digit: m[4] })
    else if (m[5]) tokens.push({ sign: m[5] as '.' | ',' | '%' })
  }
  return tokens
}

const isDigit = (token: Token): token is { digit: string } => 'digit' in token
const isSign = (token: Token, sign: string) => 'sign' in token && token.sign === sign

/** A number above 0 with so many decimals, rounded as Excel does: by its 15 digits, so 2.005 is 2.01. */
function rounded(value: number, decimals: number): [whole: string, decimals: string] {
  const [digits, exponent = '0'] = String(Number.isSafeInteger(value) ? value : Number(value.toPrecision(15))).split('e') as [string, string?]
  const all = Math.round(Number(`${digits}e${Number(exponent) + decimals}`))
  const text = (all < 1e21 ? String(all) : BigInt(all).toString()).padStart(decimals + 1, '0')
  return [text.slice(0, text.length - decimals), text.slice(text.length - decimals)]
}

/** A number above 0 in the places of a section; it may end up without any digit. */
function numberText(value: number, section: string): string {
  if (/General/i.test(section)) return section.replace(/\[[^\]]*\]|"/g, '').replace(/General/i, plain(value))
  const tokens = tokensOf(section)
  const places = tokens.flatMap((token, i) => (isDigit(token) ? [i] : []))
  if (places.length === 0) return tokens.map((token) => ('text' in token ? token.text : '')).join('')
  const pointAt = tokens.findIndex((token) => isSign(token, '.'))
  const point = pointAt < 0 ? tokens.length : pointAt
  const [whole, decimals] = [places.filter((i) => i < point), places.filter((i) => i > point)]
  const placeOf = (i: number) => (tokens[i] as { digit: string }).digit
  // a comma after the last digit divides by a thousand, one between digits groups them
  const commas = tokens.flatMap((token, i) => (isSign(token, ',') ? [i] : []))
  const grouped = commas.some((i) => i > places[0]! && i < (whole.at(-1) ?? 0))
  const thousands = commas.filter((i) => i > (whole.at(-1) ?? -1) && (i < point || i > places.at(-1)!)).length
  const percents = tokens.filter((token) => isSign(token, '%')).length

  const [left, right] = rounded((value * 100 ** percents) / 1000 ** thousands, decimals.length)
  const kept = right.slice(0, Math.max(decimals.findLastIndex((i) => placeOf(i) === '0') + 1, right.replace(/0+$/, '').length))
  // a 0 in the format is always a digit, a # or ? only when the number has one there
  const zeros = whole.findIndex((i) => placeOf(i) === '0')
  let digits = left === '0' && zeros < 0 ? '' : left.padStart(zeros < 0 ? 0 : whole.length - zeros, '0')
  if (grouped) digits = digits.replace(/\B(?=(\d{3})+$)/g, ',')
  if (digits === '' && kept !== '') digits = '0'

  // the digits take their places from the right; the first place has all that are left
  const written = new Map<number, string>()
  for (const i of grouped ? whole.slice(0, 1) : whole.toReversed()) {
    const isLast = i === whole[0]
    written.set(i, isLast ? digits : digits.slice(-1))
    digits = isLast ? '' : digits.slice(0, -1)
  }
  if (pointAt >= 0 && kept !== '') written.set(pointAt, `${digits}.${kept}`)
  return tokens.map((token, i) => ('text' in token ? token.text : isSign(token, '%') ? '%' : (written.get(i) ?? ''))).join('')
}

/** The text of a cell that holds a number, and whether it is a date or a time. */
export function shownNumber(value: number, format: CellFormat | undefined, since1904 = false): { text: string; isDate: boolean } {
  const code = format?.code ?? (format && isBuiltinDate(format.id) ? 'yyyy-mm-dd' : BUILTIN[format?.id ?? 0])
  if (!code || code === '@' || /^General$/i.test(code)) return { text: plain(value), isDate: false }
  const section = sectionFor(value, sectionsOf(code))
  if (isDateFormat(section)) {
    const text = dateText(value, section, since1904)
    return text === null ? { text: plain(value), isDate: false } : { text, isDate: true }
  }
  // scientific numbers and fractions are written out
  const marks = withoutWords(section)
  if (/[0#?]E[+-]/i.test(marks) || /[0#?]\s*\/\s*[0-9#?]/.test(marks)) return { text: plain(value), isDate: false }
  const text = numberText(Math.abs(value), section).replace(/\s+/g, ' ').trim()
  if (text === '') return { text: `${plain(value)} (hidden)`, isDate: false }
  if (value >= 0 || !/[1-9]/.test(text)) return { text, isDate: false }
  // the format's own sign for a negative number goes: brackets, or a minus before or after the digits
  const unsigned = text.replace(/^\((.*)\)$/s, '$1').replace(/^(\D*?)-\s*/, '$1').replace(/\s*-$/, '')
  return { text: `-${unsigned}`, isDate: false }
}
