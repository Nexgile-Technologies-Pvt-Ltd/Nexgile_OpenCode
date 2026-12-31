/**
 * Made-up values of the same kind (QUA-3): as long as the real ones and of their form, so that they fit the same field, from the ranges that are
 * kept free for examples, or from ones that nobody gives out.
 */
import { cardValid } from '../content-checks/check-digits.ts'
import { casedAs } from './names.ts'
import { phoneOf } from './spelling.ts'

/** Digits put into the places of the digits of a value, everything else as it was. Null: there is another number of places. */
function inForm(real: string, digits: string): string | null {
  if ((real.match(/\d/g)?.length ?? 0) !== digits.length) return null
  let at = 0
  return real.replace(/\d/g, () => digits[at++]!)
}

/**
 * `K-0001` for `K-4711`. The digits count, the last one first. Of so many places at the beginning (`keeps`) the letters stay: they say what it is, as in `INV-2071`, and
 * nobody's name. The other letters count too.
 */
export function numberLike(real: string, count: number, keeps: number): string {
  const places = [...real]
  let left = count
  const isWhole = /^\d+$/.test(real)
  for (let at = places.length - 1; at >= 0; at--) {
    const place = places[at]!
    if (/\d/.test(place)) {
      places[at] = String(left % 10)
      left = Math.floor(left / 10)
    } else if (/\p{L}/u.test(place) && at >= keeps) {
      const letter = String.fromCharCode(65 + ((23 + left) % 26))
      left = Math.floor(left / 26)
      places[at] = place === place.toLowerCase() && place !== place.toUpperCase() ? letter.toLowerCase() : letter
    }
  }
  // a number that begins with a zero is a shorter one for many systems
  if (isWhole && left === 0 && places[0] === '0' && real[0] !== '0' && places.length > 1) places[0] = '1'
  // `inv-1` has no room for twelve of them
  if (left > 0) places.splice(Math.max(0, places.findIndex((place) => /\d/.test(place))), 0, String(left))
  return places.join('')
}

const HEX = /^[0-9a-f-]{16,}$/i
export const uuidLike = (real: string, count: number): string | null => {
  if (!HEX.test(real) || !/\d/.test(real) || !/[a-f]/i.test(real)) return null
  let left = count
  const places = [...real]
  for (let at = places.length - 1; at >= 0; at--) {
    if (places[at] === '-') continue
    places[at] = (left % 16).toString(16)
    left = Math.floor(left / 16)
  }
  return places.join('')
}

/** With the last digit that makes it a possible number of a card. The first digit says of which company the card is. */
export function cardLike(real: string, count: number): string {
  const digits = real.replace(/\D/g, '')
  const begin = `${digits[0]}${String(count).padStart(digits.length - 2, '0')}`
  for (let last = 0; last < 10; last++) if (cardValid(`${begin}${last}`)) return inForm(real, `${begin}${last}`)!
  // not every length is one of a card of this company
  return inForm(real, `${begin}0`)!
}

/** The same country, a bank that is none, and check digits that are right (ISO 13616). */
export function ibanLike(real: string, count: number): string {
  const compact = real.replace(/[\s-]/g, '').toUpperCase()
  const country = compact.slice(0, 2)
  const account = numberLike(compact.slice(4), count, 0)
  const digits = [...`${account}${country}00`].map((letter) => (/\d/.test(letter) ? letter : String(letter.charCodeAt(0) - 55))).join('')
  const made = `${country}${String(98n - (BigInt(digits) % 97n)).padStart(2, '0')}${account}`
  let at = 0
  const inPlace = real.replace(/[A-Za-z0-9]/g, () => made[at++] ?? '')
  return at === made.length ? inPlace : made
}

/**
 * Numbers that are kept free for films and examples: 555-01xx in North America, a block in Berlin and one of mobile phones in Germany, and one in
 * Britain. Elsewhere no number begins with so many zeros. Without its country, and without the zero in front.
 */
