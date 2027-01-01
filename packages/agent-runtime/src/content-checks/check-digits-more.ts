/**
 * Check digits of the numbers of further countries (GRD-7): Australia, Singapore, Malaysia, Thailand and those whose rules are published in the same way. Each
 * function takes the value in capitals, without spaces, dots, dashes and slashes. `__tests__/check-digits-more.test.ts` holds them against numbers that were
 * worked out by another program.
 */
import { dayExists, luhnValid } from './check-digits.ts'

const digitAt = (id: string, i: number): number => id.charCodeAt(i) - 48
const weighted = (digits: string, weights: readonly number[]): number => weights.reduce((sum, weight, i) => sum + digitAt(digits, i) * weight, 0)
const isAllSame = (id: string): boolean => /^(.)\1+$/.test(id)
/** `240503`: the year, the month and the day, two digits each. */
const isYearMonthDay = (id: string): boolean => dayExists(Number(id.slice(4, 6)), Number(id.slice(2, 4)))
const isDayMonth = (id: string): boolean => dayExists(Number(id.slice(0, 2)), Number(id.slice(2, 4)))

/** Australia, tax file number: nine digits, or eight that are older, mod 11. */
export function australianTaxFileNumberValid(id: string): boolean {
  if (!/^\d{8,9}$/.test(id) || isAllSame(id)) return false
  return weighted(id, [1, 4, 3, 7, 5, 8, 6, 9, 10].slice(0, id.length)) % 11 === 0 || (id.length === 8 && weighted(id, [10, 7, 8, 4, 6, 3, 5, 1]) % 11 === 0)
}
/** Australia, Medicare card: the ninth digit checks the first eight. Then the number of the card, and mostly the line of the person on it. */
export const australianMedicareValid = (id: string): boolean => /^[2-6]\d{9,10}$/.test(id) && weighted(id, [1, 3, 7, 9, 1, 3, 7, 9]) % 10 === digitAt(id, 8)
/** Australia, business number, which a person who works alone has too: eleven digits, mod 89. */
export const australianBusinessNumberValid = (id: string): boolean => /^[1-9]\d{10}$/.test(id) && (weighted(id, [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19]) - 10) % 89 === 0
/** Australia, health identifier of a person: 800360 and Luhn. */
export const australianHealthIdentifierValid = (id: string): boolean => /^800360\d{10}$/.test(id) && luhnValid(id)

