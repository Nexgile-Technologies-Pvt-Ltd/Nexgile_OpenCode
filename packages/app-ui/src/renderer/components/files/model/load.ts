/**
 * A 3D model for the viewer (SHW-8), from the bytes of its file and of the files beside it. Nothing is fetched and nothing in it is run: a file that a model
 * names is read from its own folder, through the same way as every file of the app, and an address in it is never opened.
 */
import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Group, type InterleavedBufferAttribute, LoadingManager, type Material, Mesh, MeshStandardMaterial, type Object3D, Texture, TextureLoader } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { assertTriangles, broken, missing, MODEL_MAX_TRIANGLES, ModelError, modelFormatOf, modelSize, mtlNamesOf, nameBeside, openGltf, readStl } from '@nexgile/shared/model-3d'

export interface ShownModel {
  object: Object3D
  triangles: number
  size: ReturnType<typeof modelSize>
  /** Files that the model names and that are not there: it is shown without them. */
  missing: string[]
}

/** The bytes of a file by its path from the model's folder; null: there is none. */
export type ReadBeside = (name: string) => Promise<Uint8Array | null>

const PLAIN = { color: 0xa9bcc2, roughness: 0.75, metalness: 0.05 }
/** The pictures that a browser draws. Another kind counts as missing. */
const PICTURES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' }
const pictureType = (name: string): string | undefined => PICTURES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]
const NOTHING = 'data:,'
const empty = () => new ModelError('empty', 'The file holds no surface: there is nothing to show.')

/** Pictures are opened as elements: the policy of the web app lets no code fetch, also not from the page's own memory. */
function pictureLoader(addresses: ReadonlyMap<string, string> = new Map()): { manager: LoadingManager; settled: () => Promise<void> } {
  let open = 0
  let done: (() => void) | null = null
  const manager = new LoadingManager(() => { open = 0; done?.() })
  manager.onStart = () => { open = 1 }
  manager.setURLModifier(address => addresses.get(address) ?? (address.startsWith('blob:') ? address : NOTHING))
  return { manager, settled: () => (open ? new Promise(resolve => { done = resolve }) : Promise.resolve()) }
}

function besideOnce(read: ReadBeside) {
  const gone = new Set<string>()
  const files = new Map<string, Promise<Uint8Array | null>>()
  return {
    gone,
    miss: (uri: string) => { gone.add(nameBeside(uri) ?? uri) },
    file: async (uri: string): Promise<Uint8Array | null> => {
      const name = nameBeside(uri)
      const file = name === null ? null : await (files.get(name) ?? files.set(name, read(name)).get(name)!)
      if (!file) gone.add(name ?? uri)
      return file
    },
  }
}

/** One GLB with everything that the model needs in it, so that the reader has nothing to ask for. */
async function closedGlb({ gltf, bin }: ReturnType<typeof openGltf>, { file, miss }: ReturnType<typeof besideOnce>): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = []
  let length = 0
  const add = (part: Uint8Array): number => {
    const from = length
    parts.push(part, new Uint8Array((4 - (part.byteLength % 4)) % 4))
    length += Math.ceil(part.byteLength / 4) * 4
    return from
  }
  const inFile = async (uri: string) => {
    if (!uri.startsWith('data:')) return file(uri)
    const comma = uri.indexOf(',')
    const text = uri.slice(0, comma).endsWith(';base64') ? atob(uri.slice(comma + 1)) : decodeURIComponent(uri.slice(comma + 1))
    return Uint8Array.from(text, letter => letter.charCodeAt(0))
  }
  const starts: number[] = []
  for (const { uri } of gltf.buffers ?? []) {
    const data = uri === undefined ? bin : await inFile(uri)
    if (!data) throw uri === undefined ? broken('its data is not there') : missing(nameBeside(uri) ?? uri)
    starts.push(add(data))
  }
  const views = (gltf.bufferViews ?? []).map(view => ({ ...view, buffer: 0, byteOffset: (view.byteOffset ?? 0) + (starts[view.buffer] ?? 0) }))
  const images = await Promise.all((gltf.images ?? []).map(async (image) => {
    if (image.uri === undefined) return image
    const type = image.uri.startsWith('data:') ? image.uri.slice(5).split(/[;,]/, 1)[0] : pictureType(image.uri)
    const isKnown = !!type && Object.values(PICTURES).includes(type)
    if (!isKnown && !image.uri.startsWith('data:')) miss(image.uri)
    const picture = isKnown ? await inFile(image.uri) : null
    // The reader takes a picture that does not open for none
    if (!picture) return { ...image, uri: NOTHING }
    views.push({ buffer: 0, byteOffset: add(picture), byteLength: picture.byteLength })
    const { uri: _, ...rest } = image
    return { ...rest, mimeType: type, bufferView: views.length - 1 }
  }))
  const text = new TextEncoder().encode(JSON.stringify({ ...gltf, buffers: length ? [{ byteLength: length }] : [], bufferViews: views, images }))
  const words = Math.ceil(text.byteLength / 4) * 4
  const out = new Uint8Array(12 + 8 + words + 8 + length)
  const head = new DataView(out.buffer)
  ;[0x46546c67, 2, out.byteLength, words, 0x4e4f534a].forEach((value, i) => head.setUint32(i * 4, value, true))
  out.fill(0x20, 20, 20 + words)
  out.set(text, 20)
  head.setUint32(20 + words, length, true)
  head.setUint32(24 + words, 0x004e4942, true)
  let at = 28 + words
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out.buffer
}

