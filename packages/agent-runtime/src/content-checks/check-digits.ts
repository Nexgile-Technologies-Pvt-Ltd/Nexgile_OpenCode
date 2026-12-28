/**
 * Check digits and number ranges of cards, IBANs, and of the numbers that countries give to a person.
 *
 * Copied from `packages/shared/src/personal-data/checks.ts` (DSI-6) with its tests, because the Runtime must not depend on
 * `@nexgile/shared` (AFD-2). Every function takes a value whose spaces and dashes are gone, and none of them keeps it.
 */

/** Digits only: the sum of the Luhn algorithm is a multiple of ten. */
export function luhnValid(digits: string): boolean {
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48
    if (d < 0 || d > 9) return false
    if (double) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    double = !double
  }
  return digits.length > 0 && sum % 10 === 0
}

/** The card networks' prefixes and lengths: a number of another shape is an order or a part number. */
const CARD_RANGES: ReadonlyArray<{ from: number; to: number; digits: number; lengths: readonly number[] }> = [
  { from: 4, to: 4, digits: 1, lengths: [13, 16, 19] }, // Visa
  { from: 51, to: 55, digits: 2, lengths: [16] }, // Mastercard
  { from: 2221, to: 2720, digits: 4, lengths: [16] }, // Mastercard
  { from: 34, to: 34, digits: 2, lengths: [15] }, // American Express
  { from: 37, to: 37, digits: 2, lengths: [15] }, // American Express
  { from: 6011, to: 6011, digits: 4, lengths: [16, 19] }, // Discover
  { from: 644, to: 659, digits: 3, lengths: [16, 19] }, // Discover
  { from: 3528, to: 3589, digits: 4, lengths: [16, 17, 18, 19] }, // JCB
  { from: 300, to: 305, digits: 3, lengths: [14, 16] }, // Diners Club
  { from: 36, to: 36, digits: 2, lengths: [14] }, // Diners Club
  { from: 38, to: 39, digits: 2, lengths: [14, 16] }, // Diners Club
  { from: 62, to: 62, digits: 2, lengths: [16, 17, 18, 19] }, // UnionPay
  { from: 5018, to: 5018, digits: 4, lengths: [16, 18, 19] }, // Maestro
  { from: 5020, to: 5020, digits: 4, lengths: [16, 18, 19] }, // Maestro
  { from: 5038, to: 5038, digits: 4, lengths: [16, 18, 19] }, // Maestro
  { from: 6759, to: 6763, digits: 4, lengths: [16, 18, 19] }, // Maestro
]

export function cardValid(digits: string): boolean {
  if (!CARD_RANGES.some((r) => r.lengths.includes(digits.length) && Number(digits.slice(0, r.digits)) >= r.from && Number(digits.slice(0, r.digits)) <= r.to)) return false
  // 4000 0000 0000 0000 is a placeholder in a form, not a card
  if (/^\d0+\d?$/.test(digits)) return false
  return luhnValid(digits)
}

/** The length of an IBAN by country (the SWIFT registry). */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28,
  PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
}

/** Upper-case letters and digits: the country's length, and the remainder of ISO 7064 mod 97-10 is 1. */
export function ibanValid(iban: string): boolean {
  if (IBAN_LENGTHS[iban.slice(0, 2)] !== iban.length) return false
  let rest = 0
  for (let i = 0; i < iban.length; i++) {
    const code = iban.charCodeAt((i + 4) % iban.length)
    if (code >= 48 && code <= 57) rest = (rest * 10 + code - 48) % 97
    else if (code >= 65 && code <= 90) rest = (rest * 100 + code - 55) % 97
    else return false
  }
  return rest === 1
}

/** USA, social security number without its dashes: the ranges that are given out. */
export function socialSecurityNumberValid(digits: string): boolean {
  return /^(?!000|666|9)\d{3}(?!00)\d{2}(?!0000)\d{4}$/.test(digits)
}

// ── numbers of countries ────────────────────────────────────────────────────
// Each function takes the value in capitals, without spaces, dots, dashes and slashes.

const digitAt = (id: string, i: number) => id.charCodeAt(i) - 48

/** The remainder of a long number of digits. */
function remainder(digits: string, by: number): number {
  let rest = 0
  for (let i = 0; i < digits.length; i++) rest = (rest * 10 + digitAt(digits, i)) % by
  return rest
}

