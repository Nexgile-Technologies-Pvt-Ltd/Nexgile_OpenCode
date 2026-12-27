/**
 * The passage of a document that a statement of an answer comes from.
 *
 * An agent links a statement to it: `[30 September 2027](<contracts/Brightpack.pdf#quote=ends on 30 September 2027>)`.
 * The quote is what the document says, word for word, with `…` between two places. The app looks for it in the
 * document itself, so a quote that is not there is seen: `findPassage` answers null, and the person is told.
 */

export interface PassageTarget {
  path: string
  /** The words of the document, without the address's `%20` */
  quote?: string
  /** The page the link names, from 1 */
  page?: number
}

/** `#page=9&quote=…` (the quote is last and takes everything), or `#:~:text=…`, the browsers' own way to name a text. */
const PASSAGE = /^([^#]+)#(?:page=(\d{1,5}))?(?:&?quote=(.+)|:~:text=(.+))?$/is

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    // A quote with a percent sign of its own ("5 % of")
    return text.replace(/%20/g, ' ')
  }
}

/** The file and the passage of a link; null for a link that names no passage. */
export function splitPassage(target: string): PassageTarget | null {
  const match = PASSAGE.exec(target)
  if (!match) return null
  const [, path, page, quote, fragment] = match
  // `text=prefix-,start,end,-suffix`: a stretch by its two ends, and what stands around it
  const words = (quote !== undefined ? decoded(quote) : fragment?.split(',').filter(part => !/^-|-$/.test(part)).map(decoded).join(' … '))?.trim()
  const number = Number(page)
  if (!words && !number) return null
  return { path: path!, ...(words ? { quote: words } : {}), ...(number ? { page: number } : {}) }
}

/** A Markdown link, its address in `<…>` or bare. */
const LINK = /\[((?:[^[\]\\]|\\.)*)\]\((?:<([^<>\n]*)>|([^()\s]*))\)/g

/** Whether an answer says of a statement which words of a document it comes from. */
export function namesPassages(markdown: string): boolean {
  return Array.from(markdown.matchAll(LINK)).some(link => !!splitPassage(link[2] ?? link[3]!)?.quote)
}

/** An answer without its links to passages, for where the documents are not at hand: only the words stay. */
export function withoutPassages(markdown: string): string {
  return markdown.replace(LINK, (link, words: string, inBrackets?: string, bare?: string) => (splitPassage(inBrackets ?? bare!)?.quote ? words : link))
}

/** A stretch of a text: from `start` up to, not including, `end`. */
export interface TextRange {
  start: number
  end: number
}

const LETTER = /\p{L}/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
const DIGIT = /\p{N}/u
/** What two copies of the same words may differ in: spaces, line breaks, invisible characters and Markdown's signs. */
const LEFT_OUT = /[\s\p{Cf}*_|\\`]/u
const DASH = /[‐‑‒–—―−-]/u

/** The characters that count, each with its place in `text`. */
function essence(text: string): { chars: string[]; at: number[] } {
  const chars: string[] = []
  const at: number[] = []
  let index = 0
  for (const original of text) {
    // `ﬁ` is two letters, and so on
    for (const char of original.normalize('NFKC').toLowerCase()) {
      if (LEFT_OUT.test(char)) continue
      chars.push(DASH.test(char) ? '-' : /[‘’‚‛′`´]/.test(char) ? "'" : /[“”„‟″«»]/.test(char) ? '"' : char)
      at.push(index)
    }
    index += original.length
  }
  // A word divided at the end of a line has a hyphen that the quote may leave out, so none inside a word counts
  const kept = chars.flatMap((char, i) => char === '-' && LETTER.test(chars[i - 1] ?? '') && LETTER.test(chars[i + 1] ?? '') ? [] : [i])
  return { chars: kept.map(i => chars[i]!), at: kept.map(i => at[i]!) }
}

