/**
 * The world of the made-up Google Maps: some addresses in real towns with made-up shops and companies in them, how far it is between two spots, how
 * full the roads are at which hour, and what the clocks say. No company and no person in it is real.
 */
import { createHash } from 'node:crypto'

export interface Spot { latitude: number; longitude: number }
export interface Site extends Spot {
  /** A place ID, the same after each start: "ChIJ" and 23 signs. */
  id: string
  kind: 'shop' | 'address' | 'street' | 'town'
  name: string | null
  street: string | null
  postalCode: string
  town: string
  state: string
  country: string
  zone: string
  /** Only a ferry goes there, or nothing at all. */
  reached: 'road' | 'ferry' | 'never'
  status: 'OPERATIONAL' | 'CLOSED_TEMPORARILY' | 'CLOSED_PERMANENTLY' | 'FUTURE_OPENING'
  type: string
  typeName: { en: string; de: string }
  phone: string | null
  website: string | null
  /** From and to in hours of the place, on working days. */
  hours: readonly [number, number] | null
  rating: number | null
  movedTo: string | null
  metres: number
}

const COUNTRIES: Record<string, { en: string; de: string }> = { DE: { en: 'Germany', de: 'Deutschland' }, NL: { en: 'Netherlands', de: 'Niederlande' }, US: { en: 'USA', de: 'USA' }, IS: { en: 'Iceland', de: 'Island' } }
export const countryName = (code: string, language: 'en' | 'de'): string => COUNTRIES[code]![language]

export function idOfPlace(of: string): string {
  const signs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  return `ChIJ${[...createHash('sha256').update(`google-maps/${of}`).digest()].slice(0, 20).map(one => signs[one % 64]).join('')}aX9`
}

type Given = Partial<Site> & Pick<Site, 'town' | 'postalCode' | 'state'> & Spot
function site(key: string, given: Given): Site {
  return {
    id: idOfPlace(key), kind: given.name ? 'shop' : given.street ? (/\d/.test(given.street) ? 'address' : 'street') : 'town', name: null, street: null, country: 'DE', zone: 'Europe/Berlin', reached: 'road', status: 'OPERATIONAL',
    type: given.name ? 'store' : given.street ? 'street_address' : 'locality', typeName: { en: 'Store', de: 'Geschäft' }, phone: null, website: null, hours: null, rating: null, movedTo: null, metres: 53, ...given,
  }
}

const LAMPS = { type: 'lighting_store', typeName: { en: 'Lighting store', de: 'Lampengeschäft' } }
const OFFICE = { type: 'corporate_office', typeName: { en: 'Corporate office', de: 'Firmensitz' } }
const COLOGNE = { town: 'Köln', state: 'Nordrhein-Westfalen' }
/** "Hauptstraße 5", which there is five times. */
const FIVE_TOWNS: Array<[string, string, string, number, number]> = [
  ['Köln', '50996', 'Nordrhein-Westfalen', 50.88311, 6.99502], ['Bonn', '53229', 'Nordrhein-Westfalen', 50.74102, 7.15911], ['Heidelberg', '69117', 'Baden-Württemberg', 49.41012, 8.69407],
  ['Berlin', '10827', 'Berlin', 52.48701, 13.35505], ['Mainz', '55120', 'Rheinland-Pfalz', 50.01807, 8.23204],
]