/** The sum of digits times weights. */
const weighted = (digits: string, weights: readonly number[]): number => weights.reduce((sum, weight, i) => sum + digitAt(digits, i) * weight, 0)

const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
/** A day and a month that exist (29 February counts). */
export const dayExists = (day: number, month: number): boolean => month >= 1 && month <= 12 && day >= 1 && day <= DAYS[month - 1]!

/** Weights 7, 3, 1 over digits and letters (A is 10), as in travel documents (ICAO 9303) and on German identity cards. */
export function documentCheckDigit(value: string): number {
  let sum = 0
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    sum += (code === 60 ? 0 : code >= 65 ? code - 55 : code - 48) * [7, 3, 1][i % 3]!
  }
  return sum % 10
}

/** Germany, tax identification number: ISO 7064 mod 11,10, and one of the first ten digits stands there twice or three times. */
export function germanTaxIdValid(id: string): boolean {
  if (!/^[1-9]\d{10}$/.test(id)) return false
  const counts = new Array<number>(10).fill(0)
  for (let i = 0; i < 10; i++) counts[digitAt(id, i)]!++
  const repeated = counts.filter((n) => n > 1)
  if (repeated.length !== 1 || repeated[0]! > 3) return false
  let product = 10
  for (let i = 0; i < 10; i++) {
    const sum = (digitAt(id, i) + product) % 10 || 10
    product = (sum * 2) % 11
  }
  return (11 - product) % 10 === digitAt(id, 10)
}

/** Germany, pension insurance number: area, date of birth, letter, serial number, check digit. */
export function germanPensionNumberValid(id: string): boolean {
  const m = /^\d{2}(\d{2})(\d{2})\d{2}([A-Z])\d{3}$/.exec(id)
  if (!m) return false
  // a second number of one day has 50 added to it
  const day = Number(m[1]) > 50 ? Number(m[1]) - 50 : Number(m[1])
  if (!dayExists(day, Number(m[2]))) return false
  const digits = id.slice(0, 8) + String(m[3]!.charCodeAt(0) - 64).padStart(2, '0') + id.slice(9, 11)
  return [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1].reduce((sum, weight, i) => sum + digitSum(digitAt(digits, i) * weight), 0) % 10 === digitAt(id, 11)
}

const digitSum = (n: number) => Math.floor(n / 10) + (n % 10)

/** Germany, health insurance number of a person: a letter, eight digits, and a check digit with the weights 1 and 2. */
export function germanHealthNumberValid(id: string): boolean {
  if (!/^[A-Z]\d{9}$/.test(id)) return false
  const digits = String(id.charCodeAt(0) - 64).padStart(2, '0') + id.slice(1)
  let sum = 0
  for (let i = 0; i < 10; i++) sum += digitSum(digitAt(digits, i) * (i % 2 === 0 ? 1 : 2))
  return sum % 10 === digitAt(digits, 10)
}

/** Austria, social insurance number: serial number, check digit, date of birth. */
export function austrianInsuranceNumberValid(id: string): boolean {
  if (!/^[1-9]\d{9}$/.test(id) || !dayExists(Number(id.slice(4, 6)), Number(id.slice(6, 8)))) return false
  return weighted(id, [3, 7, 9, 0, 5, 8, 4, 2, 1, 6]) % 11 === digitAt(id, 3)
}

/** Switzerland, AHV number: 756, and the check digit of EAN-13. */
export const swissAhvNumberValid = (id: string): boolean => /^756\d{10}$/.test(id) && weighted(id, [1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1]) % 10 === 0

/** France, social security number (NIR): sex, year, month, place, serial number, key of mod 97. Corsica has a letter. */
export function frenchSocialSecurityValid(id: string): boolean {
  const m = /^[1-478]\d{2}(\d{2})(?:\d{2}|2[AB])\d{6}(\d{2})$/.exec(id)
  if (!m) return false
  const month = Number(m[1])
  if (!((month >= 1 && month <= 12) || (month >= 20 && month <= 42) || month >= 50)) return false
  return 97 - remainder(id.slice(0, 13).replace('2A', '19').replace('2B', '18'), 97) === Number(m[2])
}

