/**
 * An IBAN proves itself: two of its digits are worked out from all the others (ISO 7064, mod 97-10), so one wrong sign never fits. The engine often is not
 * sure of the "02" in "DE02", because a zero looks like the letter O. When the whole number fits its check digits, every word of it is sure.
 */
import type { PageWord } from './words.ts'

/** The length of an IBAN by country (the SWIFT registry), as in `packages/shared/src/personal-data/checks.ts`: this package imports nothing of ours. */
const LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28,
  PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
}

/** Where the bank and the account are digits only, so no letter can be meant there. */
const ONLY_DIGITS = new Set(['AT', 'BE', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'HR', 'HU', 'IS', 'LT', 'NO', 'PL', 'PT', 'RS', 'SE', 'SI', 'SK'])
const DIGIT_OF: Readonly<Record<string, string>> = { O: '0', o: '0', Q: '0', D: '0', I: '1', l: '1', '|': '1', Z: '2', S: '5', B: '8' }

/** The remainder has to be 1, with the first four signs put to the end and each letter as two digits, A as 10. */
function fits(iban: string): boolean {
  let rest = 0
  for (let i = 0; i < iban.length; i++) {
    const value = Number.parseInt(iban[(i + 4) % iban.length]!, 36)
    if (Number.isNaN(value)) return false
    rest = (rest * (value > 9 ? 100 : 10) + value) % 97
  }
  return rest === 1
}

/** The same words, and sure where they are an IBAN that fits its check digits. A letter that can only be a digit there is written as one. */
export function provenAccounts(cell: readonly PageWord[]): PageWord[] {
  const words = [...cell]
  for (let from = 0; from < words.length; from++) {
    const country = /^\p{Lu}{2}/u.exec(words[from]!.text)?.[0] ?? ''
    const length = Object.hasOwn(LENGTHS, country) ? LENGTHS[country]! : 0
    let to = from
    let size = 0
    while (to < words.length && size < length) size += words[to++]!.text.length
    // a full stop or a comma after it is no part of it
    const extra = size === length + 1 && /[.,;]$/.test(words[to - 1]!.text) ? 1 : 0
    if (length === 0 || size - extra !== length) continue
    let at = 0
    const read = words.slice(from, to).map((word) => ({
      ...word,
      text: [...word.text].map((sign) => { const place = at++; return place > 1 && place < length && (place < 4 || ONLY_DIGITS.has(country)) ? (DIGIT_OF[sign] ?? sign) : sign }).join(''),
    }))
    if (!fits(read.map(({ text }) => text).join('').slice(0, length)) || read.every(({ isSure }) => isSure)) continue
    words.splice(from, read.length, ...read.map((word) => ({ ...word, isSure: true })))
    from = to - 1
  }
  return words
}
