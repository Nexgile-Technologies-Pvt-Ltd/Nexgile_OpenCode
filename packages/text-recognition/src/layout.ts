/**
 * From words with their places to lines in the order in which a person reads them. The engine takes the columns of a table for columns of a text, so
 * "Pump P-20", "12" and "10.00" would stand far apart. Here the lines of short blocks that stand side by side are the rows of a table again.
 */
import type { PageWord } from './words.ts'

/** One line, in cells. A line of running text has one. */
export interface Line {
  cells: PageWord[][]
}

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}
interface Block extends Box {
  lines: PageWord[][]
  /** So many letters has a usual line of it. */
  letters: number
}

const boxOf = (words: readonly PageWord[]): Box => ({
  left: Math.min(...words.map(({ x }) => x)), right: Math.max(...words.map(({ x, w }) => x + w)),
  top: Math.min(...words.map(({ y }) => y)), bottom: Math.max(...words.map(({ y, h }) => y + h)),
})
const middleOf = (values: readonly number[]): number => values.toSorted((a, b) => a - b)[values.length >> 1] ?? 0
const lettersIn = (words: readonly PageWord[]): number => words.reduce((sum, { text }) => sum + text.length + 1, -1)

/** A column of running text has at least so many lines, and at least so many letters in most of them. */
const TEXT_LINES = 3
const TEXT_LETTERS = 26
const isText = ({ lines, letters }: Block): boolean => lines.length >= TEXT_LINES && letters >= TEXT_LETTERS
/** They stand at the same height, at least in part. */
const isBeside = (a: Box, b: Box): boolean => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.3 * Math.min(a.bottom - a.top, b.bottom - b.top) && (a.right <= b.left || b.right <= a.left)

/** A word that only the second reading found and that stands inside of a block of the first one belongs to the line at its height there. */
function atHome(words: readonly PageWord[]): PageWord[] {
  const boxes = new Map([...Map.groupBy(words.filter(({ isLate }) => !isLate), ({ block }) => block)].map(([block, own]) => [block, { box: boxOf(own), own }]))
  return words.map((word) => {
    if (!word.isLate) return word
    const middle = word.y + word.h / 2
    const away = ({ y, h }: PageWord): number => Math.abs(y + h / 2 - middle)
    for (const { box, own } of boxes.values()) {
      if (word.x < box.left - word.h || word.x + word.w > box.right + word.h || middle < box.top || middle > box.bottom) continue
      const nearest = own.reduce((a, b) => (away(b) < away(a) ? b : a))
      if (away(nearest) < word.h / 2) return { ...word, block: nearest.block, line: nearest.line }
    }
    return word
  })
}

function blocksOf(words: readonly PageWord[]): Block[] {
  const byBlock = Map.groupBy(atHome(words), ({ block }) => block)
  return [...byBlock.values()].map((own) => {
    const lines = [...Map.groupBy(own, ({ line }) => line).values()].map((line) => line.toSorted((a, b) => a.x - b.x))
    return { ...boxOf(own), lines, letters: middleOf(lines.map(lettersIn)) }
  })
}

export function linesOf(words: readonly PageWord[]): Line[] {
  const blocks = blocksOf(words)
  // short blocks with a line at the same height belong together, and whatever stands beside one of them
  const boxes = blocks.map((block) => block.lines.map(boxOf))
  const sharesLine = (i: number, j: number): boolean => boxes[i]!.some((a) => boxes[j]!.some((b) => isBeside(a, b)))
  const group = blocks.map((_, i) => i)
  const rootOf = (i: number): number => (group[i] === i ? i : (group[i] = rootOf(group[i]!)))
  blocks.forEach((a, i) => blocks.forEach((b, j) => {
    if (i < j && !(isText(a) && isText(b)) && sharesLine(i, j)) group[rootOf(j)] = rootOf(i)
  }))
  const lines: Line[] = []
  const done = new Set<number>()
  for (let i = 0; i < blocks.length; i++) {
    const root = rootOf(i)
    if (done.has(root)) continue
    done.add(root)
    const own = blocks.filter((_, j) => rootOf(j) === root)
    if (own.length === 1) lines.push(...own[0]!.lines.map((line) => ({ cells: cellsOf(line) })))
    else lines.push(...rowsOf(own.flatMap((block) => block.lines)))
  }
  return inPlace(hasColumns(blocks) ? lines : lines.toSorted((a, b) => heightOf(a) - heightOf(b)))
}

