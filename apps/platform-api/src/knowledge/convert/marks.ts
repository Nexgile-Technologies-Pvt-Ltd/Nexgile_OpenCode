/**
 * Marks that a converter puts into a file's text before the text becomes Markdown (DRD-2): single characters that no
 * file can hold (`withoutMarks` takes them out of what is read), so that neither HTML nor Markdown escapes them. They
 * become words at the end (`renderMarks`), when it is known where in the Markdown each one stands.
 */

/** Unicode's characters for a program's own use inside itself, U+FDD0 to U+FDEF; XML allows them. */
const mark = (n: number) => String.fromCharCode(0xfdd0 + n)
export const STRUCK_START = mark(0)
export const STRUCK_END = mark(1)
/** Around a table that stands in a cell of another one (`html-markdown.ts`). */
export const TABLE_START = mark(8)
export const TABLE_END = mark(9)
export const ROW_START = mark(10)
export const CELL_START = mark(11)
export const CELL_TEXT = mark(12)
export const CELL_END = mark(13)

const ANY_MARK = /[\uFDD0-\uFDEF]/g
/** The same characters written as `&#xFDD0;` or `&#64976;`. */
const ANY_MARK_REFERENCE = /&#(?:x0*fd[de][0-9a-f]|0*6(?:49(?:7[6-9]|[89]\d)|500[0-7]));/gi

/** XML or HTML text without any character this module uses. */
export const withoutMarks = (text: string): string => text.replace(ANY_MARK, '').replace(ANY_MARK_REFERENCE, '')

/** The Markdown with every mark as words. A space just inside a mark stands outside of it, once. */
export function renderMarks(markdown: string): string {
  return markdown
    .replace(/(^|.)[ \t]*(\uFDD0)[ \t]+/gm, (_, before: string, mark: string) => (before ? `${before} ${mark}` : mark))
    .replace(/[ \t]+(\uFDD1)[ \t]*(?=(.?))/g, (_, mark: string, after: string) => (after ? `${mark} ` : mark))
    .replaceAll(STRUCK_START, '~~')
    .replaceAll(STRUCK_END, '~~ (removed)')
    .replace(ANY_MARK, '')
}
