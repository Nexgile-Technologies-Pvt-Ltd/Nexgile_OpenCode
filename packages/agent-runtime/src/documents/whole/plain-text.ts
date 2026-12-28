/**
 * The text of a converted file without the signs that only draw it: `**3673 4820**` in the middle of an account number is no part of the
 * number, and `INV\_2026` is `INV_2026`. An agent copies what it reads into what it gives, and the checks of the content look for whole
 * numbers and names. Headings, tables, lists and what is struck out stay.
 */
const FROM_PAGES: readonly string[] = [
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'text/html', 'message/rfc822', 'application/vnd.ms-outlook',
]
/** Only the readers of pages write such signs. In the text of all others they are the file's own. */
export const hasSigns = (type: string): boolean => FROM_PAGES.includes(type)

const BOLD = /(?<!\\)\*\*(?=[^\s*])([^\n]{0,1000}?[^\s\\*])\*\*/g
const ITALIC = /(?<![\\\p{L}\p{N}_])_(?=[^\s_])([^_\n]{0,1000}[^\s_\\])_(?![\p{L}\p{N}_])/gu
/** The bar stays as it is: in a table it stands inside a cell. */
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!>~=])/g

/** One block of the text, when it is known what is a heading. */
export function plainText(block: string): string {
  let isCode = false
  return block.split('\n').map((line) => {
    if (/^\s*(?:```|~~~)/.test(line)) isCode = !isCode
    return isCode ? line : line.replace(BOLD, '$1').replace(ITALIC, '$1').replace(ESCAPED, '$1')
  }).join('\n')
}
