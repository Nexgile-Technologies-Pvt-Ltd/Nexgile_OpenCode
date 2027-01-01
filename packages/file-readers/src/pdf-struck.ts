/**
 * The words of a PDF page that have a line through them (#2498). A PDF has no struck-through letters: it draws the letters, and a thin
 * line across them. So the lines of a page are laid on its words, and a line through the middle of some of them, no longer than they
 * are, strikes them: a border, an underline and the arrow behind a label do not. The words get the marks of `marks.ts`, as in a Word file.
 * A line that a reader of the file added with a pen for comments is none of the page's own, and pdf.js does not tell of it.
 */
import { STRUCK_END, STRUCK_START } from './marks.ts'
import type { PdfWords } from './pdf-lines.ts'

/** A thin line of a page, by its two ends, in the page's units. */
export interface PdfLine {
  ends: readonly [readonly [x: number, y: number], readonly [x: number, y: number]]
  thickness: number
}

export type Matrix = [number, number, number, number, number, number]
export const times = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]

/** How many numbers each step of a path has. */
const NUMBERS = { moveTo: 2, lineTo: 2, curveTo: 6, curveTo2: 4, curveTo3: 4, closePath: 0, rectangle: 4 } as const
const PAINTED = ['stroke', 'closeStroke', 'fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'] as const
const STROKED = new Set<string>(PAINTED.filter((name) => /stroke/i.test(name)))
/** A line that is shorter strikes no word; one that is thicker is a box. */
const SHORTEST = 2
const THICKEST = 4
/** A page with more lines is a drawing. */
const LINES_MAX = 5000

/** The thin lines that a page draws, from what pdf.js says it does (`getOperatorList`). */
export function linesDrawn({ fnArray, argsArray }: { fnArray: readonly number[]; argsArray: readonly unknown[][] }, OPS: Readonly<Record<string, number>>): PdfLine[] {
  const painted = new Map(PAINTED.map((name) => [OPS[name], name] as const))
  const numbersOf = new Map(Object.entries(NUMBERS).map(([name, count]) => [OPS[name], count]))
  const lines: PdfLine[] = []
  let now = { at: [1, 0, 0, 1, 0, 0] as Matrix, width: 1 }
  const above: (typeof now)[] = []
  /** The path that is drawn, which the next step paints or not: each part of it, as its corners; null for one with a curve. */
  let path: ([number, number][] | null)[] = []
  const point = (x: number, y: number): [number, number] => [now.at[0] * x + now.at[2] * y + now.at[4], now.at[1] * x + now.at[3] * y + now.at[5]]

  const take = (steps: readonly number[], numbers: readonly number[]) => {
    let i = 0
    for (const step of steps) {
      const [x = 0, y = 0, width = 0, height = 0] = numbers.slice(i, i + 4)
      if (step === OPS.moveTo) path.push([point(x, y)])
      else if (step === OPS.lineTo) path.at(-1)?.push(point(x, y))
      else if (step === OPS.rectangle) path.push([point(x, y), point(x + width, y), point(x + width, y + height), point(x, y + height)])
      else if (step !== OPS.closePath && path.length > 0) path[path.length - 1] = null
      i += numbersOf.get(step) ?? 0
    }
  }
  const paint = (isStroked: boolean) => {
    const drawn = isStroked ? now.width * Math.sqrt(Math.abs(now.at[0] * now.at[3] - now.at[1] * now.at[2])) : 0
    for (const corners of path) {
      const line = corners && lineOf(corners, drawn)
      if (line && lines.length <= LINES_MAX) lines.push(line)
    }
    path = []
  }
  fnArray.forEach((fn, i) => {
    const args = argsArray[i] ?? []
    if (fn === OPS.save) above.push({ ...now })
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) now = above.pop() ?? now
    else if (fn === OPS.transform) now = { ...now, at: times(now.at, args as Matrix) }
    else if (fn === OPS.paintFormXObjectBegin) {
      above.push({ ...now })
      if (Array.isArray(args[0])) now = { ...now, at: times(now.at, args[0] as Matrix) }
    } else if (fn === OPS.setLineWidth) now = { ...now, width: Number(args[0]) }
    else if (fn === OPS.setGState) {
      const width = (args[0] as [string, unknown][] | undefined)?.find(([name]) => name === 'LW')?.[1]
      if (typeof width === 'number') now = { ...now, width }
    } else if (fn === OPS.constructPath) take(args[0] as number[], args[1] as number[])
    else if (painted.has(fn)) paint(STROKED.has(painted.get(fn)!))
    else if (fn === OPS.endPath) path = []
  })
  return lines.length > LINES_MAX ? [] : lines
}

/** The line that these corners are when they all lie in a narrow strip. */
function lineOf(corners: readonly [number, number][], drawn: number): PdfLine | null {
  const first = corners[0]!
  const last = corners.reduce((far, corner) => (Math.hypot(corner[0] - first[0], corner[1] - first[1]) > Math.hypot(far[0] - first[0], far[1] - first[1]) ? corner : far), first)
  const length = Math.hypot(last[0] - first[0], last[1] - first[1])
  if (length < SHORTEST) return null
  // the far corner of a bar lies across it: its long side says which way it goes
  const isFlat = Math.abs(last[0] - first[0]) >= Math.abs(last[1] - first[1])
  const isUpright = corners.every((corner, i) => Math.min(Math.abs(corner[0] - corners[(i + 1) % corners.length]![0]), Math.abs(corner[1] - corners[(i + 1) % corners.length]![1])) < 0.01)
  const [dx, dy] = corners.length > 2 && isUpright ? (isFlat ? [1, 0] : [0, 1]) : [(last[0] - first[0]) / length, (last[1] - first[1]) / length]
  const along = corners.map(([x, y]) => x * dx + y * dy)
  const across = corners.map(([x, y]) => y * dx - x * dy)
  const [from, to, low, high] = [Math.min(...along), Math.max(...along), Math.min(...across), Math.max(...across)]
  const thickness = high - low + drawn
  if (thickness > THICKEST || to - from < SHORTEST) return null
  const middle = (low + high) / 2
  return { ends: [[from * dx - middle * dy, from * dy + middle * dx], [to * dx - middle * dy, to * dy + middle * dx]], thickness }
}

