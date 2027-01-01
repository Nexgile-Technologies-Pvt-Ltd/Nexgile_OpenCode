import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { takeModelPictures } from '../pictures.ts'
import { gltfOf, housing, stlOf } from './samples.ts'

let folder = ''
beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'model-pictures-')))
  mkdirSync(join(folder, 'parts'))
  writeFileSync(join(folder, 'parts', 'housing.stl'), stlOf(housing()))
  const { json, bin } = gltfOf(housing())
  const naming = (uri: string) => JSON.stringify({ ...json, buffers: [{ byteLength: bin.byteLength, uri }] })
  writeFileSync(join(folder, 'data.bin'), bin)
  writeFileSync(join(folder, 'beside.gltf'), naming('data.bin'))
  writeFileSync(join(folder, 'parts', 'above.gltf'), naming('../data.bin'))
  writeFileSync(join(folder, 'parts', 'linked.gltf'), naming('link.bin'))
  symlinkSync(join(folder, 'data.bin'), join(folder, 'parts', 'link.bin'))
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const take = (path: string, mayRead: (path: string) => boolean = () => true, sides?: Parameters<typeof takeModelPictures>[0]['sides']) => takeModelPictures({ path, folder, sides, mayRead })
const words = (taking: Promise<unknown>) => taking.then(() => '', error => (error as Error).message)

describe('what the agent sees of a model', () => {
  it('gives the size, the number of triangles and pictures that can be opened', async () => {
    const { text, images } = await take('parts/housing.stl')
    expect(text).toContain('parts/housing.stl: 84 triangles, 120 × 84 × 32 (the file does not say the unit)')
    expect(text).toContain('corner, front, above, right')
    expect(images).toHaveLength(4)
    const png = Buffer.from(images[0]!.data, 'base64')
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([768, 576])
    expect(inflateSync(png.subarray(41, png.length - 16)).length).toBe(576 * (768 * 4 + 1))
  })

  it('draws the sides that are asked for, each once', async () => {
    const { text, images } = await take('parts/housing.stl', undefined, ['below', 'left', 'below'])
    expect([images.length, text.includes('below, left')]).toEqual([2, true])
  })

  it('reads the files beside a model only from its own folder, and none that it may not', async () => {
    expect((await take('beside.gltf', undefined, ['front'])).images).toHaveLength(1)
    expect(await words(take('parts/above.gltf'))).toContain('does not lie beside it')
    expect(await words(take('parts/linked.gltf'))).toContain('does not lie beside it')
    expect(await words(take('beside.gltf', path => !path.endsWith('.bin')))).toContain('may not read')
    expect(await words(take('beside.gltf', () => false))).toContain('may not read')
  })

  it('judges the file that it reads: a name that becomes a link to another one between two looks shows nothing of it', async () => {
    const [named, hidden] = [join(folder, 'parts/soon.stl'), join(folder, 'hidden.stl')]
    copyFileSync(join(folder, 'parts/housing.stl'), named)
    copyFileSync(named, hidden)
    const mayRead = (path: string) => {
      const real = realpathSync(path)
      if (path === named) {
        rmSync(named)
        symlinkSync(hidden, named)
      }
      return real.startsWith(realpathSync(join(folder, 'parts')))
    }
    expect(await words(take('parts/soon.stl', mayRead))).toContain('may not read')
  })

  it('says that there is no such file, and that a file is no model', async () => {
    expect(await words(take('gone.stl'))).toBe('There is no file gone.stl.')
    expect(await words(take('data.bin'))).toContain('Only glTF')
  })
})
