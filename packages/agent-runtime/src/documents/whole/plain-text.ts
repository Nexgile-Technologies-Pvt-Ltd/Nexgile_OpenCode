/**
 * The text of a converted file without the signs that only draw it: `**3673 4820**` in the middle of an account number is no part of the
 * number, and `INV\_2026` is `INV_2026`. An agent copies what it reads into what it gives, and the checks of the content look for whole
 * numbers and names. Headings, tables, lists and what is struck out stay, and so does code: the readers write nothing into it, and `\.` in a pattern is
 * another one than `.`.
 */
import { fences } from '@nexgile/agent-spec/documents'

const FROM_PAGES: readonly string[] = [
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'text/html', 'message/rfc822', 'application/vnd.ms-outlook',
]
/** Only the readers of pages write such signs. In the text of all others they are the file's own. */
export const hasSigns = (type: string): boolean => FROM_PAGES.includes(type)

const BOLD = /(?<!\\)\*\*(?=[^\s*])([^\n]{0,1000}?[^\s\\*])\*\*/g
const ITALIC = /(?<![\\\p{L}\p{N}_])_(?=[^\s_])([^_\n]{0,1000}[^\s_\\])_(?![\p{L}\p{N}_])/gu
/** The bar stays as it is: in a table it stands inside a cell. */
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!>~=])/g

/** A piece of code in a line. The mark that stands for one meanwhile is no sign of a text. */
const CODE = /(?<![\\`])(`{1,20})(?!`)[^\n]{1,1000}?(?<!`)\1(?!`)/g
const HELD = '\uE000'
const HELD_ONE = /\uE000(\d+)\uE000/g

/** One block of the text, when it is known what is a heading. */
export const plainText = (block: string): string => plainTextBut(block, () => false)

/** `isAsItIs`: lines that keep their signs. */
export function plainTextBut(block: string, isAsItIs: (line: string) => boolean): string {
  const kindOf = fences()
  return block.split('\n').map((line) => {
    if (kindOf(line) !== 'text' || isAsItIs(line)) return line
    const code: string[] = []
    const held = line.includes(HELD) ? line : line.replace(CODE, (one) => `${HELD}${code.push(one) - 1}${HELD}`)
    const text = held.replace(BOLD, '$1').replace(ITALIC, '$1').replace(ESCAPED, '$1')
    return code.length === 0 ? text : text.replace(HELD_ONE, (_, number: string) => code[Number(number)]!)
  }).join('\n')
}
