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

export interface MarkdownBlock {
  /** The block's own text, without the blank lines around it */
  text: string
  /** What follows it up to the next block (blank lines), or the end of the text */
  after: string
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/**
 * Top-level blocks: runs of lines separated by blank lines, a fenced code block (Mermaid
 * included) being one block whatever it holds.
 */
export function splitMarkdownBlocks(markdown: string): { lead: string; blocks: MarkdownBlock[] } {
  const lines = markdown.split(/(?<=\n)/)
  const blocks: MarkdownBlock[] = []
  let lead = ''
  let current: string[] = []
  let fence: string | null = null
  const close = () => {
    if (current.length > 0) {
      const text = current.join('')
      const trimmed = text.replace(/\n$/, '')
      blocks.push({ text: trimmed, after: text.slice(trimmed.length) })
      current = []
    }
  }
  for (const line of lines) {
    const bare = line.replace(/\r?\n$/, '')
    if (fence) {
      current.push(line)
      const m = FENCE.exec(bare)
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && bare.trim() === m[1]) fence = null
      continue
    }
    if (bare.trim() === '') {
      close()
      if (blocks.length === 0) lead += line
      else blocks[blocks.length - 1]!.after += line
      continue
    }
    const m = FENCE.exec(bare)
    if (m) {
      fence = m[1]!
    }
    current.push(line)
  }
  close()
  return { lead, blocks }
}

const key = (text: string) => text.replace(/[ \t]+$/gm, '')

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
  // The editor drops nothing and merges nothing, so the two line up; if not, its text is all there is.
  if (orig.blocks.length !== norm.blocks.length) return edited
  const next = splitMarkdownBlocks(edited)
  const sourceOf = new Map<number, number>()
  for (const [i, j] of matchBlocks(norm.blocks.map((b) => key(b.text)), next.blocks.map((b) => key(b.text)))) sourceOf.set(j, i)

  let out = sourceOf.get(0) === 0 ? orig.lead : next.lead
  next.blocks.forEach((block, j) => {
    const i = sourceOf.get(j)
    out += i === undefined ? block.text : orig.blocks[i]!.text
    const isLast = j === next.blocks.length - 1
    const nextI = sourceOf.get(j + 1)
    if (i !== undefined && (isLast ? i === orig.blocks.length - 1 : nextI === i + 1)) out += orig.blocks[i]!.after
    else if (isLast) out += original.endsWith('\n') ? '\n' : block.after
    else out += '\n\n'
  })
  return out
}
