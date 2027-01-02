/**
 * The numbers under which a company pays value added tax: those of the European Union with Northern Ireland, and of Great Britain, Switzerland and Norway.
 *
 * A right number must never be refused, so where a country gives numbers of several kinds, or where the sources do not agree, only the form is looked at
 * (`fits` is left out, or says yes for that kind). Whether a number is in use today, only the tax office knows: nothing here asks it.
 */
import { luhn, mod11And10, mod97, remainder, weighted } from './sums.ts'

interface VatNumber {
  /** What stands behind the two letters of the country. */
  form: RegExp
  /** Whether the check digits fit. Left out: the country has none that hold for every number. */
  fits?: (number: string) => boolean
}

const last = (digits: string): number => Number(digits.at(-1))
/** The last digit is the remainder of what stands before it, and 10 is written as 0. */
const endsWith = (digits: string, rest: number): boolean => rest % 10 === last(digits)
const down = (from: number, to: number): number[] => Array.from({ length: from - to + 1 }, (_, at) => from - at)

const FRENCH_LETTERS = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
function french(number: string): boolean {
  const company = number.slice(2)
  if (!company.startsWith('000') && luhn(company) !== 0) return false
  if (/^\d\d/.test(number)) return remainder(`${company}12`, 97) === Number(number.slice(0, 2))
  const [first, second] = [FRENCH_LETTERS.indexOf(number[0]!), FRENCH_LETTERS.indexOf(number[1]!)]
  const key = first < 10 ? first * 24 + second - 10 : first * 34 + second - 100
  return (Number(company) + 1 + Math.floor(key / 11)) % 11 === key % 11
}

const SPANISH_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE'
function spanish(number: string): boolean {
  const [first, digits, check] = [number[0]!, number.slice(1, -1), number.at(-1)!]
  if (/[0-9XYZ]/.test(first)) return SPANISH_LETTERS[Number(`${{ X: '0', Y: '1', Z: '2' }[first] ?? first}${digits}`) % 23] === check
  if (/[KLM]/.test(first)) return SPANISH_LETTERS[Number(digits) % 23] === check
  const wanted = (10 - luhn(`${digits}0`)) % 10
  return check === String(wanted) || check === 'JABCDEFGHI'[wanted]
}

const IRISH_LETTERS = 'WABCDEFGHIJKLMNOPQRSTUV'
function irish(number: string): boolean {
  // the older form has a letter or a sign at its second place, and its first digit counts behind the others
  const digits = /^\d{7}/.test(number) ? number.slice(0, 7) : `0${number.slice(2, 7)}${number[0]}`
  const sum = weighted(digits, down(8, 2)) + 9 * Math.max(IRISH_LETTERS.indexOf(number[8] ?? 'W'), 0)
  return IRISH_LETTERS[sum % 23] === number[7]
}

const CYPRIOT = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21]
const cypriot = (number: string): boolean =>
  String.fromCharCode(65 + ([...number.slice(0, 8)].reduce((sum, one, at) => sum + (at % 2 === 0 ? CYPRIOT[Number(one)]! : Number(one)), 0) % 26)) === number[8]

function lithuanian(number: string): boolean {
  const places = number.length - 1
  const sum = (from: number) => weighted(number, Array.from({ length: places }, (_, at) => 1 + ((at + from) % 9))) % 11
  const first = sum(0)
  return endsWith(number, first === 10 ? sum(2) : first)
}

function bulgarian(number: string): boolean {
  // ten digits are for people and for companies of other countries, in three ways
  if (number.length === 10) return true
  const first = weighted(number, [1, 2, 3, 4, 5, 6, 7, 8]) % 11
  return endsWith(number, first === 10 ? weighted(number, [3, 4, 5, 6, 7, 8, 9, 10]) % 11 : first)
}

function slovenian(number: string): boolean {
  const rest = weighted(number, down(8, 2)) % 11
  return rest !== 0 && endsWith(number, 11 - rest)
}

function british(number: string): boolean {
  if (/^(?:GD|HA)/.test(number)) return true
  const sum = weighted(number, [8, 7, 6, 5, 4, 3, 2, 10, 1]) % 97
  return sum === 0 || (Number(number.slice(0, 3)) >= 100 && (sum === 42 || sum === 55))
}
const BRITISH_FORM = /^(?:\d{9}|\d{12}|GD[0-4]\d\d|HA[5-9]\d\d)$/

