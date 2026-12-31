/** What the agent sees of a 3D model (SHW-8): its size and its pictures from the sides that it asks for. Only on a host: it reads files. */
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { drawModel, type ModelSide } from './draw.ts'
import { DRAWN_MAX_BYTES, MODEL_MAX_BYTES, ModelError, modelFormatOf, modelSize, readModel } from './index.ts'
import { pngOf } from './png.ts'

export const MODEL_PICTURE = { width: 768, height: 576 } as const
/** What is drawn when nobody says from where. */
export const USUAL_SIDES: readonly ModelSide[] = ['corner', 'front', 'above', 'right']

export interface ModelPictures {
  text: string
  images: { data: string; mimeType: 'image/png' }[]
}

const numbers = new Intl.NumberFormat('en', { maximumSignificantDigits: 4, useGrouping: false })

/** `120 × 84 × 32 mm` */
export function modelSizeText(model: Parameters<typeof modelSize>[0]): string {
  const { sides, unit } = modelSize(model)
  return `${sides.map(side => numbers.format(side)).join(' × ')} ${unit ?? '(the file does not say the unit)'}`
}

/**
 * `folder` is where the path is meant from. `mayRead` says no to a file that the agent may not see, also for the files beside the model (its data, its colours),
 * which are read from its own folder only.
 */
export async function takeModelPictures({ path, folder, sides, mayRead }: { path: string; folder: string; sides?: readonly ModelSide[]; mayRead: (path: string) => boolean | Promise<boolean> }): Promise<ModelPictures> {
  const file = resolve(folder, path)
  if (!modelFormatOf(file)) throw new ModelError('other', 'Only glTF, GLB, STL and OBJ files can be drawn.')
  const read = async (named: string, home?: string): Promise<Uint8Array | null> => {
    if (!(await mayRead(named))) throw new ModelError('other', 'You may not read this file, or it lies outside the folders of this chat.')
    const real = await realpath(named).catch(() => null)
    if (!real || (home && !real.startsWith(home + sep))) return null
    // The very file that was judged: a link that is put in its place meanwhile is not followed
    const handle = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null)
    if (!handle) return null
    try {
      const info = await handle.stat()
      if (!info.isFile() || (await realpath(real).catch(() => null)) !== real) return null
      if (info.size > DRAWN_MAX_BYTES) throw new ModelError('too_large', `The file is over ${DRAWN_MAX_BYTES / 1024 / 1024} MB, too large to draw here. The person can open it in the viewer up to ${MODEL_MAX_BYTES / 1024 / 1024} MB.`)
      return new Uint8Array(await handle.readFile())
    } finally {
      await handle.close()
    }
  }
  const bytes = await read(file)
  if (!bytes) throw new ModelError('other', `There is no file ${path}.`)
  const home = await realpath(dirname(file))
  const model = await readModel(file, bytes, name => read(resolve(home, name), home))
  const wanted = [...new Set(sides?.length ? sides : USUAL_SIDES)]
  const images: ModelPictures['images'] = []
  for (const side of wanted) images.push({ data: pngOf(await drawModel(model, side, MODEL_PICTURE)).toString('base64'), mimeType: 'image/png' })
  const text = [
    `${path}: ${model.triangles.toLocaleString('en')} triangles, ${modelSizeText(model)}, wide × deep × high.`,
    `Pictures, in this order: ${wanted.join(', ')}. Each fits the whole model without perspective, with plain colours and without textures.`,
  ].join('\n')
  return { text, images }
}
