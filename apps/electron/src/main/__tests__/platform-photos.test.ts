// A photo from a telephone lies on its side, and only a note in the file says so. Electron's `nativeImage` does not read that note.
import { describe, expect, mock, test } from 'bun:test'
import { madeUpPhoto, seenOf } from '@nexgile/shared/utils/photo-testing'
import type { ElectronPlatformOptions } from '../platform'
import { electronStub } from './support/electron-stub'

mock.module('electron', () => electronStub)
const { createElectronPlatform } = await import('../platform')

const RAW = { raw: { width: 0, height: 0, channels: 4 as const } }
type Dots = { data: Buffer; width: number; height: number }

/** As `nativeImage` does it, with the dots of sharp: no photo is turned. */
async function nativeImageOf(photo: Buffer) {
  const sharp = (await import('sharp')).default
  const opened = await sharp(photo).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const pictures: Array<Promise<Buffer>> = []
  const image = ({ data, width, height }: Dots): unknown => ({
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    toBitmap: () => data,
    // the nearest dot
    resize: (to: { width: number; height: number }) => {
      const out = new Uint32Array(to.width * to.height)
      const from = new Uint32Array(new Uint8Array(data).buffer)
      for (let y = 0; y < to.height; y++) for (let x = 0; x < to.width; x++) out[y * to.width + x] = from[Math.floor((y * height) / to.height) * width + Math.floor((x * width) / to.width)]!
      return image({ data: Buffer.from(out.buffer), ...to })
    },
    toPNG: () => (pictures.push(sharp(data, { raw: { ...RAW.raw, width, height } }).png().toBuffer()), Buffer.alloc(0)),
    toJPEG: () => (pictures.push(sharp(data, { raw: { ...RAW.raw, width, height } }).png().toBuffer()), Buffer.alloc(0)),
  })
  const first = { data: opened.data, width: opened.info.width, height: opened.info.height }
  return { pictures, nativeImage: { createFromBuffer: () => image(first), createFromBitmap: (data: Buffer, size: { width: number; height: number }) => image({ data, ...size }) } as never as ElectronPlatformOptions['nativeImage'] }
}

describe('pictures of the desktop app', () => {
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('a photo that says %i is measured and shown as a person sees it', async (turn) => {
    const photo = Buffer.from(await madeUpPhoto({ width: 300, height: 400, turn }))
    const { nativeImage, pictures } = await nativeImageOf(photo)
    const { imageProcessor } = createElectronPlatform({ app: { getAppPath: () => '/', getVersion: () => '1', isPackaged: false } as never, nativeImage, shell: {} as never, nativeTheme: {} as never, logger: console, isDebugMode: false })
    expect(await imageProcessor.getMetadata(photo)).toEqual({ width: 300, height: 400, ...(turn > 1 && { isTurned: true }) })
    await imageProcessor.process(photo, { format: 'jpeg' })
    await imageProcessor.process(photo, { resize: { width: 90, height: 90 } })
    await imageProcessor.process(photo, { resize: { width: 120, height: 80 }, fit: 'fill' })
    const [whole, small, filled] = await Promise.all(pictures)
    expect(await seenOf(new Uint8Array(whole!))).toEqual({ width: 300, height: 400, red: 'above left' })
    expect(await seenOf(new Uint8Array(small!))).toEqual({ width: 68, height: 90, red: 'above left' })
    expect(await seenOf(new Uint8Array(filled!))).toEqual({ width: 120, height: 80, red: 'above left' })
  })
})
