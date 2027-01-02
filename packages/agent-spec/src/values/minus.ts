/**
 * Whether an amount in a text is below zero. Each program writes it in its own way: `-500.00`, the real minus sign of a PDF (`−500.00`), `-€500.00`, `EUR -500.00`, `500.00-`
 * in a list out of SAP, and `(500.00)` in a report of an accountant. Whoever reads one of them as plus makes money of a debt.
 */

export type Sign = 'minus' | 'plus' | 'unclear'

const MINUS = '[-−‑﹣－]'
const CURRENCY = String.raw`(?:\p{Sc}|[A-Z]{3}|[A-Z]{1,2}\p{Sc}|Fr\.?|kr\.?|zł|Kč)`
/** Nobody sees these. A program puts them around a number in Hebrew and Arabic. */
const UNSEEN = '[\\u061c\\u200b\\u200e\\u200f\\u2060\\u2066-\\u2069]*'
const GAP = '[ \\u00a0\\u2009\\u202f]?'
/** Nothing stands before it that it could belong to: `INV-500`, `10-500` and `2027-01` have no minus. `=` and `:` do not take it. */
const ALONE = String.raw`(?<![\p{L}\p{N}\p{M})\]._/%-])`
/** Right at the digits, or with only the currency in between. */
const BEFORE = new RegExp(`(?:${ALONE}|(?<=\\p{Sc}))${MINUS}${UNSEEN}(?:${CURRENCY}${GAP})?${UNSEEN}$`, 'u')
/** A dash with a gap can begin a line of a list, "–500" can be a dash before a plus, and `EUR-500` is written like `INV-500`. */
const PERHAPS_BEFORE = new RegExp(`(?:(?:${ALONE}(?:${MINUS}|[–—])|(?<![\\p{L}\\p{N}])[A-Z]{3}-)${GAP}(?:${CURRENCY}${GAP})?|(?:(?<![\\p{L}])(?:m[iíī]nus|mínusz|miinus|negative?|negativ|moins|menos|meno|abzüglich|less|eksi|минус|мінус|ناقص|سالب)|マイナス|[负負])${GAP}(?:${CURRENCY}${GAP})?)${UNSEEN}$`, 'iu')
/** `500.00-` and `500,00 EUR-`. `500,-` has no cents, and no minus. */
const BEHIND = new RegExp(`^${UNSEEN}(?:${GAP}${CURRENCY})?${MINUS}(?=$|[\\s,;|)"'\\]}])`, 'u')
/** How banks and bookkeepers say on which side it stands. Which of the two is below zero depends on whose book it is. */
const SIDE = new RegExp(`^${UNSEEN}(?:${GAP}${CURRENCY})?${GAP}(?:CR|DR|Cr|Dr|H|S)(?:\\.|(?![\\p{L}\\p{N}]))`, 'u')
const LONGEST = 16

/** `start` and `end`: where the digits stand, with the signs between them. */
export function signAt(text: string, start: number, end: number): Sign {
  const [before, behind] = [text.slice(Math.max(0, start - LONGEST), start), text.slice(end, end + LONGEST)]
  if (BEFORE.test(before)) return 'minus'
  if (BEHIND.test(behind)) return /[.,٫]\d{1,3}$/.test(text.slice(start, end)) ? 'minus' : 'unclear'
  if (PERHAPS_BEFORE.test(before) || SIDE.test(behind) || isInBrackets(before, behind)) return 'unclear'
  return 'plus'
}

const OPEN = new RegExp(`\\(${GAP}(?:${CURRENCY}${GAP})?${UNSEEN}$`, 'u')
const CLOSED = new RegExp(`^${UNSEEN}(?:${GAP}${CURRENCY})?${GAP}\\)`, 'u')
const isInBrackets = (before: string, behind: string): boolean => OPEN.test(before) && CLOSED.test(behind)

/** Whether both can say the same: what is unclear fits to each of them. */
export const fitsSign = (one: Sign, other: Sign): boolean => one === other || one === 'unclear' || other === 'unclear'