/** With two columns of running text, only the engine's order of the blocks is right: first the one, then the other. */
const hasColumns = (blocks: readonly Block[]): boolean => blocks.some((a, i) => blocks.some((b, j) => i < j && isText(a) && isText(b) && isBeside(a, b)))
/** Of the first cell: a long line of a page from a slant goes up or down. */
const heightOf = ({ cells }: Line): number => {
  const { top, bottom } = boxOf(cells[0]!)
  return (top + bottom) / 2
}

const isLate = ({ cells }: Line): boolean => cells.every((cell) => cell.every(({ isLate: late }) => late))

/** A line that only the second reading found stands at the end of the list: it goes before the first line that lies below it. */
function inPlace(lines: readonly Line[]): Line[] {
  const placed = lines.filter((line) => !isLate(line)).map((line) => ({ line, box: boxOf(line.cells.flat()) }))
  for (const line of lines.filter(isLate).map((late) => ({ line: late, box: boxOf(late.cells.flat()) }))) {
    const isBelow = ({ box }: { box: Box }): boolean => (box.top + box.bottom) / 2 > (line.box.top + line.box.bottom) / 2
    const isOver = ({ box }: { box: Box }): boolean => box.left < line.box.right && line.box.left < box.right
    const same = placed.findIndex((other) => isBelow(other) && isOver(other))
    const at = same === -1 ? placed.findIndex(isBelow) : same
    placed.splice(at === -1 ? placed.length : at, 0, line)
  }
  return placed.map(({ line }) => line)
}

/** Lines at the same height are one row. Those of a page from a slant go up or down a little: a word belongs to the row that ends nearest before it. */
function rowsOf(lines: readonly PageWord[][]): Line[] {
  const rows: PageWord[][] = []
  for (const line of lines.toSorted((a, b) => boxOf(a).left - boxOf(b).left)) {
    const { top, bottom, left } = boxOf(line)
    const height = bottom - top
    const fit = rows
      .map((row) => {
        const before = row.filter(({ x, w }) => x + w <= left + height)
        const last = before.at(-1)
        return { row, isFree: before.length === row.length, away: last ? Math.abs(last.y + last.h / 2 - (top + bottom) / 2) : Number.POSITIVE_INFINITY, size: last?.h ?? 0 }
      })
      .filter(({ isFree, away, size }) => isFree && away < 0.6 * Math.max(height, size))
      .sort((a, b) => a.away - b.away)[0]
    if (fit) fit.row.push(...line)
    else rows.push([...line])
  }
  return rows.sort((a, b) => boxOf(a).top - boxOf(b).top).map((row) => ({ cells: cellsOf(row) }))
}

/** A gap wider than this many times the height of the letters is the border of a cell. */
const GAP = 1.6
function cellsOf(line: readonly PageWord[]): PageWord[][] {
  const size = middleOf(line.map(({ h }) => h))
  const cells: PageWord[][] = []
  let end = Number.NEGATIVE_INFINITY
  for (const word of line) {
    if (word.x - end > GAP * size) cells.push([])
    const cell = cells.at(-1)!
    const before = cell.at(-1)
    const isTorn = before !== undefined && isTornFrom(before, word)
    if (isTorn) cell[cell.length - 1] = { ...before, isSure: false }
    cell.push(isTorn ? { ...word, isSure: false } : word)
    end = word.x + word.w
  }
  return cells
}

/** Two words that look like one: "1.567 44" was "1.567,44", and "IN V-2026" was "INV-2026". Both readings can make this mistake, so it is no sure word. */
function isTornFrom(before: PageWord, word: PageWord): boolean {
  if (/(?:[.,]\d{3}|^\d{1,3})$/.test(before.text) && /^\d{2}$/.test(word.text)) return true
  return word.x - before.x - before.w < 0.25 * Math.max(word.h, before.h) && /\p{Lu}$/u.test(before.text) && /^\p{Lu}.*\d/u.test(word.text)
}
