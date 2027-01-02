/** A photo of a telephone on its way out of the browser. The pictures are made up; what a browser draws is counted here and tried in the e2e. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageInfo } from '@nexgile/file-readers/image-info'
import { turnOf, withoutPlace } from '@nexgile/shared/utils/photo'
import { madeUpPhoto, SECRET } from '@nexgile/shared/utils/photo-testing'
import { photoThatFits, smallerPicture, typeOfPicked, type PhotoTools } from '@nexgile/ui/smaller-photo'
import { FileGone } from '../file-gone'
import { canBecomeSmaller, photoEndings, photoToSend, PhotoUnreadable, sentAs } from '../photos'

const MB = 1024 * 1024
const HEIC = readFileSync(join(import.meta.dir, '../../../../../../packages/text-recognition/src/__tests__/fixtures/photo.heic'))
const fileOf = (bytes: Uint8Array, name: string, type = '') => new File([bytes as Uint8Array<ArrayBuffer>], name, { type, lastModified: 1_700_000_000_000 })
const textOf = async (file: Blob) => new TextDecoder('latin1').decode(await file.arrayBuffer())
/** A browser that draws: what it was asked for, and how many bytes each picture takes. */
const browser = (width: number, height: number, bytesOf: (width: number, type: string) => number): PhotoTools & { asked: string[] } => {
  const asked: string[] = []
  return {
    asked,
    open: async () => ({ width, height, close: () => asked.push('closed') }),
    write: async (_, to, type) => (asked.push(`${to.width}x${to.height} ${type.slice(6)}`), new Blob([new Uint8Array(bytesOf(to.width, type))], { type })),
  }
}
const nothing = browser(0, 0, () => 0)

describe('a photo that fits', () => {
  test('goes without its place, its owner, its camera and the film behind it, and otherwise byte for byte', async () => {
    const photo = await madeUpPhoto({ turn: 6, tells: true })
    const file = fileOf(photo, 'IMG_0006.JPG', 'image/jpeg')
    expect(await textOf(file)).toContain(SECRET)
    const sent = await photoToSend(file, { bytes: 10 * MB }, nothing)
    expect(await textOf(sent)).not.toContain(SECRET)
    expect([sent.name, sent.type, (sent as File).lastModified, turnOf(new Uint8Array(await sent.slice().arrayBuffer())), nothing.asked]).toEqual(['IMG_0006.JPG', 'image/jpeg', 1_700_000_000_000, 6, []])
  })

  test('is the same file when it tells nothing; the same file answers the same bytes, whatever is asked in between', async () => {
    const plain = fileOf(withoutPlace(await madeUpPhoto({ as: 'png' })), 'shot.png', 'image/png')
    expect(await photoToSend(plain, { bytes: MB }, nothing)).toBe(plain)
    const telling = fileOf(await madeUpPhoto({ tells: true }), 'a.jpg', 'image/jpeg')
    const first = photoToSend(telling, { bytes: MB }, nothing)
    expect(await photoToSend(telling, { bytes: MB }, nothing)).toBe(await first)
    expect(await photoToSend(telling, { bytes: 2 * MB }, nothing)).not.toBe(await first)
  })

  test('what is no picture is not even read', async () => {
    const gone = { name: 'notes.txt', size: 12, type: 'text/plain', slice: () => { throw new Error('read') } }
    expect(await photoToSend(gone, { bytes: MB })).toBe(gone as never)
    const empty = fileOf(new Uint8Array(0), 'a.jpg', 'image/jpeg')
    expect(await photoToSend(empty, { bytes: MB })).toBe(empty)
    // it says that it is a photo and is none: the server says so
    const words = fileOf(new TextEncoder().encode('no photo at all'), 'a.jpg', 'image/jpeg')
    expect(await photoToSend(words, { bytes: MB }, nothing)).toBe(words)
  })

  test('one that went away meanwhile says so, and the next try looks again', async () => {
    let isThere = false
    const photo = await madeUpPhoto({ tells: true })
    const file = { name: 'a.jpg', size: photo.length, type: 'image/jpeg', slice: () => (isThere ? new Blob([photo as Uint8Array<ArrayBuffer>]) : ({ arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) } as unknown as Blob)) }
    await expect(photoToSend(file, { bytes: MB }, nothing)).rejects.toBeInstanceOf(FileGone)
    isThere = true
    expect(await textOf((await photoToSend(file, { bytes: MB }, nothing)) as File)).not.toContain(SECRET)
  })
})

