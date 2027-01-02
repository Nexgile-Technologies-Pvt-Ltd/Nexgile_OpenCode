// What a camera writes beside the dots of a photo: which way up it is, and where it was taken
import { describe, expect, test } from 'bun:test'
import { isHeic, turnOf, type Turn, uprightDots, withoutPlace } from '../photo.ts'
import { madeUpPhoto, SECRET, seenOf } from '../photo-testing.ts'

const KINDS: Array<'jpeg' | 'png' | 'webp'> = ['jpeg', 'png', 'webp']
const TURNS = [1, 2, 3, 4, 5, 6, 7, 8]
const TAKEN = { taken: '2027:01:02 09:10:11', offset: '+01:00' }
const holds = (bytes: Uint8Array, words: string): boolean => Buffer.from(bytes).includes(words)

describe('which way up a photo is', () => {
  test.each(KINDS)('%s: all eight values, written in both orders of bytes', async (as) => {
    for (const turn of TURNS) for (const little of [true, false]) expect(turnOf(await madeUpPhoto({ as, turn, little }))).toBe(turn as 1)
  })

  test('upright for a photo that does not say, for a file of another kind, and for one that is cut anywhere', async () => {
    const photo = await madeUpPhoto({ turn: 6, tells: true, ...TAKEN })
    expect(turnOf(await new Bun.Image(photo).jpeg().bytes())).toBe(1)
    for (const other of [new Uint8Array(), new TextEncoder().encode('no picture'), Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0, 0), Uint8Array.of(0xff, 0xd8)]) expect(turnOf(other)).toBe(1)
    for (const as of KINDS) {
      const whole = await madeUpPhoto({ as, turn: 6, tells: true, ...TAKEN })
      for (let length = 0; length < 700; length++) expect([1, 6]).toContain(turnOf(whole.subarray(0, length)))
    }
  })

  test('a value that there is none of is upright', async () => {
    const photo = await madeUpPhoto({ turn: 6 })
    const at = Buffer.from(photo).indexOf(Uint8Array.of(0x01, 0x12, 0, 3, 0, 0, 0, 1))
    for (const value of [0, 9, 200]) {
      photo[at + 9] = value
      expect(turnOf(photo)).toBe(1)
    }
  })
})

describe('a photo without what it says about the person', () => {
  test.each(KINDS)('%s: no place, no owner, no number of the camera, no film behind it; the turn and the time stay, and it looks the same', async (as) => {
    for (const turn of TURNS) {
      for (const little of [true, false]) {
        const photo = await madeUpPhoto({ as, turn, little, tells: true, ...TAKEN })
        expect(holds(photo, SECRET)).toBe(true)
        const plain = withoutPlace(photo)
        for (const word of [SECRET, 'GPSLatitude', 'Mia', 'ftyp']) expect(holds(plain, word)).toBe(false)
        expect(turnOf(plain)).toBe(turn as 1)
        for (const word of Object.values(TAKEN)) expect(holds(plain, word)).toBe(true)
        expect(await seenOf(plain)).toEqual(await seenOf(photo))
        expect(await seenOf(plain)).toMatchObject(as === 'jpeg' ? { width: 48, height: 64, red: 'above left' } : {})
        expect(await new Bun.Image(plain).metadata()).toEqual(await new Bun.Image(photo).metadata())
        // once more changes nothing
        expect(withoutPlace(plain)).toBe(plain)
      }
    }
  })

  test('the dots of a JPEG stay byte for byte, and its colours', async () => {
    const photo = await madeUpPhoto({ turn: 6, tells: true })
    const dots = (bytes: Uint8Array) => Buffer.from(bytes).subarray(Buffer.from(bytes).indexOf(Uint8Array.of(0xff, 0xdb)))
    const film = dots(photo).lastIndexOf(Uint8Array.of(0xff, 0xd9)) + 2
    expect(Buffer.compare(dots(withoutPlace(photo)), dots(photo).subarray(0, film))).toBe(0)
    const colours = Uint8Array.of(0xff, 0xe2, 0, 18, ...new TextEncoder().encode('ICC_PROFILE\0'), 1, 1, 7, 7)
    const withColours = new Uint8Array(Buffer.concat([photo.subarray(0, 2), colours, photo.subarray(2)]))
    expect(Buffer.from(withoutPlace(withColours)).includes(Buffer.from(colours))).toBe(true)
  })

  test('a photo that gets clearer step by step keeps all its steps, also when a table between them has the bytes of the end in it', async () => {
    const steps = await new Bun.Image(await madeUpPhoto({ width: 200, height: 150 })).jpeg({ quality: 90, progressive: true }).bytes()
    const scan = Buffer.from(steps).lastIndexOf(Uint8Array.of(0xff, 0xda))
    const table = Uint8Array.of(0xff, 0xfe, 0, 6, 0xff, 0xd9, 0xff, 0xd9)
    const photo = new Uint8Array(Buffer.concat([steps.subarray(0, scan), table, steps.subarray(scan), new TextEncoder().encode(SECRET)]))
    const plain = withoutPlace(photo)
    expect(plain.length).toBe(photo.length - SECRET.length)
    expect(await seenOf(plain)).toMatchObject({ width: 200, height: 150, red: 'above left' })
  })

  test('the source of a drawing stays in its PNG', async () => expect(holds(withoutPlace(await madeUpPhoto({ as: 'png', tells: true })), 'the source of a drawing')).toBe(true))

  test('what has nothing to take out, and what is no photo, stays the same', async () => {
    const plain = await new Bun.Image(await madeUpPhoto()).jpeg().bytes()
    for (const bytes of [plain, await new Bun.Image(plain).png().bytes(), await new Bun.Image(plain).webp().bytes(), new Uint8Array(), Buffer.from('GIF89a and more'), Buffer.from('%PDF-1.7')]) {
      const file = new Uint8Array(bytes)
      expect(withoutPlace(file)).toBe(file)
    }
  })

  test('a file that is cut or damaged never throws, and one that can still be shown can be shown afterwards', async () => {
    for (const as of KINDS) {
      const whole = await madeUpPhoto({ as, turn: 6, tells: true, ...TAKEN })
      for (let length = 0; length < whole.length; length += 7) expect(withoutPlace(whole.slice(0, length)).length).toBeLessThanOrEqual(length + 200)
      for (let at = 2; at < Math.min(whole.length, 1500); at += 3) {
        const damaged = whole.slice()
        damaged[at] = damaged[at]! ^ 0xff
        withoutPlace(damaged)
      }
    }
  })
})

