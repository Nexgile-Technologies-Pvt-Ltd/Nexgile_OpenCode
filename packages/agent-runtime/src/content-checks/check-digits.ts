/**
 * Check digits and number ranges of cards, IBANs and US social security numbers.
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
