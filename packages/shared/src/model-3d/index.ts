import { type FileBeside, readGltf } from './gltf.ts'
import { broken, DRAWN_MAX_BYTES, type Model, ModelError, modelFormatOf } from './model.ts'
import { mtlNamesOf, readMtl, readObj } from './obj.ts'
import { readStl } from './stl.ts'

export * from './draw.ts'
export * from './model.ts'
export { type FileBeside, missing, nameBeside, openGltf } from './gltf.ts'
export { mtlNamesOf } from './obj.ts'
export { readStl } from './stl.ts'

/** Reads a model from its bytes, to draw it on a host. `beside`: the files that it names, from its own folder. Throws a `ModelError` that says why it cannot be drawn. */
export async function readModel(name: string, bytes: Uint8Array, beside: FileBeside = async () => null): Promise<Model> {
  const format = modelFormatOf(name)
  if (!format) throw new ModelError('other', 'Only glTF, GLB, STL and OBJ files can be drawn.')
  if (bytes.byteLength > DRAWN_MAX_BYTES) throw new ModelError('too_large', `The file is over ${DRAWN_MAX_BYTES / 1024 / 1024} MB.`)
  try {
    if (format === 'stl') return readStl(bytes)
    if (format !== 'obj') return await readGltf(bytes, format === 'glb', beside)
    const text = new TextDecoder().decode(bytes)
    const colors = new Map<string, readonly [number, number, number]>()
    for (const file of mtlNamesOf(text).slice(0, 20)) {
      const materials = await beside(file)
      if (materials) for (const [material, color] of readMtl(new TextDecoder().decode(materials))) colors.set(material, color)
    }
    return await readObj(text, colors)
  } catch (error) {
    if (error instanceof ModelError) throw error
    throw broken(error instanceof Error ? error.message : 'it cannot be read')
  }
}
