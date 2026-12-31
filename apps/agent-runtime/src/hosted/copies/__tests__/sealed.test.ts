import { expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { type CopyKey, CopyBroken, once, open, PIECE_BYTES, seal, whole } from '../sealed.ts'

const key = (id: string): CopyKey => ({ id, key: randomBytes(32).toString('base64') })
const K = key('c1')
const sealed = (file: string, bytes: Uint8Array, by = K) => whole(seal(file, by, once(bytes)))
async function* inBits(bytes: Uint8Array, size: number) {
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size)
}
const opened = (file: string, bytes: Uint8Array, keys = [K], bits = 70_001) => whole(open(file, keys, inBits(bytes, bits)))
const broken = async (work: Promise<unknown>): Promise<string> => work.then(() => 'it was read', (err: unknown) => (err instanceof CopyBroken ? err.message : `another error: ${String(err)}`))

test('what comes out is what went in, for each size around the edges of a piece', async () => {
  for (const size of [0, 1, PIECE_BYTES - 1, PIECE_BYTES, PIECE_BYTES + 1, 2 * PIECE_BYTES, 2 * PIECE_BYTES + 12_345]) {
    const bytes = new Uint8Array(randomBytes(size))
    expect(Buffer.from(await opened('base/a', await sealed('base/a', bytes))).equals(bytes)).toBe(true)
  }
}, 60_000)

test('nothing of what is copied can be seen in it, and what is empty takes no room', async () => {
  const text = new TextEncoder().encode('Refund for Ada Ådmin, 1,200 euros. '.repeat(50_000))
  const copy = await sealed('files/x', text)
  expect(copy.byteLength).toBeLessThan(text.byteLength / 50)
  expect(Buffer.from(copy).includes('Refund')).toBe(false)
  // a segment of the log of PostgreSQL that is mostly empty
  expect((await sealed('wal/1', new Uint8Array(16 * 1024 * 1024))).byteLength).toBeLessThan(10_000)
  // the same twice does not look the same
  expect(Buffer.from(await sealed('files/x', text)).equals(copy)).toBe(false)
})

test('a copy that was cut off is noticed wherever that was', async () => {
  const copy = await sealed('base/a', new Uint8Array(randomBytes(3 * PIECE_BYTES)))
  const piece = Math.floor(copy.byteLength / 3)
  for (const at of [0, 3, 5, 6, 9, 40, piece, piece + 20, 2 * piece, copy.byteLength - 1]) expect(await broken(opened('base/a', copy.subarray(0, at)))).toStartWith('The copy base/a cannot be read')
  // exactly between two pieces
  const [head, ...pieces] = await Array.fromAsync(seal('base/a', K, once(new Uint8Array(2 * PIECE_BYTES + 5))))
  expect(pieces).toHaveLength(3)
  expect(await broken(opened('base/a', Buffer.concat([head!, pieces[0]!, pieces[1]!])))).toContain('cut off')
  // and pieces that changed their places
  expect(await broken(opened('base/a', Buffer.concat([head!, pieces[1]!, pieces[0]!, pieces[2]!])))).toContain('changed')
})

test('one changed byte, another name and another key are noticed', async () => {
  const copy = await sealed('files/a', new TextEncoder().encode('hello'))
  for (let at = 0; at < copy.byteLength; at++) {
    const other = new Uint8Array(copy)
    other[at]! ^= 1
    expect(await broken(opened('files/a', other))).toStartWith('The copy files/a cannot be read')
  }
  expect(await broken(opened('files/b', copy))).toStartWith('The copy files/b cannot be read')
  expect(await broken(opened('files/a', copy, [key('c1')]))).toContain('cannot be read')
  expect(await broken(opened('files/a', copy, [key('c2')]))).toContain('its key is not here')
  expect(await broken(opened('files/a', new TextEncoder().encode('PK something else')))).toContain('it is no copy')
})

test('an older copy is read with the key of its time', async () => {
  const [older, newer] = [key('c1'), key('c2')]
  const copy = await sealed('files/a', new TextEncoder().encode('hello'), older)
  expect(new TextDecoder().decode(await opened('files/a', copy, [newer, older], 3))).toBe('hello')
})
