/** What the numbers are called, and how they are written plainly. Without the checks: a form in a browser needs no more, and the Runtime checks what it sends. */
import { asTyped, withoutStrange } from '../../signs/index.ts'

/** The names are the values of `format` in a package. */
export const CHECKED_NUMBERS = ['iban', 'bic', 'routing-number', 'vat-id', 'gtin'] as const
export type CheckedNumber = (typeof CHECKED_NUMBERS)[number]
export const isCheckedNumber = (format: string | undefined): format is CheckedNumber => (CHECKED_NUMBERS as readonly (string | undefined)[]).includes(format)
/** One that is made up, and right. */
export const NUMBER_EXAMPLES: Readonly<Record<CheckedNumber, string>> = {
  iban: 'DE89370400440532013000', bic: 'BANKDEFFXXX', 'routing-number': '021000021', 'vat-id': 'DE123456788', gtin: '4012345678901',
}
/** What people write in front of it. */
const IN_FRONT: Readonly<Record<CheckedNumber, RegExp>> = {
  iban: /^IBAN[ :.-]*(?=[A-Z]{2}[ .-]*\d)/, bic: /^(?:BIC|SWIFT)(?:[ /-]*(?:BIC|SWIFT|CODE))*[ :.-]+/, 'routing-number': /^(?:(?:ABA|RTN|ROUTING|TRANSIT|NUMBER|NO)\b[ :.-]*){1,5}/,
  'vat-id': /^(?:USt-?IdNr\.?|USt-?ID|VAT(?: (?:ID|NO\.?|NUMBER))?|UID|TVA|IVA)[ :.-]+/i, gtin: /^(?:GTIN|EAN|UPC)(?:-?\d\d?(?=[ :]))?[ :.-]*/,
}

/**
 * The number as every system takes it: without spaces, dots, dashes and signs that nobody sees, in capitals, and without the word for it in front.
 * What is no such number comes back as it was, so that a message can show what somebody wrote.
 */
export function plainNumber(kind: CheckedNumber, text: string): string {
  const typed = asTyped(withoutStrange(text)).replace(/\s+/gu, ' ').trim().toUpperCase()
  const number = typed.replace(IN_FRONT[kind], '')
  // letters alone, so two words of a sentence would be one: only the groups in which banks write it
  if (kind === 'bic') return /^[A-Z0-9]{4} ?[A-Z]{2} ?[A-Z0-9]{2}(?: ?[A-Z0-9]{3})?$/.test(number) ? number.replaceAll(' ', '') : text
  const plain = number.replace(/[ ./\-\u2010-\u2015]/g, '')
  return /^[A-Z0-9+*]{1,40}$/.test(plain) && /\d/.test(plain) ? plain : text
}
