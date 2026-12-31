/**
 * What stands on a page and is no printed word that was read: a stamp, a note by hand, a signature, a chart, a tick box, a drawing. The engine for printed text
 * says nothing about them, so whoever reads the page would not hear that there is more on it. Only how many there are is said here, not what they are.
 */
import type { Grey } from './picture.ts'
import type { Frame } from './straighten.ts'

/** On the level picture the paper is white. */
const INK = 175
/** Of the usual height of a word: a bullet, a comma and dust are smaller. */
const LEAST_SIDE = 0.6
/** And so much of a square of that height is ink. */
const LEAST_DOTS = 0.12
/** Shapes that are no larger than a letter count when there are so many of them. */
const SMALL = 1.3
const FEW = 3
/** So many times as long as it is thick is a rule, an underline or the frame of a table. */
const RULE = 6
/** Thicker than this, it is a bar of a chart. */
const THICK = 0.4
/** A frame or a table is larger than so many words are high. A line in it is as long as this part of it. */
const LARGE = 4
const LINE_OF_FRAME = 0.4

interface Shape {
  left: number
  right: number
  top: number
  bottom: number
  dots: number[]
}

/**
 * `sheet` shows the part `frame` of the page in this scale, and `plain` the same with the light in which it was taken. `height`: of a usual word, in the dots of
 * the page, as `words`.
 */
export function marksOn(sheet: Grey, plain: Grey, frame: Frame, scale: number, words: readonly Frame[], height: number): number {
  const { width, height: rows, data } = sheet
  const usual = height * scale
  const ink = new Uint8Array(width * rows)
  for (let at = 0; at < ink.length; at++) if (data[at]! < INK) ink[at] = 1
  const around = 0.25 * usual
  for (const { x, y, w, h } of words) {
    const [left, right] = [Math.max(0, Math.floor((x - frame.x) * scale - around)), Math.min(width, Math.ceil((x + w - frame.x) * scale + around))]
    const [top, bottom] = [Math.max(0, Math.floor((y - frame.y) * scale - around)), Math.min(rows, Math.ceil((y + h - frame.y) * scale + around))]
    for (let row = top; row < bottom; row++) if (right > left) ink.fill(0, row * width + left, row * width + right)
  }
  const isAtEdge = ({ left, right, top, bottom }: Shape): boolean => left <= 1 || top <= 1 || right >= width - 2 || bottom >= rows - 2
  // a letter that the engine has left out beside a word is one small shape. A tick box is hollow
  const isSmall = ({ left, right, top, bottom, dots }: Shape): boolean => Math.max(right - left, bottom - top) < SMALL * usual && !(Math.abs(right - left - bottom + top) < 0.25 * usual && dots.length < 0.7 * (right - left) * (bottom - top))
  const isMark = ({ left, right, top, bottom, dots }: Shape): boolean => {
    const [w, h] = [right - left + 1, bottom - top + 1]
    return Math.max(w, h) >= LEAST_SIDE * usual && dots.length >= LEAST_DOTS * usual * usual && w < RULE * h && h < RULE * w
  }
  let count = areasOn(plain, words.map(({ x, y, w, h }) => ({ x: (x + w / 2 - frame.x) * scale, y: (y + h / 2 - frame.y) * scale })), usual)
  const strokes: Shape[] = []
  let small = 0
  for (const shape of shapesOf(ink, width, rows)) {
    // the shadow at the edge of a scan, and the table under the sheet on a photo
    if (isAtEdge(shape)) continue
    if (shape.right - shape.left > RULE * (shape.bottom - shape.top)) strokes.push(shape)
    const marks = (Math.max(shape.right - shape.left, shape.bottom - shape.top) < LARGE * usual ? [shape] : withoutLines(shape, width, THICK * usual)).filter(isMark)
    for (const mark of marks) isSmall(mark) ? small++ : count++
  }
  if (small >= FEW) count += small
  return count + strokes.filter((one) => isOfFormula(one, strokes, words.map(({ x, y, w, h }) => ({ left: (x - frame.x) * scale, right: (x + w - frame.x) * scale, top: (y - frame.y) * scale, bottom: (y + h - frame.y) * scale })), usual)).length
}

/** The stroke of a fraction, with something close above and close below it, and the upper one of an equals sign that nobody has read. */
function isOfFormula({ left, right, top, bottom }: Shape, strokes: readonly Shape[], words: ReadonlyArray<Omit<Shape, 'dots'>>, usual: number): boolean {
  const length = right - left
  if (length < 0.3 * usual || length > 12 * usual) return false
  const middle = (left + right) / 2
  if (length < 1.5 * usual && strokes.some((other) => other.top > bottom && other.top - bottom < 0.5 * usual && Math.abs(other.left - left) < 0.2 * usual && Math.abs(other.right - right) < 0.2 * usual)) return true
  const near = words.filter((word) => word.left > left - usual && word.right < right + usual && Math.abs((word.left + word.right) / 2 - middle) < 0.5 * length)
  return near.some((word) => word.bottom <= top + 0.2 * usual && top - word.bottom < 0.5 * usual) && near.some((word) => word.top >= bottom - 0.2 * usual && word.top - bottom < 0.5 * usual)
}

/** Of the shade of the paper: tiles that differ less belong together, and an area is darker than all around it by so much. */
const [SAME_SHADE, DARKER_BY] = [0.05, 0.1]
/** An area has at least so many tiles, and at most this part of the page. */
const [LEAST_TILES, MOST_OF_PAGE] = [6, 0.4]

