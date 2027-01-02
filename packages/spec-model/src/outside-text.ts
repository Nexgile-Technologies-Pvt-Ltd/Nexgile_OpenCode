/**
 * NXT-1: the text of an entry that waits to be written into another system (docs/specs/outside-actions.md). What a person sees before
 * they say yes is what arrives there, letter for letter:
 *
 * - `visibleText` leaves nothing in it that a person cannot see: no letters without a shape, no signs that turn the direction, no
 *   spaces at the ends of a line. What is stored went through it, so what is shown did too.
 * - `literalMarkdown` writes the text for a system that reads Markdown so that every sign is itself there: no link behind other words,
 *   no comment that nobody sees, no picture, no command at the start of a line.
 *
 * Pure.
 */

/** Joins letters of some scripts and the parts of an emoji; anywhere else nobody sees it. */
const JOINERS = /(?<![\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\p{M}])[\u200C\u200D]|[\u200C\u200D](?![\p{L}\p{Extended_Pictographic}])/gu
/**
 * Signs without a shape: those that format, those of nobody, control characters but the line's end, the tags with which text can be
 * hidden behind an emoji, the variation selectors that carry data, and letters that look like nothing.
 */
const UNSEEN = /[^\P{Cf}\u200C\u200D]|[\p{Co}\p{Cn}\p{Cs}]|[^\P{Cc}\n\t]|[\u{E0100}-\u{E01EF}]|[\u034F\u115F\u1160\u17B4\u17B5\u2800\u3164\uFFA0\uFE00-\uFE0D]/gu

/** A text as everybody sees it: lines without spaces at their ends, and at most one empty line between two. */
export function visibleText(text: string): string {
  return text
    .toWellFormed()
    .replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, '\n')
    .replace(UNSEEN, '')
    .replace(JOINERS, '')
    .split('\n')
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
/** The same as one line: a title. */
export const visibleLine = (text: string): string => visibleText(text).replace(/\s+/gu, ' ')

/** An address between spaces that may stand as it is: what is a link there then leads where its words say. */
const ADDRESS = /(?<=^|[\s(])https?:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?(?:[/?#][A-Za-z0-9/.,=%+?&#_-]*(?<=[A-Za-z0-9/=]))?(?=\)?[.,:!?]*(?:\s|$))/g
const escaped = (words: string): string =>
  words
    .replace(/[\\`*_{}[\]<>|~$^=@]/g, '\\$&')
    .replace(/&(?=#?[A-Za-z0-9]{1,40};)/g, '\\&')
    // else a system makes a link of it by itself, with the signs in it that stand here before others
    .replace(/:(?=\/\/)/g, '\\:')
    .replace(/(?<=www)\./gi, '\\.')
/** What starts something at the start of a line: a list, a heading, a quotation, a line across, a command of GitLab. */
const started = (line: string): string => line.replace(/^([#+\-:/])/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')

/** Markdown that says exactly these words: `text` is one that `visibleText` made. */
export function literalMarkdown(text: string): string {
  let all = ''
  let before = ''
  for (const line of text.split('\n')) {
    let out = ''
    let at = 0
    for (const found of line.matchAll(ADDRESS)) {
      out += escaped(line.slice(at, found.index)) + found[0]
      at = found.index + found[0].length
    }
    out = started(out + escaped(line.slice(at)))
    // a line's end that counts: a backslash, but behind an address, which would take it in, two spaces
    const end = all === '' ? '' : line === '' || all.endsWith('\n') ? '\n' : /https?:\/\/\S+$/.test(before) ? '  \n' : '\\\n'
    all += end + out
    before = out
  }
  return all
}

/** Names that the other system tells about the text: whoever says yes sees them. */
export const tellsIn = (text: string): string[] => [...new Set([...text.matchAll(/(?<![\p{L}\p{N}_@./-])@[\p{L}\p{N}][\p{L}\p{N}_.-]{0,60}(?:\/[\p{L}\p{N}][\p{L}\p{N}_.-]{0,60})?/gu)].map((m) => m[0].replace(/[.-]+$/, '')))].slice(0, 20)
