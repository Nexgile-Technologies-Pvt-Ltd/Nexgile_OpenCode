/**
 * glTF 2.0, as a `.gltf` with its files beside it or as one `.glb` (https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html): the triangles of the default
 * scene, each mesh where its node puts it, with the plain colour of its material. Nothing is run and nothing is fetched: a file beside it is asked for by name.
 */
import { assertTriangles, breather, broken, DRAWN_MAX_TRIANGLES, type Model, ModelError, modelOf, type ModelPart } from './model.ts'

/** The bytes of a file that the model names, from the folder it lies in; null: it is not there. */
export type FileBeside = (name: string) => Promise<Uint8Array | null>

interface Accessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; sparse?: { count: number; indices: { bufferView: number; byteOffset?: number; componentType: number }; values: { bufferView: number; byteOffset?: number } } }
export interface Gltf {
  asset?: { version?: string }
  extensionsRequired?: string[]
  scene?: number
  scenes?: { nodes?: number[] }[]
  nodes?: { mesh?: number; skin?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[]
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number; extensions?: Record<string, unknown> }[] }[]
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[]
  accessors?: Accessor[]
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
  buffers?: { uri?: string; byteLength: number }[]
  images?: { uri?: string }[]
}

const MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942
const GREY = [0.8, 0.8, 0.8] as const
/** A list may say a length that no file holds: it would take the memory before anything is read. */
const MOST_ENTRIES = DRAWN_MAX_TRIANGLES * 3
/** Corners packed so that a decoder of its own is needed. */
const PACKED = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression']
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
const SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
/** A normalized whole number stands for a part of this. */
const FULL: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32_767, 5123: 65_535 }

export const missing = (name: string) => new ModelError('missing_file', `The model needs ${name.slice(0, 200)}, which does not lie beside it.`)

function parsed(text: string): Gltf {
  try {
    const value = JSON.parse(text) as unknown
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Gltf
  } catch {
    // Said below
  }
  throw broken('its description is not JSON')
}

function chunksOf(bytes: Uint8Array): { gltf: Gltf; bin: Uint8Array | null } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== MAGIC) throw broken('it does not begin like a GLB file')
  const version = view.getUint32(4, true)
  if (version !== 2) throw new ModelError('version', `This is glTF version ${version}. Version 2 can be shown.`)
  let gltf: Gltf | null = null
  let bin: Uint8Array | null = null
  for (let at = 12; at + 8 <= bytes.byteLength; ) {
    const length = view.getUint32(at, true)
    const type = view.getUint32(at + 4, true)
    if (at + 8 + length > bytes.byteLength) throw broken('it ends before one of its parts')
    const chunk = bytes.subarray(at + 8, at + 8 + length)
    if (type === JSON_CHUNK && !gltf) gltf = parsed(new TextDecoder().decode(chunk))
    else if (type === BIN_CHUNK && !bin) bin = chunk
    at += 8 + length + ((4 - (length % 4)) % 4)
  }
  if (!gltf) throw broken('it has no description')
  return { gltf, bin }
}

function dataOf(uri: string): Uint8Array {
  const comma = uri.indexOf(',')
  const isBase64 = uri.slice(0, comma).endsWith(';base64')
  const text = isBase64 ? atob(uri.slice(comma + 1)) : decodeURIComponent(uri.slice(comma + 1))
  return Uint8Array.from(text, letter => letter.charCodeAt(0))
}

