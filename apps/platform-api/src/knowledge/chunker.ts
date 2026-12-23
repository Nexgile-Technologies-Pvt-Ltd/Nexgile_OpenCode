/**
 * Cutting a file's Markdown into search chunks (SAG-02 step 5): by headings, each piece at most `maxChars`
 * characters, consecutive pieces of one section sharing `overlap` characters, every piece keeping the path of
 * headings above it (`headingPath`, and `headingText` = the path joined with ' > ', which the generated `tsv` column
 * indexes with the text).
 *
 * Headings are ATX (`# Title` to `###### Title`) and setext (a line under `===` or `---`), outside fenced code. A
 * section's text is cut at blank lines first, then a paragraph longer than a piece at a sentence end or a space
 * before the limit (a word longer than a piece is cut where it must be). A heading with sections under it and no text
 * of its own gives no chunk: it is part of their path. A heading with nothing under it at all (SCP-1: a tender whose
 * demands are numbered headings) stays in the text above it, as a heading line.
 *
 * A Markdown table longer than a piece is cut between rows (DRD-2), and each piece after the first begins with the
 * table's heading row instead of the overlap, so that a row found alone still says what its cells are.
 * `joinPieces` puts the pieces of a section together again without what is repeated.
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

/** A line between a table's heading row and its other rows, `| --- | :-: |` or `---|---`. */
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/