/** France, tax number (numéro fiscal): 13 digits, the last three are the first ten mod 511. */
export const frenchTaxNumberValid = (id: string): boolean => /^[0-3]\d{12}$/.test(id) && remainder(id.slice(0, 10), 511) === Number(id.slice(10))

const CF_ODD: Readonly<Record<string, number>> = Object.fromEntries(
  [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23].flatMap((n, i) => {
    const letter = String.fromCharCode(65 + i)
    return i < 10 ? [[String(i), n], [letter, n]] : [[letter, n]]
  }),
)
/** Italy, codice fiscale: name, year, month, day, place, check letter. */
export function italianTaxCodeValid(id: string): boolean {
  if (!/^[A-Z]{6}[0-9LMNP-V]{2}[ABCDEHLMPRST][0-9LMNP-V]{2}[A-Z][0-9LMNP-V]{3}[A-Z]$/.test(id)) return false
  let sum = 0
  for (let i = 0; i < 15; i++) {
    const c = id[i]!
    if (i % 2 === 0) sum += CF_ODD[c]!
    else sum += c >= 'A' ? c.charCodeAt(0) - 65 : Number(c)
  }
  return String.fromCharCode(65 + (sum % 26)) === id[15]
}

const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE'
/** Spain, DNI (8 digits and a letter) and NIE (X, Y or Z, 7 digits and a letter). */
export function spanishIdValid(id: string): boolean {
  const m = /^([XYZ]?)(\d{7,8})([A-Z])$/.exec(id)
  if (!m || m[1]!.length + m[2]!.length !== 8) return false
  return DNI_LETTERS[Number(('XYZ'.indexOf(m[1]! || '-') > 0 ? String('XYZ'.indexOf(m[1]!)) : '') + m[2]!) % 23] === m[3]
}

/** Spain, social security number: 12 digits, the last two are the others mod 97. */
export const spanishSocialSecurityValid = (id: string): boolean =>
  /^\d{12}$/.test(id) && (remainder(id.slice(0, 10), 97) === Number(id.slice(10)) || (id[2] === '0' && remainder(id.slice(0, 2) + id.slice(3, 10), 97) === Number(id.slice(10))))

/** Netherlands, BSN: nine digits that pass the test of eleven. */
export const dutchBsnValid = (id: string): boolean => /^(?!0{9})\d{9}$/.test(id) && weighted(id, [9, 8, 7, 6, 5, 4, 3, 2, -1]) % 11 === 0

/** Poland, PESEL: date of birth (the century in the month), serial number, check digit. */
export function polishPeselValid(id: string): boolean {
  if (!/^\d{11}$/.test(id) || !dayExists(Number(id.slice(4, 6)), Number(id.slice(2, 4)) % 20)) return false
  return weighted(id, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3, 1]) % 10 === 0
}

