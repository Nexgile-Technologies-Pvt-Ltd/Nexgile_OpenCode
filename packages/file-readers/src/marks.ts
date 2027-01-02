/**
 * Marks that a converter puts into a file's text before the text becomes Markdown (DRD-2): single characters that no
 * file can hold (`withoutMarks` takes them out of what is read), so that neither HTML nor Markdown escapes them. They
 * become words at the end (`renderMarks`), when it is known where in the Markdown each one stands.
 */

/** Unicode's characters for a program's own use inside itself, U+FDD0 to U+FDEF; XML allows them. */
const mark = (n: number) => String.fromCharCode(0xfdd0 + n)
export const STRUCK_START = mark(0)
export const STRUCK_END = mark(1)
/** An open tracked change, ended by `CHANGE_END`. */
export const CHANGE_START = { inserted: mark(2), deleted: mark(3), movedFrom: mark(4), movedTo: mark(5) } as const
export type ChangeKind = keyof typeof CHANGE_START
export const CHANGE_END = mark(6)
/** Around the index of a comment, or of another text beside the file's own, where its paragraph ends (`commentMark`). */
const COMMENT_START = mark(7)
const COMMENT_END = mark(14)
/** Around a table that stands in a cell of another one (`html-markdown.ts`). */
export const TABLE_START = mark(8)
export const TABLE_END = mark(9)
export const ROW_START = mark(10)
export const CELL_START = mark(11)
export const CELL_TEXT = mark(12)
export const CELL_END = mark(13)

/** Around the index of a picture (`pictures.ts`), which numbers them when the whole text is there. */
export const PICTURE_START = mark(15)
export const PICTURE_END = mark(16)
/** Around words that a person who opens the file does not see (SRC-16). They stay in the converter's text: `leaveOut` (left-out/) takes the words out before they are stored. */
export const UNSEEN_START = mark(17)
export const UNSEEN_END = mark(18)
/** In front of a sign of a PDF that is the point of a list when a line begins with it (`pdf-points.ts`). */
export const POINT = mark(19)

const ANY_MARK = /[\uFDD0-\uFDEF]/g
/** The same characters written as `&#xFDD0;` or `&#64976;`. */
const ANY_MARK_REFERENCE = /&#(?:x0*fd[de][0-9a-f]|0*6(?:49(?:7[6-9]|[89]\d)|500[0-7]));/gi

/** XML or HTML text without any character this module uses. */
export const withoutMarks = (text: string): string => text.replace(ANY_MARK, '').replace(ANY_MARK_REFERENCE, '')

export const commentMark = (index: number): string => `${COMMENT_START}${index}${COMMENT_END}`
const COMMENT_MARKS = new RegExp(`${COMMENT_START}(\\d+)${COMMENT_END}`, 'g')
/** The text of a merged cell for the second place it covers: a comment is written once. */
export const withoutComments = (text: string): string => text.replace(COMMENT_MARKS, '')

const WORDS: Readonly<Record<string, string>> = {
  [STRUCK_START]: '~~',
  [STRUCK_END]: '~~ (removed)',
  [CHANGE_START.inserted]: '[inserted: ',
  [CHANGE_START.deleted]: '[deleted: ',
  [CHANGE_START.movedFrom]: '[moved away from here: ',
  [CHANGE_START.movedTo]: '[moved here: ',
  [CHANGE_END]: ']',
}
const STARTS = `${STRUCK_START}${UNSEEN_START}${Object.values(CHANGE_START).join('')}`
const ENDS = `${STRUCK_END}${UNSEEN_END}${CHANGE_END}`
/** The marks that `renderMarks` leaves for the step after it. */
const KEPT = new Set([PICTURE_START, PICTURE_END, UNSEEN_START, UNSEEN_END])
const SPACE_AFTER_START = new RegExp(`(^|(?![ \\t]).)[ \\t]*([${STARTS}]+)[ \\t]+`, 'gm')
const SPACE_BEFORE_END = new RegExp(`(?<![ \\t])[ \\t]+([${ENDS}]+)[ \\t]*(?=(.?))`, 'g')

/**
 * The Markdown with every mark as words. A space just inside a mark stands outside of it, once. A comment (`comments`,
 * by the index of its mark) stands on a line of its own after its paragraph or heading, and beside the text in a table
 * or a list, where a line of its own would end them.
 */
export function renderMarks(markdown: string, comments: readonly string[] = []): string {
  const text = markdown
    .replace(SPACE_AFTER_START, (_, before: string, marks: string) => (before ? `${before} ${marks}` : marks))
    .replace(SPACE_BEFORE_END, (_, marks: string, after: string) => (after ? `${marks} ` : marks))
    .replace(ANY_MARK, (m) => WORDS[m] ?? m)
  const commented = comments.length === 0 ? text : text.split('\n').map((line) => (line.includes(COMMENT_START) ? commentedLine(line, comments) : line)).join('\n')
  return withoutComments(commented).replace(ANY_MARK, (m) => (KEPT.has(m) ? m : ''))
}

function commentedLine(line: string, comments: readonly string[]): string {
  const inTable = line.startsWith('|')
  if (inTable || /^(\s|[*]\s|\d+\.\s)/.test(line)) {
    const beside = (text: string) => text.replaceAll('\n\n- ', ' ').replaceAll('\n- ', '; ').replaceAll('\n\n', ' ')
    return line.replace(COMMENT_MARKS, (_, i: string) => ` ${inTable ? beside(comments[Number(i)] ?? '').replaceAll('|', '\\|') : beside(comments[Number(i)] ?? '')}`)
  }
  const found = [...line.matchAll(COMMENT_MARKS)].map((m) => comments[Number(m[1])] ?? '')
  return [withoutComments(line).trimEnd(), ...found].filter((part) => part !== '').join('\n\n')
}
