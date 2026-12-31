/**
 * A picture of a model without a graphics card or a browser: each triangle, its own flat shade, nearest first. Fit to the picture from the side that is asked
 * for, without perspective, so that lengths can be compared.
 */
import { breather, cornersOf, type Model } from './model.ts'

export const MODEL_SIDES = ['corner', 'front', 'back', 'left', 'right', 'above', 'below'] as const
export type ModelSide = (typeof MODEL_SIDES)[number]

export interface ModelPicture {
  width: number
  height: number
  /** Red, green, blue and full, for each point, line by line from the top. */
  pixels: Uint8Array
}

type Vector = readonly [number, number, number]
type ModelColor = Model['parts'][number]['color']
const cross = ([a, b, c]: Vector, [x, y, z]: Vector): Vector => [b * z - c * y, c * x - a * z, a * y - b * x]
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: Vector): Vector => {
  const length = Math.hypot(...a) || 1
  return [a[0] / length, a[1] / length, a[2] / length]
}

/** From where one looks, in a world where y is up and z comes towards the front. */
const FROM: Record<ModelSide, Vector> = {
  corner: [0.75, 0.6, 1],
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  above: [0, 1, 0],
  below: [0, -1, 0],
}
const BACKGROUND = [236, 240, 242] as const
/** Each point of the picture is drawn as two by two, and is their middle: edges without steps. */
const FINER = 2
/** The free edge around the model, as a part of the picture. */
const EDGE = 0.06

export async function drawModel(model: Model, side: ModelSide, { width = 800, height = 600 }: { width?: number; height?: number } = {}): Promise<ModelPicture> {
  const rest = breather()
  const back = unit(FROM[side])
  const right = side === 'above' || side === 'below' ? ([1, 0, 0] as const) : unit(cross([0, 1, 0], back))
  const up = cross(back, right)
  const light = unit([back[0] + right[0] * -0.35 + up[0] * 0.6, back[1] + right[1] * -0.35 + up[1] * 0.6, back[2] + right[2] * -0.35 + up[2] * 0.6])
  // To the right, up and towards the eye, in the numbers of the file: what points up there points up in the picture
  const axes = [right, up, back].flatMap(([x, y, z]) => (model.up === 'z' ? [x, -z, y] : [x, y, z]))

  const wide = width * FINER
  const high = height * FINER
  let [left, bottom, most, top] = [Infinity, Infinity, -Infinity, -Infinity]
  const seen: { at: Float32Array; indices: Uint32Array | null; color: ModelColor }[] = []
  // The parts of an OBJ file share one list of corners
  const turned = new Map<Float32Array, Float32Array>()
  const turn = async (positions: Float32Array) => {
    const at = new Float32Array(positions.length)
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = [positions[i]!, positions[i + 1]!, positions[i + 2]!]
      for (let axis = 0; axis < 3; axis++) at[i + axis] = axes[axis * 3]! * x + axes[axis * 3 + 1]! * y + axes[axis * 3 + 2]! * z
      if (i % 30_000 === 0) await rest()
    }
    turned.set(positions, at)
    return at
  }
  for (const part of model.parts) {
    const { positions, indices, color } = part
    const at = turned.get(positions) ?? (await turn(positions))
    for (let i = 0, count = cornersOf(part); i < count; i++) {
      const corner = (indices ? indices[i]! : i) * 3
      const [x, y] = [at[corner]!, at[corner + 1]!]
      if (x < left) left = x
      if (x > most) most = x
      if (y < bottom) bottom = y
      if (y > top) top = y
    }
    seen.push({ at, indices, color })
    await rest()
  }
  const scale = Math.min((wide * (1 - 2 * EDGE)) / (most - left || 1e-9), (high * (1 - 2 * EDGE)) / (top - bottom || 1e-9))
  const moveX = wide / 2 - ((left + most) / 2) * scale
  const moveY = high / 2 + ((bottom + top) / 2) * scale
  const [lightX, lightY, lightZ] = [dot(light, right), dot(light, up), dot(light, back)]

  const depth = new Float32Array(wide * high).fill(-Infinity)
  const facings = new Float32Array(wide * high)
  const shade = new Uint8Array(wide * high * 3)
  for (let i = 0; i < shade.length; i++) shade[i] = BACKGROUND[i % 3]!
  for (const { at, indices, color } of seen) {
    const count = (indices ?? at).length / (indices ? 1 : 3)
    for (let i = 0; i + 2 < count; i += 3) {
      if (i % 3_000 === 0) await rest()
      const a = (indices ? indices[i]! : i) * 3
      const b = (indices ? indices[i + 1]! : i + 1) * 3
      const c = (indices ? indices[i + 2]! : i + 2) * 3
      const ax = moveX + at[a]! * scale
      const ay = moveY - at[a + 1]! * scale
      const az = at[a + 2]! * scale
      const bx = moveX + at[b]! * scale - ax
      const by = moveY - at[b + 1]! * scale - ay
      const bz = at[b + 2]! * scale - az
      const cx = moveX + at[c]! * scale - ax
      const cy = moveY - at[c + 1]! * scale - ay
      const cz = at[c + 2]! * scale - az
      const area = bx * cy - cx * by
      if (!area) continue
      // Where the triangle looks to. Lit from both sides: this direction is often wrong in files that were made by a program
      let nx = bz * cy - by * cz
      let ny = bz * cx - bx * cz
      let nz = -area
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz) * (nz < 0 ? -1 : 1)
      nx /= length
      ny /= length
      nz /= length
      const strength = 255 * (0.3 + 0.7 * Math.max(0, nx * lightX + ny * lightY + nz * lightZ))
      // One number that says where it looks to: neighbours that differ much meet at an edge
      const looks = nx * 0.61 + ny * 0.37 + nz * 0.23
      const red = Math.min(1, Math.max(0, color[0])) * strength
      const green = Math.min(1, Math.max(0, color[1])) * strength
      const blue = Math.min(1, Math.max(0, color[2])) * strength
      const fromX = Math.max(0, Math.ceil(ax + Math.min(0, bx, cx) - 0.5))
      const toX = Math.min(wide - 1, Math.floor(ax + Math.max(0, bx, cx) - 0.5))
      const fromY = Math.max(0, Math.ceil(ay + Math.min(0, by, cy) - 0.5))
      const toY = Math.min(high - 1, Math.floor(ay + Math.max(0, by, cy) - 0.5))
      for (let y = fromY; y <= toY; y++) {
        const dy = y + 0.5 - ay
        for (let x = fromX; x <= toX; x++) {
          const dx = x + 0.5 - ax
          const v = (dx * cy - cx * dy) / area
          const w = (bx * dy - dx * by) / area
          if (v < 0 || w < 0 || v + w > 1) continue
          const near = az + v * bz + w * cz
          const to = y * wide + x
          if (near <= depth[to]!) continue
          depth[to] = near
          facings[to] = looks
          shade[to * 3] = red
          shade[to * 3 + 1] = green
          shade[to * 3 + 2] = blue
        }
      }
    }
  }
  await rest()

  await darkenEdges({ depth, facings, shade, wide, high, rest })
  await rest()

  const pixels = new Uint8Array(width * height * 4)
  for (let to = 0, y = 0; y < height; y++) {
    for (let x = 0; x < width; x++, to += 4) {
      const at = (y * wide + x) * FINER * 3
      for (let part = at; part < at + 3; part++) pixels[to + part - at] = (shade[part]! + shade[part + 3]! + shade[part + wide * 3]! + shade[part + wide * 3 + 3]! + 2) >> 2
      pixels[to + 3] = 255
    }
  }
  return { width, height, pixels }
}

