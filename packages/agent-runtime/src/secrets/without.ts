/**
 * Takes secrets out of a text that comes from outside, such as the error of a vendor that repeats the key.
 *
 * A system writes down what it got in its own way: in an address, in JSON, in JSON that lies in JSON, in a page, or the whole header in
 * base64. So a secret is found by its signs, each in any of these ways, and inside of a longer text that was encoded as a whole.
 */
const INSTEAD = '[secret]'
/** Every other text would have such a short one in it. */
const SHORTEST = 4
/** A piece of base64 that is shorter can be anything. */
const SHORTEST_PIECE = 8
/** The key of a certificate has about 3,000 signs. For one that is longer than this no search by signs can be made: it is found as it is, in an address and in JSON. */
const LONGEST_BY_SIGNS = 10_000

const NAMED: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }
const SHORT: Record<string, string> = { '\n': 'n', '\r': 'r', '\t': 't' }

// `RegExp.escape` is not in every Node.js that the command line runs with
const plain = (text: string): string => text.replaceAll(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
const anyCase = (hex: string): string => hex.replaceAll(/[a-f]/g, (digit) => `[${digit}${digit.toUpperCase()}]`)
const hexOf = (number: number, digits: number): string => anyCase(number.toString(16).padStart(digits, '0'))

/** Each count has an end, so that no text makes the search long. */
function patternOf(sign: string): string {
  if (/[A-Za-z0-9]/.test(sign)) return sign
  const code = sign.codePointAt(0)!
  const units = Array.from({ length: sign.length }, (_, at) => sign.charCodeAt(at))
  const ways = [
    `\\\\{0,8}${plain(sign)}`,
    [...Buffer.from(sign, 'utf8')].map((byte) => `%(?:25){0,3}${hexOf(byte, 2)}`).join(''),
    units.map((unit) => `\\\\{1,8}u${hexOf(unit, 4)}`).join(''),
    `&(?:amp;){0,3}(?:#0{0,4}${code}|#[xX]0{0,4}${hexOf(code, 1)}${sign in NAMED ? `|${NAMED[sign]}` : ''});`,
  ]
  if (sign in SHORT) ways.push(`\\\\{1,8}${SHORT[sign]}`)
  // the way of a form, in an address
  if (sign === ' ') ways.push('\\+')
  return `(?:${ways.join('|')})`
}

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

/** One for many texts: it prepares its search once. */
export function secretCleaner(secrets: readonly string[]): (text: string) => string {
  const found = [...new Set(secrets)].filter((secret) => secret.length >= SHORTEST)
  if (found.length === 0) return (text) => text
  // a secret can stand in another one
  found.sort((a, b) => b.length - a.length)
  const patterns = found.filter((secret) => secret.length <= LONGEST_BY_SIGNS).map((secret) => new RegExp([...secret].map(patternOf).join(''), 'g'))
  const asTheyAre = found.filter((secret) => secret.length > LONGEST_BY_SIGNS).flatMap((secret) => [secret, encodeURIComponent(secret.toWellFormed()), JSON.stringify(secret).slice(1, -1)])
  const forms = [...new Set([...asTheyAre, ...found.flatMap(encodedOf)])].sort((a, b) => b.length - a.length)
  return (text) => {
    let clean = text
    for (const pattern of patterns) clean = clean.replace(pattern, INSTEAD)
    for (const form of forms) clean = clean.replaceAll(form, INSTEAD)
    return clean
  }
}

export const withoutSecrets = (text: string, secrets: readonly string[]): string => secretCleaner(secrets)(text)