/** Numbers of an accessor as they are meant, `width` for each entry. */
function numbersOf(gltf: Gltf, buffers: readonly Uint8Array[], index: number, width: number): Float32Array {
  const accessor = gltf.accessors?.[index]
  if (!accessor || WIDTH[accessor.type] !== width || !Number.isInteger(accessor.count) || accessor.count < 0) throw broken('a list of numbers is not there')
  if (accessor.count > MOST_ENTRIES) assertTriangles(Infinity)
  const out = new Float32Array(accessor.count * width)
  const { componentType, normalized } = accessor
  const full = normalized ? FULL[componentType] : undefined
  const read = (viewIndex: number, offset: number, type: number, count: number, wide: number, put: (entry: number, part: number, value: number) => void) => {
    const view = gltf.bufferViews?.[viewIndex]
    const buffer = view && buffers[view.buffer]
    const size = SIZE[type]
    if (!view || !buffer || !size) throw broken('a list of numbers is not there')
    const from = (view.byteOffset ?? 0) + offset
    const stride = view.byteStride || size * wide
    if (count > 0 && from + (count - 1) * stride + size * wide > buffer.byteLength) throw broken('a list of numbers ends too early')
    const data = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    for (let entry = 0; entry < count; entry++) {
      for (let part = 0; part < wide; part++) {
        const at = from + entry * stride + part * size
        put(entry, part, type === 5126 ? data.getFloat32(at, true) : type === 5125 ? data.getUint32(at, true) : type === 5123 ? data.getUint16(at, true) : type === 5122 ? data.getInt16(at, true) : type === 5121 ? data.getUint8(at) : data.getInt8(at))
      }
    }
  }
  const put = (entry: number, part: number, value: number) => { out[entry * width + part] = full ? Math.max(-1, value / full) : value }
  if (accessor.bufferView !== undefined) read(accessor.bufferView, accessor.byteOffset ?? 0, componentType, accessor.count, width, put)
  const { sparse } = accessor
  if (sparse) {
    const places: number[] = []
    read(sparse.indices.bufferView, sparse.indices.byteOffset ?? 0, sparse.indices.componentType, sparse.count, 1, (_, __, value) => { places.push(value) })
    read(sparse.values.bufferView, sparse.values.byteOffset ?? 0, componentType, sparse.count, width, (entry, part, value) => { if (places[entry]! < accessor.count) put(places[entry]!, part, value) })
  }
  return out
}

type Matrix = readonly number[]
const ONE: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
/** Column by column, as glTF writes it. */
const times = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 16 }, (_, i) => {
  const row = i % 4
  const column = i - row
  return a[row]! * b[column]! + a[row + 4]! * b[column + 1]! + a[row + 8]! * b[column + 2]! + a[row + 12]! * b[column + 3]!
})