/** A line where one part of the model ends in front of another, or bends: without it, two surfaces that look the same way are one. */
async function darkenEdges({ depth, facings, shade, wide, high, rest }: { depth: Float32Array; facings: Float32Array; shade: Uint8Array; wide: number; high: number; rest: () => Promise<void> | undefined }): Promise<void> {
  const step = Math.min(wide, high) * 0.012
  const isEdge = (a: number, b: number) => {
    if (depth[a] === depth[b]) return false
    if (depth[a] === -Infinity || depth[b] === -Infinity) return true
    return Math.abs(facings[a]! - facings[b]!) > 0.25 || (Math.abs(depth[a]! - depth[b]!) > step && !isSlope(a, b))
  }
  // A surface that is seen almost from its edge goes as far on one side of a point as on the other
  const isSlope = (a: number, b: number) => {
    const before = 2 * a - b
    return before >= 0 && before < depth.length && Math.abs(2 * depth[a]! - depth[b]! - depth[before]!) < step / 4
  }
  const dark: number[] = []
  for (let y = 0; y + 1 < high; y++) {
    if (y % 32 === 0) await rest()
    for (let x = 0; x + 1 < wide; x++) {
      const at = y * wide + x
      if (isEdge(at, at + 1) || isEdge(at, at + wide)) dark.push(at)
    }
  }
  for (const at of dark) for (let part = 0; part < 3; part++) shade[at * 3 + part] = shade[at * 3 + part]! * 0.45
}
