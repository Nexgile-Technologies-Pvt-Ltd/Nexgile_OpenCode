/**
 * What a 3D model holds (SHW-8), read from its file: glTF 2.0 (`.gltf`, `.glb`), STL and OBJ. For the numbers beside a model and for the pictures that an agent
 * takes of it, on every host and without a graphics card. The viewer of the app draws the same file by itself, with its textures.
 */

import type { ModelFormat } from './formats.ts'

export * from './formats.ts'

/** The largest file that the app shows: larger ones are downloaded. */
export const MODEL_MAX_BYTES = 200 * 1024 * 1024
/** More than this turns no longer smoothly on a usual computer, or not at all. */
export const MODEL_MAX_TRIANGLES = 6_000_000

/** What a host reads to draw it by itself, in the memory that a workspace shares with everything else in it. */
export const DRAWN_MAX_BYTES = 100 * 1024 * 1024
export const DRAWN_MAX_TRIANGLES = 2_000_000

export interface ModelPart {
  /** x, y, z of each corner, where it stands in the whole model. */
  positions: Float32Array
  /** Three for each triangle; null: the corners are in order. */
  indices: Uint32Array | null
  /** Red, green and blue, each from 0 to 1. */
  color: readonly [number, number, number]
}

export interface Model {
  format: ModelFormat
  parts: ModelPart[]
  triangles: number
  min: readonly [number, number, number]
  max: readonly [number, number, number]
  /** `m`: glTF says metres. STL and OBJ do not say what a unit is. */
  unit: 'm' | null
  /** What points up in the file. */
  up: 'y' | 'z'
}

/** Why a file is not drawn, for the words that a person or an agent reads. */
export type ModelProblem = 'broken' | 'empty' | 'compressed' | 'too_many' | 'too_large' | 'missing_file' | 'version' | 'other'

export class ModelError extends Error {
  constructor(readonly problem: ModelProblem, message: string) {
    super(message)
    this.name = 'ModelError'
  }
}

export const broken = (what: string) => new ModelError('broken', `The file is damaged: ${what}.`)

export const cornersOf = (part: ModelPart): number => (part.indices ? part.indices.length : part.positions.length / 3)

/** The whole of the parts: how many triangles, and the box they stand in. */
export function modelOf(format: ModelFormat, parts: ModelPart[], unit: Model['unit'], up: Model['up']): Model {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let triangles = 0
  for (const part of parts) {
    triangles += Math.floor(cornersOf(part) / 3)
    const { positions, indices } = part
    const count = cornersOf(part)
    for (let i = 0; i < count; i++) {
      const at = (indices ? indices[i]! : i) * 3
      for (let axis = 0; axis < 3; axis++) {
        const value = positions[at + axis]!
        if (!Number.isFinite(value)) throw broken('a corner has no place')
        if (value < min[axis]!) min[axis] = value
        if (value > max[axis]!) max[axis] = value
      }
    }
  }
  if (triangles === 0) throw new ModelError('empty', 'The file holds no surface: there is nothing to draw.')
  return { format, parts, triangles, min, max, unit, up }
}

export function assertTriangles(count: number, most = DRAWN_MAX_TRIANGLES): void {
  if (count > most) throw new ModelError('too_many', `The model has more than ${most.toLocaleString('en')} triangles.`)
}

/** Wide, deep and high as it stands there. glTF says metres; what is small is said in millimetres. STL and OBJ do not say what a unit is. */
export function modelSize({ min, max, unit, up }: Pick<Model, 'min' | 'max' | 'unit' | 'up'>): { sides: [number, number, number]; unit: 'mm' | 'm' | null } {
  const [x, y, z] = [0, 1, 2].map(axis => max[axis]! - min[axis]!) as [number, number, number]
  const sides: [number, number, number] = up === 'z' ? [x, y, z] : [x, z, y]
  if (unit === null || Math.max(...sides) >= 1) return { sides, unit }
  return { sides: sides.map(side => side * 1_000) as [number, number, number], unit: 'mm' }
}

/** Lets everything else on this thread go on after each few milliseconds of work: a host that draws a model also answers everybody in the workspace. */
export function breather(everyMs = 12): () => Promise<void> | undefined {
  let since = performance.now()
  return () => {
    if (performance.now() - since < everyMs) return undefined
    return new Promise(resolve => setTimeout(() => {
      since = performance.now()
      resolve()
    }, 0))
  }
}
