/** Parts of a picture in its colours, as the models want them: cut out, turned level, and made larger or smaller. */
import type { Dots } from '../picture.ts'

/** Three bytes a dot: red, green, blue. */
export interface Colours {
  data: Uint8Array
  width: number
  height: number
}

/** A part of a picture: its middle, its size, and by how many degrees it lies turned to the right. */
export interface Cut {
  x: number
  y: number
  w: number
  h: number
  angle: number
}

/** A clear dot is paper. */
export function coloursOf({ data, width, height, channels }: Dots): Colours {
  if (channels === 3) return { data: data instanceof Uint8Array ? data : new Uint8Array(data), width, height }
  const out = new Uint8Array(width * height * 3)
  for (let i = 0, at = 0; i < width * height; i++, at += channels) {
    const clear = channels === 4 ? data[at + 3]! : channels === 2 ? data[at + 1]! : 255
    for (let c = 0; c < 3; c++) {
      const shade = data[channels < 3 ? at : at + c]!
      out[i * 3 + c] = clear === 255 ? shade : (shade * clear + 255 * (255 - clear)) / 255
    }
  }
  return { data: out, width, height }
}

/** This part in `width` times `height` dots. What lies outside of the picture is white. A part that is made smaller is looked at in several places for each dot, so that thin lines stay. */
export function cutOut(picture: Colours, { x, y, w, h, angle }: Cut, width: number, height: number): Colours {
  const out = new Uint8Array(width * height * 3)
  const turn = (angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const looks = [Math.max(1, Math.min(6, Math.round(w / width))), Math.max(1, Math.min(6, Math.round(h / height)))] as const
  const count = looks[0] * looks[1]
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      let [red, green, blue] = [0, 0, 0]
      for (let b = 0; b < looks[1]; b++) {
        const v = ((row + (b + 0.5) / looks[1]) / height - 0.5) * h
        for (let a = 0; a < looks[0]; a++) {
          const u = ((col + (a + 0.5) / looks[0]) / width - 0.5) * w
          const [px, py] = [x + u * cos - v * sin - 0.5, y + u * sin + v * cos - 0.5]
          const [x0, y0] = [Math.floor(px), Math.floor(py)]
          if (x0 < 0 || y0 < 0 || x0 + 1 >= picture.width || y0 + 1 >= picture.height) {
            red += 255
            green += 255
            blue += 255
            continue
          }
          const [fx, fy, at] = [px - x0, py - y0, (y0 * picture.width + x0) * 3]
          const below = at + picture.width * 3
          const mix = (c: number) => (picture.data[at + c]! * (1 - fx) + picture.data[at + 3 + c]! * fx) * (1 - fy) + (picture.data[below + c]! * (1 - fx) + picture.data[below + 3 + c]! * fx) * fy
          red += mix(0)
          green += mix(1)
          blue += mix(2)
        }
      }
      const to = (row * width + col) * 3
      out[to] = red / count
      out[to + 1] = green / count
      out[to + 2] = blue / count
    }
  }
  return { data: out, width, height }
}

/** The whole picture, level: turned back by `angle`, with its corners on white. `scale`: how many dots of it stand for one of the picture that came. */
export interface Level extends Colours {
  /** From a place in it to the one in the picture that came. */
  back(x: number, y: number): [number, number]
  scale: number
  angle: number
}
export function levelled(picture: Colours, angle: number, longerSide: number): Level {
  const turn = (angle * Math.PI) / 180
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))]
  const [w, h] = [picture.width * cos + picture.height * sin, picture.width * sin + picture.height * cos]
  const scale = Math.min(1.5, longerSide / Math.max(w, h))
  const [width, height] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]
  const [cx, cy] = [picture.width / 2, picture.height / 2]
  const [c, s] = [Math.cos(turn), Math.sin(turn)]
  return {
    ...cutOut(picture, { x: cx, y: cy, w, h, angle }, width, height), scale, angle,
    back: (x, y) => {
      const [u, v] = [x / scale - w / 2, y / scale - h / 2]
      return [cx + u * c - v * s, cy + u * s + v * c]
    },
  }
}

/** How bright the paper is in each square of the picture, in each colour. */
export interface Paper {
  square: number
  cols: number
  shades: Float32Array
}
export function paperOf({ data, width, height }: Colours, square = 48): Paper {
  const [cols, rows] = [Math.ceil(width / square), Math.ceil(height / square)]
  const paper = new Float32Array(cols * rows * 3)
  const counts = new Uint32Array(256)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      for (let c = 0; c < 3; c++) {
        counts.fill(0)
        let dots = 0
        for (let y = row * square; y < Math.min(height, (row + 1) * square); y += 2) for (let x = col * square; x < Math.min(width, (col + 1) * square); x += 2, dots++) counts[data[(y * width + x) * 3 + c]!]!++
        // nine of ten dots are darker: that is the paper, also where much is written
        let [left, shade] = [dots * 0.1, 255]
        for (; shade > 0 && (left -= counts[shade]!) > 0; shade--);
        paper[(row * cols + col) * 3 + c] = shade
      }
    }
  }
  // a dark square is a picture or a bar, and no shadow: the brightest one around it is the paper
  const around = new Float32Array(paper.length)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      for (let c = 0; c < 3; c++) {
        let most = 1
        for (let r = Math.max(0, row - 2); r <= Math.min(rows - 1, row + 2); r++) for (let k = Math.max(0, col - 2); k <= Math.min(cols - 1, col + 2); k++) most = Math.max(most, paper[(r * cols + k) * 3 + c]!)
        around[(row * cols + col) * 3 + c] = most
      }
    }
  }
  return { square, cols, shades: around }
}

/** One byte a dot, 0 is black, with the light of the paper taken out: each dot by how bright the paper is around it, in each colour. */
export function inkOf({ data, width, height }: Colours, { square, cols, shades: around }: Paper): Uint8Array {
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / square)
    for (let x = 0; x < width; x++) {
      const [at, of] = [(y * width + x) * 3, (row * cols + Math.floor(x / square)) * 3]
      // the colour that is darkest beside its paper: blue ink is hardly darker in blue, but much in red
      out[y * width + x] = Math.min(255, 255 * Math.min(data[at]! / around[of]!, data[at + 1]! / around[of + 1]!, data[at + 2]! / around[of + 2]!))
    }
  }
  return out
}
/** Darker than this beside the paper is ink. */
export const INK_BELOW = 168
