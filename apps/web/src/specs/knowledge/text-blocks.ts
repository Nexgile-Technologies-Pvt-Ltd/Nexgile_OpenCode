/**
 * TRC-6: a part of a knowledge file's text cut into what the page draws: paragraphs as they are written, and tables. Every
 * piece keeps where it stands in the part, so that a passage is marked by its characters. No Markdown is read: the page
 * shows what agents read.
 */
import { KNOWLEDGE_LEFT_OUT_MARKS, withoutKnowledgeImageLine, type KnowledgeLeftOut, type KnowledgeText, type KnowledgeTextPassage } from '@nexgile/platform-client/schemas/knowledge-text'

/** The kill switch: while off, no text of a file opens, and its address leads to the files. */
export const KNOWLEDGE_PASSAGES_FLAG = 'specs.knowledge_passages'

/** Characters of a part, from `from` to before `to`. */
export interface Span {
  from: number
  to: number
}

export type TextBlock = { kind: 'text'; span: Span } | { kind: 'table'; heading: Span[]; rows: Span[][] }

/** The line between a table's heading row and its other rows. */
const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/

/** The cells of a row of a table: what stands between its bars, without the spaces around it. */
function cellsOf(text: string, line: Span): Span[] {
  const bars: number[] = []
  for (let i = line.from; i < line.to; i++) if (text[i] === '|' && text[i - 1] !== '\\') bars.push(i)
  const first = text.slice(line.from, bars[0] ?? line.to).trim() === '' ? [] : [line.from - 1]
  const last = text.slice((bars.at(-1) ?? line.from) + 1, line.to).trim() === '' ? [] : [line.to]
  const edges = [...first, ...bars, ...last]
  return edges.slice(1).map((end, i) => {
    let [from, to] = [edges[i]! + 1, end]
    while (from < to && /\s/.test(text[from]!)) from++
    while (to > from && /\s/.test(text[to - 1]!)) to--
    return { from, to }
  })
}

export function textBlocks(text: string): TextBlock[] {
  const lines: Span[] = []
  for (let from = 0; from <= text.length; ) {
    const end = text.indexOf('\n', from)
    const to = end === -1 ? text.length : end
    lines.push({ from, to })
    from = to + 1
  }
  const of = (line: Span | undefined) => (line ? text.slice(line.from, line.to) : '')
  const blocks: TextBlock[] = []
  let open: Span | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (of(line).includes('|') && of(lines[i + 1]).includes('|') && RULE.test(of(lines[i + 1]))) {
      const rows: Span[][] = []
      let next = i + 2
      for (; of(lines[next]).includes('|'); next++) rows.push(cellsOf(text, lines[next]!))
      blocks.push({ kind: 'table', heading: cellsOf(text, line), rows })
      open = null
      i = next - 1
      continue
    }
    if (of(line).trim() === '') {
      open = null
      continue
    }
    if (open) open.to = line.to
    else blocks.push({ kind: 'text', span: (open = { ...line }) })
  }
  return blocks
}

/** The characters of the part that the passage covers; null when it stands elsewhere. */
export function markIn(passage: Pick<KnowledgeTextPassage, 'start' | 'end'> | null, part: number, text: string): (Span & { starts: boolean; ends: boolean }) | null {
  const { start, end } = passage ?? {}
  if (!start || !end || part < start.part || part > end.part) return null
  return { from: part === start.part ? start.at : 0, to: part === end.part ? end.at : text.length, starts: part === start.part, ends: part === end.part }
}

export interface MarkedPiece extends Span {
  marked: boolean
}

/** A span in up to three pieces: before, in and after what is marked. */
export function piecesOf(span: Span, mark: Span | null): MarkedPiece[] {
  if (!mark || mark.to <= span.from || mark.from >= span.to) return [{ ...span, marked: false }]
  const [from, to] = [Math.max(span.from, mark.from), Math.min(span.to, mark.to)]
  return [
    { from: span.from, to: from, marked: false },
    { from, to, marked: true },
    { from: to, to: span.to, marked: false },
  ].filter((piece) => piece.to > piece.from)
}

/** SRC-16: the text with each mark that stands for words left out for the agent as those words. A mark that names none stays text. */
export function leftOutPieces(text: string, leftOut: readonly KnowledgeLeftOut[]): Array<string | KnowledgeLeftOut> {
  const pieces: Array<string | KnowledgeLeftOut> = []
  let from = 0
  for (const mark of text.matchAll(KNOWLEDGE_LEFT_OUT_MARKS)) {
    const words = leftOut.find((w) => w.n === Number(mark[1]))
    if (!words) continue
    if (mark.index > from) pieces.push(text.slice(from, mark.index))
    pieces.push(words)
    from = mark.index + mark[0].length
  }
  return from < text.length ? [...pieces, text.slice(from)] : pieces
}

/**
 * KB-1: the text of an image without the line that tells an agent to look at it: a person sees the image itself. A passage
 * keeps its words; one that stands in that line leaves the text as it is.
 */
export function imageTextToRead(text: KnowledgeText): KnowledgeText {
  const [first, ...others] = text.parts
  if (first?.part !== 0) return text
  const words = withoutKnowledgeImageLine(first.text)
  const cut = first.text.length - words.length
  const { start, end } = text.passage ?? {}
  if (cut === 0 || (start?.part === 0 && start.at < cut)) return text
  const moved = <P extends { part: number; at: number } | null | undefined>(place: P): P => (place?.part === 0 ? { ...place, at: place.at - cut } : place)
  return {
    ...text,
    total: words === '' && text.total === 1 ? 0 : text.total,
    parts: words === '' ? others : [{ ...first, text: words }, ...others],
    passage: text.passage && { ...text.passage, start: moved(text.passage.start), end: moved(text.passage.end) },
  }
}
