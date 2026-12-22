/**
 * Made-up personal data for the finder's tests and measurements (DSI-6): numbers with right check digits, names and
 * addresses put together from lists, always the same for the same seed. Nobody has these: the generator draws digits
 * and computes the check digits, and the telephone numbers are of ranges kept for stories (Ofcom's, 555-01xx) or
 * of no network.
 */
import { luhnValid } from '../../packages/shared/src/personal-data/checks.ts'

export type Random = () => number

/** mulberry32: small, and the same on every machine. */
export function random(seed: number): Random {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const pick = <T>(r: Random, list: readonly T[]): T => list[Math.floor(r() * list.length)]!
const digits = (r: Random, n: number) => Array.from({ length: n }, () => Math.floor(r() * 10)).join('')
const group = (value: string, size: number, by = ' ') => value.match(new RegExp(`.{1,${size}}`, 'g'))!.join(by)
const two = (n: number) => String(n).padStart(2, '0')
/** The first of 0 to `max` whose number passes `valid`. */
function complete(max: number, width: number, make: (check: string) => string, valid: (value: string) => boolean): string | null {
  for (let i = 0; i <= max; i++) {
    const value = make(String(i).padStart(width, '0'))
    if (valid(value)) return value
  }
  return null
}

export const FIRST_NAMES = ['Anna', 'Jürgen', 'Maja', 'Oleksandr', 'Zoë', 'Chloé', 'Mehmet', 'Priya', 'Sinéad', 'Tomasz', 'Lena', 'Marc-André', 'Yusuf', 'Ingrid', 'Paolo', 'Beatriz', 'Kwame', 'Noor', 'Émile', 'Hannah']
export const SURNAMES = ['Brandtner', "O'Malley", 'Kowalczyk', 'Dubreuil', 'Özkan', 'Feldkirch', 'Santoro', 'van der Meulen', 'Lindqvist', 'Ramaswamy', 'Hollerbach', 'Fontanelle', 'Whitcombe', 'Petrovic', 'Asante', 'Grünwald', 'Marchetti', 'Delacroix', 'Nyberg', 'Castellano']
const DOMAINS = ['posteo-mail.de', 'northwindmail.com', 'boite-lettre.fr', 'mail.kestrel.co.uk', 'web-post.net', 'briefkasten.io']
const STREETS = ['Lindenstraße', 'Ahornweg', 'Rosengasse', 'Mill Lane', 'High Street', 'Rue des Tanneurs', 'Kirchplatz', 'Station Road']

const plain = (s: string) => s.normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase()

export const fullName = (r: Random) => `${pick(r, FIRST_NAMES)} ${pick(r, SURNAMES)}`
export function email(r: Random): string {
  const [f, s] = [plain(pick(r, FIRST_NAMES)), plain(pick(r, SURNAMES))]
  return `${pick(r, [`${f}.${s}`, `${f[0]}${s}`, `${s}${digits(r, 2)}`, `${f}_${s}`, `${f}.${s}+shop`])}@${pick(r, DOMAINS)}`
}
export const street = (r: Random) => (r() < 0.5 ? `${pick(r, STREETS)} ${1 + Math.floor(r() * 180)}` : `${1 + Math.floor(r() * 180)} ${pick(r, STREETS)}`)

export function phone(r: Random): string {
  return pick(r, [
    () => `+49 30 ${group(digits(r, 8), 4)}`,
    () => `+49 (0)89 ${digits(r, 6)}-${digits(r, 2)}`,
    () => `+44 7700 900${digits(r, 3)}`,
    () => `+33 6 ${group(digits(r, 8), 2)}`,
    () => `+1 (${pick(r, ['202', '312', '415'])}) 555-01${digits(r, 2)}`,
    () => `0049 171 ${digits(r, 7)}`,
    () => `(${pick(r, ['202', '312', '415'])}) 555-01${digits(r, 2)}`,
  ])()
}
export const nationalPhone = (r: Random) => `0${pick(r, ['30', '89', '171', '1632', '20'])} ${1 + Math.floor(r() * 9)}${digits(r, 6)}`

const IBAN_BODY: Readonly<Record<string, (r: Random) => string>> = {
  DE: r => digits(r, 18),
  AT: r => digits(r, 16),
  FR: r => digits(r, 23),
  ES: r => digits(r, 20),
  NL: r => `NEXG${digits(r, 10)}`,
  GB: r => `NEXG${digits(r, 14)}`,
  CH: r => digits(r, 17),
}
const mod97 = (s: string) => Array.from(s).reduce((rest, c) => (c >= 'A' ? (rest * 100 + c.charCodeAt(0) - 55) % 97 : (rest * 10 + Number(c)) % 97), 0)
export function iban(r: Random, spaced = r() < 0.5): string {
  const country = pick(r, Object.keys(IBAN_BODY))
  const body = IBAN_BODY[country]!(r)
  const value = country + two(98 - mod97(`${body}${country}00`)) + body
  return spaced ? group(value, 4) : value
}

export function card(r: Random, separator = pick(r, ['', ' ', '-'])): string {
  const [prefix, length] = pick(r, [['4', 16], ['53', 16], ['2345', 16], ['6011', 16]] as Array<[string, number]>)
  const body = prefix + digits(r, length - prefix.length - 1)
  const value = complete(9, 1, c => body + c, luhnValid)!
  return separator ? group(value, 4, separator) : value
}
/** The shape of a card with a wrong check digit: an order number. */
export function orderNumber(r: Random): string {
  const value = card(r, '')
  return value.slice(0, -1) + String((Number(value.slice(-1)) + 1 + Math.floor(r() * 9)) % 10)
}

export function birthDate(r: Random): string {
  const [y, m, d] = [1940 + Math.floor(r() * 66), 1 + Math.floor(r() * 12), 1 + Math.floor(r() * 28)]
  return pick(r, [`${y}-${two(m)}-${two(d)}`, `${two(d)}.${two(m)}.${y}`, `${d}/${m}/${y}`, `${d} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`])
}

export function socialSecurityNumber(r: Random): string {
  return `${100 + Math.floor(r() * 500)}-${two(1 + Math.floor(r() * 99))}-${1000 + Math.floor(r() * 9000)}`
}
/** A German tax identification number. */
export function germanTaxId(r: Random): string {
  // ten digits of which one stands there twice and one is missing
  const pool = Array.from({ length: 10 }, (_, i) => i).sort(() => r() - 0.5)
  pool[9] = pool[0]!
  const body = pool.slice(0, 1).concat(pool.slice(1).sort(() => r() - 0.5))
  if (body[0] === 0) [body[0], body[1]] = [body[1]!, body[0]!]
  if (body[0] === 0) [body[0], body[2]] = [body[2]!, body[0]!]
  let product = 10
  for (const d of body) {
    let sum = (d + product) % 10
    if (sum === 0) sum = 10
    product = (sum * 2) % 11
  }
  return body.join('') + String((11 - product) % 10)
}
export const publicAddress = (r: Random) => `${pick(r, [84, 91, 178, 203])}.${1 + Math.floor(r() * 200)}.${1 + Math.floor(r() * 250)}.${1 + Math.floor(r() * 250)}`