describe('a photo that is too large', () => {
  const large = async () => fileOf(await madeUpPhoto({ width: 400, height: 300, tells: true, bytes: 2 * MB }), 'IMG_0048.JPG', 'image/jpeg')

  test('gets smaller step by step, until the place takes it', async () => {
    const by = browser(8064, 6048, (width) => width * 200)
    const sent = (await photoToSend(await large(), { bytes: MB, side: 8000 }, by)) as File
    expect(by.asked).toEqual(['8000x6000 jpeg', '6000x4500 jpeg', '4500x3375 jpeg', 'closed'])
    expect([sent.name, sent.type, sent.size]).toEqual(['IMG_0048.jpg', 'image/jpeg', 900_000])
  })

  test('has no more dots than the place takes, also when it is long and thin', async () => {
    const by = browser(300, 300, () => 10)
    const wide = fileOf(await madeUpPhoto({ width: 400, height: 300 }), 'a.jpg', 'image/jpeg')
    await photoToSend(wide, { bytes: MB, pixels: 10_000 }, by)
    expect(by.asked[0]).toBe('100x100 jpeg')
    const thin = browser(20_000, 10, () => 10)
    await smallerPicture(new Blob(['x'], { type: 'image/jpeg' }), { bytes: MB, side: 8000 }, { by: thin })
    expect(thin.asked[0]).toBe('8000x4 jpeg')
  })

  test('a drawing stays a drawing where that is small enough', async () => {
    const drawing = async () => fileOf(await madeUpPhoto({ width: 400, height: 300, as: 'png' }), 'Plan.PNG', 'image/png')
    const same = (await photoToSend(await drawing(), { bytes: 100 }, browser(400, 300, (_, type) => (type === 'image/png' ? 90 : 10)))) as File
    expect([same.name, same.type]).toEqual(['Plan.png', 'image/png'])
    const photo = (await photoToSend(await drawing(), { bytes: 100 }, browser(400, 300, (_, type) => (type === 'image/png' ? 900 : 10)))) as File
    expect([photo.name, photo.type]).toEqual(['Plan.jpg', 'image/jpeg'])
  })

  test('comes back without its place when the browser cannot draw it: the place says that it is too large', async () => {
    const broken: PhotoTools = { open: () => Promise.reject(new Error('no memory')), write: async () => null }
    const sent = (await photoToSend(await large(), { bytes: MB }, broken)) as File
    expect(sent.size).toBeGreaterThan(MB)
    expect((await textOf(sent)).includes(SECRET)).toBe(false)
    expect(((await photoToSend(await large(), { bytes: MB }, browser(8000, 6000, () => 3 * MB))) as File).size).toBeGreaterThan(MB)
  })

  test('one that moves stays as it is, unless it is only looked at', async () => {
    const gif = new Uint8Array(2000)
    gif.set(new TextEncoder().encode('GIF89a'))
    gif.set([64, 0, 64, 0], 6)
    expect(imageInfo(gif)?.contentType).toBe('image/gif')
    const file = fileOf(gif, 'a.gif', 'image/gif')
    expect(await photoToSend(file, { bytes: 1000 }, browser(64, 64, () => 10))).toBe(file)
    const still = (await photoToSend(fileOf(gif, 'a.gif', 'image/gif'), { bytes: 1000, isStill: true }, browser(64, 64, () => 10))) as File
    expect([still.name, still.type]).toEqual(['a.jpg', 'image/jpeg'])
  })

  test('is only opened up to a size that a page has room for', () => {
    expect(canBecomeSmaller({ name: 'a.jpg', size: 40 * MB })).toBe(true)
    expect(canBecomeSmaller({ name: 'IMG.HEIC', size: 40 * MB })).toBe(true)
    expect(canBecomeSmaller({ name: 'a.jpg', size: 200 * MB })).toBe(false)
    expect(canBecomeSmaller({ name: 'film.mp4', type: 'video/mp4', size: 40 * MB })).toBe(false)
  })
})

