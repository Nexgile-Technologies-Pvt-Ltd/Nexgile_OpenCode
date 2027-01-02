/** The sums with which check digits are made. Each takes digits only, or letters and digits where it says so. */

const digit = (text: string, at: number): number => text.charCodeAt(at) - 48

/** The digits times their weights, added up. */
export const weighted = (digits: string, weights: readonly number[]): number => weights.reduce((sum, weight, at) => sum + weight * digit(digits, at), 0)

/** The remainder of a long number, digit by digit, so that no digit is lost. */
export function remainder(digits: string, by: number): number {
  let rest = 0
  for (let at = 0; at < digits.length; at++) rest = (rest * 10 + digit(digits, at)) % by
  return rest
}

/** ISO 7064 mod 97-10 over letters and digits, where A is 10 and Z is 35: 1 when the check digits fit. */
export const mod97 = (text: string): number => remainder([...text].map((sign) => (sign >= 'A' ? String(sign.charCodeAt(0) - 55) : sign)).join(''), 97)

/** The sum of Luhn: a multiple of ten when the last digit fits. */
export function luhn(digits: string): number {
  let sum = 0
  for (let at = 0; at < digits.length; at++) {
    const one = digit(digits, digits.length - 1 - at)
    sum += at % 2 === 0 ? one : one * 2 - (one > 4 ? 9 : 0)
  }
  return sum % 10
}

/** ISO 7064 mod 11,10: 1 when the last digit fits. */
export function mod11And10(digits: string): number {
  let check = 5
  for (let at = 0; at < digits.length; at++) check = (((check || 10) * 2) % 11 + digit(digits, at)) % 10
  return check
}