export function madePhone(country: string | null, real: string, count: number): string {
  const { national } = phoneOf(real)
  const hasZero = /^\s*\(?0/.test(real)
  if (country === '1' || (country === null && !hasZero && national.length === 10)) return `${201 + (Math.floor(count / 100) % 700)}555${String(100 + (count % 100)).padStart(4, '0')}`
  if ((country === '49' || (country === null && hasZero)) && national.length === 11 && count < 100) return `176040690${String(count).padStart(2, '0')}`
  if (country === '49' || (country === null && hasZero)) return `3023125${String(count % 1_000).padStart(3, '0')}`
  if (country === '44') return `2079460${String(count % 1_000).padStart(3, '0')}`
  return String(count).padStart(Math.max(national.length, 5), '0')
}
/** The made-up number in the spelling of the real one: with its country, its zero, its blanks and brackets. */
export function phoneAs(real: string, national: string): string {
  const { country } = phoneOf(real)
  const hasZero = country === null && /^\s*\(?0/.test(real)
  const isPlus = real.trim().startsWith('+')
  const same = /\(0\)/.test(real) ? null : inForm(real, `${country === null ? '' : isPlus ? country : `00${country}`}${hasZero ? '0' : ''}${national}`)
  if (same !== null) return same
  const begin = country === null ? (hasZero ? '0' : '') : `${isPlus ? '+' : '00'}${country} `
  return /^\s*[+\d]+\s*$/.test(real) ? `${begin.trim()}${national}` : `${begin}${national.slice(0, 3)} ${national.slice(3)}`
}

/** Never given out since a wallet with it was sold in every shop; the others are kept free for advertisements. */
export const ssnLike = (real: string, count: number): string => inForm(real, count === 1 ? '078051120' : `98765${String(4_320 + ((count - 2) % 1_000)).padStart(4, '0')}`) ?? '078-05-1120'

export const ipLike = (real: string, count: number): string => (real.includes(':') || count > 254 ? `2001:db8::${count.toString(16)}` : `192.0.2.${count}`)
/** A block that is kept free for documents (RFC 7042). */
export const macLike = (real: string, count: number): string => {
  const made = `00005e0053${(count % 256).toString(16).padStart(2, '0')}`
  let at = 0
  const inPlace = real.replace(/[0-9a-f]/gi, () => made[at++] ?? '')
  return at === 12 ? inPlace : made
}
/** Somewhere in the sea, where the first meridian crosses the equator. */
export const placeLike = (real: string, count: number): string => {
  let nth = 0
  return real.replace(/-?\d+(?:([.,])\d+)?/g, (_, point: string = '.') => `0${point}${String(count * 10 + nth++).padStart(4, '0')}`)
}

// ── addresses ───────────────────────────────────────────────────────────────

const STREET_END = /(straße|strasse|str|weg|platz|allee|gasse|ring|damm|ufer|hof|steig|pfad|laan|straat|gracht)(\.?)$/i
const STREET_WORD = /^(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|court|ct|way|square|sq|place|pl|terrace|close|crescent|highway|hwy|rue|calle|via|plaza|piazza|apt|suite|unit|floor|room|no|nr|am|an|im|in|der|dem|den|zum|zur|auf|bei|the|of|de|la|du|des|p|o|po|box|postfach|haus|wohnung|stock|og|eg)$/i
const [STREETS, TOWNS] = [['Beispiel', 'Muster', 'Probe', 'Example', 'Sample'], ['Musterstadt', 'Beispielhausen', 'Sampletown', 'Exampleton', 'Probeheim']]
const nth = (list: readonly string[], n: number): string => `${list[n % list.length]}${n < list.length ? '' : ` ${n + 1}`}`

/** The names of all countries in the languages of the Runtime: they stay. */
const COUNTRIES = (() => {
  const names = new Set(['USA', 'UK', 'EU', 'Holland', 'England', 'Scotland', 'Wales'].map((name) => name.toLowerCase()))
  for (const language of ['en', 'de']) {
    const say = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' })
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
      const name = say.of(String.fromCharCode(a, b))
      if (name) names.add(name.toLowerCase())
    }
  }
  return names
})()
export const isCountry = (text: string): boolean => COUNTRIES.has(text.trim().toLowerCase())

export interface AddressPart {
  text: string
  is: 'street' | 'town' | 'number' | 'postcode' | 'other'
}

/** The parts of an address, line by line, as somebody writes it: a street with a number, a town with a postcode. */
export function partsOfAddress(address: string): AddressPart[] {
  const parts: AddressPart[] = []
  const lines = address.split(/((?:(?<!\s)\s+)?[,;|]\s*|(?<!\s)\s*\n\s*)/)
  const own = lines.filter((line, index) => index % 2 === 0 && line.trim() !== '' && !isCountry(line)).length
  let seen = 0
  for (const [index, line] of lines.entries()) {
    if (index % 2 === 1 || line.trim() === '' || isCountry(line)) {
      if (line !== '') parts.push({ text: line, is: 'other' })
      continue
    }
    seen++
    const words = line.split(/(\s+)/)
    const looksLikeStreet = words.some((word) => STREET_END.test(word) && word.length > 4) || words.some((word) => /^(?:street|st|road|rd|avenue|ave|lane|ln|drive|boulevard|blvd|way|square|rue|calle|via)\.?$/i.test(word))
    const hasPostcode = /(?<!\p{L})(?:\d{4,6}|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})(?!\p{L})/u.test(line)
    const isTown = !looksLikeStreet && (hasPostcode || (seen > 1 && seen >= own - 1))
    for (const word of words) {
      if (/^\s*$/.test(word)) parts.push({ text: word, is: 'other' })
      else if (/\d/.test(word)) parts.push({ text: word, is: isTown || /^\d{5,}$/.test(word) || /^\d[A-Z]{2}$/.test(word) ? 'postcode' : 'number' })
      else if (STREET_WORD.test(word.replace(/\W/g, '')) || !/\p{L}{2}/u.test(word) || (isTown && /^[A-Z]{2}$/.test(word))) parts.push({ text: word, is: 'other' })
      else if (STREET_END.exec(word)?.index === 0) parts.push({ text: word, is: 'other' })
      else parts.push({ text: word, is: isTown ? 'town' : 'street' })
    }
  }
  return joined(parts)
}

