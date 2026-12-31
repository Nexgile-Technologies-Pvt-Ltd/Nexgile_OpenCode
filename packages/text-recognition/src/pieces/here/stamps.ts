/** Stamps: words in a frame or a ring that was pressed on the page. They lie askew, or their ink has another colour than the print. */
import { dayIn } from '../day.ts'
import type { Line } from './lines.ts'
import { around, type Box, heightOf, type Ink, middleOf, type Shape, shapesIn, widthOf, wider } from './shapes.ts'

const WORDS = /\b(received|paid|approved|checked|entered|copy|original|confidential|cancelled|void|eingegangen|eingang|bezahlt|geprüft|freigegeben|gebucht|erledigt|kopie|entwurf|vertraulich|storniert|reçu|payé|pagado|recibido|pagato)\b/i
/** By more degrees than this, nobody prints a line. */
const ASKEW = 2.2
/** More than this, and the model for hands says that somebody wrote it: a note in blue ink with a day in it is no stamp. */
const LEAST_HAND = 1.5

export interface Stamp {
  box: Box
  lines: Line[]
  text: string
  day: string | null
  certainty: number
}

/** `isColoured`: the lines and the frames in ink of a colour are looked at alone, so that print under a stamp does not disturb. `taken`: tables and charts have frames too. */
export function stampsIn(ink: Ink, isColoured: boolean, lines: readonly Line[], taken: readonly Box[], size: number): Stamp[] {
  const { width, height } = ink
  const mask = isColoured ? wider(ink.coloured, width, height, 2) : ink.mask
  const { shapes, ids } = shapesIn(mask, width, height)
  const own = lines.filter((line) => line.isColoured === isColoured)
  const left = new Set(own)
  const found: Stamp[] = []
  const add = (box: Box, inside: Line[], isFramed: boolean) => {
    const turn = (middleOf(inside.map(({ cut }) => cut.angle)) * Math.PI) / 180
    const down = ({ cut }: Line) => cut.y * Math.cos(turn) - cut.x * Math.sin(turn)
    const along = ({ cut }: Line) => cut.x * Math.cos(turn) + cut.y * Math.sin(turn)
    const sorted = [...inside].sort((a, b) => (Math.abs(down(a) - down(b)) < Math.min(a.cut.h, b.cut.h) * 0.5 ? along(a) - along(b) : down(a) - down(b)))
    const text = sorted.map((line) => line.text).join(' ')
    const letters = sorted.reduce((sum, line) => sum + line.text.length, 0)
    for (const line of inside) left.delete(line)
    found.push({ box, lines: sorted, text, day: dayIn(text), certainty: Math.round(100 * (sorted.reduce((sum, line) => sum + line.certainty * line.text.length, 0) / letters) * (isFramed ? 0.98 : 0.85)) })
  }
  const frames = [...shapes.entries()].filter(([, shape]) => shape.dots > 0 && widthOf(shape) > 2.5 * size && heightOf(shape) > 1.4 * size && widthOf(shape) < width * 0.55 && heightOf(shape) < height * 0.35)
    .sort(([, a]: [number, Shape], [, b]: [number, Shape]) => widthOf(b) * heightOf(b) - widthOf(a) * heightOf(a))
  for (const [i, frame] of frames) {
    const inside = [...left].filter((line) => line.cut.x > frame.left && line.cut.x < frame.right && line.cut.y > frame.top && line.cut.y < frame.bottom)
    if (inside.length === 0 || inside.length > 7) continue
    // the words themselves are shapes too: a frame is around them, on all sides
    const text = around(inside)
    if (frame.dots / (widthOf(frame) * heightOf(frame)) > 0.42 || heightOf(frame) < heightOf(text) * 0.98 || widthOf(frame) < widthOf(text) * 0.98) continue
    if (!isAround(ids, width, height, i + 1, frame, inside)) continue
    if (taken.some((box) => frame.left < box.right && frame.right > box.left && frame.top < box.bottom && frame.bottom > box.top && widthOf(box) > widthOf(frame) * 0.8 && !isColoured)) continue
    const isAskew = Math.abs(middleOf(inside.map(({ cut }) => cut.angle))) > ASKEW
    if (!isColoured && !isAskew && !inside.some((line) => WORDS.test(line.text))) continue
    add(frame, inside, true)
  }
  // without a frame: a few printed lines close to each other with the same turn, and a day or a word of a stamp among them
  for (const line of [...left]) {
    if (!left.has(line) || line.hand > LEAST_HAND || !(WORDS.test(line.text) || dayIn(line.text) !== null) || (!isColoured && Math.abs(line.cut.angle) < ASKEW)) continue
    const group = [line]
    for (let more = true; more; ) {
      const box = around(group)
      const next = [...left].find((one) => !group.includes(one) && Math.abs(one.cut.angle - line.cut.angle) < 3 && one.left < box.right && one.right > box.left && one.top < box.bottom + size && one.bottom > box.top - size)
      more = next !== undefined && group.length < 6
      if (next) group.push(next)
    }
    add(around(group), group, false)
  }
  return found
}

/** Seen from its middle, nearly every way out leads through the frame behind the words. Letters that touch each other are no frame. */
function isAround(ids: Int32Array, width: number, height: number, id: number, frame: Box, inside: readonly Line[]): boolean {
  const turn = (middleOf(inside.map(({ cut }) => cut.angle)) * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const level = inside.map(({ cut }) => ({ u: cut.x * cos + cut.y * sin, v: cut.y * cos - cut.x * sin, w: cut.w, h: cut.h }))
  // the box around a line of letters is a little larger than its ink
  const words = { left: Math.min(...level.map(({ u, w, h }) => u - w / 2 + h * 0.2)), right: Math.max(...level.map(({ u, w, h }) => u + w / 2 - h * 0.2)), top: Math.min(...level.map(({ v, h }) => v - h * 0.32)), bottom: Math.max(...level.map(({ v, h }) => v + h * 0.32)) }
  const [cx, cy] = [(frame.left + frame.right) / 2, (frame.top + frame.bottom) / 2]
  const far = Math.hypot(widthOf(frame), heightOf(frame)) / 2
  const WAYS = 72
  let out = 0
  for (let way = 0; way < WAYS; way++) {
    const [dx, dy] = [Math.cos((way * 2 * Math.PI) / WAYS), Math.sin((way * 2 * Math.PI) / WAYS)]
    for (let r = far; r > 0; r--) {
      const [x, y] = [Math.round(cx + dx * r), Math.round(cy + dy * r)]
      if (x < 0 || y < 0 || x >= width || y >= height || ids[y * width + x] !== id) continue
      const [u, v] = [x * cos + y * sin, y * cos - x * sin]
      if (u < words.left || u > words.right || v < words.top || v > words.bottom) out++
      break
    }
  }
  return out >= WAYS * 0.8
}