export const VAT_NUMBERS: Readonly<Record<string, VatNumber>> = {
  AT: { form: /^U\d{8}$/, fits: (number) => endsWith(number, 16 - luhn(number.slice(1, 8))) },
  BE: { form: /^[01]\d{9}$/, fits: (number) => (Number(number.slice(0, 8)) + Number(number.slice(8))) % 97 === 0 },
  BG: { form: /^\d{9,10}$/, fits: bulgarian },
  CY: { form: /^\d{8}[A-Z]$/, fits: cypriot },
  // nine and ten digits are for people
  CZ: { form: /^\d{8,10}$/, fits: (number) => number.length > 8 || endsWith(number, (11 - (weighted(number, down(8, 2)) % 11)) % 11 || 1) },
  DE: { form: /^[1-9]\d{8}$/, fits: (number) => mod11And10(number) === 1 },
  DK: { form: /^[1-9]\d{7}$/, fits: (number) => weighted(number, [2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0 },
  EE: { form: /^\d{9}$/, fits: (number) => weighted(number, [3, 7, 1, 3, 7, 1, 3, 7, 1]) % 10 === 0 },
  EL: { form: /^\d{9}$/, fits: (number) => endsWith(number, weighted(number, [256, 128, 64, 32, 16, 8, 4, 2]) % 11) },
  ES: { form: /^(?:\d{8}[A-Z]|[XYZ]\d{7}[A-Z]|[KLM]\d{7}[A-Z]|[A-HJNP-SUVW]\d{7}[0-9A-J])$/, fits: spanish },
  FI: { form: /^\d{8}$/, fits: (number) => weighted(number, [7, 9, 10, 5, 8, 4, 2, 1]) % 11 === 0 },
  FR: { form: /^[0-9A-HJ-NP-Z]{2}\d{9}$/, fits: french },
  HR: { form: /^\d{11}$/, fits: (number) => mod11And10(number) === 1 },
  HU: { form: /^\d{8}$/, fits: (number) => weighted(number, [9, 7, 3, 1, 9, 7, 3, 1]) % 10 === 0 },
  IE: { form: /^(?:\d{7}[A-W][A-W]?|\d[A-Z+*]\d{5}[A-W])$/, fits: irish },
  IT: { form: /^\d{11}$/, fits: (number) => luhn(number) === 0 },
  LT: { form: /^(?:\d{7}1\d|\d{10}1\d)$/, fits: lithuanian },
  LU: { form: /^\d{8}$/, fits: (number) => Number(number.slice(0, 6)) % 89 === Number(number.slice(6)) },
  // those that begin with 0 to 3 are for people
  LV: { form: /^\d{11}$/, fits: (number) => number[0]! < '4' || weighted(number, [9, 1, 4, 8, 3, 10, 2, 5, 7, 6, 1]) % 11 === 3 },
  MT: { form: /^[1-9]\d{7}$/, fits: (number) => weighted(number, [3, 4, 6, 7, 8, 9, 10, 1]) % 37 === 0 },
  // since 2020, those of people are made in another way than those of companies
  NL: { form: /^\d{9}B\d{2}$/, fits: (number) => weighted(number, [9, 8, 7, 6, 5, 4, 3, 2, -1]) % 11 === 0 || mod97(`NL${number}`) === 1 },
  PL: { form: /^\d{10}$/, fits: (number) => weighted(number, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === last(number) },
  PT: { form: /^[1-9]\d{8}$/, fits: (number) => endsWith(number, (11 - (weighted(number, down(9, 2)) % 11)) % 11) },
  RO: { form: /^(?:[1-9]\d{1,9}|[1-9]\d{12})$/, fits: (number) => number.length === 13 || endsWith(number, (weighted(number.padStart(10, '0'), [7, 5, 3, 2, 1, 7, 5, 3, 2]) * 10) % 11) },
  SE: { form: /^\d{10}01$/, fits: (number) => luhn(number.slice(0, 10)) === 0 },
  SI: { form: /^[1-9]\d{7}$/, fits: slovenian },
  SK: { form: /^[1-9]\d{9}$/, fits: (number) => remainder(number, 11) === 0 },
  XI: { form: BRITISH_FORM, fits: british },
  GB: { form: BRITISH_FORM, fits: british },
  // the letters at the end say "VAT" in the languages of the country
  CH: { form: /^E\d{9}(?:MWST|TVA|IVA|TPV)?$/, fits: (number) => (11 - (weighted(number.slice(1), [5, 4, 3, 2, 7, 6, 5, 4]) % 11)) % 11 === Number(number[9]) },
  NO: { form: /^\d{9}(?:MVA)?$/, fits: (number) => weighted(number, [3, 2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0 },
}
