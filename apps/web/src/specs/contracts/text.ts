/**
 * The text of the API contract in the editor (DSI-1): one `specSource` block, whose text without what a pending
 * suggestion would insert is the file as it stands (`writeSourceText` of `@nexgile/spec-editor`), and where a line of
 * that file is in the editor.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { N } from '@nexgile/spec-editor/nodes'

export interface SettledText {
  /** With `\n` between lines. */
  text: string
  /** The editor's position of a character of `text`. */
  posAt(offset: number): number
}

const isInsertion = (node: ProseMirrorNode) => node.marks.some((mark) => mark.type.name === N.suggestionInsert)

export function settledText(doc: ProseMirrorNode): SettledText {
  const parts: Array<{ start: number; pos: number; length: number }> = []
  let text = ''
  doc.firstChild?.forEach((child, offset) => {
    if (!child.isText || isInsertion(child)) return
    // 1: into the block
    parts.push({ start: text.length, pos: 1 + offset, length: child.nodeSize })
    text += child.text ?? ''
  })
  return {
    text,
    posAt(offset) {
      let low = 0
      let high = parts.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (parts[middle]!.start <= offset) low = middle
        else high = middle - 1
      }
      const part = parts[low]
      return part ? part.pos + Math.max(0, Math.min(offset - part.start, part.length)) : 1
    },
  }
}

/** The offset of the start of each line of `text`. */
export function lineStarts(text: string): number[] {
  const starts = [0]
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  return starts
}

/**
 * The editor's range of a 1-based line, or of `length` characters of it from the 1-based `column`; without them the
 * line's text without the space before and after it. A line past the end gives the last one.
 */
export function rangeOfLine(settled: SettledText, starts: readonly number[], line: number, column?: number, length?: number): { from: number; to: number } {
  const index = Math.max(0, Math.min(line - 1, starts.length - 1))
  const start = starts[index]!
  const end = index + 1 < starts.length ? starts[index + 1]! - 1 : settled.text.length
  if (column !== undefined && length !== undefined && length > 0) {
    const from = Math.min(start + column - 1, end)
    const to = Math.min(from + length, end)
    if (to > from) return { from: settled.posAt(from), to: settled.posAt(to) }
  }
  const words = settled.text.slice(start, end)
  const from = start + (words.length - words.trimStart().length)
  const to = start + words.trimEnd().length
  return to > from ? { from: settled.posAt(from), to: settled.posAt(to) } : { from: settled.posAt(start), to: settled.posAt(end) }
}

/** The words of the line gutter: a number for each line of the file, nothing for a line only a suggestion would insert. */
export function gutterText(block: ProseMirrorNode): string {
  let line = 1
  const labels = ['1']
  block.forEach((child) => {
    const text = child.text ?? ''
    const inserted = isInsertion(child)
    for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) labels.push(inserted ? '' : String(++line))
  })
  return labels.join('\n')
}

/** The most of a line that is shown for a part of the file: a file without lines is one line. */
const PART_CHARS = 200

/** The editor's range of what stands at `offset`, up to the end of its line. */
export function rangeAt(settled: SettledText, offset: number): { from: number; to: number } {
  const start = Math.min(offset, settled.text.length)
  const end = settled.text.indexOf('\n', start)
  const words = settled.text.slice(start, Math.min(end < 0 ? settled.text.length : end, start + PART_CHARS))
  return { from: settled.posAt(start + words.length - words.trimStart().length), to: settled.posAt(start + words.trimEnd().length) }
}
