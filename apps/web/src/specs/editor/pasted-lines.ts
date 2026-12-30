/**
 * Plain text from a PDF, a mail or a text file (EDT-5), whose lines are those of a page and not of the text:
 *
 * - **A sentence that a page broke in two** is one again: "kept for\n21 days" would paste as two paragraphs, and a rule cut in the middle
 *   is no rule. Only where it cannot be read otherwise: the line before is long and ends without a full stop, and the next one goes on with a
 *   small letter or a number, or all lines of a paragraph are as wide as the page.
 * - **Bullets that are characters** (`•`, `▪`, Word's `o`) become Markdown's, one in the other as they are indented.
 * - The line end behind the last line goes, and an address that Outlook or Google wrapped leads where it says (`straightAddress`).
 *
 * Text in a block of code stays as it is, and so does all of it with Ctrl+Shift+V.
 */
import { straightAddresses } from '@nexgile/ui/straight-address'

/** A line of a page has at least as many characters; shorter ones are an address, a poem, a list of names. */
const PAGE_LINE = 40
const WIDEST = 160

const BLOCK_START = /^\s*(?:#{1,6}\s|[-*+]\s|[•‣◦▪●○■]\s|\(?(?:\d{1,3}|[a-z])[.)]\s|>|\||```|~~~|<|:?-{3,})/i
const SENTENCE_END = /[.!?:;…]["'”’»)\]]*$/
/** Words with spaces between them, not an address, cells or a file of commas. */
const isProse = (line: string) => /\S\s+\S+\s+\S/.test(line) && !/\t|\p{L}[,;]\p{L}/u.test(line)
const ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)/i
const GOES_ON = /^(?:\p{Ll}|\d(?!\d*[.)]\s)|[(„“"][\p{Ll}\d])/u

/** Whether `next` goes on with the sentence that the page's width broke at the end of `line`. */
function isBroken(line: string, next: string): boolean {
  const before = line.trimEnd()
  const after = next.trim()
  return before.length >= PAGE_LINE && before.length <= WIDEST && after !== '' && !SENTENCE_END.test(before) && !BLOCK_START.test(next) && !/^\s*(?:#{1,6}\s|\||>|<)/.test(before) && isProse(before) && GOES_ON.test(after) && !ADDRESS.test(after)
}

/** Whether all lines but the last are as wide as one page, and one of them breaks a sentence. */
function isPageWide(lines: readonly string[]): boolean {
  if (lines.length < 3) return false
  const long = lines.slice(0, -1).map(line => line.trim().length)
  const width = Math.max(...long)
  return width >= PAGE_LINE && width <= WIDEST && Math.max(width, lines.at(-1)!.trim().length) === width && long.every(length => length >= width * 0.75) && lines.slice(1).every(line => !BLOCK_START.test(line) && !/^\s/.test(line)) && lines.some((line, i) => i > 0 && isBroken(lines[i - 1]!, line))
}

function joined(line: string, next: string): string {
  const before = line.trimEnd()
  // a word with a hyphen at the end of the line
  return /\p{L}-$/u.test(before) ? before + next.trim() : `${before} ${next.trim()}`
}

function joinBroken(lines: readonly string[]): string[] {
  const read: string[] = []
  let fence = false
  for (let at = 0; at < lines.length; ) {
    let end = at
    while (end < lines.length && lines[end]!.trim() !== '') end += 1
    const paragraph = lines.slice(at, end)
    const wide = !fence && !paragraph.some(line => /^\s*(?:```|~~~)/.test(line)) && isPageWide(paragraph)
    for (const [i, line] of paragraph.entries()) {
      const isFence = /^\s*(?:```|~~~)/.test(line)
      if (i > 0 && !fence && !isFence && (wide || isBroken(paragraph[i - 1]!, line))) read.push(joined(read.pop()!, line))
      else read.push(line)
      if (isFence) fence = !fence
    }
    while (end < lines.length && lines[end]!.trim() === '') {
      read.push(lines[end]!)
      end += 1
    }
    at = end
  }
  return read
}

const BULLET = /^([ \t]*)([•‣◦▪●○■·\uf0b7\uf0a7]|o(?=\t))[ \t]+(?=\S)/

/** Typed bullets as Markdown's. Without bullets of characters nothing is one: `o` alone is a word. */
function readBullets(lines: readonly string[]): string[] {
  if (!lines.some(line => BULLET.test(line) && !/^[ \t]*[o·]/.test(line))) return [...lines]
  const seen: string[] = []
  const indents = [...new Set(lines.flatMap(line => BULLET.exec(line)?.[1]!.replace(/\t/g, '    ').length ?? []))].sort((a, b) => a - b)
  return lines.map(line => {
    const bullet = BULLET.exec(line)
    if (!bullet) return line
    if (!seen.includes(bullet[2]!)) seen.push(bullet[2]!)
    const depth = indents.length > 1 ? indents.indexOf(bullet[1]!.replace(/\t/g, '    ').length) : seen.indexOf(bullet[2]!)
    return `${'  '.repeat(depth)}- ${line.slice(bullet[0].length)}`
  })
}

/** Pasted plain text with its lines as the text has them; the text itself where there is nothing to change. */
export function readableLines(text: string): string {
  // the end of the last line is no line of its own: it would stay as an empty paragraph
  const straight = straightAddresses(/\S/.test(text) ? text.replace(/[\r\n]+$/, '') : text)
  if (!/[\r\n]/.test(straight) && !BULLET.test(straight)) return straight
  const lines = straight.split(/\r\n?|\n/)
  const read = readBullets(joinBroken(lines))
  return read.length === lines.length && read.every((line, i) => line === lines[i]) ? straight : read.join('\n')
}
