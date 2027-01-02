/**
 * In which country somebody is whose number stands in a text: the record of a customer says `"country": "AT"`, and a letter ends with "1010 Wien, Austria"
 * (docs/agents/telephone-numbers.md#the-country-that-stands-beside-it). Only what stands right there counts, because a case speaks of more than one person.
 */
import { phoneOf } from '../other-writings/index.ts'
import { callingCodeOf, COUNTRIES_WITH_PHONES } from './numbers.ts'

const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl', 'pt']
/** Short names that people write, and that no list has. */
const ALSO: Readonly<Record<string, string>> = {
  usa: 'US', 'u.s.a.': 'US', 'u.s.': 'US', 'united states of america': 'US', uk: 'GB', 'u.k.': 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', großbritannien: 'GB', holland: 'NL', 'the netherlands': 'NL', 'czech republic': 'CZ', uae: 'AE',
  deu: 'DE', aut: 'AT', che: 'CH', gbr: 'GB', fra: 'FR', ita: 'IT', esp: 'ES', nld: 'NL', bel: 'BE', pol: 'PL', can: 'CA', cze: 'CZ', dnk: 'DK', swe: 'SE', prt: 'PT', lux: 'LU', irl: 'IE',
}

let names: ReadonlyMap<string, string> | null = null
/** Each name of a country in small letters, with the digits behind the `+`. */
function codesByName(): ReadonlyMap<string, string> {
  if (names) return names
  const all = new Map<string, string>()
  for (const language of LANGUAGES) {
    const said = new Intl.DisplayNames([language], { type: 'region' })
    for (const country of COUNTRIES_WITH_PHONES) {
      const name = said.of(country)
      if (name !== undefined && name !== country) all.set(name.toLowerCase(), callingCodeOf(country)!)
    }
  }
  for (const [name, country] of Object.entries(ALSO)) all.set(name, callingCodeOf(country)!)
  return (names = all)
}

/** What a value says that stands in a field for a country: its two letters, or its name. */
function codeOfValue(value: string): string | null {
  const text = value.trim()
  if (/^[A-Za-z]{2}$/.test(text) && COUNTRIES_WITH_PHONES.has(text.toUpperCase())) return callingCodeOf(text.toUpperCase())
  const dialled = /^(?:\+|00)?(\d{1,3})$/.exec(text)?.[1]
  return dialled !== undefined ? dialled : (codesByName().get(text.toLowerCase()) ?? null)
}

const FIELD = /(?<![\p{L}\p{N}])["']?(?:[\p{L}\d]+[_ -])*(?:country|countrycode|land|länderkennzeichen|pays|pa[ií]s|paese|nation|kraj)(?:[_ -]?(?:code|name|iso|iso2|calling_code|prefix))?["']?\s*[:=]\s*["']?(\+?[\p{L}\d][\p{L}\d .'’-]{0,40})/giu
/** "1010 Wien, Austria", and a line with the country alone. */
const AT_THE_END = /(?:^|[,;·|]|\s[-–]\s)\s*([\p{L}][\p{L} .'’-]{2,40}?)\s*[.,]?$/u

/**
 * The countries that stand beside a number, as the digits behind the `+`. `from`: where the number begins. In a list of records only the record counts in which
 * the number stands, and in a letter a line that ends with a country, and the other numbers of the letter that say one.
 */
export function codesAround(text: string, from: number): string[] {
  const scopes = scopesOf(text, from)
  for (const scope of scopes) {
    const codes = codesIn(FIELD, scope, (found) => codeOfValue(found[1]!))
    if (codes.length > 0) return codes
  }
  if (scopes.length > 0) return []
  const named = [...codesIn(FIELD, text, (found) => codeOfValue(found[1]!)), ...text.split(/\n/).flatMap((line) => codesByName().get(AT_THE_END.exec(line.trim())?.[1]?.toLowerCase() ?? '') ?? [])]
  return [...new Set(named.length > 0 ? named : codesIn(/(?<![\d+])(?:\+|\b00)([1-9][\d ().\/-]{6,18}\d)/gu, text, (found) => phoneOf(`+${found[1]!}`).country))]
}

const codesIn = (pattern: RegExp, text: string, codeOf: (found: RegExpMatchArray) => string | null): string[] => [...new Set([...text.matchAll(pattern)].map(codeOf).filter((code) => code !== null))]

/** The records around a place in a text of JSON, the innermost first. Empty: it is no JSON. */
function scopesOf(text: string, from: number): string[] {
  const scopes: string[] = []
  let depth = 0
  for (let start = from; start >= 0 && scopes.length < 6; start--) {
    if (text[start] === '}') depth++
    if (text[start] !== '{') continue
    if (depth > 0) {
      depth--
      continue
    }
    if (!/^\{\s*["'\p{L}]/u.test(text.slice(start, start + 20))) return scopes
    let open = 0
    let end = start
    for (; end < text.length; end++) {
      if (text[end] === '{') open++
      if (text[end] === '}' && --open === 0) break
    }
    scopes.push(text.slice(start, end + 1))
  }
  return scopes
}

/** Whether a text names a country with this calling code, as a word or in a field. */
export function codeNamed(text: string, code: string): boolean {
  if (codesIn(FIELD, text, (found) => codeOfValue(found[1]!)).includes(code)) return true
  const small = text.toLowerCase()
  return [...codesByName()].some(([name, one]) => one === code && name.length > 3 && hasWord(small, name))
}
function hasWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) if (!/[\p{L}\p{N}]$/u.test(text.slice(Math.max(0, at - 2), at)) && !/^[\p{L}\p{N}]/u.test(text.slice(at + word.length, at + word.length + 2))) return true
  return false
}

/** A tool tells its answer as JSON, `%2B` stands in a link, and what a telephone copies has signs around it that nobody sees. Digits of other scripts are digits. */
export const opened = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/\\u([0-9a-fA-F]{4})/gu, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/\\[nr]/gu, '\n')
    .replace(/\\t/gu, ' ')
    .replace(/%2b/giu, '+')
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, '')
    .replace(/[^\P{Nd}0-9]/gu, (digit) => String(valueOf(digit)))

/** Digits stand in rows of ten, and each row begins at a number that no other digit stands before. */
function valueOf(digit: string): number {
  const at = digit.codePointAt(0)!
  let first = at
  while (at - first < 9 && /\p{Nd}/u.test(String.fromCodePoint(first - 1))) first--
  return at - first
}
