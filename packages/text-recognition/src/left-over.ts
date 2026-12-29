/**
 * What stands on the page and in no reading. A digit that is alone in the column of a table is so small a block that the engine takes it for dust, and
 * nobody would hear of it: "Pump | 7 | 36.90" becomes "Pump | 36.90", and every word of that is sure.
 */
import type { Grey } from './picture.ts'
import type { Frame } from './straighten.ts'

/** On the level picture the paper is white. */
const INK = 150
/** Of the usual height of a word with a tall letter. A comma and a speck are smaller, the picture of a stamp is larger. */
const [LEAST_HEIGHT, MOST_HEIGHT] = [0.55, 1.6]
const MOST_WIDTH = 1.6
/** Signs that stand closer than that belong together. */
const GAP = 0.5
/** Whatever has more of them is a drawing, written by hand or a long table. Then only those count that stand in a line with a word, as in a table. */
const MANY = 40
/** Two columns of digits on a full page. Looking at each of them takes a while. */
const MOST = 150
/** The number of the page stands so far below the last line. */
const MARGIN = 5

/** `sheet` shows the part `frame` of the page in this scale. `height`: of a usual word, in the dots of the page, as `words` and the places that come out. */
export function leftOver(sheet: Grey, frame: Frame, scale: number, words: readonly Frame[], height: number): Frame[] {
  const { width, height: rows } = sheet
  const usual = height * scale
  const ink = new Uint8Array(width * rows)
  for (let at = 0; at < ink.length; at++) if (sheet.data[at]! < INK) ink[at] = 1
  const around = 0.12 * usual
  for (const { x, y, w, h } of words) {
    const [left, right] = [Math.max(0, Math.floor((x - frame.x) * scale - around)), Math.min(width, Math.ceil((x + w - frame.x) * scale + around))]
    const [top, bottom] = [Math.max(0, Math.floor((y - frame.y) * scale - around)), Math.min(rows, Math.ceil((y + h - frame.y) * scale + around))]
    for (let row = top; row < bottom; row++) ink.fill(0, row * width + left, row * width + right)
  }
  const signs: Frame[] = []
  const next: number[] = []
  for (let start = 0; start < ink.length; start++) {
    if (ink[start] === 0) continue
    ink[start] = 0
    next.push(start)
    let [left, right, top, bottom] = [width, 0, rows, 0]
    for (let at = next.pop(); at !== undefined; at = next.pop()) {
      const [x, y] = [at % width, Math.floor(at / width)]
      ;[left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)]
      for (let row = Math.max(0, y - 1); row <= Math.min(rows - 1, y + 1); row++) {
        for (let column = Math.max(0, x - 1); column <= Math.min(width - 1, x + 1); column++) {
          const other = row * width + column
          if (ink[other] === 0) continue
          ink[other] = 0
          next.push(other)
        }
      }
    }
    const [w, h] = [right - left + 1, bottom - top + 1]
    if (h < LEAST_HEIGHT * usual || h > MOST_HEIGHT * usual || w > MOST_WIDTH * usual || left === 0 || top === 0 || right === width - 1 || bottom === rows - 1) continue
    signs.push({ x: left / scale + frame.x, y: top / scale + frame.y, w: w / scale, h: h / scale })
  }
  // what lies beside all that is written is the edge of the sheet, a fold or a hole
  const [left, right] = [Math.min(...words.map(({ x }) => x)), Math.max(...words.map(({ x, w }) => x + w))]
  const [top, bottom] = [Math.min(...words.map(({ y }) => y)) - MARGIN * height, Math.max(...words.map(({ y, h }) => y + h)) + MARGIN * height]
  let inside = signs.filter(({ x, y, w, h }) => x + w / 2 > left && x + w / 2 < right && y + h / 2 > top && y + h / 2 < bottom)
  if (inside.length > MANY) inside = inside.filter(({ y, h }) => words.some((word) => Math.abs(word.y + word.h / 2 - y - h / 2) < 0.3 * height))
  if (inside.length > MOST) return []
  const places: Frame[] = []
  for (const sign of inside.sort((a, b) => a.x - b.x)) {
    const before = places.find((place) => sign.x - place.x - place.w < GAP * height && Math.min(place.y + place.h, sign.y + sign.h) - Math.max(place.y, sign.y) > 0.5 * Math.min(place.h, sign.h))
    if (!before) {
      places.push({ ...sign })
      continue
    }
    const [right, bottom, top] = [Math.max(before.x + before.w, sign.x + sign.w), Math.max(before.y + before.h, sign.y + sign.h), Math.min(before.y, sign.y)]
    Object.assign(before, { y: top, w: right - before.x, h: bottom - top })
  }
  return places
}
