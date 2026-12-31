/**
 * Takes secrets out of a text that comes from outside, such as the error of a vendor that repeats the key.
 *
 * A system writes down what it got in its own way: in an address, in JSON, in JSON that lies in JSON, in a page, or the whole header in
 * base64. So a secret is found by its signs, each in any of these ways, and inside of a longer text that was encoded as a whole.
 */
import { atOnce } from '../clock/index.ts'
import type { Json } from '../contracts/index.ts'

const INSTEAD = '[secret]'
/** Every other text would have such a short one in it. */
const SHORTEST = 4
/** A piece of base64 that is shorter can be anything. */
const SHORTEST_PIECE = 8
/** The key of a certificate has about 3,000 signs. For one that is longer than this no search by signs can be made: it is found as it is, in an address and in JSON. */
const LONGEST_BY_SIGNS = 10_000

const NAMED: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }
const SHORT: Record<string, string> = { '\n': 'n', '\r': 'r', '\t': 't' }
/** The backslashes of JSON, of JSON in JSON, and so on. */
const ESCAPED = '\\\\{1,8}'

// `RegExp.escape` is not in every Node.js that the command line runs with
const plain = (text: string): string => text.replaceAll(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
const anyCase = (hex: string): string => hex.replaceAll(/[a-f]/g, (digit) => `[${digit}${digit.toUpperCase()}]`)
const hexOf = (number: number, digits: number): string => anyCase(number.toString(16).padStart(digits, '0'))

const inAddress = (sign: string): string => [...Buffer.from(sign, 'utf8')].map((byte) => `%(?:25){0,3}${hexOf(byte, 2)}`).join('')
function onPage(sign: string): string {
  const code = sign.codePointAt(0)!
  return `&(?:amp;){0,3}(?:#0{0,4}${code}|#[xX]0{0,4}${hexOf(code, 1)}${sign in NAMED ? `|${NAMED[sign]}` : ''});`
}
const inUnits = (sign: string, first = ESCAPED): string => Array.from({ length: sign.length }, (_, at) => `${at === 0 ? first : ESCAPED}u${hexOf(sign.charCodeAt(at), 4)}`).join('')

/**
 * A sign with the backslashes that stand before it in the secret, or the backslashes at the end of the secret. They are one run with those
 * that JSON puts there: with a count for each, a text of backslashes could be shared out among them in endless ways.
 *
 * Each count has an end, so that no text makes the search long.
 */
function patternOf(sign: string, backslashes = 0): string {
  if (backslashes === 0 && /^[A-Za-z0-9]?$/.test(sign)) return sign
  const run = (atLeast: number) => `\\\\{${atLeast},${9 * backslashes + 8}}`
  const ways = [`${run(backslashes)}${plain(sign)}`]
  if (sign !== '') {
    const before = backslashes > 0 ? run(backslashes) : ''
    ways.push(`${before}${inAddress(sign)}`, `${before}${onPage(sign)}`, inUnits(sign, run(backslashes + 1)))
  }
  if (sign in SHORT) ways.push(`${run(backslashes + 1)}${SHORT[sign]}`)
  // the way of a form, in an address
  if (sign === ' ') ways.push('\\+')
  if (backslashes > 0) ways.push(`(?:${[inAddress('\\'), onPage('\\'), inUnits('\\')].map((way) => `(?:${way}){${backslashes}}`).join('|')})${patternOf(sign)}`)
  return `(?:${ways.join('|')})`
}
const searchOf = (secret: string): RegExp => new RegExp([...secret.matchAll(/(\\*)([^\\]?)/gu)].map(([, backslashes, sign]) => patternOf(sign!, backslashes!.length)).join(''), 'g')

function encodedOf(secret: string): string[] {
  const bytes = Buffer.from(secret, 'utf8')
  const forms = [bytes.toString('hex'), bytes.toString('hex').toUpperCase()]
  for (const alphabet of ['base64', 'base64url'] as const) {
    forms.push(bytes.toString(alphabet))
    // behind other bytes, such as "Bearer ", it begins at another place of a group of three. What its neighbors change stays, and says nothing
    for (const before of [0, 1, 2]) {
      const piece = Buffer.concat([Buffer.alloc(before), bytes]).toString(alphabet).slice(Math.ceil((before * 8) / 6), Math.floor(((before + bytes.length) * 8) / 6))
      if (piece.length >= SHORTEST_PIECE) forms.push(piece)
    }
  }
  return forms
}

/** The signs of base64 that are no letters and no digits, and the end of a line, which is nothing. */
const OF_BASE64 = new Map<number, string>([...[...'+/=-_'].map((sign) => [sign.charCodeAt(0), sign] as const), [10, ''], [13, '']])
/** One of them as JSON, an address or a page writes it, and the end of a line as it is. */
const WRITTEN = /\\{0,8}[\r\n]|\\{1,8}(?:[rn]|([+/=_-])|u00([0-9A-Fa-f]{2}))|%(?:25){0,3}([0-9A-Fa-f]{2})|&(?:amp;){0,3}#(?:0{0,4}(\d{2})|[xX]0{0,4}([0-9A-Fa-f]{1,2}));/g

/** A text without the ends of its lines and with the signs of base64 as they are, and from where in the text each part of it is. */
function bareOf(text: string): { bare: string; placeOf: (at: number) => { from: number; to: number } } {
  const parts = [{ at: 0, from: 0, wide: 1 }]
  let bare = ''
  let end = 0
  for (const match of text.matchAll(WRITTEN)) {
    const [written, sign, unit, byte, decimal, digits] = match
    const hex = unit ?? byte ?? digits
    const stands = sign ?? OF_BASE64.get(decimal ? Number(decimal) : hex ? Number.parseInt(hex, 16) : 10)
    if (stands === undefined) continue
    bare += text.slice(end, match.index)
    if (stands) parts.push({ at: bare.length, from: match.index, wide: written.length })
    bare += stands
    end = match.index + written.length
    parts.push({ at: bare.length, from: end, wide: 1 })
  }
  const placeOf = (at: number) => {
    let [low, high] = [0, parts.length]
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (parts[middle]!.at <= at) low = middle
      else high = middle
    }
    const from = parts[low]!.from + at - parts[low]!.at
    return { from, to: from + parts[low]!.wide }
  }
  return { bare: bare + text.slice(end), placeOf }
}

