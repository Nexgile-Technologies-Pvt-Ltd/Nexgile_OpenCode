/**
 * Whether two texts say the same and are only written in two ways (ONE-5, #2445): capitals, blanks, full stops and hyphens, umlauts written out, "Str." for "Straße", the two letters of a country
 * for its name, a phone with and without the number of its country. A person who cleans up looks at those later than at a real difference.
 *
 * It is no search for what is alike: a letter too much is a difference here ("Meier" and "Meyer"), because nobody but a person knows which of the two is right. Pure.
 */
import { even, wordOf } from '../match/clean/letters.ts'
import { cleanCountry, shortKind } from '../match/clean/places.ts'
import { cleanPhone } from '../match/clean/reach.ts'

/** A longer text is compared without its blanks and capitals alone. */
const MOST_LETTERS = 1_000
/**
 * A word, with a sign behind a short one that says something else than the word alone: the rating "A-" is not "A", and "C#" is not "C". Or a number. Or one sign that nobody can leave out: "10 %".
 * What stands between them and is in none of these only divides.
 */
const PIECES = /[\p{L}\p{M}]{1,3}[+#*-]{1,2}(?![\p{L}\p{N}])|[\p{L}\p{M}]+|\p{N}+|[^\p{L}\p{M}\p{N}\s.,;:!?'’‘`´"“”„‚‛«»()[\]{}\-‐‑‒–—_/\\|·•™®©]/gu
/** What has one meaning in the name of every company, whoever typed it. */
const SHORT: Readonly<Record<string, string>> = { und: '', and: '', et: '', oraz: '', '&': '', '+': '', limited: 'ltd', incorporated: 'inc', corporation: 'corp', company: 'co', aktiengesellschaft: 'ag', kommanditgesellschaft: 'kg' }
const LONG_FORMS: ReadonlyArray<readonly [RegExp, string]> = [[/gesellschaft\s+mit\s+beschr(?:ä|ae)nkter\s+haftung/gu, 'gmbh'], [/sp(?:ó|o)(?:ł|l)ka\s+z\s+ograniczon(?:ą|a)\s+odpowiedzialno(?:ś|s)ci(?:ą|a)/gu, 'sp zoo']]
const DIGITS = /^\d+$/

/** In the two ways in which umlauts are written out or left away. */
function spelled(text: string): { written: string; bare: string } {
  const said = LONG_FORMS.reduce((all, [form, short]) => all.replace(form, short), text)
  let [written, bare, before] = ['', '', '']
  for (const [piece] of said.matchAll(PIECES)) {
    // "1 11" is not "11 1"
    const between = DIGITS.test(before) && DIGITS.test(piece) ? '·' : ''
    const { written: one, bare: other } = Object.hasOwn(SHORT, piece) ? { written: SHORT[piece]!, bare: SHORT[piece]! } : wordOf(piece)
    written += between + shortKind(one)
    bare += between + shortKind(other)
    before = piece
  }
  // "-5" is not "5"
  const sign = /^\s*[-−]\s*\p{N}/u.test(text) ? '-' : ''
  return { written: sign + written, bare: sign + bare }
}

const PHONE = /^[\s\d+()/.-]*\d[\s\d()/.-]*(?:(?:ext\.?|x|dw\.?)\s*\d{1,5}\s*)?$/u
const FEWEST_DIGITS = 6
const phoneOf = (text: string): string | null => (PHONE.test(text) && text.replace(/\D/g, '').length >= FEWEST_DIGITS ? cleanPhone(text) : null)
const pageOf = (text: string): string => text.trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '')

/** The two are not the same sign by sign. */
export function isOnlySpelling(one: string, other: string): boolean {
  const [a, b] = [even(one).trim(), even(other).trim()]
  if (a === b) return true
  if (a.length > MOST_LETTERS || b.length > MOST_LETTERS) return a.replace(/\s+/gu, ' ') === b.replace(/\s+/gu, ' ')
  // every sign of an address counts
  if (a.includes('@') || b.includes('@')) return false
  if (a.includes('://') || b.includes('://') || (a.startsWith('www.') !== b.startsWith('www.'))) return pageOf(a) === pageOf(b)
  // a sheet takes the zeros in front away
  if (DIGITS.test(a) && DIGITS.test(b)) return a.replace(/^0+(?=\d)/, '') === b.replace(/^0+(?=\d)/, '')
  const [left, right] = [spelled(a), spelled(b)]
  // signs alone say nothing by which two texts could be the same
  if (left.written !== '' && (left.written === right.written || left.bare === right.bare)) return true
  const phone = phoneOf(a)
  if (phone !== null) return phone === phoneOf(b)
  const country = cleanCountry(a)
  return country !== null && country === cleanCountry(b)
}

const NOBODY_KNOWS: ReadonlySet<string> = new Set(['', 'unknown', 'unbekannt', 'inconnu', 'inconnue', 'nieznany', 'nieznana', 'nieznane', 'n a', 'k a', 'keine angabe', 'null', 'nan', 'undefined', 'tbd'])
/** What people type into a field that has to be filled: "-", "n/a", "unknown". It is no value that could differ from another one. */
export const isNoValue = (text: string): boolean => text.length <= 20 && NOBODY_KNOWS.has(even(text).replace(/[^\p{L}\p{N}+#%*<>=€$£]+/gu, ' ').trim())
