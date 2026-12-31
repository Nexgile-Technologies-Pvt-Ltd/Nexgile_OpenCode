/** Made-up models for the tests: a housing of 120 × 84 × 32 with a round post on it, once in each format. Its top is z, as a program for parts writes it. */
export type Triangle = readonly [Corner, Corner, Corner]
type Corner = readonly [number, number, number]

export function housing(around = 24): Triangle[] {
  const [X, Y, Z, R] = [120, 84, 20, 18]
  const quad = (a: Corner, b: Corner, c: Corner, d: Corner): Triangle[] => [[a, b, c], [a, c, d]]
  const ring = (step: number, z: number): Corner => [60 + R * Math.cos((step / around) * 2 * Math.PI), 42 + R * Math.sin((step / around) * 2 * Math.PI), z]
  return [
    ...quad([0, 0, 0], [0, Y, 0], [X, Y, 0], [X, 0, 0]),
    ...quad([0, 0, 0], [X, 0, 0], [X, 0, Z], [0, 0, Z]),
    ...quad([X, 0, 0], [X, Y, 0], [X, Y, Z], [X, 0, Z]),
    ...quad([X, Y, 0], [0, Y, 0], [0, Y, Z], [X, Y, Z]),
    ...quad([0, Y, 0], [0, 0, 0], [0, 0, Z], [0, Y, Z]),
    ...quad([0, 0, Z], [X, 0, Z], [X, Y, Z], [0, Y, Z]),
    ...Array.from({ length: around }, (_, i) => [...quad(ring(i, Z), ring(i + 1, Z), ring(i + 1, 32), ring(i, 32)), [[60, 42, 32], ring(i, 32), ring(i + 1, 32)] as Triangle]).flat(),
  ]
}

export function stlOf(triangles: readonly Triangle[]): Uint8Array {
  const bytes = Buffer.alloc(84 + triangles.length * 50)
  bytes.write('solid by a program that writes binary all the same')
  bytes.writeUInt32LE(triangles.length, 80)
  triangles.forEach((triangle, i) => triangle.flat().forEach((value, j) => bytes.writeFloatLE(value, 84 + i * 50 + 12 + j * 4)))
  return bytes
}

export const textStlOf = (triangles: readonly Triangle[]): Uint8Array =>
  Buffer.from(`solid housing\n${triangles.map(one => `facet normal 0 0 0\n outer loop\n${one.map(corner => `  vertex ${corner.join(' ')}`).join('\n')}\n endloop\nendfacet`).join('\n')}\nendsolid housing\n`)

/** `y` is up in an OBJ file and in glTF. */
const yUp = ([x, y, z]: Corner): Corner => [x, z, -y]

export const objOf = (triangles: readonly Triangle[], head = ''): Uint8Array =>
  Buffer.from(`${head}${triangles.flat().map(corner => `v ${yUp(corner).join(' ')}`).join('\n')}\n${triangles.map((_, i) => `f ${i * 3 + 1}/1/1 ${i * 3 + 2}//2 ${i * 3 + 3}`).join('\n')}\n`)

/** In metres, as glTF says: the housing is 0.12 wide. */
export function gltfOf(triangles: readonly Triangle[], change: (gltf: Record<string, unknown>) => void = () => {}): { json: Record<string, unknown>; bin: Uint8Array } {
  const bin = Buffer.from(new Float32Array(triangles.flat().flatMap(corner => yUp(corner).map(value => value / 1_000))).buffer)
  const json: Record<string, unknown> = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.1, 0.1, 1] } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: triangles.length * 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteLength: bin.byteLength }],
    buffers: [{ byteLength: bin.byteLength }],
  }
  change(json)
  return { json, bin }
}

export function glbOf({ json, bin }: { json: unknown; bin: Uint8Array }, version = 2): Uint8Array {
  const text = Buffer.from(JSON.stringify(json))
  const words = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')])
  const head = Buffer.alloc(20)
  const data = Buffer.alloc(8)
  head.writeUInt32LE(0x46546c67, 0)
  head.writeUInt32LE(version, 4)
  head.writeUInt32LE(28 + words.length + bin.length, 8)
  head.writeUInt32LE(words.length, 12)
  head.writeUInt32LE(0x4e4f534a, 16)
  data.writeUInt32LE(bin.length, 0)
  data.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([head, words, data, bin])
}