/**
 * Takes out what was encoded as a whole, also when it stands in lines (many libraries end one after 60 or 76 signs), in an address or in
 * JSON.
 */
function withoutForms(text: string, forms: readonly string[]): string {
  const { bare, placeOf } = bareOf(text)
  const found: Array<{ from: number; to: number }> = []
  for (const form of forms) for (let at = bare.indexOf(form); at !== -1; at = bare.indexOf(form, at + form.length)) found.push({ from: placeOf(at).from, to: placeOf(at + form.length - 1).to })
  if (found.length === 0) return text
  found.sort((a, b) => a.from - b.from)
  let clean = ''
  let end = 0
  for (const { from, to } of found) {
    if (from >= end) clean += text.slice(end, from) + INSTEAD
    end = Math.max(end, to)
  }
  return clean + text.slice(end)
}

/** One for many texts: it prepares its search once. */
export function secretCleaner(secrets: readonly string[]): (text: string) => string {
  // a system that has a secret of digits as a number gives back what a number can hold of it
  const asNumbers = secrets.filter((secret) => /^\d+$/.test(secret)).map((secret) => String(Number(secret)))
  const found = [...new Set([...secrets, ...asNumbers])].filter((secret) => secret.length >= SHORTEST)
  if (found.length === 0) return (text) => text
  // a secret can stand in another one
  const longestFirst = (texts: readonly string[]) => [...new Set(texts)].sort((a, b) => b.length - a.length)
  found.sort((a, b) => b.length - a.length)
  const patterns = found.filter((secret) => secret.length <= LONGEST_BY_SIGNS).map(searchOf)
  const asTheyAre = longestFirst(found.filter((secret) => secret.length > LONGEST_BY_SIGNS).flatMap((secret) => [secret, encodeURIComponent(secret.toWellFormed()), JSON.stringify(secret).slice(1, -1)]))
  const encoded = longestFirst(found.flatMap(encodedOf))
  return (text) => {
    let clean = text
    for (const pattern of patterns) clean = clean.replace(pattern, INSTEAD)
    for (const form of asTheyAre) clean = clean.replaceAll(form, INSTEAD)
    for (const form of encoded) clean = clean.replaceAll(form, INSTEAD)
    return withoutForms(clean, encoded)
  }
}

/** The same for all of a value. A name can hold a secret as well as a text, and a number can be one. It can rest between two texts (`inTurns`). */
export function* valueCleaned(value: Json, clean: (text: string) => string): Generator<void, Json> {
  yield
  if (typeof value === 'string') return clean(value)
  if (typeof value === 'number') return clean(String(value)) === INSTEAD ? INSTEAD : value
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) {
    const items: Json[] = []
    for (const item of value) items.push(yield* valueCleaned(item, clean))
    return items
  }
  const fields: Array<[string, Json]> = []
  for (const [name, item] of Object.entries(value)) fields.push([clean(name), yield* valueCleaned(item, clean)])
  return Object.fromEntries(fields)
}

export const cleanedValue = (value: Json, clean: (text: string) => string): Json => atOnce(valueCleaned(value, clean))

export const withoutSecrets = (text: string, secrets: readonly string[]): string => secretCleaner(secrets)(text)

/** Stars, dots or an ellipsis between the signs of a name: `sk-ab***1f2e`, `****1f2e`, `sk-…1f2e`. */
const MASKED = /[\w-]{0,64}(?:[*•]{3,}|\.{3}|…)[\w-]{0,64}/g

/**
 * Vendors show a key that they do not know with its first or last signs: "Your api key: ****1f2e is invalid". Those are parts of the key
 * too. Only for the messages of vendors: in the text of a customer, three stars and a word are three stars and a word.
 */
export function withoutMasked(text: string, secrets: readonly string[]): string {
  return text.replace(MASKED, (masked) => {
    const [head = '', tail = ''] = [/^[\w-]*/.exec(masked)![0], /(?<![\w-])[\w-]*$/.exec(masked)![0]]
    return secrets.some((secret) => (tail.length > 1 && secret.endsWith(tail)) || (head.length > 1 && secret.startsWith(head))) ? INSTEAD : masked
  })
}

/** What a system says to one secret, without any of it: neither all of it or one of its parts, such as the password beside a name, nor the signs that are left of a masked one. */
export function withoutSecret(text: string, secret: string): string {
  const all = [secret, ...partsOf(secret)]
  return withoutMasked(withoutSecrets(text, all), all)
}
/** A secret with several parts is an object as JSON. A short one is a name rather than a password, and may well be a word of the message. */
function partsOf(secret: string): string[] {
  if (!secret.trimStart().startsWith('{')) return []
  try {
    return Object.values(JSON.parse(secret) as Record<string, unknown>).filter((part): part is string => typeof part === 'string' && part.length >= SHORTEST_PIECE)
  } catch {
    return []
  }
}