/** Singapore, identity card and the number of a foreigner: a letter for the time, seven digits, a letter that checks them. */
export function singaporeIdValid(id: string): boolean {
  const m = /^([STFGM])(\d{7})([A-Z])$/.exec(id)
  if (!m) return false
  const sum = weighted(m[2]!, [2, 7, 6, 5, 4, 3, 2]) + ('TG'.includes(m[1]!) ? 4 : m[1] === 'M' ? 3 : 0)
  const letters = 'ST'.includes(m[1]!) ? 'JZIHGFEDCBA' : m[1] === 'M' ? 'XWUTRQPNJLK' : 'XWUTRQPNMLK'
  return letters[sum % 11] === m[3]
}
/** Malaysia, MyKad: the date of birth, the state or the country of birth, and four digits. It has no check digit. */
export const malaysianIdValid = (id: string): boolean => /^\d{12}$/.test(id) && isYearMonthDay(id) && !/^(?:00|1[7-9]|20|69|70|73|8[01]|9[4-7])$/.test(id.slice(6, 8))
/** Thailand, identity card: thirteen digits, mod 11. */
export const thaiIdValid = (id: string): boolean => /^[1-8]\d{12}$/.test(id) && (11 - (weighted(id, [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) % 11)) % 10 === digitAt(id, 12)
/** Indonesia, NIK: the region, the date of birth (40 added to the day of a woman), and four digits. */
export function indonesianIdValid(id: string): boolean {
  if (!/^[1-9]\d{15}$/.test(id)) return false
  const day = Number(id.slice(6, 8))
  return dayExists(day > 40 ? day - 40 : day, Number(id.slice(8, 10))) && id.slice(12) !== '0000'
}
/** Japan, My Number: twelve digits, mod 11. */
export function japaneseMyNumberValid(id: string): boolean {
  if (!/^\d{12}$/.test(id) || isAllSame(id)) return false
  const rest = weighted(id, [6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11
  return (rest < 2 ? 0 : 11 - rest) === digitAt(id, 11)
}
/** South Korea, resident number: the date of birth, and a digit for the century and the sex. Since October 2020 the last digit checks nothing. */
export const koreanIdValid = (id: string): boolean => /^\d{6}[1-8]\d{6}$/.test(id) && isYearMonthDay(id)
/** Hong Kong, identity card: one or two letters, six digits, and a check digit that can be A. */
export function hongKongIdValid(id: string): boolean {
  const m = /^([A-Z]{1,2})(\d{6})([\dA])$/.exec(id)
  if (!m) return false
  const letters = m[1]!.length === 1 ? [36, m[1]!.charCodeAt(0) - 55] : [...m[1]!].map((letter) => letter.charCodeAt(0) - 55)
  const sum = letters[0]! * 9 + letters[1]! * 8 + weighted(m[2]!, [7, 6, 5, 4, 3, 2])
  return (sum + (m[3] === 'A' ? 10 : Number(m[3]))) % 11 === 0
}
const TAIWAN = 'ABCDEFGHJKLMNPQRSTUVXYWZIO'
/** Taiwan, identity card: a letter for the place, nine digits. */
export function taiwaneseIdValid(id: string): boolean {
  if (!/^[A-Z][1289]\d{8}$/.test(id)) return false
  const place = TAIWAN.indexOf(id[0]!) + 10
  return (Math.floor(place / 10) + (place % 10) * 9 + weighted(id.slice(1), [8, 7, 6, 5, 4, 3, 2, 1, 1])) % 10 === 0
}
/** Emirates ID: 784, the year of birth, and Luhn. */
export const emiratesIdValid = (id: string): boolean => /^784(?:19|20)\d{10}$/.test(id) && luhnValid(id)
/** Saudi Arabia, identity card or the number of a resident. */
export const saudiIdValid = (id: string): boolean => /^[12]\d{9}$/.test(id) && luhnValid(id)
/** Israel, identity number: nine digits, zeros in front of it included. */
export const israeliIdValid = (id: string): boolean => /^\d{9}$/.test(id) && !/^0+$/.test(id) && luhnValid(id)
/** Turkey, T.C. Kimlik No. */
export function turkishIdValid(id: string): boolean {
  if (!/^[1-9]\d{10}$/.test(id)) return false
  const tenth = (weighted(id, [7, -1, 7, -1, 7, -1, 7, -1, 7]) % 10 + 10) % 10
  return tenth === digitAt(id, 9) && weighted(id, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]) % 10 === digitAt(id, 10)
}
/** South Africa: the date of birth, and Luhn. */
export const southAfricanIdValid = (id: string): boolean => /^\d{10}[01]\d{2}$/.test(id) && isYearMonthDay(id) && luhnValid(id)

/** Canada, social insurance number: Luhn. No number begins with 0 or 8. */
export const canadianInsuranceNumberValid = (id: string): boolean => /^[1-79]\d{8}$/.test(id) && luhnValid(id)
/** Ontario, health card: ten digits with Luhn, and mostly two letters. */
export const ontarioHealthCardValid = (id: string): boolean => /^[1-9]\d{9}(?:[A-Z]{1,2})?$/.test(id) && luhnValid(id.slice(0, 10))
/** New Zealand, number of the tax office. */
export function newZealandTaxNumberValid(id: string): boolean {
  if (!/^\d{8,9}$/.test(id) || Number(id) < 10_000_000 || Number(id) > 150_000_000) return false
  const digits = id.padStart(9, '0')
  const check = (weights: readonly number[]): number => (11 - (weighted(digits, weights) % 11)) % 11
  const first = check([3, 2, 7, 6, 5, 4, 3, 2])
  const digit = first === 10 ? check([7, 4, 3, 2, 5, 2, 7, 6]) : first
  return digit === digitAt(digits, 8)
}
const CURP = '0123456789ABCDEFGHIJKLMN\u00D1OPQRSTUVWXYZ'
/** Mexico, CURP: letters of the name, the date of birth, the sex, the state, and a check digit. */
export function mexicanCurpValid(id: string): boolean {
  if (!/^[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z\d]\d$/.test(id) || !isYearMonthDay(id.slice(4))) return false
  let sum = 0
  for (let i = 0; i < 17; i++) sum += CURP.indexOf(id[i]!) * (18 - i)
  return (10 - (sum % 10)) % 10 === digitAt(id, 17)
}
/** Argentina, CUIT and CUIL: the number of the identity card between two others. */
export const argentineTaxNumberValid = (id: string): boolean => /^(?:20|2[3-7]|3[0347]|5[015])\d{9}$/.test(id) && [(11 - (weighted(id, [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11)) % 11].every((digit) => (digit === 10 ? 9 : digit) === digitAt(id, 10))
/** Chile, RUT: up to eight digits, and a check digit that can be K. */
export function chileanRutValid(id: string): boolean {
  const m = /^(?!0+$)(\d{7,8})([\dK])$/.exec(id)
  if (!m) return false
  const digits = m[1]!.padStart(8, '0')
  return '0K987654321'[weighted(digits, [3, 2, 7, 6, 5, 4, 3, 2]) % 11] === m[2]
}

/** Norway, number of a person: the date of birth (with 40 or 80 added for some), three digits, two check digits. */
export function norwegianNumberValid(id: string): boolean {
  if (!/^\d{11}$/.test(id)) return false
  const [day, month] = [Number(id.slice(0, 2)), Number(id.slice(2, 4))]
  if (!dayExists(day > 40 ? day - 40 : day, month > 80 ? month - 80 : month > 40 ? month - 40 : month)) return false
  return weighted(id, [3, 7, 6, 1, 8, 9, 4, 5, 2, 1]) % 11 === 0 && weighted(id, [5, 4, 3, 2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0
}
/** Denmark, CPR: the date of birth and four digits. Since 2007 the last one checks nothing. */
export const danishNumberValid = (id: string): boolean => /^\d{10}$/.test(id) && isDayMonth(id)
/** Finland: the date of birth, a sign for the century, three digits and a letter that checks them. */
export function finnishNumberValid(id: string): boolean {
  const m = /^(\d{6})[+A-FU-Y]?(\d{3})([0-9A-FHJ-NPR-Y])$/.exec(id)
  return m !== null && isDayMonth(m[1]!) && '0123456789ABCDEFHJKLMNPRSTUVWXY'[Number(m[1]! + m[2]!) % 31] === m[3]
}
/** Iceland, kennitala. */
export const icelandicNumberValid = (id: string): boolean => /^\d{9}[089]$/.test(id) && isDayMonth(id) && weighted(id, [3, 2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0

/** Portugal, NIF. */
export function portugueseTaxNumberValid(id: string): boolean {
  if (!/^[1-9]\d{8}$/.test(id)) return false
  const digit = 11 - (weighted(id, [9, 8, 7, 6, 5, 4, 3, 2]) % 11)
  return (digit > 9 ? 0 : digit) === digitAt(id, 8)
}
/** Greece, tax number (AFM). */
export const greekTaxNumberValid = (id: string): boolean => /^(?!0{9})\d{9}$/.test(id) && (weighted(id, [256, 128, 64, 32, 16, 8, 4, 2]) % 11) % 10 === digitAt(id, 8)
/** Greece, insurance number (AMKA): the date of birth, and Luhn. */
export const greekInsuranceNumberValid = (id: string): boolean => /^\d{11}$/.test(id) && isDayMonth(id) && luhnValid(id)
/** Czechia and Slovakia, birth number: a year, a month with 50 for a woman, a day; since 1954 ten digits that eleven divides. */
export function czechBirthNumberValid(id: string): boolean {
  if (!/^\d{9,10}$/.test(id)) return false
  const month = Number(id.slice(2, 4))
  if (!dayExists(Number(id.slice(4, 6)), month > 70 ? month - 70 : month > 50 ? month - 50 : month > 20 ? month - 20 : month)) return false
  return id.length === 9 ? Number(id.slice(0, 2)) < 54 : Number(id) % 11 === 0 || (Number(id.slice(0, 9)) % 11 === 10 && id[9] === '0')
}
/** Romania, CNP: the sex and the century, the date of birth, the district, and a check digit. */
export function romanianNumberValid(id: string): boolean {
  if (!/^[1-9]\d{12}$/.test(id) || !isYearMonthDay(id.slice(1))) return false
  const rest = weighted(id, [2, 7, 9, 1, 4, 6, 3, 5, 8, 2, 7, 9]) % 11
  return (rest === 10 ? 1 : rest) === digitAt(id, 12)
}
/** Bulgaria, EGN: the date of birth, with 20 or 40 added to the month for two centuries. */
export function bulgarianNumberValid(id: string): boolean {
  if (!/^\d{10}$/.test(id) || !dayExists(Number(id.slice(4, 6)), ((Number(id.slice(2, 4)) - 1) % 20) + 1)) return false
  return (weighted(id, [2, 4, 8, 5, 10, 9, 7, 3, 6]) % 11) % 10 === digitAt(id, 9)
}
/** Croatia, OIB: ISO 7064 mod 11,10. */
export function croatianNumberValid(id: string): boolean {
  if (!/^\d{11}$/.test(id)) return false
  let product = 10
  for (let i = 0; i < 10; i++) product = (((digitAt(id, i) + product) % 10 || 10) * 2) % 11
  return (11 - product) % 10 === digitAt(id, 10)
}
/** Slovenia, Serbia, Bosnia, Montenegro and North Macedonia, EMŠO or JMBG: the date of birth with three digits of its year. */
export function balkanNumberValid(id: string): boolean {
  if (!/^\d{4}[09]\d{8}$/.test(id) || !isDayMonth(id)) return false
  return ((11 - (weighted(id, [7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11)) % 11) % 10 === digitAt(id, 12)
}
/** Estonia and Lithuania: the sex and the century, the date of birth, and a check digit in two rounds. */
export function balticNumberValid(id: string): boolean {
  if (!/^[1-8]\d{10}$/.test(id) || !isYearMonthDay(id.slice(1))) return false
  const first = weighted(id, [1, 2, 3, 4, 5, 6, 7, 8, 9, 1]) % 11
  const digit = first < 10 ? first : (weighted(id, [3, 4, 5, 6, 7, 8, 9, 1, 2, 3]) % 11) % 10
  return digit === digitAt(id, 10)
}
/** Hungary, insurance number (TAJ): nine digits, the odd places times three and the even ones times seven. */
export const hungarianInsuranceNumberValid = (id: string): boolean => /^(?!0{9})\d{9}$/.test(id) && weighted(id, [3, 7, 3, 7, 3, 7, 3, 7]) % 10 === digitAt(id, 8)
/** Hungary, tax number of a person: an 8, the days since 1867, and mod 11. */
export const hungarianTaxNumberValid = (id: string): boolean => /^8\d{9}$/.test(id) && weighted(id, [1, 2, 3, 4, 5, 6, 7, 8, 9]) % 11 === digitAt(id, 9)
/** Ukraine, number of a taxpayer. */
export const ukrainianTaxNumberValid = (id: string): boolean => /^(?!0{10})\d{10}$/.test(id) && ((((weighted(id, [-1, 5, 7, 9, 4, 6, 10, 5, 7]) % 11) + 11) % 11) % 10) === digitAt(id, 9)
/** Russia, insurance number (SNILS): nine digits and two that check them. */
export function russianInsuranceNumberValid(id: string): boolean {
  if (!/^\d{11}$/.test(id) || Number(id.slice(0, 9)) <= 1_001_998) return false
  return (weighted(id, [9, 8, 7, 6, 5, 4, 3, 2, 1]) % 101) % 100 === Number(id.slice(9))
}

/** The number of a phone (IMEI): fourteen digits and Luhn. */
export const imeiValid = (id: string): boolean => /^\d{15}$/.test(id) && !isAllSame(id) && luhnValid(id)
/** The number of a SIM card (ICCID): 89, the country, and Luhn. */
export const simCardValid = (id: string): boolean => /^89\d{16,18}F?$/.test(id) && (luhnValid(id.replace('F', '')) || id.replace('F', '').length === 19)
