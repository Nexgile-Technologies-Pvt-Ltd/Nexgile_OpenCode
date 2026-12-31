import { describe, expect, it } from 'bun:test'
import { type Model, ModelError, type ModelProblem, modelFormatOf, drawModel, readModel } from '../index.ts'
import { modelSizeText } from '../pictures.ts'
import { glbOf, gltfOf, housing, objOf, stlOf, textStlOf } from './samples.ts'

const triangles = housing()
const problemOf = async (reading: Promise<unknown>): Promise<ModelProblem | null> => reading.then(() => null, error => (error instanceof ModelError ? error.problem : Promise.reject(error)))
const text = (value: string) => new TextEncoder().encode(value)

describe('reading a model', () => {
  it('knows the four formats by the end of the name', () => {
    expect(['a.glb', 'a.GLTF', 'b.c.stl', 'x/y.obj', 'a.step', 'glb', 'a.glb.zip'].map(modelFormatOf)).toEqual(['glb', 'gltf', 'stl', 'obj', null, 'glb', null])
  })

  it('finds the same housing in each of them', async () => {
    const { json, bin } = gltfOf(triangles)
    const inOne = { ...json, buffers: [{ byteLength: bin.byteLength, uri: `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}` }] }
    const beside = { ...json, buffers: [{ byteLength: bin.byteLength, uri: 'data%20of/housing.bin' }] }
    const models = [
      await readModel('a.stl', stlOf(triangles)),
      await readModel('a.stl', textStlOf(triangles)),
      await readModel('a.obj', objOf(triangles)),
      await readModel('a.glb', glbOf({ json, bin })),
      await readModel('a.gltf', text(JSON.stringify(inOne))),
      await readModel('a.gltf', text(JSON.stringify(beside)), async name => (name === 'data of/housing.bin' ? bin : null)),
    ]
    expect(models.map(model => model.triangles)).toEqual(models.map(() => triangles.length))
    expect(models.map(modelSizeText)).toEqual([
      ...Array.from({ length: 3 }, () => '120 × 84 × 32 (the file does not say the unit)'),
      ...Array.from({ length: 3 }, () => '120 × 84 × 32 mm'),
    ])
  })

  it('puts each part of a glTF file where its node says, turned, larger and as often as it stands there', async () => {
    const half = Math.SQRT1_2
    const { json, bin } = gltfOf([[[0, 0, 0], [1_000, 0, 0], [0, 0, 1_000]]], (gltf) => {
      gltf.scenes = [{ nodes: [0, 3] }]
      gltf.nodes = [
        { translation: [10, 0, 0], children: [1, 2] },
        { mesh: 0 },
        // A quarter around z, then twice as large
        { mesh: 0, rotation: [0, 0, half, half], scale: [2, 2, 2] },
        { mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1] },
        // Not in the scene
        { mesh: 0, translation: [1_000, 0, 0] },
      ]
    })
    const model = await readModel('a.glb', glbOf({ json, bin }))
    expect(model.triangles).toBe(3)
    const rounded = (values: readonly number[]) => values.map(value => Math.round(value * 1_000) / 1_000 + 0)
    expect([rounded(model.min), rounded(model.max)]).toEqual([[0, 0, -5], [11, 2, 0]])
  })

  it('reads strips, fans, small whole numbers, and lists that only say what differs', async () => {
    const bin = Buffer.alloc(64)
    ;[0, 0, 0, 100, 0, 0, 0, 100, 0, 100, 100, 0].forEach((value, i) => bin.writeInt8(value, i))
    ;[0, 1, 2, 3].forEach((value, i) => bin.writeUInt8(value, 16 + i))
    bin.writeUInt16LE(3, 24)
    ;[127, 127, 127].forEach((value, i) => bin.writeInt8(value, 28 + i))
    const gltf = (mode: number) => ({
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode }] }],
      accessors: [
        { bufferView: 0, componentType: 5120, normalized: true, count: 4, type: 'VEC3', sparse: { count: 1, indices: { bufferView: 2, componentType: 5123 }, values: { bufferView: 3 } } },
        { bufferView: 1, componentType: 5121, count: 4, type: 'SCALAR' },
      ],
      bufferViews: [{ buffer: 0, byteLength: 12 }, { buffer: 0, byteOffset: 16, byteLength: 4 }, { buffer: 0, byteOffset: 24, byteLength: 2 }, { buffer: 0, byteOffset: 28, byteLength: 3 }],
      buffers: [{ byteLength: bin.length }],
    })
    for (const mode of [5, 6]) {
      const model = await readModel('a.glb', glbOf({ json: gltf(mode), bin }))
      expect([model.triangles, model.max]).toEqual([2, [1, 1, 1]])
    }
    expect(await problemOf(readModel('a.glb', glbOf({ json: gltf(1), bin })))).toBe('empty')
  })

  it('reads faces with more corners, corners counted from the end, and the colours that lie beside an OBJ file', async () => {
    const file = text('mtllib my colours.mtl\nv 0 0 0\nv 2 0 0\nv 2 3 0\nv 0 3 0\nusemtl red\nf 1 2 3 4\nusemtl other\nf -4 -3 -2\n')
    const model = await readModel('a.obj', file, async name => (name === 'my colours.mtl' ? text('newmtl red\nKd 1 0 0\nmap_Kd red.png\n') : null))
    expect(model.triangles).toBe(3)
    expect(model.parts.map(part => part.color)).toEqual([[1, 0, 0], [0.68, 0.74, 0.76]])
    // Without its colours it is drawn all the same
    expect((await readModel('a.obj', file)).triangles).toBe(3)
  })

  it('says why a file cannot be drawn', async () => {
    const whole = gltfOf(triangles)
    const changed = (change: (gltf: Record<string, unknown>) => void) => readModel('a.glb', glbOf(gltfOf(triangles, change)))
    expect(await Promise.all([
      problemOf(readModel('a.stl', new Uint8Array())),
      problemOf(readModel('a.stl', stlOf(triangles).slice(0, 900))),
      problemOf(readModel('a.stl', stlOf([]))),
      problemOf(readModel('a.stl', text('solid nothing\nendsolid nothing\n'))),
      problemOf(readModel('a.obj', text('v 0 0 0\nf 1 2 3\n'))),
      problemOf(readModel('a.obj', text('v 0 0 0\nv 1 a 0\nv 0 1 0\nf 1 2 3\n'))),
      problemOf(readModel('a.obj', text('# only words\n'))),
      problemOf(readModel('a.glb', text('this is no model, only a text that somebody renamed'))),
      problemOf(readModel('a.glb', glbOf(whole).slice(0, 700))),
      problemOf(readModel('a.glb', glbOf(whole, 1))),
      problemOf(readModel('a.gltf', text('{"asset":'))),
      problemOf(readModel('a.gltf', text('{"asset":{"version":"1.0"}}'))),
      problemOf(changed((gltf) => { gltf.extensionsRequired = ['KHR_draco_mesh_compression'] })),
      problemOf(changed((gltf) => { gltf.buffers = [{ byteLength: 10, uri: 'gone.bin' }] })),
      problemOf(changed((gltf) => { gltf.buffers = [{ byteLength: 10, uri: 'https://example.com/a.bin' }] })),
      problemOf(changed((gltf) => { gltf.accessors = [{ bufferView: 0, componentType: 5126, count: 100_000, type: 'VEC3' }] })),
      problemOf(changed((gltf) => { gltf.meshes = [] })),
      problemOf(readModel('a.step', text('ISO-10303-21;'))),
    ])).toEqual(['broken', 'broken', 'empty', 'empty', 'broken', 'broken', 'empty', 'broken', 'broken', 'version', 'broken', 'version', 'compressed', 'missing_file', 'missing_file', 'broken', 'empty', 'other'])
  })

  it('takes neither the memory nor the time that a small file asks for', async () => {
    const heavy = Array.from({ length: 5 }, () => 0)
    expect(await Promise.all([
      problemOf(readModel('a.glb', glbOf(gltfOf(triangles, (gltf) => { gltf.accessors = [{ componentType: 5126, count: 4_000_000_000, type: 'VEC3' }] })))),
      // A tree whose parts stand in each other
      problemOf(readModel('a.glb', glbOf(gltfOf(triangles, (gltf) => { gltf.nodes = [{ children: [0] }] })))),
      problemOf(readModel('a.glb', glbOf(gltfOf(triangles, (gltf) => { gltf.nodes = Array.from({ length: 40 }, (_, i) => ({ children: [i + 1, i + 1] })) })))),
      // One long list of corners, drawn again and again with one triangle
      problemOf(readModel('a.glb', glbOf(gltfOf([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]], (gltf) => {
        gltf.accessors = [{ componentType: 5126, count: 3_000_000, type: 'VEC3' }, { bufferView: 0, componentType: 5123, count: 3, type: 'SCALAR' }]
        gltf.meshes = [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }]
        gltf.scenes = [{ nodes: heavy.map((_, i) => i) }]
        gltf.nodes = heavy.map(() => ({ mesh: 0 }))
      })))),
    ])).toEqual(['too_many', 'broken', 'broken', 'too_many'])
  })
})

