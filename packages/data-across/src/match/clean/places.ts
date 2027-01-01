/**
 * Where somebody is: the street and the number, the postal code, the town, the country. "Hafenstr. 12", "Hafen-Straße 12 a" and "12 Hafenstrasse, 2. OG" are one house for us, and "ul. Długa 5/7" is house 5.
 * Germany, France, the United Kingdom, Poland and the United States. Pure.
 */
import { even, wordOf } from './letters.ts'

/** The kinds of a street, in the short form in which most systems have them. */
const KINDS: Readonly<Record<string, string>> = {
  strasse: 'str', str: 'str', platz: 'pl', plaza: 'pl', place: 'pl', plac: 'pl', pl: 'pl', gasse: 'g', g: 'g', allee: 'al', allees: 'al', aleja: 'al', aleje: 'al', all: 'al', al: 'al', chaussee: 'ch',
  avenue: 'av', ave: 'av', av: 'av', boulevard: 'bd', blvd: 'bd', bld: 'bd', boul: 'bd', bd: 'bd', chemin: 'chem', chem: 'chem', impasse: 'imp', imp: 'imp', route: 'rte', rte: 'rte', faubourg: 'fg', fbg: 'fg', fg: 'fg', quai: 'quai', cours: 'crs', crs: 'crs', square: 'sq', sq: 'sq', rue: 'r', r: 'r',
  street: 'st', road: 'rd', rd: 'rd', lane: 'ln', ln: 'ln', drive: 'dr', dr: 'dr', court: 'ct', ct: 'ct', highway: 'hwy', hwy: 'hwy', parkway: 'pkwy', pkwy: 'pkwy', terrace: 'ter', ter: 'ter', crescent: 'cres', cres: 'cres', gardens: 'gdns', gdns: 'gdns', close: 'cl', cl: 'cl', grove: 'gr', circle: 'cir', cir: 'cir', trail: 'trl', trl: 'trl', turnpike: 'tpke',
  north: 'n', south: 's', east: 'e', west: 'w', osiedle: 'os', os: 'os', saint: 'st', sainte: 'ste', sankt: 'st', generala: 'gen', gen: 'gen', general: 'gen', swietego: 'sw', sw: 'sw', doktor: 'dr', professor: 'prof', buergermeister: 'bgm', bgm: 'bgm',
}
/** "strasse" is "str", alone and at the end of a word. Everything else stays. */
export const shortKind = (word: string): string => (Object.hasOwn(KINDS, word) ? KINDS[word]! : word.replace(/(?<=..)strasse$/, 'str').replace(/(?<=...)platz$/, 'pl'))
const DROPPED: ReadonlySet<string> = new Set(['ul', 'ulica', 'de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'the', 'of', 'bis', 'im', 'nr', 'no', 'num', 'numero', 'hnr'])
/** From here on it is a flat, a floor or a room. */
const INSIDE = /(?:,|\s)\s*(?:suite|ste\.?\s*\d+|apt|apartment|unit|flat|room|rm|floor|fl\.|#|bldg|building|lok\.?|lokal|m\.\s*\d+|m\s+\d+|mieszkania?|\d+\.?\s*(?:etage|og|eg|ug|stock|floor|st\.)|etage|og|eg|hinterhaus|hh|vorderhaus|aufgang|treppe|escalier|esc|bat|batiment|bât|appt|appartement|c\/o|z\.?\s?hd)\b.*$/u
/** "Flat 3, 10 High Street". */
const FLAT_BEFORE = /^(?:flat|apt\.?|apartment|unit|suite|room)\s*[\p{L}\d]{1,4}[\s,]+(?=\d)/u
const BOX = /(?:^|\s)(?:postfach|p\.?\s?o\.?\s?box|b\.?p\.?(?=\s?\d)|boite postale|boîte postale|skr(?:ytka)?\.?\s*poczt(?:owa)?\.?)\s*(\d[\d\s]*)/u

export interface CleanStreet {
  /** All of its letters in one: "hafenstr". */
  street: string
  /** The house. Null: none stands there. */
  house: string | null
  /** The letter behind the house: 12 a. */
  letter: string | null
}

const NUMBER = String.raw`(\d{1,5})\s?([a-z](?![\p{L}\p{N}]))?(?:\s?[-–/]\s?\d{1,5}\s?[a-z]?(?![\p{L}\p{N}]))?`
/** "1200 N Main St": a side of the town, and no letter of the house. */
const SIDE_OF_TOWN = /^(\d+) ([nsew])(?= )/u
const AT_FRONT = new RegExp(`^(?:no\\.?\\s*)?${NUMBER}(?:\\s?(?:bis|ter|quater))?[\\s,]+(?=\\D*\\p{L}{2})`, 'u')
const AT_END = new RegExp(`(?<=\\p{L}[\\s\\p{L}.,'-]*|\\d\\.?\\s+\\p{L}[\\s\\p{L}.,'-]*|(?:^|\\s)[a-z]\\d{1,2},?)[\\s,]+(?:nr\\.?\\s*)?${NUMBER}\\s*$`, 'u')

/** Null: no street stands there. */
export function cleanStreet(text: string): CleanStreet | null {
  let said = even(text).replace(/\s+/gu, ' ').trim()
  const box = BOX.exec(said)
  if (box) return { street: 'box', house: box[1]!.replace(/\s/g, ''), letter: null }
  // "Rose Cottage, 10 High Street", "Gewerbepark Nord, Hafenstraße 12"
  const parts = said.replace(FLAT_BEFORE, '').split(/,\s*/u)
  const withHouse = parts.findIndex((part) => /\d/.test(part) && /\p{L}{2}/u.test(part))
  said = (withHouse > 0 && !parts.slice(0, withHouse).some((part) => /\d/.test(part)) ? parts.slice(withHouse) : parts).join(', ')
  said = said.replace(INSIDE, '').replace(/[\s,;]+$/u, '')
  let found = AT_END.exec(said)
  let rest = said
  if (found) rest = said.slice(0, found.index)
  else {
    said = said.replace(SIDE_OF_TOWN, '$1, $2')
    found = AT_FRONT.exec(said)
    if (found) rest = said.slice(found[0].length)
  }
  // "Hafenstr.12"
  if (!found && (found = /(?<=\p{L}\.?)(\d{1,5})\s?([a-z])?$/u.exec(said))) rest = said.slice(0, found.index)
  const words = rest.replace(/['’`´]/gu, ' ').split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean).map((word) => wordOf(word).written)
  const kept = words.filter((word) => !DROPPED.has(word))
  const street = (kept.length > 0 ? kept : words).map(shortKind).join('')
  if (street === '') return null
  return { street, house: found ? found[1]!.replace(/^0+(?=\d)/, '') : null, letter: found?.[2] ?? null }
}

/** "D-20457", "00-950", "SW1A 1AA", "10001-2345". Without the zeros in front, which a sheet takes away. Null: nothing stands there. */
export function cleanPostalCode(text: string): string | null {
  const said = even(text).replace(/^\s*(?:d|de|f|fr|pl|us|usa|gb|uk|a|at|ch)\s*[- ]\s*(?=\d)/u, '').trim()
  const american = /^(\d{5})-\d{4}$/.exec(said)
  const code = (american ? american[1]! : said).replace(/[^\p{L}\p{N}]+/gu, '')
  if (!/\d/.test(code) || code.length > 12) return null
  return /^\d+$/.test(code) ? code.replace(/^0+(?=\d)/, '') : code
}

/** The names that other languages have for the same town. */
const TOWNS: readonly string[] = [
  'muenchen munich monachium', 'koeln cologne kolonia', 'nuernberg nuremberg norymberga', 'frankfurt frankfort', 'hannover hanover', 'braunschweig brunswick', 'aachen aixlachapelle akwizgran', 'dresden drezno', 'leipzig lipsk', 'warszawa warsaw warschau varsovie', 'krakow cracow krakau cracovie', 'wroclaw breslau', 'gdansk danzig', 'poznan posen', 'szczecin stettin', 'lodz lodsch', 'katowice kattowitz',
  'strasbourg strassburg', 'lyon lyons', 'marseille marseilles', 'nice nizza', 'mulhouse muelhausen', 'london londres londyn', 'newyork newyorkcity nyc', 'losangeles la', 'saintlouis stlouis', 'wien vienna vienne', 'zuerich zurich', 'genf geneva geneve', 'basel bale', 'paris paryz', 'berlin', 'hamburg hambourg',
]
const TOWN_OF = new Map(TOWNS.flatMap((line) => line.split(' ').map((name) => [name, line.split(' ')[0]!] as const)))
/** What stands behind it says on which river it lies, or which part of it: "Frankfurt am Main", "Hamburg-Altona". */
const BEHIND_TOWN = /\s*(?:\(|,|\/| a\. ?| am | an der | a\.d\.| ob der | im | cedex| sur | les | upon | nad |\s-\s|\d).*$/u
export function cleanTown(text: string): string | null {
  const said = even(text).replace(/^\s*(?:\p{L}{1,3}-)?\d[\d-]*\s+/u, '').trim()
  const short = said.replace(BEHIND_TOWN, '')
  const first = (short === '' ? said : short).split('-')
  const one = (part: string) => part.split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean).map((word) => wordOf(word).written).map((word) => (word === 'st' || word === 'sankt' ? 'saint' : word)).join('')
  // "Hamburg-Altona" is Hamburg, and "Baden-Baden" and "Stratford-upon-Avon" keep what makes them
  const town = first.length > 1 && one(first[0]!).length >= 4 && one(first[0]!) !== one(first[1]!) && TOWN_OF.has(one(first[0]!)) ? one(first[0]!) : one(first.join(' '))
  return town === '' ? null : (TOWN_OF.get(town) ?? town)
}

const REGIONS = 'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW'.split(' ')
const joinedLetters = (text: string): string => even(text).split(/[^\p{L}\p{M}]+/u).filter(Boolean).map((word) => wordOf(word).written).join('')
let countries: Map<string, string> | null = null
function countryNames(): Map<string, string> {
  if (countries) return countries
  countries = new Map(REGIONS.map((region) => [region.toLowerCase(), region]))
  for (const language of ['en', 'de', 'fr', 'pl', 'es', 'it', 'nl', 'cs']) {
    const names = new Intl.DisplayNames([language], { type: 'region' })
    for (const region of REGIONS) countries.set(joinedLetters(names.of(region) ?? region), region)
  }
  for (const [name, region] of [['d', 'DE'], ['deu', 'DE'], ['ger', 'DE'], ['brd', 'DE'], ['bundesrepublikdeutschland', 'DE'], ['f', 'FR'], ['fra', 'FR'], ['uk', 'GB'], ['gbr', 'GB'], ['england', 'GB'], ['scotland', 'GB'], ['wales', 'GB'], ['northernireland', 'GB'], ['greatbritain', 'GB'], ['grossbritannien', 'GB'], ['usa', 'US'], ['unitedstatesofamerica', 'US'], ['pol', 'PL'], ['aut', 'AT'], ['che', 'CH'], ['schweiz', 'CH']] as const) countries.set(name, region)
  return countries
}
/** As two letters (ISO 3166), from a code or from its name in one of eight languages. Null: nobody knows it. */
export const cleanCountry = (text: string): string | null => countryNames().get(joinedLetters(text)) ?? null