export const SITES: readonly Site[] = [
  site('fabrikam', { name: 'Fabrikam Lamps', street: 'Hafenstraße 4', postalCode: '50676', ...COLOGNE, latitude: 50.93011, longitude: 6.95604, ...OFFICE, phone: '+49 221 5550100', website: 'https://www.fabrikam.test/', hours: [8, 17], rating: 4.6 }),
  site('northwind', { name: 'Northwind lamps', street: 'Industriestraße 12', postalCode: '53721', town: 'Siegburg', state: 'Nordrhein-Westfalen', latitude: 50.80214, longitude: 7.19033, ...OFFICE, phone: '+49 2241 5550120', website: 'https://www.northwind.test/', hours: [7, 16], rating: 4.4, metres: 71 }),
  site('light-corner', { name: 'Light Corner', street: 'Ehrenstraße 41', postalCode: '50672', ...COLOGNE, latitude: 50.93908, longitude: 6.94102, ...LAMPS, phone: '+49 221 5550131', website: 'https://light-corner.test/', hours: [10, 19], rating: 4.2 }),
  site('lamp-studio', { name: 'Lamp Studio Bonn', street: 'Sternstraße 60', postalCode: '53111', town: 'Bonn', state: 'Nordrhein-Westfalen', latitude: 50.73641, longitude: 7.09802, ...LAMPS, phone: '+49 228 5550142', hours: [10, 18], rating: 3.9 }),
  site('warm-light', { name: 'Warm Light', street: 'Kölner Straße 8', postalCode: '40211', town: 'Düsseldorf', state: 'Nordrhein-Westfalen', latitude: 51.22702, longitude: 6.79204, ...LAMPS, phone: '+49 211 5550153', hours: [10, 20], rating: 4.8 }),
  site('old-lamps-new', { name: 'Old Town Lamps', street: 'Neumarkt 3', postalCode: '50667', ...COLOGNE, latitude: 50.93607, longitude: 6.94805, ...LAMPS, phone: '+49 221 5550164', hours: [9, 18], rating: 4.1 }),
  site('old-lamps', { name: 'Old Town Lamps', street: 'Severinstraße 77', postalCode: '50678', ...COLOGNE, latitude: 50.92404, longitude: 6.95801, ...LAMPS, status: 'CLOSED_PERMANENTLY', movedTo: idOfPlace('old-lamps-new'), rating: 4.0 }),
  site('harbour-light', { name: 'Harbour Light', street: 'Agrippinawerft 22', postalCode: '50678', ...COLOGNE, latitude: 50.92102, longitude: 6.96905, ...LAMPS, status: 'CLOSED_TEMPORARILY', phone: '+49 221 5550175' }),
  site('new-light', { name: 'New Light', street: 'Aachener Straße 250', postalCode: '50931', ...COLOGNE, latitude: 50.93702, longitude: 6.91104, ...LAMPS, status: 'FUTURE_OPENING' }),
  site('island-hotel', { name: 'Hotel Dune', street: 'Strandstraße 1', postalCode: '26548', town: 'Norderney', state: 'Niedersachsen', latitude: 53.70803, longitude: 7.14702, type: 'hotel', typeName: { en: 'Hotel', de: 'Hotel' }, reached: 'ferry', phone: '+49 4932 5550186', hours: [0, 24], rating: 4.5, metres: 4 }),
  site('gate', { name: 'Brandenburger Tor', street: 'Pariser Platz', postalCode: '10117', town: 'Berlin', state: 'Berlin', latitude: 52.51628, longitude: 13.3777, type: 'tourist_attraction', typeName: { en: 'Tourist attraction', de: 'Sehenswürdigkeit' }, hours: [0, 24] }),
  site('far-hut', { name: 'Hut on the rock', street: 'Eldey 1', postalCode: '233', town: 'Reykjanesbær', state: 'Suðurnes', country: 'IS', zone: 'Atlantic/Reykjavik', latitude: 63.74104, longitude: -22.95805, type: 'cottage', typeName: { en: 'Cottage', de: 'Hütte' }, reached: 'never', metres: 77 }),
  site('chicago', { name: 'Tailwind Lighting', street: '220 W Example St', postalCode: '60601', town: 'Chicago', state: 'IL', country: 'US', zone: 'America/Chicago', latitude: 41.88602, longitude: -87.63504, ...LAMPS, phone: '+1 312-555-0197', hours: [9, 18], rating: 4.3, metres: 181 }),
  ...FIVE_TOWNS.map(([town, postalCode, state, latitude, longitude]) => site(`hauptstrasse-5/${town}`, { street: 'Hauptstraße 5', postalCode, town, state, latitude, longitude })),
  ...FIVE_TOWNS.map(([town, postalCode, state, latitude, longitude]) => site(`hauptstrasse/${town}`, { street: 'Hauptstraße', postalCode, town, state, latitude: latitude + 0.002, longitude: longitude + 0.002, type: 'route' })),
  site('köln', { postalCode: '50667', ...COLOGNE, latitude: 50.93753, longitude: 6.96028 }), site('bonn', { postalCode: '53111', town: 'Bonn', state: 'Nordrhein-Westfalen', latitude: 50.73743, longitude: 7.09821 }),
  site('siegburg', { postalCode: '53721', town: 'Siegburg', state: 'Nordrhein-Westfalen', latitude: 50.79996, longitude: 7.20769 }), site('düsseldorf', { postalCode: '40213', town: 'Düsseldorf', state: 'Nordrhein-Westfalen', latitude: 51.22774, longitude: 6.77346 }),
  // forty addresses more, so that a table of ten times ten has somewhere to go, and a search more than two pages
  ...Array.from({ length: 70 }, (_, index) => site(`ring/${index}`, { name: `Lamp shop ${index + 1}`, street: `Ringstraße ${index + 1}`, postalCode: '50765', ...COLOGNE, latitude: 50.99 + (index % 10) / 200, longitude: 6.85 + Math.floor(index / 10) / 100, ...LAMPS, hours: [10, 18] as const, rating: 3 + (index % 20) / 10 })),
]

