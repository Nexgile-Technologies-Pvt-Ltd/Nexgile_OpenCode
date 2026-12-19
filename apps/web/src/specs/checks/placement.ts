/**
 * Where a finding goes in the editor (SPC-08 step 5): the checks read the Markdown the export writes and give 1-based
 * lines; the editor holds blocks. The run keeps the document it serialized and the line each top-level block starts on
 * (`serializeSpecDocWithLines`), so a finding's line names its top-level block. Inside that block (a list holds a line
 * per item) the line's text, without its Markdown marks, names the textblock; a finding about a part of the line (a
 * placeholder: a column and a length) is drawn on that part only, else on the whole textblock.
 *
 * A finding whose line no block holds (a line past the end, a blank line between blocks) is listed in the Checks tab
 * without an underline. Placing reads the document of the run; the decorations are then mapped through the edits made
 * since (`CheckDecorations.ts`), so a result that arrives while someone types still lands on the right text.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { SpecCheckFinding } from '@nexgile/spec-model/checks'

export interface PlacedFinding extends SpecCheckFinding {
  /** Positions in the document of the run; null when no block holds the line. */
  from: number | null
  to: number | null
}

interface Textblock {
  pos: number
  node: ProseMirrorNode
}

/** Text for comparing a Markdown line with a block's text: no inline marks or escapes, spaces collapsed, lower case. */
export function comparable(text: string): string {
  return text
    .replace(/\]\([^)]*\)/g, '')
    .replace(/[*_`~\\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** A Markdown line without what marks its block: quote, heading, list marker, task box. */
export function lineContent(line: string): { text: string; offset: number } {
  const prefix = /^[ \t]*(?:>[ \t]?)*(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX\-~]\][ \t]+)?)?/.exec(line)
  const offset = prefix ? prefix[0].length : 0
  return { text: line.slice(offset), offset }
}

function textblocksOf(block: ProseMirrorNode, blockPos: number): Textblock[] {
  if (block.isTextblock) return [{ pos: blockPos, node: block }]
  const out: Textblock[] = []
  block.descendants((node, pos) => {
    if (node.isTextblock) {
      out.push({ pos: blockPos + 1 + pos, node })
      return false
    }
    return true
  })
  return out
}

/** The `n`-th (from 0) index of `needle` in `haystack`, or -1. */
function nthIndexOf(haystack: string, needle: string, n: number): number {
  let at = -1
  for (let k = 0; k <= n; k++) {
    at = haystack.indexOf(needle, at + 1)
    if (at === -1) return -1
  }
  return at
}

/** How often `needle` occurs in `haystack` before `end`. */
function countBefore(haystack: string, needle: string, end: number): number {
  let count = 0
  for (let at = haystack.indexOf(needle); at !== -1 && at < end; at = haystack.indexOf(needle, at + 1)) count++
  return count
}

export interface PlacementInput {
  /** The document the run serialized. */
  doc: ProseMirrorNode
  /** Its Markdown and the 0-based line each top-level block starts on (-1: none). */
  markdown: string
  blockLines: readonly number[]
}

/** Places the findings of one document (`file` the open document's kind) on `input.doc`. */
export function placeFindings(findings: readonly SpecCheckFinding[], input: PlacementInput): PlacedFinding[] {
  const lines = input.markdown.split('\n').map((line) => line.replace(/\r$/, ''))
  if (lines[0]?.startsWith('\ufeff')) lines[0] = lines[0].slice(1)
  const tops: Array<{ node: ProseMirrorNode; pos: number; line: number }> = []
  input.doc.forEach((node, offset, index) => {
    const line = input.blockLines[index] ?? -1
    if (line >= 0) tops.push({ node, pos: offset, line })
  })
  const blockAt = (line0: number) => {
    let found: (typeof tops)[number] | null = null
    for (const top of tops) {
      if (top.line > line0) break
      found = top
    }
    return found
  }
  return findings.map((finding) => {
    const line0 = finding.line - 1
    const top = line0 >= 0 && line0 < lines.length ? blockAt(line0) : null
    if (!top) return { ...finding, from: null, to: null }
    const blocks = textblocksOf(top.node, top.pos)
    if (blocks.length === 0) return { ...finding, from: top.pos, to: top.pos + top.node.nodeSize }
    const { text, offset } = lineContent(lines[line0]!)
    const wanted = comparable(text)
    // the same text earlier in this block (two items alike): take the same occurrence among the textblocks
    let earlier = 0
    if (wanted) for (let l = top.line; l < line0; l++) if (comparable(lineContent(lines[l]!).text) === wanted) earlier++
    let match: Textblock | undefined
    if (wanted) {
      const exact = blocks.filter((b) => comparable(b.node.textContent) === wanted)
      match = exact[earlier] ?? exact[0] ?? blocks.find((b) => comparable(b.node.textContent).includes(wanted))
    }
    // the n-th line of the block for a block of one line per textblock (a heading, a list of one-line items)
    match ??= blocks[Math.min(line0 - top.line, blocks.length - 1)]!
    const start = match.pos + 1
    const end = match.pos + match.node.nodeSize - 1
    if (finding.column !== undefined && finding.length !== undefined && finding.length > 0) {
      const part = lines[line0]!.slice(finding.column - 1, finding.column - 1 + finding.length)
      const inLine = countBefore(text, part, Math.max(0, finding.column - 1 - offset))
      const at = part ? nthIndexOf(match.node.textContent, part, inLine) : -1
      if (at !== -1) return { ...finding, ...textRange(match, at, part.length) }
    }
    return { ...finding, from: start, to: Math.max(start, end) }
  })
}

/**
 * The textblock that each 1-based Markdown line names, by the same rule as a finding without a column: TST-1.3 puts a
 * criterion's test count at the end of the textblock its first line names. Null where no block holds the line.
 */
export function placeLines(lines: readonly number[], input: PlacementInput): Array<{ from: number; to: number } | null> {
  const probes = lines.map((line) => ({ code: 'LINE', source: 'grammar', severity: 'info', file: 'requirements', line, message: '' }) as SpecCheckFinding)
  return placeFindings(probes, input).map((placed) => (placed.from === null || placed.to === null ? null : { from: placed.from, to: placed.to }))
}

/** Document positions of the characters `at` to `at + length` of a textblock's text (inline atoms count one). */
function textRange(block: Textblock, at: number, length: number): { from: number; to: number } {
  let from = -1
  let to = -1
  let seen = 0
  block.node.forEach((child, offset) => {
    if (to !== -1) return
    const text = child.isText ? (child.text ?? '') : child.textContent
    const size = child.isText ? text.length : child.nodeSize
    const pos = block.pos + 1 + offset
    if (from === -1 && at < seen + text.length) from = pos + (child.isText ? at - seen : 0)
    if (from !== -1 && at + length <= seen + text.length) to = pos + (child.isText ? at + length - seen : size)
    seen += text.length
  })
  const start = block.pos + 1
  const end = block.pos + block.node.nodeSize - 1
  if (from === -1) return { from: start, to: end }
  return { from, to: to === -1 ? end : to }
}
