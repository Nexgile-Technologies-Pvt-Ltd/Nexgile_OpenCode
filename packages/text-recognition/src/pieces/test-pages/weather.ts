/** What happens to a page on its way into the computer: it lies askew, the scanner has dust, somebody takes a photo of it from the side, or puts a cup on it. */
import type { Colours } from '../dots.ts'
import type { Piece } from '../piece.ts'
import type { Chance } from './chance.ts'
import { Sheet } from './sheet.ts'

export type Weather = 'clean' | 'askew' | 'fax' | 'photo' | 'coffee' | 'turned'

const USUAL: readonly Weather[] = ['clean', 'askew', 'clean', 'fax', 'askew', 'photo', 'clean', 'coffee', 'askew', 'turned']
const OF_EMPTY: readonly Weather[] = ['clean', 'coffee', 'fax', 'photo', 'askew']

export function weathered(sheet: Sheet, pieces: Piece[], chance: Chance, isEmpty: boolean, number: number): { weather: Weather; picture: Colours; angle: number; pieces: Piece[] } {
  const weather = isEmpty ? OF_EMPTY[number % OF_EMPTY.length]! : USUAL[number % USUAL.length]!
  if (isEmpty && weather !== 'clean') dirt(sheet, chance)
  if (weather === 'coffee') coffee(sheet, chance)
  const angle = weather === 'askew' ? chance.between(-3, 3) : weather === 'photo' ? chance.between(-5, 5) : weather === 'turned' ? 180 + chance.between(-1, 1) : 0
  // from the side, the far edge of the sheet is shorter
  const slant = weather === 'photo' ? chance.between(0.02, 0.07) * (chance.is(0.5) ? 1 : -1) : 0
  const margin = weather === 'photo' ? 60 : 0
  const { picture, to } = moved(sheet, angle, slant, margin)
  if (weather === 'photo') light(picture, chance)
  if (weather === 'fax') grey(picture)
  if (weather !== 'clean') grain(picture, chance, weather === 'fax' ? 26 : weather === 'photo' ? 10 : 6)
  if (weather === 'photo' || weather === 'fax') blur(picture)
  return { weather, picture, angle, pieces: pieces.map((piece) => ({ ...piece, place: { ...piece.place, ...to(piece.place) } })) }
}

function moved(sheet: Colours, angle: number, slant: number, margin: number): { picture: Colours; to(at: { x: number; y: number }): { x: number; y: number } } {
  if (angle === 0 && slant === 0) return { picture: sheet, to: (at) => ({ x: at.x, y: at.y }) }
  const turn = (angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const { width: w, height: h } = sheet
  const [width, height] = [Math.round(w * Math.abs(cos) + h * Math.abs(sin)) + 2 * margin, Math.round(w * Math.abs(sin) + h * Math.abs(cos)) + 2 * margin]
  const out = new Uint8Array(width * height * 3)
  const table = [122, 104, 88]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [dx, dy] = [x + 0.5 - width / 2, y + 0.5 - height / 2]
      const [u0, v] = [dx * cos + dy * sin, dy * cos - dx * sin]
      const u = u0 / (1 + (slant * v) / (h / 2))
      const [px, py] = [u + w / 2 - 0.5, v + h / 2 - 0.5]
      const [x0, y0] = [Math.floor(px), Math.floor(py)]
      const at = (y * width + x) * 3
      if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) {
        for (let c = 0; c < 3; c++) out[at + c] = margin > 0 ? table[c]! : 250
        continue
      }
      const [fx, fy, from] = [px - x0, py - y0, (y0 * w + x0) * 3]
      for (let c = 0; c < 3; c++) {
        const [a, b, d, e] = [sheet.data[from + c]!, sheet.data[from + 3 + c]!, sheet.data[from + w * 3 + c]!, sheet.data[from + w * 3 + 3 + c]!]
        out[at + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy
      }
    }
  }
  return {
    picture: { data: out, width, height },
    to({ x, y }) {
      const v = y - h / 2
      const u = (x - w / 2) * (1 + (slant * v) / (h / 2))
      return { x: width / 2 + u * cos - v * sin, y: height / 2 + u * sin + v * cos }
    },
  }
}

/** The shadow of whoever takes the photo. */
function light({ data, width, height }: Colours, chance: Chance): void {
  const [a, b, dark] = [chance.between(-1, 1), chance.between(-1, 1), chance.between(0.15, 0.35)]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const part = 1 - dark * Math.min(1, Math.max(0, 0.5 + (a * (x / width - 0.5) + b * (y / height - 0.5))))
      const at = (y * width + x) * 3
      data[at] = data[at]! * part
      data[at + 1] = data[at + 1]! * part * 0.985
      data[at + 2] = data[at + 2]! * part * 0.95
    }
  }
}
function grey({ data }: Colours): void {
  for (let i = 0; i < data.length; i += 3) {
    const shade = (data[i]! * 77 + data[i + 1]! * 151 + data[i + 2]! * 28) >> 8
    data[i] = shade
    data[i + 1] = shade
    data[i + 2] = shade
  }
}
function grain({ data }: Colours, chance: Chance, most: number): void {
  for (let i = 0; i < data.length; i += 3) {
    const more = (chance.next() + chance.next() - 1) * most
    for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, data[i + c]! + more))
  }
}
/** Each dot with a little of those beside it. */
function blur({ data, width, height }: Colours): void {
  const before = data.slice()
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      for (let c = 0; c < 3; c++) {
        const at = (y * width + x) * 3 + c
        data[at] = (before[at]! * 4 + before[at - 3]! + before[at + 3]! + before[at - width * 3]! + before[at + width * 3]!) / 8
      }
    }
  }
}

function coffee(sheet: Sheet, chance: Chance): void {
  const [x, y, radius] = [chance.between(300, 900), chance.between(500, 1300), chance.between(110, 160)]
  for (let i = 0; i < 5; i++) sheet.ring(x + chance.between(-3, 3), y + chance.between(-3, 3), radius + chance.between(-6, 6), chance.between(4, 12), [150, 104, 56], 0.28)
  sheet.area(Array.from({ length: 40 }, (_, i): [number, number] => [x + 1.5 * radius + Math.cos((i * Math.PI) / 20) * chance.between(24, 40), y + radius + Math.sin((i * Math.PI) / 20) * chance.between(20, 36)]), [160, 112, 60], 0.3)
}
/** Dust, the shadow of a staple, the holes of a folder and a fold: nobody wrote anything. */
function dirt(sheet: Sheet, chance: Chance): void {
  for (let i = chance.whole(20, 90); i > 0; i--) {
    const [x, y, r] = [chance.between(0, sheet.width), chance.between(0, sheet.height), chance.between(0.8, 2.6)]
    sheet.box(x, y, r, r * chance.between(0.6, 1.6), [70, 66, 60], 0.8)
  }
  for (const y of [sheet.height * 0.42, sheet.height * 0.58]) sheet.area(Array.from({ length: 24 }, (_, i): [number, number] => [34 + Math.cos((i * Math.PI) / 12) * 17, y + Math.sin((i * Math.PI) / 12) * 17]), [96, 92, 88])
  if (chance.is(0.6)) sheet.line([[60, 64], [104, 40]], 5, [120, 118, 116], 0.7)
  if (chance.is(0.6)) sheet.line([[0, sheet.height / 2], [sheet.width, sheet.height / 2 + chance.between(-4, 4)]], 3, [212, 210, 204], 0.7)
}
