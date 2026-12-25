/** Names and sentences of a description: cleaned, cut, and taken apart into words. No model reads them here: they are data. */
import { characterCount, fieldNameProblem, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'

/** What cannot stand in an entry: characters that nobody sees, marks that turn the direction of a text, and halves of characters. */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]|[\u{E0000}-\u{E007F}]/gu

/** A text without invisible characters and with at most `max` characters, or `undefined` when nothing is left. */
export function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  // A text of a hostile file can have millions of characters, and only its beginning is needed.
  const text = value.slice(0, max * 4 + 1_000).toWellFormed().replace(INVISIBLE, '').replace(/\r\n?/g, '\n').trim()
  if (text === '') return undefined
  return characterCount(text) <= max ? text : `${[...text].slice(0, max - 1).join('').trimEnd()}…`
}

/** The same in one line. */
export function cleanLine(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? cleanText(value.slice(0, max * 4 + 1_000).replace(/[\s\u0085\u2028\u2029]+/gu, ' '), max) : undefined
}

/** The words of a name in small letters: `refundInvoice`, `refund_invoice` and `RefundInvoice` are `refund` and `invoice`. */
export function wordsOf(name: string): string[] {
  return name
    .slice(0, 300)
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
}

/** Names of things in services that follow no rule. */
const ONE_OF: Readonly<Record<string, string>> = { aliases: 'alias', caches: 'cache', children: 'child', cookies: 'cookie', movies: 'movie', people: 'person', statuses: 'status' }

/** One of several, for English names: `invoices` is `invoice`, `addresses` is `address`, `status` stays. */
export function singular(word: string): string {
  const known = ONE_OF[word.toLowerCase()]
  if (known !== undefined && Object.hasOwn(ONE_OF, word.toLowerCase())) return known
  if (/(ss|us|is|news|series)$/i.test(word) || word.length < 4) return word
  if (/ies$/i.test(word)) return `${word.slice(0, -3)}y`
  if (/(ch|sh|x|ss|zz)es$/i.test(word)) return word.slice(0, -2)
  return /s$/i.test(word) ? word.slice(0, -1) : word
}

/** "purchaseOrders" becomes "Purchase orders". */
export function titleOf(name: string): string {
  const words = wordsOf(name).join(' ')
  return words === '' ? name : words[0]!.toUpperCase() + words.slice(1)
}

/** A name that an input can have: `page[size]` becomes `page_size`. It is another one than those in `taken`. */
export function inputName(name: string, taken: ReadonlySet<string>): string {
  const plain = (/^[0-9]/.test(name) ? `_${name}` : name).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+(?=[A-Za-z])|_+$/g, '').slice(0, PACKAGE_LIMITS.fieldName - 4)
  const wanted = plain === '' || fieldNameProblem(plain) !== null ? `field_${plain}`.replace(/_+$/, '') : plain
  if (!taken.has(wanted)) return wanted
  for (let number = 2; ; number++) if (!taken.has(`${wanted}_${number}`)) return `${wanted}_${number}`
}

/** `is` for one, and `are` for several. */
export const agree = (names: readonly unknown[], one: string, several: string): string => (names.length > 1 ? several : one)

/** Several names for a sentence: `a, b and c`, and "and 12 more" when there are many. */
export function sayNames(names: readonly string[], most = 8): string {
  const shown = names.slice(0, most).map((name) => `\`${name}\``)
  if (names.length > most) return `${shown.join(', ')} and ${names.length - most} more`
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}
