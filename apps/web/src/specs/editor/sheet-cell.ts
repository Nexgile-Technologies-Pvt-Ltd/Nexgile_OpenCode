/**
 * What a copied cell says to a spreadsheet (EDT-5). Without it, a spreadsheet reads the words of a cell as if somebody had typed them: 123 of
 * `00123`, a day of `1-2` and `3/4`, 100000 of `1E5`, 1.1 of the version `1.10`, the last digits of a long number gone, and what somebody wrote as
 * `=HYPERLINK(…)` runs. None of that is seen in a long table, and nothing of it comes back.
 *
 * So a cell is a text, except where its words can only be a number. Excel reads the names with `x:` and `mso-`, LibreOffice those that begin
 * with `sd`; a program for letters or mail reads none of them.
 */

/** Excel keeps 15 digits of a number: what has more stays a text. */
const PLAIN = /^-?(?=(?:\.?\d){1,15}$)(?:0|[1-9]\d*)(?:\.(\d+))?$/

/** Digits in groups of three, with what stands between the groups and before the decimals. */
const GROUPED = { ',': /^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.(\d+))?$/, '.': /^-?[1-9]\d{0,2}(?:\.\d{3})+(?:,(\d+))?$/ } as const

/** `45%`, `12 €` and a day as `2027-01-31` are read the same way everywhere, and a sum needs them: as before, the spreadsheet decides. */
const SAME_EVERYWHERE = /^(?:\d{1,15}\s?[%$€£¥]|[$€£¥]\s?\d{1,15}|[12]\d{3}-[01]\d-[0-3]\d)$/

/** A text, in the words of LibreOffice. */
const TEXT = '1033;0;@'

interface Number {
  value: string
  decimals: number
  /** The sign between its thousands. */
  groups: ',' | '.' | null
}

/**
 * The number that `words` can only be. `1,200` and `1.200` are two numbers each: there it is the one of the reader's language, whose sign between
 * the thousands is `groups`, and a text where that language writes another sign.
 */
function numberOf(words: string, groups: string): Number | null {
  const digits = words.replace(/\D/g, '').length
  for (const sign of [',', '.'] as const) {
    const grouped = GROUPED[sign].exec(words)
    if (!grouped || digits > 15) continue
    const isSure = grouped[1] !== undefined || words.split(sign).length > 2
    if (!isSure && sign !== groups) return null
    return { value: words.replaceAll(sign, '').replace(',', '.'), decimals: grouped[1]?.length ?? 0, groups: sign }
  }
  const plain = PLAIN.exec(words)
  return plain ? { value: words, decimals: plain[1]?.length ?? 0, groups: null } : null
}

/** What a cell with these words gets: attributes, and the part of its style, whose single quotes stay as they are in the page. Nothing for an empty one. */
export function sheetCell(words: string, groups: string): { attributes: Record<string, string>; style: string } {
  const text = words.trim()
  if (text === '' || SAME_EVERYWHERE.test(text)) return { attributes: {}, style: '' }
  const number = numberOf(text, groups)
  if (!number) return { attributes: { 'x:str': '', sdnum: TEXT }, style: ";mso-number-format:'\\@'" }
  const format = `${number.groups ? '#,##' : ''}0${number.decimals > 0 ? `.${'0'.repeat(number.decimals)}` : ''}`
  // LibreOffice writes a number anew in the English way, also in a letter: what is written in the other way stays a text there
  const own: Record<string, string> = number.groups === '.' ? { sdnum: TEXT } : { sdval: number.value, sdnum: `1033;0;${format}` }
  return { attributes: { 'x:num': number.value, ...own }, style: `;mso-number-format:'${format.replace(/[.,#]/g, '\\$&')}'` }
}

/** A break in a cell: without it Excel makes two rows of it. */
export const SAME_CELL = 'mso-data-placement:same-cell'

/** The page around a table: Excel reads names with `x:` only where the page says whose they are. */
export const sheetPage = (body: string): string => `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body>${body}</body></html>`