/** `Bad Homburg` is one town, `Unter den Linden` one street and `BS3 4QT` one postcode. */
const JOINED: ReadonlySet<AddressPart['is']> = new Set<AddressPart['is']>(['town', 'street', 'postcode'])
function joined(parts: readonly AddressPart[]): AddressPart[] {
  const out: AddressPart[] = []
  for (const [at, part] of parts.entries()) {
    const last = out.at(-1)
    const next = parts[at + 1]
    const isSame = last && JOINED.has(last.is) && (part.is === last.is || (/^[^\S\n]+$/.test(part.text) && next?.is === last.is))
    if (isSame) last.text += part.text
    else out.push({ ...part })
  }
  return out
}

export const madeStreet = (word: string, n: number): string => {
  const end = STREET_END.exec(word)
  const made = casedAs(word, nth(STREETS, n))
  return end && end.index > 0 ? `${made.replace(' ', '')}${word[end.index - 1] === '-' ? '-' : ''}${end[0]}` : made
}
export const madeTown = (word: string, n: number): string => casedAs(word, nth(TOWNS, n))
const NAMED: Readonly<Record<'country' | 'region' | 'organisation' | 'job', readonly string[]>> = {
  country: ['Musterland', 'Beispielland', 'Sampleland', 'Exampleland', 'Probeland'],
  region: ['Mustergau', 'Beispielgau', 'Sampleshire', 'Exampleshire', 'Probegau'],
  organisation: ['Muster GmbH', 'Beispiel AG', 'Sample Ltd', 'Example Inc', 'Probe KG'],
  job: ['Musterberuf', 'Beispielberuf', 'sample worker', 'example worker', 'Probeberuf'],
}
/** Of a kind that has no form: a word that says itself that it is made up. */
export const madeWord = (kind: keyof typeof NAMED, n: number): string => nth(NAMED[kind], n - 1)
/** `112b` → `3b`. */
export const madeHouse = (real: string, n: number): string => real.replace(/\d+/, (digits) => String(digits === String(n) ? n + 500 : n)).replace(/(?<=\d\D+)\d+/g, '1')
