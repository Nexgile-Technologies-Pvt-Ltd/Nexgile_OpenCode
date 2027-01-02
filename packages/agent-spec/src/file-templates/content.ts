/**
 * A document that somebody writes in Markdown instead of in Word. It has the same places as a template: `{{invoice.number}}`, `{{#lines}}` and
 * `{{/lines}}`, `{{free letter}}`. A mark of a part that stands alone in its line is no line of the document, so the rows of a table repeat.
 */
import type { ExprType } from '../expr/index.ts'
import type { Json } from '../schema/values.ts'
import { NotWritten, type Writing } from './data.ts'
import { Room, writePieces } from './fill.ts'
import { asPlainMarkdown, blocksOf, plainWords, type Block, type Words } from './markdown.ts'
import { inMarkdown, markdownOf } from './markdown-text.ts'
import { type Mark, marksIn, sayMark } from './marks.ts'
import { type MarkAt, pairsOf, type Piece, type Place, placesOf, Problems, shortly, type TemplateProblem } from './pieces.ts'

export interface Content {
  places: Place[]
  /** With one of them, no file is written. */
  problems: TemplateProblem[]
  fill(data: Json, type: ExprType, writing: Writing): { ok: true; markdown: string } | { ok: false; message: string }
}

/** Where in its line a place stands. */
interface InLine {
  /** Nothing else is in the line, so a text of a model can have headings, lists and tables there. */
  isAlone: boolean
  /** Room stands before it, or nothing. */
  isBehindRoom: boolean
  /** All that an entry of a list has. Without any words it would be no entry. */
  isEntry: boolean
  /** A value can have several lines here: not in a table and not in a heading. */
  hasLines: boolean
  /** The address of a picture: `![Front]({{photo}})`. */
  isPicture: boolean
  /** Where the next line of an entry of a list begins. */
  indent: string
  /** Whether an empty line has to be put before it and behind it, for blocks of their own. */
  needs: { before: boolean; behind: boolean }
}

interface Spot extends InLine {
  /** What goes together with the mark. */
  from: number
  to: number
}

const isPart = ({ kind }: Mark): boolean => kind === 'begin' || kind === 'without' || kind === 'end'

export function readContent(text: string): Content {
  const problems = new Problems()
  const { marks, wrong } = marksIn(text)
  problems.wrong('', wrong)
  const placed = marks.map((mark): MarkAt<Spot> => ({ mark, spot: spotOf(text, mark, marks), where: whereOf(text, mark) }))
  const pairs = pairsOf(placed, problems)
  for (const { where, mark } of placesInCode(text, placed)) problems.add(where, `${sayMark(mark)} stands in code, and code stays as it is. Take the signs \` around it away.`)

  const ends = new Map(pairs.map(({ begin, end }) => [begin, end]))
  const piecesIn = (from: number, to: number, some: ReadonlyArray<MarkAt<Spot>>): Array<Piece<InLine>> => {
    const pieces: Array<Piece<InLine>> = []
    let at = from
    for (let index = 0; index < some.length; index++) {
      const one = some[index]!
      const { mark: { kind, way }, spot, where } = one
      if (kind === 'end') continue
      pieces.push(text.slice(at, spot.from))
      at = spot.to
      if (kind === 'value' || kind === 'count' || kind === 'free') pieces.push({ is: kind, way, where, ...(spot.isPicture && { isPicture: true as const }), at: spot })
      else {
        const end = ends.get(one)
        // a mark without its other half is a problem, and nothing is filled then
        if (!end) continue
        const last = some.indexOf(end)
        pieces.push({ is: 'part', way, isWithout: kind === 'without', where, body: piecesIn(spot.to, end.spot.from, some.slice(index + 1, last)) })
        at = end.spot.to
        index = last
      }
    }
    pieces.push(text.slice(at, to))
    return pieces
  }
  const pieces = piecesIn(0, text.length, placed)

  return {
    places: placesOf(pieces), problems: problems.all,
    fill(data, type, writing) {
      const [problem] = problems.all
      if (problem) return { ok: false, message: `The text has a mistake${problem.where === '' ? '' : ` in “${problem.where}”`}: ${problem.message}` }
      try {
        return { ok: true, markdown: writePieces(pieces, [{ value: data, type, index: null }], writing, { value: valueIn, free: freeIn, ownNumber: () => 0 }, new Room()) }
      } catch (error) {
        if (error instanceof NotWritten) return { ok: false, message: error.message }
        throw error
      }
    },
  }
}

