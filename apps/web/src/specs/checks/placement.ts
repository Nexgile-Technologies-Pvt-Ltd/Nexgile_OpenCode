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
import { topBlocks, type TopBlocks } from '../editor/top-blocks'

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

/** The textblocks of a block that holds one line or many, each with the text its line is found by. */
interface ReadBlock {
  blocks: readonly Textblock[]
  /** Its textblocks with their text as the Markdown holds it, in their order. */
  written: () => ReadonlyArray<{ block: Textblock; text: string }>
  /** The textblocks with exactly this text, in their order. */
  withText: (text: string) => ReadonlyArray<{ block: Textblock }>
  /** How many lines of the block before this one hold the same text. */
  earlier: (line0: number) => number
}

/** Reads a block once for all findings in it: a list of 400 rules has a finding, a source or a number for each of them. */
function readBlock(top: PlacedBlock, textOfLine: (line0: number) => string): ReadBlock {
  const blocks = textblocksOf(top.node, top.pos)
  let written: Array<{ block: Textblock; text: string }> | null = null
  let byText: Map<string, Array<{ block: Textblock; text: string }>> | null = null
  const seen = new Map<string, number>()
  const before: number[] = []
  const read = () => (written ??= blocks.map((block) => ({ block, text: comparable(writtenText(block.node)) })))
  return {
    blocks,
    written: read,
    withText: (text) => (byText ??= Map.groupBy(read(), (one) => one.text)).get(text) ?? [],
    earlier: (line0) => {
      for (let line = top.line + before.length; line <= line0; line++) {
        const text = textOfLine(line)
        const count = seen.get(text) ?? 0
        before.push(count)
        seen.set(text, count + 1)
      }
      return before[line0 - top.line]!
    },
  }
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
  // the last block that begins at the line or before it; a text of 8,000 blocks has as many places as lines
  const blockAt = (line0: number) => {
    let [low, high] = [0, tops.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (tops[middle]!.line <= line0) low = middle + 1
      else high = middle
    }
    return tops[low - 1] ?? null
  }
  const texts = new Map<number, string>()
  const textOfLine = (line0: number): string => {
    const text = texts.get(line0) ?? comparable(lineContent(lines[line0]!).text)
    texts.set(line0, text)
    return text
  }
  const readBlocks = new Map<PlacedBlock, ReadBlock>()
  const readOf = (top: PlacedBlock): ReadBlock => {
    const block = readBlocks.get(top) ?? readBlock(top, textOfLine)
    readBlocks.set(top, block)
    return block
  }
  return findings.map((finding) => {
    const line0 = finding.line - 1
    const top = line0 >= 0 && line0 < lines.length ? blockAt(line0) : null
    if (!top) return { ...finding, from: null, to: null }
    const block = readOf(top)
    const { blocks } = block
    if (blocks.length === 0) return { ...finding, from: top.pos, to: top.pos + top.node.nodeSize }
    const { text, offset } = lineContent(lines[line0]!)
    const wanted = textOfLine(line0)
    let match: Textblock | undefined
    if (wanted) {
      // the same text earlier in this block (two items alike): take the same occurrence among the textblocks
      const exact = block.withText(wanted)
      match = (exact[block.earlier(line0)] ?? exact[0] ?? block.written().find((w) => w.text.includes(wanted)))?.block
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
 * finding about the whole line is; null where no block holds the line. What stands at the end of one, as the count of its tests, stands
 * before the lines that are only suggested below it.
 */
export function placeLines(lines: readonly number[], input: PlacementInput): Array<{ from: number; to: number } | null> {
  const findings = lines.map((line): SpecCheckFinding => ({ code: 'line', source: 'grammar', severity: 'info', file: 'requirements', line, message: '' }))
  const blocks = topBlocks(input.doc)
  return placeFindings(findings, input).map((p) => (p.from === null || p.to === null ? null : { from: p.from, to: beforeNewLines(blocks, p.to) }))
}

/** The end of a textblock, without the new lines that somebody suggests below its own: they are criteria of their own once they are accepted. */
function beforeNewLines(blocks: TopBlocks, end: number): number {
  const { at, offset } = blocks.resolve(end)
  if (!at.parent.isTextblock || end !== at.end() + offset) return end
  let to = end
  let start = end
  for (let i = at.parent.childCount - 1; i >= 0; i--) {
    const child = at.parent.child(i)
    if (!isOnlySuggested(child)) break
    start -= child.nodeSize
    const line = child.text?.indexOf('\n') ?? -1
    if (line !== -1) to = start + line
  }
  return to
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
