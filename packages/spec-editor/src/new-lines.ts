/**
 * Where a text goes that a program suggests at a quote (`suggest_spec_change`) and that has lines of its own: a further
 * criterion, a heading with its text, a list in place of a line of guidance. Written into the quoted text it would stand
 * inside that line, and an accepted criterion would be no criterion (`proposeSuggestion`: a line break there is a soft
 * one), so it is suggested as whole blocks beside the quoted one (`proposeBlockSuggestion`).
 *
 * A list is one block, and its items cannot be suggested one by one: a new item goes after the last one, with a number
 * the list does not have yet, since the ID of a criterion or a task never changes.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { atxHeading, FENCE_OPEN, indentOf, isBlank, isQuoteLine, listMarker, taskLine } from './lines.ts'
import { N } from './nodes.ts'

export type NewLinesPlace =
  /** As whole blocks: those between `from` and `to` go, `markdown` is added at `to`. */
  | { from: number; to: number; markdown: string }
  /** It belongs into the quoted text as it is: it has no lines of its own, or the quote is in code or it is about a table's cell or row. */
  | 'inline'
  /** Its first line is indented under a list item, which has no place of its own. */
  | { refused: 'under_item' }
  /** The list has an item of this number; `next` is free. */
  | { refused: 'number_taken'; number: number; next: number }
  /** A replacement adds lines, and the quote is only a part of its block. */
  | { refused: 'part_replaced' }
  /** An insert goes on in the quoted line, and has further blocks below it. */
  | { refused: 'part_inserted' }

const LISTS: readonly string[] = [N.specTaskList, N.bulletList, N.orderedList]
const TEXTS: readonly string[] = [N.paragraph, N.heading]

const startsBlock = (line: string): boolean => listMarker(line) !== undefined || atxHeading(line) !== undefined || isQuoteLine(line) || FENCE_OPEN.test(line) || line.startsWith('|')

/**
 * The lines of `text` from the first one with words, and whether they begin a block of their own after a line break;
 * `heading`: they follow a heading, which ends with its line.
 */
function newLinesOf(text: string, heading = false): { markdown: string; first: string } | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const at = lines.findIndex((line) => !isBlank(line))
  if (at === -1) return null
  if (heading ? !lines.some((line, i) => i > 0 && !isBlank(line)) : !isBlank(lines[0]!)) return null
  // one line break before plain words is a soft one, as in the Markdown
  if (!heading && at < 2 && !startsBlock(lines[at]!)) return null
  return { markdown: `${lines.slice(at).join('\n').trimEnd()}\n`, first: lines[at]! }
}

/** Whether a text has a further line that begins a block. */
const hasMoreBlocks = (text: string): boolean => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  return lines.some((line, i) => i > 0 && !isBlank(line) && (startsBlock(line) || isBlank(lines[i - 1]!)))
}

/** Whether the text of a change has lines of its own, wherever it goes: only then is `newLinesPlace` worth asking. */
export const hasNewLines = (kind: 'insert' | 'replace', text: string): boolean => (kind === 'insert' ? newLinesOf(text, true) !== null : hasMoreBlocks(text))

const isPendingInsert = (node: ProseMirrorNode) => typeof node.attrs.suggestion === 'string' && node.attrs.suggestion.startsWith('insert:')

/** The numbers of a list's items (`4.`) and tasks (`- [ ] 4. …`), without what is nested. */
function numbersOf(list: ProseMirrorNode): number[] {
  const out: number[] = []
  list.forEach((item, _offset, index) => {
    if (list.type.name === N.orderedList) out.push(Number(list.attrs.start ?? 1) + index)
    else if (item.attrs.indent) return
    else if (item.type.name === N.specTaskItem) out.push(Number.parseInt(String(item.attrs.id ?? ''), 10))
    else if (/^\d/.test(String(item.attrs.marker ?? ''))) out.push(Number.parseInt(String(item.attrs.marker), 10))
  })
  return out.filter(Number.isInteger)
}

const numberOf = (line: string): number | null => {
  const marker = listMarker(line)
  if (marker?.ordered) return marker.start
  const id = taskLine(line)?.id
  return id && /^\d+$/.test(id) ? Number(id) : null
}

/** The place after the block `index`, which ends at `end`, and after what others suggested there already, so that two new criteria keep their order. */
function afterBlock(doc: ProseMirrorNode, index: number, end: number): { from: number; to: number; next: number } {
  let next = index + 1
  let to = end
  while (next < doc.childCount && isPendingInsert(doc.child(next))) to += doc.child(next++).nodeSize
  return { from: to, to, next }
}

/** Where the text of an insert or a replacement goes whose quote was found at `from`..`to`. */
export function newLinesPlace(doc: ProseMirrorNode, input: { kind: 'insert' | 'replace'; from: number; to: number; text: string }): NewLinesPlace {
  const $to = doc.resolve(input.to)
  if ($to.depth === 0 || $to.parent.type.spec.code) return 'inline'
  const index = $to.index(0)
  const block = doc.child(index)
  const isList = LISTS.includes(block.type.name)
  const start = $to.before(1)
  if (block.type.name === N.specTable && input.kind === 'insert') {
    // no cell holds a heading, a list or a paragraph of its own: they stand below the table
    const below = newLinesOf(input.text)
    if (below === null || below.first.startsWith('|')) return 'inline'
    const { from, to } = afterBlock(doc, index, start + block.nodeSize)
    return { from, to, markdown: below.markdown }
  }
  if (!isList && !TEXTS.includes(block.type.name)) return 'inline'

  if (input.kind === 'replace') {
    // a quote of several lines is replaced by what the program wrote for all of them
    if (!hasMoreBlocks(input.text) || doc.resolve(input.from).parent !== $to.parent || doc.textBetween(input.from, input.to, '\n', '\n').includes('\n')) return 'inline'
    if (isList || input.from !== start + 1 || input.to !== start + block.nodeSize - 1) return { refused: 'part_replaced' }
    // the words of a heading, quoted without its marks, stay a heading
    const marks = block.type.name === N.heading && !input.text.split('\n').some((line) => atxHeading(line) !== undefined) ? `${'#'.repeat(Number(block.attrs.level ?? 1))} ` : ''
    return { from: start, to: start + block.nodeSize, markdown: `${marks}${input.text.trim()}\n` }
  }

  const lines = newLinesOf(input.text, block.type.name === N.heading)
  // its first line would go on in the quoted one, and a diagram or a list below it would become words of that line
  if (!lines) return hasMoreBlocks(input.text.replace(/^\r?\n/, '')) ? { refused: 'part_inserted' } : 'inline'
  if (isList && indentOf(lines.first) >= 2) return { refused: 'under_item' }
  const { next, to } = afterBlock(doc, index, start + block.nodeSize)
  const number = numberOf(lines.first)
  if (number !== null) {
    const taken: number[] = []
    for (let i = index; i <= next && i < doc.childCount; i++) if (LISTS.includes(doc.child(i).type.name)) taken.push(...numbersOf(doc.child(i)))
    if (taken.includes(number)) return { refused: 'number_taken', number, next: Math.max(...taken) + 1 }
  }
  return { from: to, to, markdown: lines.markdown }
}