const lineAround = (text: string, { from, to }: Pick<Mark, 'from' | 'to'>): { from: number; to: number } => {
  const end = text.indexOf('\n', to)
  return { from: text.lastIndexOf('\n', from - 1) + 1, to: end < 0 ? text.length : end }
}
function whereOf(text: string, mark: Mark): string {
  const line = lineAround(text, mark)
  return shortly(text.slice(line.from, line.to), mark.from - line.from)
}

function spotOf(text: string, mark: Mark, marks: readonly Mark[]): Spot {
  const line = lineAround(text, mark)
  const [before, behind] = [text.slice(line.from, mark.from), text.slice(mark.to, line.to)]
  const whole = text.slice(line.from, line.to)
  const inLine: InLine = {
    isAlone: `${before}${behind}`.trim() === '', isBehindRoom: /(?:^|\s)$/.test(before), isEntry: /^\s*(?:[-*+]|\d+[.)])\s+$/.test(before) && behind.trim() === '', hasLines: !/^\s*#/.test(whole) && !whole.includes('|'), isPicture: /!\[(?:[^\]\\]|\\.)*\]\(\s*$/.test(before) && /^\s*\)/.test(behind), indent: /^\s*(?:(?:[-*+]|\d+[.)])\s+)*/.exec(before)![0].replace(/\S/g, ' '),
    needs: { before: /\S[^\n]*\n$/.test(text.slice(0, line.from)), behind: /^\n[^\n]*\S/.test(text.slice(line.to)) },
  }
  if (!isPart(mark)) return { ...inLine, from: mark.from, to: mark.to }
  const inside = marks.filter((one) => one.from >= line.from && one.to <= line.to)
  const beside = inside.reduceRight((rest, one) => rest.slice(0, one.from - line.from) + rest.slice(one.to - line.from), whole)
  // only marks of parts stand in this line: they take it with them
  if (beside.trim() !== '' || !inside.every(isPart)) return { ...inLine, from: mark.from, to: mark.to }
  const next = inside[inside.indexOf(mark) + 1]
  return { ...inLine, from: mark === inside[0] ? line.from : mark.from, to: next ? next.from : Math.min(line.to + 1, text.length) }
}

/** The places that Markdown reads as a part of code. */
function* placesInCode(text: string, placed: ReadonlyArray<MarkAt<Spot>>): Generator<MarkAt<Spot>> {
  if (!text.includes('`') && !/^(?: {4}|\t)/m.test(text)) return
  const inCode = blocksOf(text).flatMap((block) => (block.kind === 'code' ? [block.text] : wordsIn(block).filter(({ code }) => code).map((one) => one.text))).flatMap((code) => marksIn(code).marks.map(sayMark))
  for (const one of placed) if (inCode.includes(sayMark(one.mark))) yield one
}
const wordsIn = (block: Block): Words[] => (block.kind === 'table' ? [block.head, ...block.rows].flat(2) : 'words' in block ? block.words : [])

/** A value stays what it is: none of its signs is Markdown. */
function valueIn(value: string, { isBehindRoom, isEntry, hasLines, indent }: InLine): string {
  // an empty line at its beginning or its end says nothing. More room before it would make code of it, or move the lines of an entry
  const begun = value.replace(/^\s+/, isBehindRoom ? '' : ' ')
  const last = begun.indexOf('\n', begun.trimEnd().length)
  const text = last < 0 ? begun : `${begun.slice(0, last)} `
  if (isEntry && text.trim() === '') return '&nbsp;'
  return text.split(/(?<![^\S\n])[^\S\n]*\n\s*/).map((line) => asPlainMarkdown(line)).join(hasLines ? `\\\n${indent}` : ' ')
}

function freeIn(markdown: string, { isAlone, hasLines, indent, needs }: InLine): string {
  const blocks = blocksOf(markdown, { isFree: true })
  // the room before the first line stands in the text already
  if (isAlone) return `${needs.before ? `\n${indent}` : ''}${markdownOf(blocks).split('\n').map((line, index) => (index === 0 || line === '' ? line : `${indent}${line}`)).join('\n')}${needs.behind ? '\n' : ''}`
  return inMarkdown(inOneLine(blocks), hasLines ? 'lines' : 'line')
}

/** Between other words there is no room for a heading or a list: only their words are left. */
function inOneLine(blocks: readonly Block[]): Words[] {
  const words: Words[] = []
  for (const block of blocks) {
    const more = block.kind === 'code' ? [{ text: plainWords([{ text: block.text }]), code: true as const }] : block.kind === 'line' ? [] : wordsIn(block).flatMap((one, index) => (block.kind === 'table' && index > 0 ? [{ text: ' ' }, one] : [one]))
    if (words.length > 0 && more.length > 0) words.push({ text: ' ' })
    words.push(...more)
  }
  return words
}