/** The colour of a point of the picture, counted from its middle. */
async function colors(model: Model, side: Parameters<typeof drawModel>[1], points: readonly (readonly [number, number])[]) {
  const { width, height, pixels } = await drawModel(model, side, { width: 240, height: 180 })
  return points.map(([x, y]) => [...pixels.subarray((((height / 2 + y) | 0) * width + width / 2 + x) * 4).subarray(0, 4)])
}
const BACK = [236, 240, 242, 255]

describe('drawing a model', () => {
  it('shows the whole of it, with its colour, on the side that was asked for', async () => {
    const model = await readModel('a.glb', glbOf(gltfOf(triangles)))
    const [middle, post, beside, corner] = await colors(model, 'front', [[0, 10], [0, -20], [60, -20], [-119, -89]])
    for (const [red, green, blue] of [middle!, post!]) {
      expect(red).toBeGreaterThan(100)
      expect(Math.max(green!, blue!)).toBeLessThan(red! / 4)
    }
    // Beside the post, above the housing, there is nothing
    expect([beside, corner]).toEqual([BACK, BACK])
    // From above the post stands within the housing
    expect((await colors(model, 'above', [[60, -20], [0, 0]])).some(color => color.join() === BACK.join())).toBe(false)
  })

  it('draws what is nearer over what is behind it, from both ends', async () => {
    const wall = (z: number, material: number) => `v -1 -1 ${z}\nv 1 -1 ${z}\nv 1 1 ${z}\nv -1 1 ${z}\nusemtl ${material}\nf -4 -3 -2 -1\n`
    const model = await readModel('a.obj', text(`mtllib a.mtl\n${wall(1, 1)}${wall(-1, 2)}`), async () => text('newmtl 1\nKd 1 0 0\nnewmtl 2\nKd 0 0 1\n'))
    const [[front], [back]] = [await colors(model, 'front', [[0, 0]]), await colors(model, 'back', [[0, 0]])]
    expect([front![0]! > 150, front![2]]).toEqual([true, 0])
    expect([back![0], back![2]! > 150]).toEqual([0, true])
  })

  it('has z on top in an STL file and y in the others', async () => {
    for (const [name, bytes] of [['a.stl', stlOf(triangles)], ['a.obj', objOf(triangles)]] as const) {
      const [post, beside] = await colors(await readModel(name, bytes), 'front', [[0, -20], [60, -20]])
      expect([post!.join() === BACK.join(), beside]).toEqual([false, BACK])
    }
  })

  it('draws a model that is flat or a point wide', async () => {
    for (const side of ['front', 'right', 'corner'] as const) {
      const model = await readModel('a.obj', text('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'))
      const { pixels } = await drawModel(model, side, { width: 40, height: 30 })
      expect(pixels.length).toBe(40 * 30 * 4)
    }
  })

  it('lets everything else go on while it draws', async () => {
    const model = await readModel('a.stl', stlOf(housing(40_000)))
    let turns = 0
    const timer = setInterval(() => turns++, 1)
    await drawModel(model, 'corner', { width: 768, height: 576 })
    clearInterval(timer)
    expect(turns).toBeGreaterThan(2)
  })
})