/** Where a line strikes words: so many sizes of its letters above the foot of the line, and so thick at most. */
const LOWEST = 0.12
const HIGHEST = 0.5
const THIN = 0.2
/** A line may begin before the words it strikes, and end behind them, by so many sizes of their letters. */
const BEYOND = 0.5
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u

/** The words with the marks of struck-through text around those that a line strikes. */
export function struckThrough(items: readonly PdfWords[], lines: readonly PdfLine[]): PdfWords[] {
  /** What is struck of each of them, along its line. */
  const struck = new Map<number, [from: number, to: number][]>()
  const places = lines.length === 0 ? [] : items.map(placeOf)
  for (const line of lines) {
    const on: { i: number; from: number; to: number }[] = []
    let [begin, end, size] = [Infinity, -Infinity, 0]
    places.forEach((place, i) => {
      if (items[i]!.str.trim() === '' || line.thickness > place.size * THIN) return
      const [a, b] = line.ends.map(([x, y]) => ({ along: x * place.cos + y * place.sin, rise: (y * place.cos - x * place.sin - place.across) / place.size }))
      if (Math.min(a!.rise, b!.rise) < LOWEST || Math.max(a!.rise, b!.rise) > HIGHEST || Math.abs(a!.rise - b!.rise) > 0.05) return
      const [from, to] = [Math.min(a!.along, b!.along), Math.max(a!.along, b!.along)]
      if (Math.min(to, place.to) - Math.max(from, place.from) < Math.min(place.size * 0.2, (place.to - place.from) / 2)) return
      on.push({ i, from, to })
      ;[begin, end, size] = [Math.min(begin, place.from - from), Math.max(end, place.to - to), Math.max(size, place.size)]
    })
    // a longer line goes behind the words, such as an arrow with its label
    if (on.length === 0 || begin > size * BEYOND || end < -size * BEYOND) continue
    for (const { i, from, to } of on) struck.set(i, [...(struck.get(i) ?? []), [from, to]])
  }
  return items.map((item, i) => {
    const parts = struck.get(i)
    return parts ? { ...item, str: marked(item.str, places[i]!, parts) } : item
  })
}

interface Place {
  from: number
  to: number
  across: number
  size: number
  cos: number
  sin: number
}

function placeOf({ width, transform }: PdfWords): Place {
  const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = transform
  const length = Math.hypot(a, b) || 1
  const [cos, sin] = [a / length, b / length]
  const from = x * cos + y * sin
  return { from, to: from + (width || 0), across: y * cos - x * sin, size: Math.hypot(c, d) || length, cos, sin }
}

/** About how wide a letter is beside others, in parts of its size: the file gives the width of the whole piece alone. */
const widthOf = (letter: string): number => (/[mwMW@%—…]/.test(letter) ? 0.85 : /\p{Lu}/u.test(letter) ? 0.67 : /[iljtfrI .,;:'’|!()[\]/-]/.test(letter) ? 0.3 : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(letter) ? 1 : 0.54)

function marked(str: string, place: Place, parts: readonly (readonly [number, number])[]): string {
  const letters = [...str]
  const length = place.to - place.from
  const isEven = Math.abs(length / (letters.length * place.size) - 0.6) < 0.01
  const widths = letters.map((letter) => (isEven ? 1 : widthOf(letter)))
  const scale = length / widths.reduce((sum, width) => sum + width, 0)
  /** Where each letter begins, and the last one ends. */
  const edges = widths.reduce<number[]>((all, width) => [...all, all.at(-1)! + width * scale], [place.from])
  const isWord = (i: number) => i === 0 || i === letters.length || /\s/.test(letters[i]!) !== /\s/.test(letters[i - 1]!)
  /** The place between two letters that is meant: the edge of a word when one is as near as the widths are sure. */
  const nearest = (at: number): number => {
    const sure = place.size * 0.3 + (at - place.from) * 0.02
    const near = (among: number[]) => among.reduce((best, i) => (Math.abs(edges[i]! - at) < Math.abs(edges[best]! - at) ? i : best), among[0]!)
    const word = near(edges.flatMap((_, i) => (isWord(i) ? [i] : [])))
    return Math.abs(edges[word]! - at) <= sure ? word : near(edges.map((_, i) => i))
  }
  const isBackwards = RIGHT_TO_LEFT.test(str)
  const isStruck = letters.map(() => false)
  for (const [from, to] of parts) {
    const isWhole = from <= place.from + place.size * 0.3 && to >= place.to - place.size * 0.3
    // letters from right to left: the file does not say at which end the first one stands
    if (isBackwards && !isWhole && Math.min(to, place.to) - Math.max(from, place.from) < length / 2) continue
    isStruck.fill(true, isWhole || isBackwards ? 0 : nearest(Math.max(from, place.from)), isWhole || isBackwards ? letters.length : nearest(Math.min(to, place.to)))
  }
  return letters.map((letter, i) => `${isStruck[i] && !isStruck[i - 1] ? STRUCK_START : ''}${letter}${isStruck[i] && !isStruck[i + 1] ? STRUCK_END : ''}`).join('')
}