export function addressOf(one: Site, language: 'en' | 'de'): string {
  const country = countryName(one.country, language)
  if (one.country === 'US') return [one.street, one.town, `${one.state} ${one.postalCode}`, country].filter(Boolean).join(', ')
  return [one.street, one.kind === 'town' ? one.town : `${one.postalCode} ${one.town}`, country].filter(Boolean).join(', ')
}

const plain = (text: string): string[] => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').replaceAll('strasse', 'str').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const wordsOf = (one: Site): Set<string> => new Set(plain([one.name ?? '', one.street ?? '', one.postalCode, one.town, one.town === 'Köln' ? 'Cologne' : '', one.state, one.country, countryName(one.country, 'en'), countryName(one.country, 'de'), one.typeName.en, one.typeName.de].join(' ')))

/** Those that have every word of the text, the most exact ones first. When there is none, what is left of the address without its street: the town. */
export function sitesAt(text: string): { sites: Site[]; isPartial: boolean } {
  const asked = plain(text)
  if (asked.length === 0) return { sites: [], isPartial: false }
  const has = (one: Site, words: readonly string[]): boolean => { const own = wordsOf(one); return words.every(word => own.has(word)) }
  const hasNumber = asked.some(word => /^\d{1,4}$/.test(word))
  const whole = SITES.filter(one => has(one, asked) && (hasNumber ? one.kind !== 'street' && one.kind !== 'town' : true))
  const kind = whole.some(one => one.kind === 'town') ? 'town' : whole.some(one => one.kind === 'street') ? 'street' : null
  if (whole.length > 0) return { sites: kind === null ? whole : whole.filter(one => one.kind === kind), isPartial: false }
  return { sites: SITES.filter(one => one.kind === 'town' && plain(one.town).every(word => asked.includes(word))), isPartial: true }
}

/** Words of a search that say nothing about a place. */
const SMALL = new Set(['in', 'near', 'the', 'a', 'at', 'shops', 'shop', 'stores', 'store', 'bei', 'der', 'die', 'geschafte', 'fur'])
const MEANS: Record<string, string> = { lamp: 'lighting', lamps: 'lighting', lampen: 'lighting', lampengeschafte: 'lighting', lights: 'lighting', hotels: 'hotel', companies: 'corporate' }
export function sitesFor(text: string): Site[] {
  const asked = plain(text)
  const named = SITES.filter(one => one.kind === 'shop' && one.name !== null && plain(one.name).every(word => asked.includes(word)))
  if (named.length > 0) return named
  const words = asked.filter(word => !SMALL.has(word)).map(word => MEANS[word] ?? word)
  return words.length === 0 ? [] : SITES.filter(one => one.kind === 'shop' && words.every(word => wordsOf(one).has(word) || one.type.includes(word)))
}

const [EARTH, RAD] = [6_371_000, Math.PI / 180]
export function metresBetween(a: Spot, b: Spot): number {
  const [x, y] = [(b.longitude - a.longitude) * RAD * Math.cos(((a.latitude + b.latitude) / 2) * RAD), (b.latitude - a.latitude) * RAD]
  return Math.sqrt(x * x + y * y) * EARTH
}
export const nearest = (spot: Spot): Site | null => {
  const found = SITES.filter(one => one.kind !== 'street' && one.kind !== 'town').map(one => ({ one, far: metresBetween(spot, one) })).sort((a, b) => a.far - b.far)[0]!
  return found.far <= 25_000 ? found.one : null
}

