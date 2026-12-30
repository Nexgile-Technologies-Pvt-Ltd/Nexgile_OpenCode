/** A picture that looks like a map, as a PNG: streets, a river, the line of a way and pins with letters. It is made here, and shows no real place. */
import { crc32, deflateSync } from 'node:zlib'
import type { Spot } from './world.ts'

type Colour = readonly [number, number, number]
const LAND: Colour = [240, 239, 233], WATER: Colour = [170, 211, 223], STREET: Colour = [255, 255, 255], PARK: Colour = [205, 232, 201], MAIN: Colour = [253, 226, 147], WAY: Colour = [26, 115, 232], PIN: Colour = [217, 48, 37], WHITE: Colour = [255, 255, 255], INK: Colour = [70, 74, 80]
/** Five wide and seven high, a line for each number. */
const LETTERS: Record<string, readonly number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], X: [17, 17, 10, 4, 10, 17, 17], Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
}

export interface MapAsked { width: number; height: number; scale: number; pins: ReadonlyArray<Spot & { label: string }>; line: readonly Spot[]; centre: Spot | null; zoom: number | null; warning: boolean }

export function mapPicture({ width, height, scale, pins, line, centre, zoom, warning }: MapAsked): Uint8Array {
  const [w, h] = [width * scale, height * scale]
  const pixels = new Uint8Array(w * h * 3)
  const put = (x: number, y: number, [r, g, b]: Colour, part = 1): void => {
    if (x < 0 || y < 0 || x >= w || y >= h) return
    const at = (Math.floor(y) * w + Math.floor(x)) * 3
    for (const [index, value] of [r, g, b].entries()) pixels[at + index] = Math.round(pixels[at + index]! * (1 - part) + value * part)
  }
  const disc = (x: number, y: number, radius: number, colour: Colour): void => {
    for (let dy = -Math.ceil(radius); dy <= radius; dy++) for (let dx = -Math.ceil(radius); dx <= radius; dx++) {
      const far = Math.hypot(dx, dy)
      if (far <= radius) put(x + dx, y + dy, colour, Math.min(1, radius - far + 0.4))
    }
  }
  const stroke = (points: ReadonlyArray<readonly [number, number]>, thick: number, colour: Colour): void => {
    for (let index = 1; index < points.length; index++) {
      const [[ax, ay], [bx, by]] = [points[index - 1]!, points[index]!]
      const steps = Math.max(1, Math.min(4_000, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(1, thick / 3))))
      for (let step = 0; step <= steps; step++) disc(ax + ((bx - ax) * step) / steps, ay + ((by - ay) * step) / steps, thick / 2, colour)
    }
  }

  // the part of the world that is shown: all that was asked for, with room around it, or so near as the zoom says
  const all = [...pins, ...line, ...(centre ? [centre] : [])]
  const [lat, lng] = [all.map(one => one.latitude), all.map(one => one.longitude)]
  const middle = centre ?? { latitude: (Math.min(...lat) + Math.max(...lat)) / 2, longitude: (Math.min(...lng) + Math.max(...lng)) / 2 }
  const narrow = Math.cos((middle.latitude * Math.PI) / 180)
  const away = (values: readonly number[], from: number): number => Math.max(...values.map(one => Math.abs(one - from)))
  /** So many degrees are one point of the picture. */
  const degrees = zoom === null ? Math.max((2.6 * away(lng, middle.longitude)) / width, (2.8 * away(lat, middle.latitude)) / narrow / height, 0.00004) : 360 / (256 * 2 ** zoom)
  const at = ({ latitude, longitude }: Spot): [number, number] => [w / 2 + ((longitude - middle.longitude) / degrees) * scale, h / 2 - ((latitude - middle.latitude) / narrow / degrees) * scale]

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x, y, LAND)
  const wide = 7 * scale
  for (let index = 0; index < 5; index++) disc(w * (0.12 + index * 0.21), h * (index % 2 === 0 ? 0.24 : 0.78), (18 + index * 5) * scale, PARK)
  const river = Array.from({ length: 40 }, (_, index): [number, number] => [w * 0.62 + Math.sin(index / 6) * w * 0.07, (h * index) / 39])
  stroke(river, 16 * scale, WATER)
  for (let index = 1; index < 9; index++) stroke([[(w * index) / 9 - w * 0.04, 0], [(w * index) / 9 + w * 0.05, h]], 2.4 * scale, STREET)
  for (let index = 1; index < 7; index++) stroke([[0, (h * index) / 7 + h * 0.05], [w, (h * index) / 7 - h * 0.06]], 2.4 * scale, STREET)
  stroke([[0, h * 0.62], [w * 0.4, h * 0.5], [w, h * 0.33]], wide * 0.8, MAIN)
  stroke([[w * 0.3, 0], [w * 0.42, h * 0.55], [w * 0.36, h]], wide * 0.8, MAIN)
  if (line.length > 1) {
    stroke(line.map(at), 6.5 * scale, WHITE)
    stroke(line.map(at), 4.5 * scale, WAY)
  }
  for (const { label, ...spot } of pins) {
    const [x, y] = at(spot)
    for (let step = 0; step <= 12 * scale; step++) disc(x, y - step, (step / (12 * scale)) * 7 * scale, PIN)
    disc(x, y - 15 * scale, 9.5 * scale, PIN)
    for (const [row, bits] of (LETTERS[label] ?? []).entries()) for (let column = 0; column < 5; column++) if (bits & (16 >> column)) for (let dy = 0; dy < 1.6 * scale; dy++) for (let dx = 0; dx < 1.6 * scale; dx++) put(x + (column - 2.5) * 1.6 * scale + dx, y - 15 * scale + (row - 3.5) * 1.6 * scale + dy, WHITE)
  }
  const says = (text: string, left: number, top: number, size: number, colour: Colour): void => {
    for (const [index, letter] of [...text.toUpperCase()].entries()) for (const [row, bits] of (LETTERS[letter] ?? []).entries()) for (let column = 0; column < 5; column++) if (bits & (16 >> column)) for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) put(left + (index * 6 + column) * size + dx, top + row * size + dy, colour)
  }
  says('made up map', 6 * scale, h - 14 * scale, scale, INK)
  if (warning) for (let y = 0; y < 18 * scale; y++) for (let x = 0; x < w; x++) put(x, y, [255, 214, 0])

  const rows = new Uint8Array((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) rows.set(pixels.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1)
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const inside = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(inside))
    return Buffer.concat([size, inside, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())])
}
