/**
 * Cutting a file's Markdown into search chunks (SAG-02 step 5): by headings, each piece at most `maxChars`
 * characters, consecutive pieces of one section sharing `overlap` characters, every piece keeping the path of
 * headings above it (`headingPath`, and `headingText` = the path joined with ' > ', which the generated `tsv` column
 * indexes with the text).
 *
 * Headings are ATX (`# Title` to `###### Title`) and setext (a line under `===` or `---`), outside fenced code. A
 * section's text is cut at blank lines first, then a paragraph longer than a piece at a sentence end or a space
 * before the limit (a word longer than a piece is cut where it must be). A section without text after its heading
 * gives no chunk: its heading is part of the path of the sections under it.
 */

export const CHUNK_MAX_CHARS = 1500
export const CHUNK_OVERLAP_CHARS = 150

/**
 * Written after each `<` of a chunk's text and heading text as they are stored (`breakTags`), and dropped again
 * wherever the text is read (`unbreakTags`). PostgreSQL's text search parser reads `<DatePicker>` or `List<Order>` as
 * an HTML tag and indexes no word of it; U+001F, an ASCII control character, is a space to the parser in any locale,
 * so the words after `<` are indexed. A stored chunk is at most twice `CHUNK_MAX_CHARS` (the column allows 4,000).
 */
export const TAG_BREAK = '\u001F'

/** The text as `knowledge_chunks` stores it (any U+001F of the file goes first). */
export function breakTags(text: string): string {
  return text.replaceAll(TAG_BREAK, '').replaceAll('<', `<${TAG_BREAK}`)
}

/** A stored chunk's text as the file has it. */
export function unbreakTags(text: string): string {
  return text.replaceAll(TAG_BREAK, '')
}

export interface Chunk {
  ordinal: number
  headingPath: string[]
  headingText: string
  text: string
}

export interface ChunkOptions {
  maxChars?: number
  overlap?: number
}

/** A heading's text without its markers, emphasis kept as typed, at most 200 characters. */
function headingTitle(raw: string): string {
  return raw
    .replace(/\s+#+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
}

interface Section {
  path: string[]
  lines: string[]
}

/** The sections of `markdown`: each heading starts one; text before the first heading has an empty path. */
export function sectionsOf(markdown: string): Section[] {
  const lines = markdown.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').split('\n')
  const sections: Section[] = [{ path: [], lines: [] }]
  const stack: Array<{ level: number; title: string }> = []
  let fence: string | null = null
  const open = (level: number, title: string) => {
    while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop()
    stack.push({ level, title })
    sections.push({ path: stack.map((h) => h.title), lines: [] })
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      sections[sections.length - 1]!.lines.push(line)
      if (fenceMatch && fenceMatch[1]![0] === fence[0] && fenceMatch[1]!.length >= fence.length) fence = null
      continue
    }
    if (fenceMatch) {
      fence = fenceMatch[1]!
      sections[sections.length - 1]!.lines.push(line)
      continue
    }
    const atx = /^\s{0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(line)
    if (atx) {
      const title = headingTitle(atx[2] ?? '')
      if (title) {
        open(atx[1]!.length, title)
        continue
      }
    }
    // Setext: one line of text followed by === (level 1) or --- (level 2); a list item, quote or table row is not a heading.
    const next = lines[i + 1]
    if (next !== undefined && /^\s{0,3}(=+|-{2,})\s*$/.test(next) && line.trim() && !/^\s*([-*+>|]|\d+[.)])/.test(line)) {
      const current = sections[sections.length - 1]!
      const previous = current.lines[current.lines.length - 1]
      if (previous === undefined || previous.trim() === '') {
        open(next.trim().startsWith('=') ? 1 : 2, headingTitle(line))
        i++
        continue
      }
    }
    sections[sections.length - 1]!.lines.push(line)
  }
  return sections
}

/** Whether a cut at `at` would part a character of two code units (PostgreSQL's jsonb refuses half of one). */
const partsPair = (text: string, at: number) => /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(at - 1, at + 1))

/** Where to end a piece of `text` that starts at `from`: a sentence end or a space before `from + max`, else `from + max` (never inside a character). */
function cutAt(text: string, from: number, max: number): number {
  const end = from + max
  if (end >= text.length) return text.length
  const window = text.slice(from, end)
  const minimum = Math.floor(max / 2)
  const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '), window.lastIndexOf('\n'))
  if (sentence >= minimum) return from + sentence + 1
  const space = window.lastIndexOf(' ')
  if (space >= minimum) return from + space + 1
  return partsPair(text, end) ? end - 1 : end
}

/** The last `overlap` characters of `piece`, from a word start when there is one (never from inside a character). */
export function tailOf(piece: string, overlap: number): string {
  if (overlap <= 0 || piece.length === 0) return ''
  if (piece.length <= overlap) return piece
  const start = piece.length - overlap
  const tail = piece.slice(partsPair(piece, start) ? start + 1 : start)
  const space = tail.indexOf(' ')
  return space >= 0 && space < tail.length - 1 ? tail.slice(space + 1) : tail
}

/** A section's text in pieces of at most `max` characters, each after the first starting with the end of the one before. */
export function splitSection(text: string, max: number, overlap: number): string[] {
  const body = text.trim()
  if (!body) return []
  if (body.length <= max) return [body]
  // A piece after the first is the tail of the one before, a blank line, and at most `room` characters of its own.
  const room = max - overlap - 2
  // Units: paragraphs, and a paragraph longer than `room` cut into parts of at most `room`.
  const units: string[] = []
  for (const paragraph of body.split(/\n[ \t]*\n+/)) {
    const p = paragraph.trim()
    if (!p) continue
    if (p.length <= room) {
      units.push(p)
      continue
    }
    for (let from = 0; from < p.length; ) {
      const to = cutAt(p, from, room)
      const part = p.slice(from, to).trim()
      if (part) units.push(part)
      from = to
    }
  }
  const pieces: string[] = []
  let current = ''
  for (const unit of units) {
    const joined = current ? `${current}\n\n${unit}` : unit
    const limit = pieces.length === 0 ? max : room
    if (joined.length <= limit) {
      current = joined
      continue
    }
    if (current) pieces.push(current)
    current = unit
  }
  if (current) pieces.push(current)
  // The overlap: each piece after the first begins with the tail of the piece before (every piece but the first
  // holds at most `room` characters of its own).
  return pieces.map((piece, i) => {
    if (i === 0) return piece
    const tail = tailOf(pieces[i - 1]!, overlap)
    return tail ? `${tail}\n\n${piece}`.slice(0, max) : piece
  })
}

/** The chunks of a file's Markdown; an empty document has none. */
export function chunkMarkdown(markdown: string, options: ChunkOptions = {}): Chunk[] {
  const max = options.maxChars ?? CHUNK_MAX_CHARS
  const overlap = Math.min(options.overlap ?? CHUNK_OVERLAP_CHARS, Math.floor(max / 4))
  const chunks: Chunk[] = []
  for (const section of sectionsOf(markdown)) {
    const text = section.lines.join('\n').replace(/\n{3,}/g, '\n\n')
    for (const piece of splitSection(text, max, overlap)) {
      chunks.push({ ordinal: chunks.length, headingPath: section.path, headingText: section.path.join(' > '), text: piece })
    }
  }
  return chunks
}