/** The line a Markdown table's heading row is on, or -1. Lines inside fenced code are no table. */
function tableStart(lines: readonly string[]): number {
  if (/^\s{0,3}(`{3}|~{3})/.test(lines[0] ?? '')) return -1
  return lines.findIndex((line, i) => line.includes('|') && (lines[i + 1] ?? '').includes('|') && TABLE_RULE.test(lines[i + 1]!))
}

interface Unit {
  text: string
  /** The heading row and the rule under it that `text` begins with, when it goes on with the table the unit before ends with. */
  repeated?: string
}

/** Text without a table in parts of at most `room` characters. */
function cutText(text: string, room: number): Unit[] {
  const units: Unit[] = []
  for (let from = 0; from < text.length; ) {
    const to = cutAt(text, from, room)
    const part = text.slice(from, to).trim()
    if (part) units.push({ text: part })
    from = to
  }
  return units
}

/** A table in parts of at most `room` characters, each with the heading row; a row is cut only when it is longer than a part. */
function cutTable(lines: readonly string[], room: number): Unit[] {
  const heading = lines.slice(0, 2).join('\n')
  // a heading row that leaves less than half of a part to the rows is a row like the others
  const start = heading.length <= room / 2 ? heading : ''
  const units: Unit[] = []
  let current = start
  let rows = 0
  let goesOn = false
  const close = () => {
    if (rows > 0) units.push(goesOn ? { text: current, repeated: start } : { text: current })
    goesOn = rows > 0 && start !== ''
    current = start
    rows = 0
  }
  const add = (row: string) => (current ? `${current}\n${row}` : row)
  for (const row of start ? lines.slice(2) : lines) {
    if (rows > 0 && add(row).length > room) close()
    if (add(row).length <= room) {
      current = add(row)
      rows += 1
      continue
    }
    // longer than a part on its own: cut as text, after the heading row when nothing of the table came before
    if (start && units.length === 0) units.push({ text: start })
    units.push(...cutText(row, room))
    goesOn = false
  }
  close()
  return units
}

/** What the piece after `piece` begins with: its last `overlap` characters, without the row of a table that they begin inside. */
export function overlapOf(piece: string, overlap: number): string {
  const tail = tailOf(piece, overlap)
  const start = piece.length - tail.length
  const line = piece.lastIndexOf('\n', start - 1) + 1
  if (start === 0 || line === start || piece[line] !== '|') return tail
  const next = tail.indexOf('\n')
  return next === -1 ? '' : tail.slice(next + 1).trimStart()
}

/** A section's text in pieces of at most `max` characters, each after the first starting with the end of the one before, or with the heading row of the table it goes on with. */
export function splitSection(text: string, max: number, overlap: number): string[] {
  const body = text.trim()
  if (!body) return []
  if (body.length <= max) return [body]
  // A piece after the first is the tail of the one before, a blank line, and at most `room` characters of its own.
  const room = max - overlap - 2
  // Units: paragraphs, and a paragraph longer than `room` cut into parts of at most `room`.
  const units: Unit[] = []
  for (const paragraph of body.split(/\n[ \t]*\n+/)) {
    const p = paragraph.trim()
    if (!p) continue
    if (p.length <= room) {
      units.push({ text: p })
      continue
    }
    const lines = p.split('\n')
    const table = tableStart(lines)
    if (table === -1) {
      units.push(...cutText(p, room))
      continue
    }
    if (table > 0) units.push(...cutText(lines.slice(0, table).join('\n'), room))
    units.push(...cutTable(lines.slice(table), room))
  }
  const pieces: Unit[] = []
  for (const unit of units) {
    const last = pieces.at(-1)
    // the rest of a table goes on in the same piece when it has room for it, else it begins one
    const joined = !last ? '' : unit.repeated ? `${last.text}\n${unit.text.slice(unit.repeated.length + 1)}` : `${last.text}\n\n${unit.text}`
    if (last && joined.length <= (pieces.length === 1 ? max : room)) last.text = joined
    else pieces.push(unit)
  }
  // The overlap: each piece after the first begins with the tail of the piece before (every piece but the first
  // holds at most `room` characters of its own).
  return pieces.map((piece, i) => {
    if (i === 0 || piece.repeated) return piece.text
    const tail = overlapOf(pieces[i - 1]!.text, overlap)
    return tail ? `${tail}\n\n${piece.text}`.slice(0, max) : piece.text
  })
}

/** The heading row and rule of the table that `piece` ends with, if it ends with one. */
function lastTableHeading(piece: string): string | null {
  const lines = piece.split('\n\n').at(-1)!.split('\n')
  const table = tableStart(lines)
  return table === -1 ? null : lines.slice(table, table + 2).join('\n')
}

/** The pieces of one section, as `splitSection` cut them, put together: the overlap and repeated heading rows are there once. */
export function joinPieces(pieces: readonly string[], overlap = CHUNK_OVERLAP_CHARS): string {
  let out = pieces[0] ?? ''
  for (let i = 1; i < pieces.length; i++) {
    const [before, piece] = [pieces[i - 1]!, pieces[i]!]
    // the second is the overlap of a file read before DRD-2, which may begin inside a row
    const repeated = [overlapOf(before, overlap), tailOf(before, overlap)].find((tail) => tail !== '' && piece.startsWith(`${tail}\n\n`))
    const heading = repeated === undefined ? lastTableHeading(before) : null
    if (heading !== null && piece.startsWith(`${heading}\n`)) out += piece.slice(heading.length)
    else out += `\n\n${repeated === undefined ? piece : piece.slice(repeated.length + 2)}`
  }
  return out
}

const isUnder = (path: readonly string[], parent: readonly string[]) => path.length > parent.length && parent.every((title, i) => title === path[i])

/**
 * The sections with each heading that has neither text nor sections under it as a line of the text before it, so that
 * its words can be found and quoted. Unchanged when the document has no text at all: it stays empty then.
 */
function withBareHeadings(sections: readonly Section[]): Section[] {
  const isBlank = (section: Section) => section.lines.every((line) => line.trim() === '')
  if (sections.every(isBlank)) return [...sections]
  const out: Section[] = []
  sections.forEach((section, i) => {
    const next = sections[i + 1]
    if (section.path.length === 0 || !isBlank(section) || (next && isUnder(next.path, section.path))) {
      out.push(section)
      return
    }
    const parent = section.path.slice(0, -1)
    const line = `${'#'.repeat(Math.min(section.path.length, 6))} ${section.path.at(-1)}`
    const before = out.at(-1)
    if (before && before.path.length === parent.length && parent.every((title, k) => title === before.path[k])) before.lines = [...before.lines, '', line]
    else out.push({ path: parent, lines: [line] })
  })
  return out
}

/** The chunks of a file's Markdown; an empty document has none. */
export function chunkMarkdown(markdown: string, options: ChunkOptions = {}): Chunk[] {
  const max = options.maxChars ?? CHUNK_MAX_CHARS
  const overlap = Math.min(options.overlap ?? CHUNK_OVERLAP_CHARS, Math.floor(max / 4))
  const chunks: Chunk[] = []
  for (const section of withBareHeadings(sectionsOf(markdown))) {
    const text = section.lines.join('\n').replace(/\n{3,}/g, '\n\n')
    for (const piece of splitSection(text, max, overlap)) {
      chunks.push({ ordinal: chunks.length, headingPath: section.path, headingText: section.path.join(' > '), text: piece })
    }
  }
  return chunks
}