function matrixOf({ matrix, translation: [tx, ty, tz] = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: [sx, sy, sz] = [1, 1, 1] }: NonNullable<Gltf['nodes']>[number]): Matrix {
  if (matrix?.length === 16) return matrix
  const [X, Y, Z, W] = [x!, y!, z!, w!]
  return [
    (1 - 2 * (Y * Y + Z * Z)) * sx!, 2 * (X * Y + Z * W) * sx!, 2 * (X * Z - Y * W) * sx!, 0,
    2 * (X * Y - Z * W) * sy!, (1 - 2 * (X * X + Z * Z)) * sy!, 2 * (Y * Z + X * W) * sy!, 0,
    2 * (X * Z + Y * W) * sz!, 2 * (Y * Z - X * W) * sz!, (1 - 2 * (X * X + Y * Y)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ]
}

/** Three corners for each triangle, from a list, a strip or a fan; null for points and lines. */
function trianglesOf(mode: number, count: number, at: (i: number) => number): Uint32Array | null {
  if (mode === 4) return Uint32Array.from({ length: count - (count % 3) }, (_, i) => at(i))
  if (mode !== 5 && mode !== 6) return null
  const out = new Uint32Array(Math.max(0, count - 2) * 3)
  for (let i = 0; i + 2 < count; i++) out.set(mode === 6 ? [at(0), at(i + 1), at(i + 2)] : i % 2 ? [at(i + 1), at(i), at(i + 2)] : [at(i), at(i + 1), at(i + 2)], i * 3)
  return out
}

export interface OpenGltf {
  gltf: Gltf
  bin: Uint8Array | null
  /** Each mesh of the default scene, where it stands. */
  meshes: { mesh: number; place: Matrix }[]
  triangles: number
}

/** The description of the file and where each part of it stands, before any of its corners is read. Throws what keeps it from being drawn. */
export function openGltf(bytes: Uint8Array, isGlb: boolean): OpenGltf {
  const { gltf, bin } = isGlb ? chunksOf(bytes) : { gltf: parsed(new TextDecoder().decode(bytes)), bin: null }
  const version = gltf.asset?.version ?? ''
  if (!version.startsWith('2')) throw new ModelError('version', version ? `This is glTF version ${version.slice(0, 10)}. Version 2 can be shown.` : 'The file does not say which version of glTF it is.')
  if (gltf.extensionsRequired?.some(one => PACKED.includes(one))) throw new ModelError('compressed', 'The corners of the model are compressed (Draco or meshopt). Save it without compression.')
  const meshes: OpenGltf['meshes'] = []
  let triangles = 0
  // Each node has one place in the tree, as the standard says: otherwise a small file could stand for endless work
  const seen = new Set<number>()
  const open = (gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []).map(index => ({ index, above: ONE }))
  for (let next = open.pop(); next; next = open.pop()) {
    const node = gltf.nodes?.[next.index]
    if (!node) continue
    if (seen.has(next.index)) throw broken('a part of the model stands in two places of its tree')
    seen.add(next.index)
    const place = times(next.above, matrixOf(node))
    if (node.mesh !== undefined) {
      // A figure with a skeleton stands where its bones say, not where its node does
      meshes.push({ mesh: node.mesh, place: node.skin === undefined ? place : ONE })
      for (const { attributes, indices, mode = 4 } of gltf.meshes?.[node.mesh]?.primitives ?? []) {
        const corners = gltf.accessors?.[indices ?? attributes.POSITION ?? -1]?.count ?? 0
        triangles += mode === 4 ? Math.floor(corners / 3) : mode === 5 || mode === 6 ? Math.max(0, corners - 2) : 0
      }
    }
    for (const child of node.children ?? []) open.push({ index: child, above: place })
  }
  return { gltf, bin, meshes, triangles }
}

/** The name of a file that a model may ask for: one that lies in its own folder. Null for an address, or a path from the root. */
export function nameBeside(uri: string): string | null {
  const name = decodeURIComponent(uri)
  return /^[a-z][a-z\d+.-]*:|^[/\\]/i.test(name) ? null : name
}

export async function readGltf(bytes: Uint8Array, isGlb: boolean, beside: FileBeside): Promise<Model> {
  const { gltf, bin, meshes, triangles } = openGltf(bytes, isGlb)
  assertTriangles(triangles)

  const buffers: Uint8Array[] = []
  for (const [index, { uri }] of (gltf.buffers ?? []).entries()) {
    if (uri === undefined) {
      if (index !== 0 || !bin) throw broken('its data is not there')
      buffers.push(bin)
    } else if (uri.startsWith('data:')) buffers.push(dataOf(uri))
    else {
      const name = nameBeside(uri)
      const file = name === null ? null : await beside(name)
      if (!file) throw missing(name ?? uri)
      buffers.push(file)
    }
  }

  const parts: ModelPart[] = []
  const rest = breather()
  let entries = 0
  const read = new Map<number, Float32Array>()
  const add = async (mesh: number, place: Matrix) => {
    for (const { attributes, indices, material, mode = 4 } of gltf.meshes?.[mesh]?.primitives ?? []) {
      if (attributes.POSITION === undefined) continue
      const own = read.get(attributes.POSITION) ?? read.set(attributes.POSITION, numbersOf(gltf, buffers, attributes.POSITION, 3)).get(attributes.POSITION)!
      const list = indices === undefined ? null : wholeNumbersOf(gltf, buffers, indices)
      const count = own.length / 3
      const corners = trianglesOf(mode, list?.length ?? count, i => (list ? list[i]! : i))
      if (!corners) continue
      if (corners.some(at => at >= count)) throw broken('a triangle names a corner that is not there')
      // The same corners may stand in many places, each time with few triangles
      if ((entries += count) > MOST_ENTRIES) assertTriangles(Infinity)
      const positions = new Float32Array(own.length)
      for (let i = 0; i < own.length; i += 3) {
        const [x, y, z] = [own[i]!, own[i + 1]!, own[i + 2]!]
        for (let axis = 0; axis < 3; axis++) positions[i + axis] = place[axis]! * x + place[axis + 4]! * y + place[axis + 8]! * z + place[axis + 12]!
      }
      const [red, green, blue] = gltf.materials?.[material ?? -1]?.pbrMetallicRoughness?.baseColorFactor ?? GREY
      parts.push({ positions, indices: corners, color: [red!, green!, blue!] })
      await rest()
    }
  }
  for (const { mesh, place } of meshes) await add(mesh, place)
  return modelOf(isGlb ? 'glb' : 'gltf', parts, 'm', 'y')
}

/** Indices are whole numbers up to 4,294,967,295, which a 32 bit float cannot hold. */
function wholeNumbersOf(gltf: Gltf, buffers: readonly Uint8Array[], index: number): Uint32Array {
  const accessor = gltf.accessors?.[index]
  const view = accessor && gltf.bufferViews?.[accessor.bufferView ?? -1]
  const buffer = view && buffers[view.buffer]
  const size = accessor ? { 5121: 1, 5123: 2, 5125: 4 }[accessor.componentType] : undefined
  if (!accessor || !view || !buffer || !size) throw broken('the list of the triangles is not there')
  const from = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  if (from + accessor.count * size > buffer.byteLength) throw broken('the list of the triangles ends too early')
  const data = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  return Uint32Array.from({ length: accessor.count }, (_, i) => (size === 4 ? data.getUint32(from + i * 4, true) : size === 2 ? data.getUint16(from + i * 2, true) : data.getUint8(from + i)))
}