describe('dots that are turned without a picture library', () => {
  test.each(TURNS)('%i: as a browser turns them', (turn) => {
    // three dots wide and two high for whoever looks at it: a b c / d e f
    const seen = ['abc', 'def']
    const saw = { 1: ['abc', 'def'], 2: ['cba', 'fed'], 3: ['fed', 'cba'], 4: ['def', 'abc'], 5: ['ad', 'be', 'cf'], 6: ['cf', 'be', 'ad'], 7: ['fc', 'eb', 'da'], 8: ['da', 'eb', 'fc'] }[turn]!
    const dots = Uint8Array.from([...saw.join('')].flatMap((sign) => [sign.charCodeAt(0), 1, 2, 3]))
    // also when they do not begin at a multiple of four
    for (const data of [dots, new Uint8Array(Buffer.concat([Uint8Array.of(9), dots])).subarray(1)]) {
      const upright = uprightDots({ data, width: saw[0]!.length, height: saw.length }, turn as Turn)
      expect([upright.width, upright.height]).toEqual([3, 2])
      expect(Array.from({ length: 6 }, (_, i) => String.fromCharCode(upright.data[i * 4]!)).join('')).toBe(seen.join(''))
      expect([...upright.data.subarray(1, 4)]).toEqual([1, 2, 3])
    }
  })
})

describe('the format of an iPhone', () => {
  const box = (brand: string, others: string[] = []) => {
    const words = new TextEncoder().encode(`....ftyp${brand}\0\0\0\0${others.join('')}`)
    words.set([0, 0, 0, words.length])
    return new Uint8Array(Buffer.concat([words, new Uint8Array(200)]))
  }

  test('is known by its first bytes, whatever the file is called', async () => {
    const file = await Bun.file(new URL('../../../../text-recognition/src/__tests__/fixtures/photo.heic', import.meta.url)).bytes()
    expect(isHeic(file)).toBe(true)
    for (const brand of ['heic', 'heix', 'hevc', 'mif1', 'msf1']) expect(isHeic(box(brand, ['mif1', 'heic']))).toBe(true)
  })

  test('is not AVIF, a film, or another file', () => {
    for (const file of [box('avif', ['mif1']), box('mif1', ['miaf', 'avif']), box('isom', ['mp42']), box('qt  '), new Uint8Array(), new TextEncoder().encode('%PDF-1.7 and more')]) expect(isHeic(file)).toBe(false)
  })
})