/** Pale areas without a word, such as the bars of a chart: when the light is evened out they look like paper. A shadow has no edge. */
function areasOn({ data, width, height }: Grey, words: ReadonlyArray<{ x: number; y: number }>, usual: number): number {
  const tile = Math.max(4, Math.round(usual * 0.6))
  const [cols, rows] = [Math.floor(width / tile), Math.floor(height / tile)]
  if (cols < 3 || rows < 3) return 0
  const shades = new Float32Array(cols * rows)
  const counts = new Uint32Array(256)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      counts.fill(0)
      for (let y = row * tile; y < (row + 1) * tile; y++) for (let x = col * tile; x < (col + 1) * tile; x++) counts[data[y * width + x]!]!++
      let [left, shade] = [tile * tile * 0.3, 255]
      for (; shade > 0 && (left -= counts[shade]!) > 0; shade--);
      shades[row * cols + col] = shade
    }
  }
  const [left, right] = [Math.min(...words.map(({ x }) => x)), Math.max(...words.map(({ x }) => x))]
  const paper = Float32Array.from(shades).sort()[Math.floor(shades.length * 0.9)]!
  const areas = new Int32Array(shades.length).fill(-1)
  let count = 0
  for (let start = 0; start < shades.length; start++) {
    if (areas[start] !== -1) continue
    areas[start] = start
    const [own, next] = [[start], [start]]
    const around: number[] = []
    let isAtEdge = false
    for (let at = next.pop(); at !== undefined; at = next.pop()) {
      const [x, y] = [at % cols, Math.floor(at / cols)]
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) isAtEdge = true
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const [col, row] = [x + dx, y + dy]
        if (col < 0 || row < 0 || col >= cols || row >= rows) continue
        const other = row * cols + col
        if (Math.abs(shades[other]! - shades[at]!) > SAME_SHADE * paper) {
          around.push(shades[other]!)
          continue
        }
        if (areas[other] !== -1) continue
        areas[other] = start
        own.push(other)
        next.push(other)
      }
    }
    if (isAtEdge || own.length < LEAST_TILES || own.length > MOST_OF_PAGE * shades.length) continue
    const shade = own.reduce((sum, at) => sum + shades[at]!, 0) / own.length
    if (around.filter((other) => other - shade > DARKER_BY * paper).length < 0.6 * around.length) continue
    const middle = (own.reduce((sum, at) => sum + (at % cols), 0) / own.length + 0.5) * tile
    // the table beside the sheet
    if (middle < left || middle > right) continue
    // the shaded head of a table
    if (!words.some(({ x, y }) => areas[Math.min(rows - 1, Math.floor(y / tile)) * cols + Math.min(cols - 1, Math.floor(x / tile))] === start)) count++
  }
  return count
}

/** What hangs together. The ink is used up. */
function shapesOf(ink: Uint8Array, width: number, rows: number): Shape[] {
  const shapes: Shape[] = []
  const next: number[] = []
  for (let start = 0; start < ink.length; start++) {
    if (ink[start] === 0) continue
    ink[start] = 0
    next.push(start)
    const shape: Shape = { left: width, right: 0, top: rows, bottom: 0, dots: [] }
    for (let at = next.pop(); at !== undefined; at = next.pop()) {
      const [x, y] = [at % width, Math.floor(at / width)]
      shape.dots.push(at)
      shape.left = Math.min(shape.left, x)
      shape.right = Math.max(shape.right, x)
      shape.top = Math.min(shape.top, y)
      shape.bottom = Math.max(shape.bottom, y)
      for (let row = Math.max(0, y - 1); row <= Math.min(rows - 1, y + 1); row++) {
        for (let column = Math.max(0, x - 1); column <= Math.min(width - 1, x + 1); column++) {
          const other = row * width + column
          if (ink[other] === 0) continue
          ink[other] = 0
          next.push(other)
        }
      }
    }
    shapes.push(shape)
  }
  return shapes
}

/** A large shape without its straight lines: what hangs on them, such as writing in a table. */
function withoutLines({ left, right, top, bottom, dots }: Shape, width: number, thick: number): Shape[] {
  const [w, h] = [right - left + 1, bottom - top + 1]
  const own = new Uint8Array(w * h)
  for (const at of dots) own[(Math.floor(at / width) - top) * w + (at % width) - left] = 1
  // a line that is not quite level lies in several rows
  const lying = longOnes(h, w, thick, (line, along) => own[line * w + along] === 1)
  const standing = longOnes(w, h, thick, (line, along) => own[along * w + line] === 1)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (lying[y] === 1 || standing[x] === 1) own[y * w + x] = 0
  return shapesOf(own, w, h)
}
function longOnes(lines: number, length: number, thick: number, isInk: (line: number, along: number) => boolean): Uint8Array {
  const NEAR = 2
  const isLong = new Uint8Array(lines)
  let from = 0
  for (let line = 0; line < lines; line++) {
    let count = 0
    for (let along = 0; along < length; along++) {
      for (let near = Math.max(0, line - NEAR); near <= Math.min(lines - 1, line + NEAR); near++) {
        if (!isInk(near, along)) continue
        count++
        break
      }
    }
    if (count >= LINE_OF_FRAME * length) continue
    if (line > from && line - from <= thick + 2 * NEAR) isLong.fill(1, from, line)
    from = line + 1
  }
  if (lines - from <= thick + 2 * NEAR) isLong.fill(1, from, lines)
  return isLong
}
