/** CTL-9: what the platform encrypts itself before it goes into the storage: every length, every way in which its bytes arrive, every range, and nothing that was changed. */
import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { pack, unpack } from '../../customer-keys/held.ts'
import { type FileSeal, opening, PIECE_BYTES, SealedFileError, sealedLength, sealing } from '../sealed.ts'

const seal = (parts: number[] | null = null, objectId = 'file-a'): FileSeal => ({ orgId: 'org-a', objectId, key: KEY, parts })
const KEY = new Uint8Array(randomBytes(32))

/** The bytes in pieces as a network brings them, always the same ones for the same seed. */
function* chunks(bytes: Uint8Array, seed: number): Generator<Uint8Array> {
  for (let at = 0, n = seed; at < bytes.length; n = (n * 1_103_515_245 + 12_345) % 2_147_483_648) {
    const size = 1 + (n % (n % 7 === 0 ? 200_000 : 3_000))
    yield bytes.slice(at, at + size)
    at += size
  }
}
const through = async (bytes: Uint8Array, by: TransformStream<Uint8Array, Uint8Array>, seed = 7): Promise<Uint8Array> => {
  const pieces = chunks(bytes, seed)
  const from = new ReadableStream<Uint8Array>({ pull: (to) => { const next = pieces.next(); if (next.done) to.close(); else to.enqueue(next.value) } })
  return new Uint8Array(await new Response(from.pipeThrough(by)).arrayBuffer())
}
/** The whole file as it lies in the storage. */
async function stored(plain: Uint8Array, of: FileSeal, seed?: number): Promise<Uint8Array> {
  const parts = of.parts ?? [plain.length]
  const all: Uint8Array[] = []
  for (let i = 0, at = 0; i < parts.length; at += parts[i++]!) all.push(await through(plain.slice(at, at + parts[i]!), sealing(of, i + 1), seed))
  return new Uint8Array(Buffer.concat(all))
}
async function read(inStorage: Uint8Array, of: FileSeal, size: number, range?: { offset: number; length: number }): Promise<Uint8Array> {
  const open = opening(of, size, range)
  return open ? through(inStorage.slice(open.range.offset, open.range.offset + open.range.length), open.stream) : new Uint8Array()
}
const failure = (work: Promise<unknown>): Promise<string> => work.then(() => 'it was read', (error: Error) => `${error.name}: ${error.message}`)
const CHANGED = `SealedFileError: ${new SealedFileError('changed').message}`

describe('a file that the platform encrypts itself', () => {
  for (const size of [0, 1, 1_000, PIECE_BYTES - 1, PIECE_BYTES, PIECE_BYTES + 1, 3 * PIECE_BYTES, 3 * PIECE_BYTES + 17]) {
    it(`of ${size} bytes comes back as it was, is as long as was said, and holds nothing of itself`, async () => {
      const plain = new Uint8Array(randomBytes(size))
      const there = await stored(plain, seal(), size + 1)
      expect(there.length).toBe(sealedLength(seal(), size)!)
      expect(Buffer.compare(await read(there, seal(), size), plain)).toBe(0)
      if (size >= 32) expect(Buffer.from(there).includes(Buffer.from(plain.slice(0, 32)))).toBe(false)
    })
  }

  it('comes in parts of any length, and each range of it is read alone, without the rest', async () => {
    const parts = [PIECE_BYTES * 2 + 5, 1, PIECE_BYTES, 70_000]
    const size = parts.reduce((sum, one) => sum + one, 0)
    const plain = new Uint8Array(randomBytes(size))
    const of = seal(parts)
    const there = await stored(plain, of)
    expect(there.length).toBe(sealedLength(of, size)!)
    const edges = [0, 1, PIECE_BYTES - 1, PIECE_BYTES, 2 * PIECE_BYTES, parts[0]! - 1, parts[0]!, parts[0]! + 1, parts[0]! + 1 + PIECE_BYTES, size - 1]
    for (const offset of edges)
      for (const length of [1, 2, PIECE_BYTES, size]) {
        const range = { offset, length }
        const open = opening(of, size, range)!
        expect(Buffer.compare(await read(there, of, size, range), plain.slice(offset, offset + length))).toBe(0)
        // at most one piece more than asked at each end is read from the storage
        expect(open.range.length).toBeLessThanOrEqual(Math.min(there.length, length + 2 * PIECE_BYTES + 28 * (Math.ceil(length / PIECE_BYTES) + 5)))
      }
    expect(opening(of, size, { offset: size, length: 10 })).toBeNull()
  })

  it('says so when its parts are not those of a file of this length', () => {
    expect(sealedLength(seal([10, 20]), 30)).toBe(30 + 2 * 28)
    expect(sealedLength(seal([10, 20]), 31)).toBeNull()
  })

  it('is not opened when one bit of it is another one, wherever that is', async () => {
    const size = PIECE_BYTES + 500
    const there = await stored(new Uint8Array(randomBytes(size)), seal())
    for (const at of [0, 11, 12, 5_000, PIECE_BYTES + 12, PIECE_BYTES + 27, PIECE_BYTES + 28, there.length - 1]) {
      const other = there.slice()
      other[at]! ^= 1
      expect(await failure(read(other, seal(), size))).toBe(CHANGED)
    }
  })

  it('is not opened as another file, in another organisation, with another key, or with its pieces in another order', async () => {
    const size = 3 * PIECE_BYTES
    const there = await stored(new Uint8Array(randomBytes(size)), seal())
    expect(await failure(read(there, seal(null, 'file-b'), size))).toBe(CHANGED)
    expect(await failure(read(there, { ...seal(), orgId: 'org-b' }, size))).toBe(CHANGED)
    expect(await failure(read(there, { ...seal(), key: new Uint8Array(randomBytes(32)) }, size))).toBe(CHANGED)
    const piece = PIECE_BYTES + 28
    const swapped = new Uint8Array(Buffer.concat([there.slice(piece, 2 * piece), there.slice(0, piece), there.slice(2 * piece)]))
    expect(await failure(read(swapped, seal(), size))).toBe(CHANGED)
    // the same bytes as parts of an upload are other pieces
    const parts = seal([PIECE_BYTES, PIECE_BYTES, PIECE_BYTES])
    expect(await failure(read(there, parts, size))).toBe(CHANGED)
  })

  it('that was cut off is an error, and no shorter file', async () => {
    const size = 2 * PIECE_BYTES + 100
    const there = await stored(new Uint8Array(randomBytes(size)), seal())
    for (const left of [0, 10, PIECE_BYTES + 28, 2 * (PIECE_BYTES + 28), there.length - 1]) expect(await failure(read(there.slice(0, left), seal(), size))).toMatch(/^SealedFileError/)
  })
})

describe('what a cloud wrapped, as it lies in the database', () => {
  it('comes apart as it was put together, for each cloud', () => {
    for (const [iv, tag, text] of [[0, 0, 300], [12, 16, 32], [0, 0, 1]] as const) {
      const one = { iv: new Uint8Array(randomBytes(iv)), tag: new Uint8Array(randomBytes(tag)), ciphertext: new Uint8Array(randomBytes(text)) }
      expect(unpack(pack(one), 'key-1')).toEqual({ kekId: 'key-1', ...one })
    }
  })

  it('is refused in another form, or cut off', () => {
    for (const bad of [[], [1], [2, 0, 0, 9], [1, 12, 16, 1, 2, 3], [1, 0, 0]]) expect(() => unpack(Uint8Array.from(bad), 'key-1')).toThrow()
  })
})
