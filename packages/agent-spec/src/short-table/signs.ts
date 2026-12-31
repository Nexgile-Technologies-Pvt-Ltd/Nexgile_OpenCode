/** What a text and a name look like in the short form: when they stand in quotes, and what stands for a sign in them. */

/** Deeper than this, no data goes. As in JSON that an expression reads. */
export const MAX_DEPTH = 100

export const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const LIKE_A_NUMBER = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/
/** A comma ends a cell, a colon a name, and brackets begin a list. */
// eslint-disable-next-line no-control-regex
const NEEDS_QUOTES = /[:"\\[\]{},\u0000-\u001f]|^[-#]|^[ \t]|[ \t]$/

const SHORT: Readonly<Record<string, string>> = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' }

export const inQuotes = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  `"${text.replace(/[\\"\u0000-\u001f]/g, (sign) => SHORT[sign] ?? `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`

export const writeText = (text: string): string =>
  text === '' || text === 'true' || text === 'false' || text === 'null' || LIKE_A_NUMBER.test(text) || NEEDS_QUOTES.test(text) ? inQuotes(text) : text

export const writeName = (name: string): string => (PLAIN_NAME.test(name) ? name : inQuotes(name))

const LONG: Readonly<Record<string, string>> = { '\\': '\\', '"': '"', n: '\n', r: '\r', t: '\t' }

/** What stands in these quotes, or why it cannot be read. `token` begins with a quote. */
export function readQuoted(token: string): { ok: true; text: string } | { ok: false; why: string } {
  const end = endOfQuoted(token, 0)
  if (end === null) return { ok: false, why: 'a text begins with " and does not end' }
  if (end !== token.length) return { ok: false, why: 'something stands behind the " that ends a text' }
  let why: string | null = null
  const text = token.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (written, sign: string) => {
    const code = sign.length === 5 ? Number.parseInt(sign.slice(1), 16) : null
    if (code !== null && (code < 0xd800 || code > 0xdfff)) return String.fromCharCode(code)
    const long = LONG[sign]
    if (long === undefined) why ??= `${written} stands for no sign`
    return long ?? ''
  })
  return why === null ? { ok: true, text } : { ok: false, why }
}

/** The place behind the quote that ends the text which begins at `from`. Null: it does not end. */
export function endOfQuoted(line: string, from: number): number | null {
  for (let at = from + 1; at < line.length; at++) {
    if (line[at] === '\\') at++
    else if (line[at] === '"') return at + 1
  }
  return null
}

/** The first place of one of these signs that stands in no quotes, from `from` on, or -1. */
export function findPlain(line: string, signs: string, from = 0): number {
  for (let at = from; at < line.length; at++) {
    if (line[at] === '"') {
      const end = endOfQuoted(line, at)
      if (end === null) return -1
      at = end - 1
    } else if (signs.includes(line[at]!)) return at
  }
  return -1
}

/** Only spaces: another blank belongs to the text. */
export const trim = (text: string): string => text.replace(/^ +/, '').replace(/ +$/, '')
