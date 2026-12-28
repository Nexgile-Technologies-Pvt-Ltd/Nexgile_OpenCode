/**
 * Card numbers in a text: as people and shops write them (in one piece, `4-4-4-4`, `4-6-5`), of the length and with the
 * first digits of a card, and with a right check digit. So an order number or a column of prices is not taken for one.
 */
const WRITTEN = /\d{13,19}|\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}|\d{4}[ -]\d{6}[ -]\d{4,5}/g

/** The last digit fits the others (Luhn). */
function hasRightCheckDigit(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[digits.length - 1 - i]) * (i % 2 ? 2 : 1)
    sum += digit > 9 ? digit - 9 : digit
  }
  return sum % 10 === 0
}

/** Where card numbers stand in a text, as `[from, to)`. Every kind of space counts as one. */
export function cardNumbers(text: string): [from: number, to: number][] {
  const found: [number, number][] = []
  for (const match of text.replace(/\s/g, ' ').matchAll(WRITTEN)) {
    const from = match.index
    const to = from + match[0].length
    if (/\d/.test(text[from - 1] ?? '') || /\d/.test(text[to] ?? '')) continue
    const digits = match[0].replace(/\D/g, '')
    if (/^(?:4(?:\d{12}|\d{15}|\d{18})|(?:5[1-5]|2[2-7])\d{14}|3[47]\d{13}|3[068]\d{12}|35\d{14}|6\d{15,18})$/.test(digits) && hasRightCheckDigit(digits)) found.push([from, to])
  }
  return found
}
