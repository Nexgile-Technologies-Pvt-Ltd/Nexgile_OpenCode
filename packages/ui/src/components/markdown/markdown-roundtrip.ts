/**
 * Markdown round trip for editing a doc artifact in place (ART-39, #272). The rich editor
 * re-writes Markdown in its own style (a table's column widths and alignment, list markers, blank
 * lines), so saving straight from it would change blocks the person never touched. This keeps
 * every untouched top-level block byte for byte as it was, and takes the editor's text only for
 * blocks that changed.
 *
 * How: the original is split into top-level blocks, and so is the editor's text for the original
 * (`normalizedOriginal`, what the editor wrote before any edit). The two line up block for block,
 * so a block of the edited text equal to a block of `normalizedOriginal` is that original block,
 * written back from its source. Pure.
 */

import { Marked } from 'marked'

export interface MarkdownBlock {
  /** The block's own text, without the blank lines around it */
  text: string
  /** What follows it up to the next block (blank lines), or the end of the text */
  after: string
}

/** A reader of its own: the app's shared one is given extensions and other settings. */
const reader = new Marked({ gfm: true })

/** Where the top-level blocks of `markdown` start (line numbers), as the editor's own Markdown reader sees them; null when it cannot say. */
function blockStarts(lines: string[]): number[] | null {
  const text = lines.map((line) => line.replace(/\r?\n$/, '\n')).join('')
  const starts: number[] = []
  let offset = 0
  let at = 0
  let line = 0
  for (const token of reader.lexer(text)) {
    if (text.slice(offset, offset + token.raw.length) !== token.raw) return null
    if (token.raw.trim() !== '') {
      const start = offset + /^\n*/.exec(token.raw)![0].length
      for (; at < start; at += 1) if (text[at] === '\n') line += 1
      // A block that starts within a line belongs to the one before it
      if (start === 0 || text[start - 1] === '\n') starts.push(line)
    }
    offset += token.raw.length
  }
  return offset === text.length ? starts : null
}

/**
 * Top-level blocks: a heading, a paragraph, a whole list, a table, a fenced code block (Mermaid
 * included). Two blocks need no blank line between them: `# Plan` with its first sentence on the
 * next line, or "Steps:" with the list right below, is two blocks, as in the editor.
 */
export function splitMarkdownBlocks(markdown: string): { lead: string; blocks: MarkdownBlock[] } {
  const lines = markdown === '' ? [] : markdown.split(/(?<=\n)/)
  const starts = blockStarts(lines) ?? (lines.length > 0 ? [0] : [])
  const blocks = starts.map((start, i) => {
    const whole = lines.slice(start, starts[i + 1]).join('')
    const text = whole.replace(/\s+$/, '')
    return { text, after: whole.slice(text.length) }
  })
  return { lead: lines.slice(0, starts[0] ?? lines.length).join(''), blocks }
}

const key = (text: string) => text.replace(/[ \t]+$/gm, '')

/** A block's words alone, without its marks and spaces: the same in both ways of writing it. */
const words = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Pairs (i, j) of equal blocks in order: a longest common subsequence. */
function matchBlocks(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length
  const m = b.length
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j])
      i += 1
      j += 1
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1
    else j += 1
  }
  return pairs
}

/** Empty paragraphs at the very end, as the editor writes them. */
const TRAILING_EMPTY = /(?:\n[ \t]*(?:&nbsp;|\u00a0|<br\s*\/?>)[ \t]*)+\n*$/

function withoutTrailingEmpty(markdown: string): string {
  return TRAILING_EMPTY.test(markdown) ? markdown.replace(TRAILING_EMPTY, '').replace(/\n*$/, '\n') : markdown
}

/**
 * The Markdown to save: `edited` (the editor's text now), with every block the person did not
 * touch taken from `original` as it was written. When nothing changed it is `original` itself.
 */
export function preserveUntouchedBlocks(original: string, normalizedOriginal: string, edited: string): string {
  // The editor keeps an empty paragraph at the end of a document (written `&nbsp;`): not the person's text
  if (!TRAILING_EMPTY.test(original)) {
    edited = withoutTrailingEmpty(edited)
    normalizedOriginal = withoutTrailingEmpty(normalizedOriginal)
  }
  if (edited === normalizedOriginal) return original
  const orig = splitMarkdownBlocks(original)
  const norm = splitMarkdownBlocks(normalizedOriginal)
  const next = splitMarkdownBlocks(edited)
  // The two line up block for block. Where the editor left one out or made two of one (a comment, two
  // lists that touch), the blocks that hold the same words do.
  const originalOf = new Map<number, number>(orig.blocks.length === norm.blocks.length
    ? norm.blocks.map((_, i) => [i, i])
    : matchBlocks(norm.blocks.map((b) => words(b.text)), orig.blocks.map((b) => words(b.text))))
  const sourceOf = new Map<number, number>()
  for (const [k, j] of matchBlocks(norm.blocks.map((b) => key(b.text)), next.blocks.map((b) => key(b.text)))) {
    const i = originalOf.get(k)
    if (i !== undefined) sourceOf.set(j, i)
  }

  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const texts = next.blocks.map((block, j) => {
    const i = sourceOf.get(j)
    return i === undefined ? block.text.replace(/\r?\n/g, eol) : orig.blocks[i]!.text
  })
  // Where each block stands in the original: an edited one between two untouched neighbours is the one that stood there
  const last = next.blocks.length - 1
  const placeOf = (j: number): number | undefined => {
    if (j < 0) return -1
    if (j > last) return orig.blocks.length
    const before = j === 0 ? -1 : sourceOf.get(j - 1)
    const after = j === last ? orig.blocks.length : sourceOf.get(j + 1)
    return sourceOf.get(j) ?? (before !== undefined && after === before + 2 ? before + 1 : undefined)
  }

  let out = placeOf(0) === 0 ? orig.lead : next.lead
  texts.forEach((text, j) => {
    out += text
    const place = placeOf(j)
    const between = place !== undefined && placeOf(j + 1) === place + 1 ? orig.blocks[place]!.after : undefined
    if (j === last) out += between ?? (original.endsWith('\n') ? eol : '')
    // Without a blank line two blocks can run into one once either was changed ("# Plan" made a plain line)
    else out += between !== undefined && (/\n[ \t]*\r?\n/.test(between) || (sourceOf.has(j) && sourceOf.has(j + 1)) || splitMarkdownBlocks(text + between + texts[j + 1]!).blocks.length === 2) ? between : eol + eol
  })
  return out
}
