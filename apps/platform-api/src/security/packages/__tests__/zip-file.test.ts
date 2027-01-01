/** ZIP files, compared with what two other programs make and read (SCN-4). */
import { describe, expect, test } from 'bun:test'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { BrokenZip, entriesOf, readEntry, type ZipEntry, zipOf } from '../zip-file.ts'

const TEXTS: Record<string, string> = { 'a.json': '{"a":1}', 'folder/b.json': 'x'.repeat(100_000), 'empty.json': '', 'größe-漢字.json': 'ü' }

async function read(bytes: Uint8Array, most = 1_000_000): Promise<Record<string, string | null>> {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-zip-test-'))
  const file = await open(join(folder, 'x.zip'), 'w+')
  try {
    await file.write(bytes, 0, bytes.length, 0)
    const all: ZipEntry[] = []
    for await (const some of entriesOf(file, bytes.length)) all.push(...some)
    return Object.fromEntries(await Promise.all(all.map(async (entry) => [entry.name, (await readEntry(file, entry, most))?.toString('utf8') ?? null])))
  } finally {
    await file.close()
    await rm(folder, { recursive: true })
  }
}
const made = async (texts: Record<string, string>): Promise<Buffer> => {
  const parts: Uint8Array[] = []
  async function* files() {
    for (const [name, text] of Object.entries(texts)) yield { name, text }
  }
  for await (const part of zipOf(files())) parts.push(part)
  return Buffer.concat(parts)
}

describe('reading', () => {
  const theirs = zipSync(Object.fromEntries(Object.entries(TEXTS).map(([name, text]) => [name, strToU8(text)])))
  test('what another program made, packed and not', async () => {
    expect(await read(theirs)).toEqual(TEXTS)
    expect(await read(zipSync(Object.fromEntries(Object.entries(TEXTS).map(([name, text]) => [name, strToU8(text)])), { level: 0 }))).toEqual(TEXTS)
    expect(await read(zipSync({}))).toEqual({})
  })
  test('with a note at the end', async () => {
    const note = Buffer.from('a note PK\x05\x06 in it')
    const bytes = Buffer.concat([theirs, note])
    bytes.writeUInt16LE(note.length, theirs.length - 2)
    expect(await read(bytes)).toEqual(TEXTS)
  })
  test('with long numbers, as a file above 4 GB has them', async () => {
    const plain = Buffer.from(zipSync({ 'a.json': strToU8('{"a":1}') }, { level: 0 }))
    const end = plain.length - 22
    const [length, at] = [plain.readUInt32LE(end + 12), plain.readUInt32LE(end + 16)]
    const entry = Buffer.from(plain.subarray(at, end))
    const more = Buffer.alloc(28)
    more.writeUInt16LE(1, 0)
    more.writeUInt16LE(24, 2)
    more.writeBigUInt64LE(BigInt(entry.readUInt32LE(24)), 4)
    more.writeBigUInt64LE(BigInt(entry.readUInt32LE(20)), 12)
    more.writeBigUInt64LE(0n, 20)
    for (const field of [20, 24, 42]) entry.writeUInt32LE(0xffffffff, field)
    entry.writeUInt16LE(28, 30)
    const long = Buffer.alloc(56)
    long.writeUInt32LE(0x06064b50, 0)
    long.writeBigUInt64LE(1n, 32)
    long.writeBigUInt64LE(BigInt(length + 28), 40)
    long.writeBigUInt64LE(BigInt(at), 48)
    const where = Buffer.alloc(20)
    where.writeUInt32LE(0x07064b50, 0)
    where.writeBigUInt64LE(BigInt(at + length + 28), 8)
    const last = Buffer.from(plain.subarray(end))
    last.writeUInt16LE(0xffff, 10)
    last.writeUInt32LE(0xffffffff, 12)
    last.writeUInt32LE(0xffffffff, 16)
    expect(await read(Buffer.concat([plain.subarray(0, at), entry, more, long, where, last]))).toEqual({ 'a.json': '{"a":1}' })
  })
  test('an entry that is too large is left out, and not opened', async () => {
    expect((await read(theirs, 1_000))['folder/b.json']).toBeNull()
  })
  test('a file that ends early, was changed, or is none', async () => {
    const changed = Buffer.from(theirs)
    changed[40] = changed[40]! ^ 0xff
    for (const bytes of [theirs.subarray(0, 200), theirs.subarray(0, theirs.length - 30), strToU8('<html>Not found</html>'), new Uint8Array(0), changed]) await expect(read(bytes)).rejects.toBeInstanceOf(BrokenZip)
  })
  test('an entry that says that it is smaller than it is', async () => {
    const bytes = Buffer.from(zipSync({ 'a.json': strToU8('y'.repeat(50_000)) }))
    const at = bytes.readUInt32LE(bytes.length - 6)
    bytes.writeUInt32LE(10, at + 24)
    await expect(read(bytes)).rejects.toBeInstanceOf(BrokenZip)
  })
})

describe('writing', () => {
  test('another program reads every file as it was, and the same files give the same bytes', async () => {
    const bytes = await made(TEXTS)
    expect(Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, text]) => [name, Buffer.from(text).toString('utf8')]))).toEqual(TEXTS)
    expect(await read(bytes)).toEqual(TEXTS)
    expect((await made(TEXTS)).equals(bytes)).toBe(true)
  })
  test('none, and 400', async () => {
    expect(unzipSync(await made({}))).toEqual({})
    expect(Object.keys(unzipSync(await made(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`${i}.json`, '{}'])))))).toHaveLength(400)
  })
})