async function loadGltf(bytes: Uint8Array, isGlb: boolean, beside: ReturnType<typeof besideOnce>): Promise<{ object: Object3D; triangles: number }> {
  const opened = openGltf(bytes, isGlb)
  if (opened.triangles === 0) throw empty()
  assertTriangles(opened.triangles, MODEL_MAX_TRIANGLES)
  // An address, a file or a picture without one: only what is whole already is read as it is
  const isClosed = isGlb && (opened.gltf.buffers ?? []).every(({ uri }) => uri === undefined) && (opened.gltf.images ?? []).every(({ uri }) => uri === undefined)
  const whole = isClosed ? (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer as ArrayBuffer : bytes.slice().buffer) : await closedGlb(opened, beside)
  const { manager } = pictureLoader()
  const loader = new GLTFLoader(manager)
  loader.register((parser) => {
    parser.textureLoader = new TextureLoader(manager)
    // One that is not there is no picture, without a word in the console
    const open = parser.loadImageSource.bind(parser)
    parser.loadImageSource = (index, by) => (parser.json.images[index].uri === NOTHING ? Promise.reject(new Error('missing')) : open(index, by))
    return { name: 'pictures as elements' }
  })
  try {
    const { scene } = await loader.parseAsync(whole, '')
    return { object: scene, triangles: opened.triangles }
  } catch (error) {
    if (/draco|meshopt/i.test(String(error))) throw new ModelError('compressed', String(error))
    throw broken(error instanceof Error ? error.message : 'it cannot be read')
  }
}

function meshesOf(object: Object3D): Mesh[] {
  const meshes: Mesh[] = []
  object.traverse(one => { if (one instanceof Mesh) meshes.push(one) })
  return meshes
}
export const materialsOf = (mesh: Mesh): Material[] => (Array.isArray(mesh.material) ? mesh.material : [mesh.material])
const cornersOf = ({ geometry }: Mesh): number => geometry.index?.count ?? (geometry.getAttribute('position') as BufferAttribute | undefined)?.count ?? 0

/** `map_Kd -s 1 1 1 wood.png`: the picture is the last word. Null for a line that names none. */
const pictureOfLine = (line: string): string | null => (/^\s*(?:map_\w+|bump|disp|norm)\s/i.test(line) ? line.trim().split(/\s+/).at(-1)! : null)