/** Metres a second on an empty road. */
const SPEED: Record<string, number> = { DRIVE: 17, TWO_WHEELER: 16, BICYCLE: 4.5, WALK: 1.35, TRANSIT: 11 }
/** What the clock on the wall says there. */
export function clockAt(zone: string, at: number): { weekday: number; hour: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(at).map(one => [one.type, one.value]))
  return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday!), hour: (Number(parts.hour) % 24) + Number(parts.minute) / 60 }
}
/** How much longer it takes with the others on the road: most of all in the morning and after work, and a little more on a Thursday. */
export function traffic(zone: string, at: number): number {
  const { weekday, hour } = clockAt(zone, at)
  if (weekday === 0 || weekday === 6) return hour > 10 && hour < 18 ? 1.12 : 1
  const peak = (middle: number, width: number): number => Math.max(0, 1 - Math.abs(hour - middle) / width)
  return 1 + (weekday === 4 ? 0.62 : 0.55) * Math.max(peak(8, 2), peak(17, 2.5)) + (hour > 6 && hour < 20 ? 0.1 : 0)
}
export interface Way { metres: number; seconds: number; withTraffic: number; ferry: boolean; toll: boolean }
/** Null: nothing goes there. */
export function wayBetween(from: Site | Spot, to: Site | Spot, { by, at, avoid }: { by: string; at: number; avoid: ReadonlySet<string> }): Way | null {
  const reached = (one: Site | Spot): Site['reached'] => ('reached' in one ? one.reached : (nearest(one)?.reached ?? 'never'))
  const both = [reached(from), reached(to)]
  if (both.includes('never') && both[0] !== both[1]) return null
  const ferry = both[0] !== both[1]
  if (ferry && avoid.has('avoidFerries')) return null
  const straight = metresBetween(from, to)
  if (straight > 4_000_000) return null
  const isFast = (by === 'DRIVE' || by === 'TWO_WHEELER') && straight > 8_000 && !avoid.has('avoidHighways')
  const metres = Math.round(straight * (avoid.has('avoidHighways') ? 1.42 : 1.31))
  const seconds = Math.round(metres / (SPEED[by]! * (isFast ? 1.25 : 1))) + (ferry ? 3_300 : 0) + (metres > 0 ? 45 : 0)
  const zone = 'zone' in from ? from.zone : (nearest(from)?.zone ?? 'Etc/UTC')
  return { metres, seconds, withTraffic: Math.round(seconds * (by === 'DRIVE' || by === 'TWO_WHEELER' ? traffic(zone, at) : 1)), ferry, toll: isFast && straight > 25_000 && !avoid.has('avoidTolls') }
}

/** https://developers.google.com/maps/documentation/utilities/polylinealgorithm */
export function encodedLine(spots: readonly Spot[]): string {
  let [text, before] = ['', [0, 0]]
  const write = (value: number): string => {
    let [left, out] = [value < 0 ? ~(value << 1) : value << 1, '']
    while (left >= 0x20) [out, left] = [out + String.fromCharCode((0x20 | (left & 0x1f)) + 63), left >> 5]
    return out + String.fromCharCode(left + 63)
  }
  for (const { latitude, longitude } of spots) {
    const now = [Math.round(latitude * 1e5), Math.round(longitude * 1e5)]
    text += write(now[0]! - before[0]!) + write(now[1]! - before[1]!)
    before = now
  }
  return text
}
/** Null: this is no such line. */
export function decodedLine(text: string): Spot[] | null {
  const [spots, at]: [Spot[], number[]] = [[], [0, 0]]
  for (let index = 0, part = 0; index < text.length; part++) {
    let [result, shift, sign] = [0, 0, 0]
    do {
      sign = text.charCodeAt(index++) - 63
      if (Number.isNaN(sign) || sign < 0 || sign > 63) return null
      result |= (sign & 0x1f) << shift
      shift += 5
    } while (sign >= 0x20)
    at[part % 2]! += result & 1 ? ~(result >> 1) : result >> 1
    if (part % 2 === 1) spots.push({ latitude: at[0]! / 1e5, longitude: at[1]! / 1e5 })
  }
  return spots.length > 0 && spots.every(one => Math.abs(one.latitude) <= 90 && Math.abs(one.longitude) <= 180) ? spots : null
}
/** A way that is no straight line, for the picture. */
export function bent(from: Spot, to: Spot): Spot[] {
  return Array.from({ length: 13 }, (_, index) => {
    const part = index / 12
    const off = Math.sin(part * Math.PI) * 0.12 + Math.sin(part * Math.PI * 3) * 0.03
    return { latitude: from.latitude + (to.latitude - from.latitude) * part + (to.longitude - from.longitude) * off * 0.6, longitude: from.longitude + (to.longitude - from.longitude) * part - (to.latitude - from.latitude) * off }
  })
}

/** So many seconds is the zone ahead of Greenwich at this time, and in winter. */
export function offsetsOf(zone: string, at: number): { raw: number; dst: number } {
  const ahead = (when: number): number => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(when).map(one => [one.type, one.value]))
    return Math.round((Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - Math.floor(when / 1000) * 1000) / 1000)
  }
  const year = new Date(at).getUTCFullYear()
  const raw = Math.min(ahead(Date.UTC(year, 0, 1)), ahead(Date.UTC(year, 6, 1)))
  return { raw, dst: ahead(at) - raw }
}
