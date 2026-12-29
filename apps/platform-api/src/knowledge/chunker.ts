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
import { sectionsOf, type MarkdownSection } from '@nexgile/spec-model/markdown-sections'

export { sectionsOf }

export const CHUNK_MAX_CHARS = 1500
export const CHUNK_OVERLAP_CHARS = 150

/**
 * A chunk's text and heading text are stored with breaks (`breakTags`), and read without them (`unbreakTags`), so that
 * the words of a tag and of a path are found (text-search/breaks.ts). A stored chunk is at most twice `CHUNK_MAX_CHARS`
 * (the column allows 4,000).
 */
export { breakTags, TAG_BREAK, unbreakTags } from '../text-search/breaks.ts'

export interface Chunk {
  ordinal: number
  headingPath: string[]
  headingText: string
  text: string
  /** TRC-6: the page of the file it starts on, from 1 (chunk-pages.ts); none for a file without pages. */
  page?: number | null
  /** OLD-4: where the pages after `page` begin in `text`, one after the other, as `signsOf` counts (chunk-pages.ts). */
  pageStarts?: number[] | null
}

export interface ChunkOptions {
  maxChars?: number
  overlap?: number
}

/** Whether a cut at `at` would part a character of two code units (PostgreSQL's jsonb refuses half of one). */
const partsPair = (text: string, at: number) => /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(at - 1, at + 1))

/** A line that is only the number of an entry so far: `10.`, `2.4.`, `Rule 3.`; a converter may write `10\.` */
const ENTRY_NUMBER = /^[ \t]*(?:\p{L}{1,12}[ \t]+)?\p{N}{1,4}(?:\.\p{N}{1,3}){0,3}\\?\.$/u
const endsInEntryNumber = (text: string): boolean => ENTRY_NUMBER.test(text.slice(text.lastIndexOf('\n') + 1))

/** Where the last full stop of `text` is that ends a sentence. The one behind an entry's number ends none: a cut there would leave the entry without its number. */
function lastFullStop(text: string): number {
  let at = text.lastIndexOf('. ')
  while (at > 0 && endsInEntryNumber(text.slice(0, at + 1))) at = text.lastIndexOf('. ', at - 1)
  return at
}