async function loadObj(bytes: Uint8Array, beside: ReturnType<typeof besideOnce>): Promise<{ object: Object3D; triangles: number }> {
  const text = new TextDecoder().decode(bytes)
  const materials: string[] = []
  for (const name of mtlNamesOf(text).slice(0, 20)) {
    const file = await beside.file(name)
    if (file) materials.push(new TextDecoder().decode(file))
  }
  const lines = materials.join('\n').split(/\r?\n/)
  const addresses = new Map<string, string>()
  for (const name of new Set(lines.flatMap(line => pictureOfLine(line) ?? []))) {
    const type = pictureType(name)
    if (!type) beside.miss(name)
    const picture = type ? await beside.file(name) : null
    if (picture) addresses.set(name, URL.createObjectURL(new Blob([picture as BlobPart], { type })))
  }
  // A picture that is not there is not asked for either
  const words = lines.filter((line) => { const name = pictureOfLine(line); return !name || addresses.has(name) }).join('\n')
  const { manager, settled } = pictureLoader(addresses)
  try {
    const loader = new OBJLoader(manager)
    if (words) {
      const made = new MTLLoader(manager).parse(words, '')
      made.preload()
      loader.setMaterials(made)
    }
    const object = loader.parse(text)
    await settled()
    for (const mesh of meshesOf(object)) {
      if (!words) mesh.material = new MeshStandardMaterial(PLAIN)
      for (const material of materialsOf(mesh)) material.side = DoubleSide
    }
    return { object, triangles: meshesOf(object).reduce((sum, mesh) => sum + Math.floor(cornersOf(mesh) / 3), 0) }
  } finally {
    for (const address of addresses.values()) URL.revokeObjectURL(address)
  }
}

function loadStl(bytes: Uint8Array): { object: Object3D; triangles: number } {
  const { parts, triangles } = readStl(bytes, MODEL_MAX_TRIANGLES)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(parts[0]!.positions, 3))
  geometry.computeVertexNormals()
  const object = new Group()
  object.add(new Mesh(geometry, new MeshStandardMaterial({ ...PLAIN, side: DoubleSide })))
  // The top of an STL file is z, as programs for parts write it
  object.rotation.x = -Math.PI / 2
  return { object, triangles }
}

/** Whether every value of it is a number; one that is not there is. */
function isWhole(values: BufferAttribute | InterleavedBufferAttribute | undefined): boolean {
  for (let i = 0; i < (values?.count ?? 0); i++) for (let k = 0; k < values!.itemSize; k++) if (!Number.isFinite(values!.getComponent(i, k))) return false
  return true
}

/** Reads the model for the viewer. Throws a `ModelError` that says why it cannot be shown. */
export async function loadModel(name: string, bytes: Uint8Array, read: ReadBeside): Promise<ShownModel> {
  const format = modelFormatOf(name)
  if (!format) throw new ModelError('other', 'Only glTF, GLB, STL and OBJ files can be shown.')
  const beside = besideOnce(read)
  const { object, triangles } = await (async () => {
    try {
      if (format === 'stl') return loadStl(bytes)
      if (format === 'obj') return await loadObj(bytes, beside)
      return await loadGltf(bytes, format === 'glb', beside)
    } catch (error) {
      if (error instanceof ModelError) throw error
      throw broken(error instanceof Error ? error.message : 'it cannot be read')
    }
  })()
  if (triangles === 0) throw empty()
  assertTriangles(triangles, MODEL_MAX_TRIANGLES)
  // A file may say a size that is not its own: it is measured
  for (const { geometry } of meshesOf(object)) {
    if (!isWhole(geometry.getAttribute('position'))) throw broken('a corner has no place')
    // A file may point at directions and places in a picture that it does not hold: no light would fall on it
    if (!isWhole(geometry.getAttribute('normal'))) geometry.computeVertexNormals()
    if (!isWhole(geometry.getAttribute('uv'))) geometry.deleteAttribute('uv')
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
  }
  object.updateMatrixWorld(true)
  const box = new Box3().setFromObject(object)
  const [min, max] = [box.min.toArray(), box.max.toArray()]
  return { object, triangles, size: modelSize({ min, max, unit: format === 'stl' || format === 'obj' ? null : 'm', up: 'y' }), missing: [...beside.gone] }
}

/** Gives back what the graphics card holds of the model. */
export function freeModel(object: Object3D): void {
  object.traverse((one) => {
    const { geometry, material } = one as Partial<Mesh>
    geometry?.dispose()
    for (const each of material ? [material].flat() : []) {
      for (const value of Object.values(each)) if (value instanceof Texture) value.dispose()
      each.dispose()
    }
  })
}