/** Poland, tax number (NIP). */
export const polishNipValid = (id: string): boolean => /^(?!0{10})\d{10}$/.test(id) && weighted(id, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === digitAt(id, 9)

/** Poland, identity card: three letters, a check digit and five digits. */
export function polishIdentityCardValid(id: string): boolean {
  if (!/^[A-Z]{3}\d{6}$/.test(id)) return false
  return [7, 3, 1, 9, 7, 3, 1, 7, 3].reduce((sum, weight, i) => sum + (i < 3 ? id.charCodeAt(i) - 55 : digitAt(id, i)) * weight, 0) % 10 === 0
}

/** United Kingdom, national insurance number: the letters that are given out. */
export const nationalInsuranceNumberValid = (id: string): boolean => /^(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\d{6}[A-D]$/.test(id)

/** United Kingdom, unique taxpayer reference: ten digits, the first one checks the others. */
export const britishTaxReferenceValid = (id: string): boolean => /^\d{10}$/.test(id) && '21987654321'[weighted(id.slice(1), [6, 7, 8, 9, 10, 5, 4, 3, 2]) % 11] === id[0]

/** United Kingdom, NHS number: ten digits, mod 11. */
export const nhsNumberValid = (id: string): boolean => /^(?!0{10})\d{10}$/.test(id) && (11 - (weighted(id, [10, 9, 8, 7, 6, 5, 4, 3, 2]) % 11)) % 11 === digitAt(id, 9)

/** Ireland, personal public service number: seven digits, a check letter, and mostly one more letter. */
export function irishPpsNumberValid(id: string): boolean {
  if (!/^\d{7}[A-W][A-IW]?$/.test(id)) return false
  const second = id[8] === undefined || id[8] === 'W' ? 0 : id.charCodeAt(8) - 64
  return 'WABCDEFGHIJKLMNOPQRSTUV'[(weighted(id, [8, 7, 6, 5, 4, 3, 2]) + second * 9) % 23] === id[7]
}

const VERHOEFF_D = ['0123456789', '1234067895', '2340178956', '3401289567', '4012395678', '5987604321', '6598710432', '7659821043', '8765932104', '9876543210']
const VERHOEFF_P = ['0123456789', '1576283094', '5803796142', '8916043527', '9453126870', '4286573901', '2793806415', '7046913258']
/** India, Aadhaar: twelve digits, not starting with 0 or 1, and the check digit of Verhoeff. */
export function indianAadhaarValid(id: string): boolean {
  if (!/^[2-9]\d{11}$/.test(id)) return false
  let c = 0
  for (let i = 0; i < 12; i++) c = Number(VERHOEFF_D[c]![Number(VERHOEFF_P[i % 8]![Number(id[11 - i])])])
  return c === 0
}

/** USA, individual taxpayer number: a 9, and in the middle the numbers that are given out. */
export const taxpayerNumberValid = (id: string): boolean => /^9\d{2}(?:5\d|6[0-5]|7\d|8[0-8]|9[0-24-9])\d{4}$/.test(id)

/** USA, routing number of a bank: nine digits with the weights 3, 7, 1. */
export const routingNumberValid = (id: string): boolean => /^(?:0\d|1[0-2]|2[1-9]|3[0-2]|6[1-9]|7[0-2]|80)\d{7}$/.test(id) && weighted(id, [3, 7, 1, 3, 7, 1, 3, 7, 1]) % 10 === 0

/** The European card for health insurance, and national ones with the same number: 80, the country, 15 digits with Luhn. */
export const healthCardValid = (id: string): boolean => /^80\d{18}$/.test(id) && luhnValid(id)

/** Belgium, national register number: date of birth, serial number, 97 less the remainder (a 2 in front since 2000). */
export function belgianRegisterNumberValid(id: string): boolean {
  if (!/^\d{11}$/.test(id) || Number(id.slice(2, 4)) > 12 || Number(id.slice(4, 6)) > 31) return false
  const check = Number(id.slice(9))
  return 97 - remainder(id.slice(0, 9), 97) === check || 97 - remainder(`2${id.slice(0, 9)}`, 97) === check
}

/** Sweden, personal number of ten or twelve digits: date of birth (60 added to the day for some) and Luhn. */
export function swedishPersonalNumberValid(id: string): boolean {
  const short = id.slice(-10)
  if (!/^\d{10}$/.test(short)) return false
  const day = Number(short.slice(4, 6))
  return dayExists(day > 60 ? day - 60 : day, Number(short.slice(2, 4))) && luhnValid(short)
}

/** China: a region, the date of birth, three digits and a check digit that can be X (GB 11643, ISO 7064 MOD 11-2). */
export function chineseIdValid(id: string): boolean {
  if (!/^[1-8]\d{5}(?:19|20)\d{9}[\dX]$/.test(id) || !dayExists(Number(id.slice(12, 14)), Number(id.slice(10, 12)))) return false
  let rest = 0
  for (let i = 0; i < 17; i++) rest = ((rest + digitAt(id, i)) * 2) % 11
  return id[17] === '10X98765432'[rest]
}

/** Brazil, CPF: two check digits. */
export function brazilianCpfValid(id: string): boolean {
  if (!/^(?!(\d)\1{10})\d{11}$/.test(id)) return false
  const digit = (length: number) => {
    let sum = 0
    for (let i = 0; i < length; i++) sum += digitAt(id, i) * (length + 1 - i)
    return ((sum * 10) % 11) % 10
  }
  return digit(9) === digitAt(id, 9) && digit(10) === digitAt(id, 10)
}

/** An IPv4 address, each part without a leading zero, as four numbers, or null. */
export function ipv4Parts(text: string): [number, number, number, number] | null {
  const parts = text.split('.')
  if (parts.length !== 4 || !parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)) return null
  return parts.map(Number) as [number, number, number, number]
}