describe('a photo of an iPhone', () => {
  test('goes as a JPEG of the same size, whatever its name and its type say', async () => {
    for (const [name, type] of [['IMG_0001.HEIC', ''], ['IMG_0001.HEIC', 'image/heic'], ['IMG_0001.jpg', 'image/jpeg'], ['photo.heif', 'application/octet-stream']] as const) {
      const by = browser(4032, 3024, () => 500)
      const sent = (await photoToSend(fileOf(HEIC, name, type), { bytes: 10 * MB }, by)) as File
      expect([sent.type, sent.name, by.asked]).toEqual(['image/jpeg', `${name.split('.')[0]}.jpg`, ['4032x3024 jpeg', 'closed']])
    }
  })

  test('that cannot be opened is not sent, and says what helps', async () => {
    const closed: PhotoTools = { open: () => Promise.reject(new Error('damaged')), write: async () => null }
    await expect(photoToSend(fileOf(HEIC, 'a.heic'), { bytes: MB }, closed)).rejects.toBeInstanceOf(PhotoUnreadable)
    await expect(photoToSend(fileOf(new TextEncoder().encode('words'), 'a.heic'), { bytes: MB }, closed)).rejects.toBeInstanceOf(PhotoUnreadable)
  })

  test('a JPEG that somebody calls .heic goes as what it is', async () => {
    const sent = (await photoToSend(fileOf(await madeUpPhoto({}), 'a.heic', 'image/heic'), { bytes: MB }, nothing)) as File
    expect([sent.name, sent.type]).toEqual(['a.jpg', 'image/jpeg'])
    const png = (await photoToSend(fileOf(await madeUpPhoto({ as: 'png' }), 'b.heic'), { bytes: MB }, nothing)) as File
    expect([png.name, png.type]).toEqual(['b.png', 'image/png'])
  })

  test('is known before it is read: by its type, and by its name where the system knows none', () => {
    expect(sentAs({ name: 'IMG_0001.HEIC', type: '' })).toEqual({ name: 'IMG_0001.jpg', type: 'image/jpeg' })
    expect(sentAs({ name: ' a.b.heif ', type: 'image/heif' })).toEqual({ name: 'a.b.jpg', type: 'image/jpeg' })
    expect(sentAs({ name: '.heic' })).toEqual({ name: 'photo.jpg', type: 'image/jpeg' })
    for (const file of [{ name: 'a.png', type: 'image/png' }, { name: 'notes about heic', type: '' }, { name: 'a.heic', type: 'text/plain' }]) expect(sentAs(file)).toEqual(file)
    expect([typeOfPicked({ name: 'a.HEIC', type: '' }), typeOfPicked({ name: 'a.heic', type: 'image/heic' }), typeOfPicked({ name: 'a.bin', type: '' })]).toEqual(['image/heic', 'image/heic', ''])
  })

  test('is offered by the file picker, but not in Safari, which would turn JPEG files into HEIC', () => {
    expect([photoEndings(false), photoEndings(true)]).toEqual([',.heic,.heif,.avif', ''])
  })
})

describe('a photo for the chat with an agent that works on files', () => {
  test('stays as it is, with everything in it, unless one message has no room for it', async () => {
    const photo = fileOf(await madeUpPhoto({ tells: true, bytes: 2 * MB }), 'IMG_1.JPG', 'image/jpeg')
    const by = browser(4000, 3000, () => 1000)
    expect(await photoThatFits(photo, 3 * MB, { bytes: MB }, by)).toBe(photo)
    const less = await photoThatFits(photo, MB, { bytes: MB }, by)
    expect([less.name, less.type, less.size]).toEqual(['IMG_1.jpg', 'image/jpeg', 1000])
    expect(await photoThatFits(photo, MB, { bytes: MB }, { open: () => Promise.reject(new Error()), write: async () => null })).toBe(photo)
    const film = new File([new Uint8Array(2 * MB)], 'a.mp4', { type: 'video/mp4' })
    expect(await photoThatFits(film, MB, { bytes: MB }, by)).toBe(film)
  })
})