/** Whether a stretch cuts a word or a number in two: "5 %" is not in "15 %", nor in "1.5 %". */
function cutsAWord(text: string, start: number, end: number): boolean {
  const before = text[start - 1] ?? ''
  const after = text[end] ?? ''
  if (LETTER_OR_DIGIT.test(text[start]!) && LETTER_OR_DIGIT.test(before)) return true
  if (LETTER_OR_DIGIT.test(text[end - 1]!) && LETTER_OR_DIGIT.test(after)) return true
  if (DIGIT.test(text[start]!) && /[.,]/.test(before) && DIGIT.test(text[start - 2] ?? '')) return true
  return DIGIT.test(text[end - 1]!) && /[.,]/.test(after) && DIGIT.test(text[end + 1] ?? '')
}

/** So long that it is no accident when a document has it with words run together, as some PDFs do. */
const LONG_ENOUGH = 24

/**
 * Where `text` has the words of `quote`: a stretch for each of its parts, in the document's order. Null when one of
 * them is not there. Spaces, line breaks, the kind of quotation marks and dashes, and capitals do not count; every
 * other character does.
 */
export function findPassage(text: string, quote: string): TextRange[] | null {
  const inText = essence(text)
  const joined = inText.chars.join('')
  // `chars` may hold characters of two code units: their places in `joined`
  const places: number[] = []
  for (const [i, char] of inText.chars.entries()) for (let unit = 0; unit < char.length; unit += 1) places.push(i)

  const parts = quote.split(/\s*(?:\[\s*)?(?:…|\.{3,})(?:\s*\])?\s*/).map(part => essence(part).chars.join('')).filter(Boolean)
  if (parts.length === 0) return null

  const found: TextRange[] = []
  let from = 0
  for (const part of parts) {
    let range: TextRange | null = null
    let runTogether: { range: TextRange; next: number } | null = null
    for (let at = joined.indexOf(part, from); at >= 0; at = joined.indexOf(part, at + 1)) {
      const first = inText.at[places[at]!]!
      const last = inText.at[places[at + part.length - 1]!]!
      const candidate = { start: first, end: last + (text.codePointAt(last)! > 0xffff ? 2 : 1) }
      if (!cutsAWord(text, candidate.start, candidate.end)) {
        range = candidate
        from = at + part.length
        break
      }
      if (part.length >= LONG_ENOUGH) runTogether ??= { range: candidate, next: at + part.length }
    }
    if (!range && runTogether) {
      range = runTogether.range
      from = runTogether.next
    }
    if (!range) return null
    found.push(range)
  }
  return found
}

export interface TextPiece {
  text: string
  marked: boolean
}

/** `text` in pieces, those of the passage marked. `offset`: where `text` begins in the text the ranges count from. */
export function markedPieces(text: string, ranges: readonly TextRange[], offset = 0): TextPiece[] {
  const pieces: TextPiece[] = []
  let at = 0
  for (const range of ranges) {
    const start = Math.max(at, Math.min(text.length, range.start - offset))
    const end = Math.max(start, Math.min(text.length, range.end - offset))
    if (end === start) continue
    if (start > at) pieces.push({ text: text.slice(at, start), marked: false })
    pieces.push({ text: text.slice(start, end), marked: true })
    at = end
  }
  if (at < text.length) pieces.push({ text: text.slice(at), marked: false })
  return pieces
}

/** What is around the passage of a long text: whole lines, `room` characters on each side. */
export function aroundPassage(text: string, ranges: readonly TextRange[], room = 1200): TextRange {
  const first = ranges[0]?.start ?? 0
  const last = ranges.at(-1)?.end ?? 0
  const start = first <= room ? 0 : text.indexOf('\n', first - room) + 1
  const end = text.length - last <= room ? text.length : text.lastIndexOf('\n', last + room)
  return {
    // One endless line: cut where it is
    start: start === 0 || start > first ? Math.max(0, first - room) : start,
    end: end < last ? Math.min(text.length, last + room) : end,
  }
}
