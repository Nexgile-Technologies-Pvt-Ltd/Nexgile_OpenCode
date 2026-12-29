/** The mark in a picture that a model has made (FIL-6): it stands in the metadata of each kind of file, once, and the picture itself stays as it came. */
import { describe, expect, test } from 'bun:test'
import { inflateSync } from 'node:zlib'
import { imageInfo } from '@nexgile/file-readers/image-info'
import { answerAsOpenAi, type OddPicture } from '../../testing/picture-vendors.ts'
import { isMarked, type MarkedPicture, markPicture } from '../mark.ts'
import { madeUpDrawing } from '../stands-in.ts'

const given = async (odd: OddPicture): Promise<Uint8Array> => {
  const { data } = (await (await answerAsOpenAi({ model: 'm', prompt: 'a', size: '1024x1024' }, odd, 0)).json()) as { data: Array<{ b64_json: string }> }
  return new Uint8Array(Buffer.from(data[0]!.b64_json, 'base64'))
}
const ofEachKind = async (): Promise<Array<[string, Uint8Array]>> => [['image/png', madeUpDrawing(1536, 1024, 'a')], ['image/jpeg', await given('jpeg')], ['image/webp', await given('webp')]]
const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1')
const TERM = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia'

describe('the mark', () => {
  test('stands in the metadata of a PNG, a JPEG and a WebP, with the name of the model, and the size of the picture stays', async () => {
    for (const [type, bytes] of await ofEachKind()) {
      const marked = markPicture(bytes, 'made-up & <1>')!
      const { width, height } = imageInfo(bytes)!
      expect([type, isMarked(bytes), isMarked(marked.bytes)]).toEqual([type, false, true])
      expect(marked).toMatchObject({ type, width, height } as Partial<MarkedPicture>)
      expect(imageInfo(marked.bytes)).toMatchObject({ contentType: type, width, height })
      const said = text(marked.bytes)
      expect(said.split(TERM)).toHaveLength(2)
      // a name cannot end the metadata or put something into them
      expect(said).toContain('AISystemUsed="made-up    1"')
      expect(marked.bytes.length - bytes.length).toBeLessThan(1_500)
    }
  })

  test('is not written twice, and a file that says it already stays as it came, byte for byte', async () => {
    for (const [type, bytes] of await ofEachKind()) {
      const once = markPicture(bytes, 'one')!.bytes
      const twice = markPicture(once, 'two')!.bytes
      expect([type, Buffer.compare(once, twice)]).toEqual([type, 0])
    }
  })

  test('leaves every dot of the picture as it is', async () => {
    const bytes = madeUpDrawing(64, 48, 'a')
    const dots = (png: Uint8Array): Buffer => {
      const file = Buffer.from(png)
      const parts: Buffer[] = []
      for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) if (file.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)))
      return inflateSync(Buffer.concat(parts))
    }
    expect(Buffer.compare(dots(markPicture(bytes, 'one')!.bytes), dots(bytes))).toBe(0)
    // of a JPEG, everything behind the new segment is the file of before; of a WebP, the part with the picture
    const [jpeg, webp] = [await given('jpeg'), await given('webp')]
    expect(text(markPicture(jpeg, 'one')!.bytes)).toEndWith(text(jpeg.subarray(20)))
    expect(text(markPicture(webp, 'one')!.bytes)).toContain(text(webp.subarray(12)))
  })

  test('words in the picture or in a comment that only sound like it are no mark', () => {
    const bytes = Buffer.from(madeUpDrawing(64, 48, 'a'))
    // it stands behind the end of the picture, where no program looks for metadata
    expect(isMarked(Buffer.concat([bytes, Buffer.from(TERM)]))).toBe(false)
    // the dots of a picture can have any bytes: 33 are those of the head
    const dots = Buffer.concat([Buffer.alloc(4), Buffer.from('IDAT'), Buffer.from(TERM), Buffer.alloc(4)])
    dots.writeUInt32BE(TERM.length, 0)
    const all = Buffer.concat([bytes.subarray(0, 33), dots, bytes.subarray(33)])
    expect(isMarked(all)).toBe(false)
    expect(isMarked(markPicture(all, 'one')!.bytes)).toBe(true)
  })

  test('nothing but a whole PNG, JPEG or WebP gets one', async () => {
    const png = madeUpDrawing(64, 48, 'a')
    for (const [what, bytes] of Object.entries({
      nothing: new Uint8Array(), words: new TextEncoder().encode('no picture'), gif: await given('gif'), svg: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'),
      'half a head': png.subarray(0, 20), 'half a PNG': png.subarray(0, png.length - 30), 'half a JPEG': (await given('jpeg')).subarray(0, 100), 'half a WebP': (await given('webp')).subarray(0, 60),
    })) expect([what, markPicture(bytes, 'one')]).toEqual([what, null])
  })
})
