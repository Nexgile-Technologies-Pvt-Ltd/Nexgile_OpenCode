/**
 * What the services of three companies say of a page, in one form (BLD-4), and how the pieces of a page come out of it: words by hand line by line, a table
 * with what is written in its cells, a box to tick with the words beside it. A printed word is taken only when the first reading was not sure of its own.
 */
import type { SeenPiece } from '../placed.ts'

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
interface InDots {
  /** In the dots of the picture that was sent. */
  box: Box
  /** 0 to 100, as the service says it. */
  certainty: number
}
export interface ServiceWord extends InDots {
  text: string
  isHand: boolean
}
export interface ServicePage {
  /** Line by line, each word once. */
  lines: ServiceWord[][]
  tables: Array<InDots & { rows: string[][] }>
  formulas: Array<InDots & { latex: string }>
  ticks: Array<InDots & { isOn: boolean }>
  /** Where somebody has signed. */
  signatures: InDots[]
}

/** The box around some points, or around some boxes. */
export const boxOf = (points: ReadonlyArray<readonly [x: number, y: number]>): Box => ({
  left: Math.min(...points.map(([x]) => x)), top: Math.min(...points.map(([, y]) => y)), right: Math.max(...points.map(([x]) => x)), bottom: Math.max(...points.map(([, y]) => y)),
})
export const around = (boxes: readonly Box[]): Box => boxOf(boxes.flatMap(({ left, top, right, bottom }) => [[left, top], [right, bottom]] as const))
/** The middle of one lies in the other. */
export function isIn({ left, top, right, bottom }: Box, outer: Box): boolean {
  const [x, y] = [(left + right) / 2, (top + bottom) / 2]
  return x >= outer.left && x <= outer.right && y >= outer.top && y <= outer.bottom
}
const oneLine = (text: string): string => text.normalize('NFC').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()

/** Cells of a table by their place, as rows. An empty one is "". */
export function rowsOf(cells: ReadonlyArray<{ row: number; column: number; text: string }>): string[][] {
  const [rows, columns] = [Math.max(-1, ...cells.map(({ row }) => row)) + 1, Math.max(-1, ...cells.map(({ column }) => column)) + 1]
  // nobody writes a table of so many cells on one page, and a wrong number must not take the memory
  if (rows * columns > 20_000) return []
  const all = Array.from({ length: rows }, () => Array.from({ length: columns }, () => ''))
  for (const { row, column, text } of cells) all[row]![column] = oneLine(text)
  return all
}

/** How a box to tick stands in the cell of a table. */
export const IN_CELL = { on: '[x]', off: '[ ]' } as const

/** So many times the height of a box, and the words beside it no longer belong to it. */
const NEAR = 2.5

export function seenOf({ lines, tables, formulas, ticks, signatures }: ServicePage, { print }: { print: boolean }): SeenPiece[] {
  const [inTable, inFormula] = [(box: Box) => tables.some((table) => isIn(box, table.box)), (box: Box) => formulas.some((formula) => isIn(box, formula.box))]
  const besideTick = new Set<ServiceWord>()
  const outer = ticks.filter(({ box }) => !inTable(box)).map(({ box, isOn, certainty }): SeenPiece => {
    const words = beside(box, lines, ticks.map((one) => one.box))
    words.forEach((word) => besideTick.add(word))
    return { content: { kind: 'tick', isOn, text: oneLine(words.map(({ text }) => text).join(' ')) }, box: around([box, ...words.map((word) => word.box)]), certainty: leastOf([certainty, ...words.map((word) => word.certainty)]) }
  })
  const written = lines.flatMap((line) => runsOf(line.filter((word) => !inTable(word.box) && !inFormula(word.box) && !besideTick.has(word)))).flatMap((run): SeenPiece[] => {
    const text = oneLine(run.map((word) => word.text).join(' '))
    const { isHand } = run[0]!
    if (text === '' || (!isHand && !print)) return []
    return [{ content: { kind: isHand ? 'handwriting' : 'print', text }, box: around(run.map((word) => word.box)), certainty: leastOf(run.map((word) => word.certainty)) }]
  })
  return [
    ...written,
    ...tables.flatMap(({ rows, box, certainty }): SeenPiece[] => (rows.some((cells) => cells.some((cell) => cell !== '')) ? [{ content: { kind: 'table', rows }, box, certainty }] : [])),
    ...formulas.flatMap(({ latex, box, certainty }): SeenPiece[] => (oneLine(latex) === '' ? [] : [{ content: { kind: 'formula', latex: oneLine(latex) }, box, certainty }])),
    ...outer,
    ...signatures.map(({ box, certainty }): SeenPiece => ({ content: { kind: 'signature', isThere: true }, box, certainty })),
  ]
}

/** As sure as the word of which the service is least sure: a person looks at the whole line. */
export const leastOf = (certainties: readonly number[]): number => Math.min(100, ...certainties)

/** The words of a line that were written in one way, one after the other. */
function runsOf(line: readonly ServiceWord[]): ServiceWord[][] {
  const runs: ServiceWord[][] = []
  for (const word of line) {
    const last = runs.at(-1)
    if (last && last[0]!.isHand === word.isHand) last.push(word)
    else runs.push([word])
  }
  return runs
}

/** The words to the right of a box, up to the next box or a gap. Where nothing stands there: those to its left. */
function beside(box: Box, lines: readonly ServiceWord[][], boxes: readonly Box[]): ServiceWord[] {
  const [height, middle] = [box.bottom - box.top, (box.top + box.bottom) / 2]
  const onLine = lines.flat().filter((word) => middle >= word.box.top - height * 0.2 && middle <= word.box.bottom + height * 0.2)
  const others = boxes.filter((one) => one !== box && Math.abs((one.top + one.bottom) / 2 - middle) < height)
  const follow = (words: ServiceWord[], gapOf: (word: ServiceWord, last: Box) => number, isOver: (word: ServiceWord) => boolean): ServiceWord[] => {
    const found: ServiceWord[] = []
    for (const word of words) {
      if (isOver(word) || gapOf(word, found.at(-1)?.box ?? box) > NEAR * height) break
      found.push(word)
    }
    return found
  }
  const right = follow(
    onLine.filter((word) => word.box.left >= box.left + (box.right - box.left) / 2).sort((a, b) => a.box.left - b.box.left),
    (word, last) => word.box.left - last.right, (word) => others.some((one) => one.left > box.left && one.left < word.box.right),
  )
  if (right.length > 0) return right
  return follow(
    onLine.filter((word) => word.box.right <= box.left + (box.right - box.left) / 2).sort((a, b) => b.box.left - a.box.left),
    (word, last) => last.left - word.box.right, (word) => others.some((one) => one.right < box.right && one.right > word.box.left),
  ).reverse()
}
