/**
 * Where a finding goes in the editor (SPC-08 step 5): the checks read the Markdown the export writes and give 1-based
 * lines; the editor holds blocks. The run keeps the document it serialized and the line each top-level block starts on
 * (`serializeSpecDocWithLines`), so a finding's line names its top-level block. Inside that block (a list holds a line
 * per item) the line's text, without its Markdown marks, names the textblock; a finding about a part of the line (a
 * placeholder: a column and a length) is drawn on that part only, else on the whole textblock. A task list gives the
 * line of each of its lines, so a finding about a task's `_Requirements:_` line, which holds no text of its own, is
 * drawn on that task's title.
 *
 * The Markdown leaves out text that is only suggested, so a textblock is compared, and searched for a part, by the text
 * it has without its pending insertions: else a line with a waiting change is found nowhere, and its marks go to
 * another line of the list.
 *
 * A finding whose line no block holds (a line past the end, a blank line between blocks) is listed in the Checks tab
 * without an underline. Placing reads the document of the run; the decorations are then mapped through the edits made
 * since (`CheckDecorations.ts`), so a result that arrives while someone types still lands on the right text.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { N } from '@nexgile/spec-editor'
import type { SerializedLines } from '@nexgile/spec-editor/codec'
import { suggestionPartKind } from '@nexgile/spec-editor/suggestions'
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

/** Inline content that the Markdown leaves out: a pending insertion. */
function isOnlySuggested(node: ProseMirrorNode): boolean {
  return node.marks.some((mark) => suggestionPartKind(mark) === 'insert')
}

/** A textblock's text as the Markdown holds it: without its pending insertions. */
function writtenText(block: ProseMirrorNode): string {
  let text = ''
  block.forEach((child) => {
    if (!isOnlySuggested(child)) text += child.textContent
  })
  return text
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

/** Its Markdown, the 0-based line each top-level block starts on (-1: none) and those of a task list's lines. */
export interface PlacementInput extends SerializedLines {
  /** The document the run serialized. */
  doc: ProseMirrorNode
}

interface PlacedBlock {
  node: ProseMirrorNode
  pos: number
  line: number
}

/** The lines of a task list as blocks of their own; a line without text (`_Requirements: …_`) stands for its task. */
function taskListBlocks(list: ProseMirrorNode, listPos: number, lines: readonly number[]): PlacedBlock[] {
  const out: PlacedBlock[] = []
  let task: PlacedBlock | null = null
  list.forEach((node, offset, index) => {
    const line = lines[index] ?? -1
    if (line < 0) return
    const block: PlacedBlock = { node, pos: listPos + 1 + offset, line }
    if (node.type.name === N.specTaskItem) task = block
    out.push(node.type.name === N.specMetaLine && task ? { ...(task as PlacedBlock), line } : block)
  })
  return out
}

/** Places the findings of one document (`file` the open document's kind) on `input.doc`. */
export function placeFindings(findings: readonly SpecCheckFinding[], input: PlacementInput): PlacedFinding[] {
  const lines = input.markdown.split('\n').map((line) => line.replace(/\r$/, ''))
  if (lines[0]?.startsWith('\ufeff')) lines[0] = lines[0].slice(1)
  const tops: PlacedBlock[] = []
  input.doc.forEach((node, offset, index) => {
    const line = input.blockLines[index] ?? -1
    const taskLines = input.taskLines?.get(index)
    if (line >= 0 && taskLines) tops.push(...taskListBlocks(node, offset, taskLines))
    else if (line >= 0) tops.push({ node, pos: offset, line })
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
      const written = blocks.map((b) => ({ block: b, text: comparable(writtenText(b.node)) }))
      const exact = written.filter((w) => w.text === wanted)
      match = (exact[earlier] ?? exact[0] ?? written.find((w) => w.text.includes(wanted)))?.block
    }
    // the n-th line of the block for a block of one line per textblock (a heading, a list of one-line items)
    match ??= blocks[Math.min(line0 - top.line, blocks.length - 1)]!
    const start = match.pos + 1
    const end = match.pos + match.node.nodeSize - 1
    if (finding.column !== undefined && finding.length !== undefined && finding.length > 0) {
      const part = lines[line0]!.slice(finding.column - 1, finding.column - 1 + finding.length)
      const inLine = countBefore(text, part, Math.max(0, finding.column - 1 - offset))
      const at = part ? nthIndexOf(writtenText(match.node), part, inLine) : -1
      if (at !== -1) return { ...finding, ...textRange(match, at, part.length) }
    }
    return { ...finding, from: start, to: Math.max(start, end) }
  })
}

/**
 * The textblocks of 1-based `lines` (TST-1.3: the acceptance criteria the checks' traceability names), placed as a
 * finding about the whole line is; null where no block holds the line.
 */
export function placeLines(lines: readonly number[], input: PlacementInput): Array<{ from: number; to: number } | null> {
  const findings = lines.map((line): SpecCheckFinding => ({ code: 'line', source: 'grammar', severity: 'info', file: 'requirements', line, message: '' }))
  return placeFindings(findings, input).map((p) => (p.from === null || p.to === null ? null : { from: p.from, to: p.to }))
}

/** Document positions of the characters `at` to `at + length` of a textblock's written text (inline atoms count one). */
function textRange(block: Textblock, at: number, length: number): { from: number; to: number } {
  let from = -1
  let to = -1
  let seen = 0
  block.node.forEach((child, offset) => {
    if (to !== -1 || isOnlySuggested(child)) return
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