/** Where to end a piece of `text` that starts at `from`: a sentence end or a space before `from + max`, else `from + max` (never inside a character). */
function cutAt(text: string, from: number, max: number): number {
  const end = from + max
  if (end >= text.length) return text.length
  const window = text.slice(from, end)
  const minimum = Math.floor(max / 2)
  const sentence = Math.max(lastFullStop(window), window.lastIndexOf('? '), window.lastIndexOf('! '), window.lastIndexOf('\n'))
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
const TABLE_RULE = /^\s*(?:\|\s*)?:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/

/** The line a Markdown table's heading row is on, or -1. Lines inside fenced code are no table. */
export function tableStart(lines: readonly string[]): number {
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
    // the space before a line stays here too; the one behind a full stop goes
    const part = text.slice(from, to).replace(/^ (?! )|^\n+/, '').trimEnd()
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
    // the space before its first line stays: it says that a paragraph belongs to the list entry above it
    const p = paragraph.trimEnd()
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

export interface OwnPiece {
  /** What the piece says that the one before it does not. */
  text: string
  /** The heading row and rule, with the line break after them, of the table it goes on with; empty for any other piece. */
  tableHeading: string
}

/** The last paragraphs of a piece together, as long as they are no longer than an overlap; the longest first. */
function endsOf(piece: string, overlap: number): string[] {
  const out: string[] = []
  for (let at = piece.indexOf('\n\n', Math.max(0, piece.length - overlap - 2)); at !== -1; at = piece.indexOf('\n\n', at + 1)) out.push(piece.slice(at + 2))
  return out
}

/**
 * What `piece` repeats of the one before it in its section, taken off its start. `shortTwice`: as until 2026-12-29, when a short piece between two
 * long ones stayed in the text twice; only a text that is known by its hash is read so.
 */
export function ownPiece(before: string | null, piece: string, overlap = CHUNK_OVERLAP_CHARS, shortTwice = false): OwnPiece {
  if (before === null) return { text: piece, tableHeading: '' }
  // the second is the overlap of a file read before DRD-2, which may begin inside a row; then a piece whose own words are fewer than an overlap, which
  // the next one repeats whole: `before` has the overlap of the one before it too
  const repeated = [overlapOf(before, overlap), tailOf(before, overlap), ...(shortTwice ? [] : endsOf(before, overlap))].find((tail) => tail !== '' && piece.startsWith(`${tail}\n\n`))
  if (repeated !== undefined) return { text: piece.slice(repeated.length + 2), tableHeading: '' }
  const heading = lastTableHeading(before)
  const goesOn = heading !== null && piece.startsWith(`${heading}\n`)
  return goesOn ? { text: piece.slice(heading.length + 1), tableHeading: `${heading}\n` } : { text: piece, tableHeading: '' }
}

/** The pieces of one section, as `splitSection` cut them, put together: the overlap and repeated heading rows are there once. */
export function joinPieces(pieces: readonly string[], overlap = CHUNK_OVERLAP_CHARS, shortTwice = false): string {
  return pieces.reduce((out, piece, i) => {
    const own = ownPiece(pieces[i - 1] ?? null, piece, overlap, shortTwice)
    return `${out}${i === 0 ? '' : own.tableHeading ? '\n' : '\n\n'}${own.text}`
  }, '')
}

/** The spaces that `cutText` left out before a part, at most: one behind a full stop, and in a file read before 2026-12-29 those before a line. */
const LEFT_OUT = 8

/** Whether `cutText` would end a part where `part` ends if `next` went on behind it, in the same line or in the next one. */
function wasCutAt(part: string, next: string, room: number): boolean {
  for (const gap of [' ', '\n']) {
    const whole = `${part}${gap}${next}`
    for (let less = 0; less <= LEFT_OUT; less++) if ([0, 1].includes(cutAt(whole, 0, room - less) - part.length)) return true
  }
  return false
}

/** Whether `cutText` had to end `part` inside a word: nothing in its second half to end it at. */
const endsInWord = (part: string, room: number): boolean => part.length >= room - 1 && !/\s/.test(part.slice(Math.floor(room / 2)))

/** How many cells' borders a table's line has. */
const borders = (line: string): number => line.replace(/\\./gs, '').split('|').length - 1

/**
 * TRC-2: the text of a section as `joinPieces` gives it, with the parts of a long paragraph in one piece again: there a
 * blank line stands where `splitSection` cut it. Two paragraphs of that length which only look like one are joined too.
 * `between` stands where one was cut; without it a line break before an entry of a list, and a space before anything else.
 * A list and a paragraph with line breaks are cut at the end of a line too; and in a file read before 2026-12-29, behind the number of an entry,
 * which gets its words back on its line.
 * A row of a table that is longer than a piece is one row again, in the table it is a row of.
 */
export function joinLongParagraphs(text: string, between?: string, max = CHUNK_MAX_CHARS, overlap = CHUNK_OVERLAP_CHARS): string {
  const room = max - overlap - 2
  if (text.length <= room) return text
  const out: string[] = []
  const goOn = (words: string) => out.push(`${out.pop() ?? ''}${words}`)
  let part = ''
  // the table that the last block of `out` ends with, by its heading row and the rule under it; and that table's last row
  let table: string | null = null
  let row = ''
  // `cutTable` puts a row that has no room beside the heading row on its own, and the heading row again before the next one
  let isAlone = false
  for (const next of text.split('\n\n')) {
    const isLong = part.length >= Math.floor(room / 2) && part.length + 1 + next.length > room - LEFT_OUT
    if (row && isLong && (!row.endsWith('|') || (table && borders(row) < borders(table.split('\n')[1]!))) && wasCutAt(part, next, room)) {
      const words = `${endsInWord(part, room) ? '' : ' '}${next}`
      goOn(words)
      row += words
    } else if (next.startsWith('|')) {
      const lines = next.split('\n')
      const heading = tableStart(lines) === 0 ? lines.slice(0, 2).join('\n') : null
      const isSame = table !== null && (heading === null || (isAlone && heading === table))
      if (isSame) goOn(`\n${heading === null ? next : next.slice(heading.length + 1)}`)
      else {
        out.push(next)
        table = heading
      }
      row = lines.at(-1)!
      isAlone = heading === null
    } else {
      const afterNumber = isLong && !row && endsInEntryNumber(part)
      const isCut = afterNumber || (isLong && !row && wasCutAt(part, next, room))
      if (isCut) goOn(`${afterNumber ? ' ' : endsInWord(part, room) ? '' : (between ?? (/^\s*(?:[-*+]|\p{N}{1,4}[.)])\s/u.test(next) ? '\n' : ' '))}${next}`)
      else out.push(next)
      table = null
      row = ''
      isAlone = false
    }
    part = next
  }
  return out.join('\n\n')
}

const isUnder = (path: readonly string[], parent: readonly string[]) => path.length > parent.length && parent.every((title, i) => title === path[i])

/**
 * The sections with each heading that has neither text nor sections under it as a line of the text before it, so that
 * its words can be found and quoted. Unchanged when the document has no text at all: it stays empty then.
 */
function withBareHeadings(sections: readonly MarkdownSection[]): MarkdownSection[] {
  const isBlank = (section: MarkdownSection) => section.lines.every((line) => line.trim() === '')
  if (sections.every(isBlank)) return [...sections]
  const out: MarkdownSection[] = []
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
