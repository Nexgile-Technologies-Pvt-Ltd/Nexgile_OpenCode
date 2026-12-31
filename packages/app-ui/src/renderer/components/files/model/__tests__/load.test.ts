import { describe, expect, it, spyOn } from 'bun:test'
import { ModelError, type ModelProblem } from '@nexgile/shared/model-3d'
import { type Mesh, type MeshStandardMaterial, type Object3D } from 'three'
import { freeModel, loadModel, type ReadBeside } from '../load'
import { glbOf, gltfOf, housing, objOf, stlOf, textStlOf } from '../../../../../../../shared/src/model-3d/__tests__/samples'

const triangles = housing()
const text = (value: string) => new TextEncoder().encode(value)
const NOTHING: ReadBeside = async () => null
const meshes = (object: Object3D): Mesh[] => {
  const found: Mesh[] = []
  object.traverse(one => { if ('isMesh' in one) found.push(one as Mesh) })
  return found
}
const problemOf = (loading: Promise<unknown>): Promise<ModelProblem | null> => loading.then(() => null, error => (error instanceof ModelError ? error.problem : Promise.reject(error)))
const rounded = (values: readonly number[]) => values.map(value => Math.round(value * 100) / 100)

describe('a model for the viewer', () => {
  it('has the same size and number of triangles in each format, its top up', async () => {
    const { json, bin } = gltfOf(triangles)
    const models = [
      await loadModel('a.stl', stlOf(triangles), NOTHING),
      await loadModel('a.STL', textStlOf(triangles), NOTHING),
      await loadModel('a.obj', objOf(triangles), NOTHING),
      await loadModel('a.glb', glbOf({ json, bin }), NOTHING),
      await loadModel('a.gltf', text(JSON.stringify({ ...json, buffers: [{ byteLength: bin.byteLength, uri: 'housing%20data.bin' }] })), async name => (name === 'housing data.bin' ? bin : null)),
      await loadModel('a.gltf', text(JSON.stringify({ ...json, buffers: [{ byteLength: bin.byteLength, uri: `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}` }] })), NOTHING),
    ]
    expect(models.map(model => model.triangles)).toEqual(models.map(() => triangles.length))
    expect(models.map(({ size }) => ({ sides: rounded(size.sides), unit: size.unit }))).toEqual([
      ...Array.from({ length: 3 }, () => ({ sides: [120, 84, 32], unit: null })),
      ...Array.from({ length: 3 }, () => ({ sides: [120, 84, 32], unit: 'mm' as const })),
    ])
    expect(models.every(model => model.missing.length === 0)).toBe(true)
  })

  it('takes the colours of an OBJ file from the file beside it, and is shown without what is missing', async () => {
    const file = objOf(triangles, 'mtllib housing.mtl\nusemtl red\n')
    const { object, missing } = await loadModel('a.obj', file, async name => (name === 'housing.mtl' ? text('newmtl red\nKd 1 0 0\nmap_Kd -s 1 1 1 wood.png\n') : null))
    expect(missing).toEqual(['wood.png'])
    const [mesh] = meshes(object)
    // This file points at directions of its surface that it does not hold: with none for a corner, the model would be black
    expect([...mesh!.geometry.getAttribute('normal').array].every(Number.isFinite)).toBe(true)
    expect((mesh!.material as MeshStandardMaterial).name).toBe('red')
    expect((await loadModel('a.obj', file, NOTHING)).missing).toEqual(['housing.mtl'])
  })

  it('opens no address that stands in a file, and asks for nothing outside its folder', async () => {
    const asked: string[] = []
    const read: ReadBeside = async (name) => { asked.push(name); return null }
    const fetched = spyOn(globalThis, 'fetch')
    const { json, bin } = gltfOf(triangles)
    const withPictures = {
      ...json,
      images: [{ uri: 'https://example.com/spy.png' }, { uri: '//example.com/spy.png' }, { uri: 'wood.png' }, { uri: 'page.html' }, { uri: 'data:image/svg+xml,<svg onload="alert(1)"/>' }, { uri: 'file:///etc/passwd' }],
      textures: [{ source: 0 }, { source: 1 }, { source: 2 }, { source: 3 }, { source: 4 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    }
    const { missing } = await loadModel('a.glb', glbOf({ json: withPictures, bin }), read)
    expect(asked).toEqual(['wood.png'])
    expect(missing.sort()).toEqual(['//example.com/spy.png', 'file:///etc/passwd', 'https://example.com/spy.png', 'page.html', 'wood.png'])
    expect(await problemOf(loadModel('a.gltf', text(JSON.stringify({ ...json, buffers: [{ byteLength: bin.byteLength, uri: 'https://example.com/a.bin' }] })), read))).toBe('missing_file')
    await loadModel('a.obj', objOf(triangles, 'mtllib https://example.com/a.mtl\n'), read)
    expect(asked).toEqual(['wood.png'])
    expect(fetched).not.toHaveBeenCalled()
    fetched.mockRestore()
  })

  it('says why a file cannot be shown', async () => {
    const changed = (change: (gltf: Record<string, unknown>) => void) => loadModel('a.glb', glbOf(gltfOf(triangles, change)), NOTHING)
    expect(await Promise.all([
      problemOf(loadModel('a.stl', new Uint8Array(), NOTHING)),
      problemOf(loadModel('a.stl', stlOf([]), NOTHING)),
      problemOf(loadModel('a.stl', stlOf(triangles).slice(0, 700), NOTHING)),
      problemOf(loadModel('a.obj', text('# nothing\n'), NOTHING)),
      problemOf(loadModel('a.obj', text('v 0 0 0\nv 1 0 0\nf 1 2 9\n'), NOTHING)),
      problemOf(loadModel('a.glb', text('<html>not a model, but a page that says so</html>'), NOTHING)),
      problemOf(loadModel('a.glb', glbOf(gltfOf(triangles), 1), NOTHING)),
      problemOf(changed((gltf) => { gltf.extensionsRequired = ['KHR_draco_mesh_compression'] })),
      problemOf(changed((gltf) => { gltf.extensionsUsed = ['KHR_draco_mesh_compression'] })),
      problemOf(changed((gltf) => { gltf.accessors = [{ bufferView: 0, componentType: 5126, count: 90_000_000, type: 'VEC3' }] })),
      problemOf(changed((gltf) => { gltf.accessors = [{ bufferView: 0, componentType: 5126, count: 9_000, type: 'VEC3' }] })),
      problemOf(changed((gltf) => { gltf.nodes = [{ children: [0] }] })),
      problemOf(changed((gltf) => { gltf.nodes = [] })),
    ])).toEqual(['broken', 'empty', 'broken', 'empty', 'broken', 'broken', 'version', 'compressed', 'compressed', 'too_many', 'broken', 'broken', 'empty'])
  })

  it('gives everything back when the viewer is closed', async () => {
    const { object } = await loadModel('a.glb', glbOf(gltfOf(triangles)), NOTHING)
    const freed: string[] = []
    for (const mesh of meshes(object)) {
      mesh.geometry.addEventListener('dispose', () => freed.push('geometry'))
      ;(mesh.material as MeshStandardMaterial).addEventListener('dispose', () => freed.push('material'))
    }
    freeModel(object)
    expect(freed).toEqual(['geometry', 'material'])
  })
})
