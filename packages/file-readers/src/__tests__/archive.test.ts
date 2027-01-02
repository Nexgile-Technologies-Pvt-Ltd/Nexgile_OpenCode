/** Archives from outside (FIL-3): what is in them, and which ones nobody opens. */
import { describe, expect, test } from 'bun:test'
import { zipSync } from 'fflate'
import { ARCHIVE_LIMITS, ArchiveRefused, filesOfArchive, unpacked } from '../archive.ts'
import { bombFile, type MadeFile, zipFile } from '../testing/archive-file.ts'

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const contents = (bytes: Uint8Array) => filesOfArchive(bytes).map((file) => [file.name, file.why ?? text(unpacked(bytes, file))])
const names = (...files: Array<string | MadeFile>) => filesOfArchive(zipFile(files.map((file) => (typeof file === 'string' ? { name: file } : file)))).map(({ name }) => name)
const refusal = (open: () => unknown): string | null => {
  try {
    open()
    return null
  } catch (error) {
    return error instanceof ArchiveRefused ? error.code : 'damaged'
  }
}

describe('the files in an archive', () => {
  test('packed and stored ones, in the order of its list, without the folders', () => {
    const files = [{ name: 'claim/' }, { name: 'claim/letter.txt', bytes: 'Two pumps are missing. '.repeat(50) }, { name: 'claim/photos/1.jpg', bytes: 'ÿØ', method: 0 }, { name: 'empty.txt' }]
    const all = [['claim/letter.txt', 'Two pumps are missing. '.repeat(50)], ['claim/photos/1.jpg', 'ÿØ'], ['empty.txt', '']]
    expect(contents(zipFile(files))).toEqual(all)
    expect(contents(zipFile(files, { remark: 'made by hand PK\x05\x06' }))).toEqual(all)
    expect(contents(zipFile(files, { before: '#!/bin/sh\nexit\n' }))).toEqual(all)
    expect(contents(zipSync({ 'a/b.txt': new TextEncoder().encode('from a library') }))).toEqual([['a/b.txt', 'from a library']])
    expect(filesOfArchive(zipFile([]))).toEqual([])
  })

  test('an archive with the long numbers of the large ones', () => {
    // the numbers of the line stand behind the name, eight bytes each
    const more = Buffer.alloc(28)
    more.writeUInt16LE(1, 0)
    more.writeUInt16LE(24, 2)
    more.writeBigUInt64LE(5n, 4)
    more.writeBigUInt64LE(7n, 12)
    more.writeBigUInt64LE(0n, 20)
    const made = zipFile([{ name: 'a.txt', bytes: 'large', more, says: { size: 0xffffffff, local: 0xffffffff } }])
    const at = Buffer.from(made).indexOf('PK\x01\x02')
    new DataView(made.buffer).setUint32(at + 20, 0xffffffff, true)
    const end = made.length - 22
    const view = new DataView(made.buffer)
    const [size, start] = [view.getUint32(end + 12, true), view.getUint32(end + 16, true)]
    const long = Buffer.alloc(56 + 20)
    long.writeUInt32LE(0x06064b50, 0)
    long.writeBigUInt64LE(44n, 4)
    for (const place of [24, 32]) long.writeBigUInt64LE(1n, place)
    long.writeBigUInt64LE(BigInt(size), 40)
    long.writeBigUInt64LE(BigInt(start), 48)
    long.writeUInt32LE(0x07064b50, 56)
    long.writeBigUInt64LE(BigInt(end), 64)
    const last = Buffer.from(made.subarray(end))
    last.writeUInt16LE(0xffff, 8)
    last.writeUInt16LE(0xffff, 10)
    last.writeUInt32LE(0xffffffff, 12)
    last.writeUInt32LE(0xffffffff, 16)
    expect(contents(new Uint8Array(Buffer.concat([made.subarray(0, end), long, last])))).toEqual([['a.txt', 'large']])
    // a program that packs what comes over a line writes them too, and the old end has the same numbers then
    expect(contents(new Uint8Array(Buffer.concat([made.subarray(0, end), long, made.subarray(end)])))).toEqual([['a.txt', 'large']])
  })

  test('their names: of a Mac, of an old PC, with signs that turn the others around, and twice the same', () => {
    expect(names({ name: 'Schäden/Übersicht.txt' }, { name: Uint8Array.from([0x53, 0x63, 0x68, 0x84, 0x64, 0x65, 0x6e, 0x2e, 0x74, 0x78, 0x74]) }, { name: 'gr\u00fc\u00df.txt', isUnicode: true })).toEqual(['Schäden/Übersicht.txt', 'Schäden.txt', 'grüß.txt'])
    expect(names('photos\\1.jpg', './letter.txt')).toEqual(['photos/1.jpg', 'letter.txt'])
    expect(names('a\u202egpj.exe', 'a\nb.txt', '  ')).toEqual(['a gpj.exe', 'a b.txt', 'file'])
    expect(names('a.txt', 'a.txt', 'a.txt')).toEqual(['a.txt', 'a (2).txt', 'a (3).txt'])
    expect(names(`${'x'.repeat(400)}/end.txt`)[0]).toMatch(/^…x+\/end\.txt$/)
  })

  test('what the system of a person has put there is not one of their files', () => {
    expect(names('__MACOSX/._letter.txt', 'letter.txt', '.DS_Store', 'photos/Thumbs.db', 'photos/desktop.ini', 'photos/._1.jpg')).toEqual(['letter.txt'])
  })

  test('one with a password, a pointer to another file, and one that is packed in another way are named and not opened', () => {
    const made = zipFile([{ name: 'secret.txt', bytes: 'x', hasPassword: true }, { name: 'link.txt', bytes: '/etc/passwd', mode: 0xa1ff }, { name: 'other.txt', bytes: 'x', method: 93 }, { name: 'letter.txt', bytes: 'Hello' }])
    expect(contents(made)).toEqual([['secret.txt', 'password'], ['link.txt', 'other_way'], ['other.txt', 'other_way'], ['letter.txt', 'Hello']])
  })
})

describe('what nobody opens', () => {
  test('a file that is not what the list says is damaged, and the others are not', () => {
    const zeros = new Uint8Array(100_000)
    for (const [bytes, says] of [['short', { size: 4 }], ['short', { size: 6 }], ['short', { crc: 1 }], [zeros, { size: 10 }]] as const) {
      const made = zipFile([{ name: 'bad.txt', bytes, says }, { name: 'good.txt', bytes: 'good' }])
      const [bad, good] = filesOfArchive(made)
      expect(() => unpacked(made, bad!)).toThrow('not a readable zip file')
      expect(text(unpacked(made, good!))).toBe('good')
    }
    const cut = zipFile([{ name: 'a.txt', bytes: 'x', says: { local: 1_000_000 } }])
    expect(() => unpacked(cut, filesOfArchive(cut)[0]!)).toThrow('not a readable zip file')
  })

  test('an archive that is cut off, or no archive', () => {
    const whole = zipFile([{ name: 'a.txt', bytes: 'one' }, { name: 'b.txt', bytes: 'two' }])
    for (const bytes of [whole.subarray(0, whole.length - 30), whole.subarray(0, 20), new Uint8Array(0), new TextEncoder().encode('PK but no archive')]) expect(refusal(() => filesOfArchive(bytes))).toBe('damaged')
    // the list has fewer lines than its end says
    const lies = whole.slice()
    new DataView(lies.buffer).setUint16(lies.length - 12, 3, true)
    expect(refusal(() => filesOfArchive(lies))).toBe('damaged')
  })

  test('names that lead out of the folder, however they are written', () => {
    for (const name of ['../a.txt', 'a/../../b.txt', 'a\\..\\..\\b.txt', '/etc/passwd', 'C:\\Windows\\a.txt', 'c:a.txt', '\\\\server\\a.txt', '../', 'a/.. /b.txt', 'a\0.txt'])
      expect([name, refusal(() => filesOfArchive(zipFile([{ name: 'good.txt', bytes: 'x' }, { name }])))]).toEqual([name, 'archive_names'])
    expect(names('a..b/..c.txt', 'a/...')).toEqual(['a..b/..c.txt', 'a/...'])
  })

  test('10 GB in less than 1 MB, in under a second and before anything is unpacked', () => {
    const bomb = bombFile(1_024, 10 * 1024 * 1024)
    expect(bomb.length).toBeLessThan(1024 * 1024)
    const start = performance.now()
    expect(refusal(() => filesOfArchive(bomb))).toBe('archive_size')
    expect(performance.now() - start).toBeLessThan(200)
  })

  test('each limit: exactly the limit is taken, and one more is refused', () => {
    const says = (size: number): MadeFile[] => [{ name: 'a', says: { size } }, { name: 'b', says: { size: 1 } }]
    const most = zipFile(says(0)).length + ARCHIVE_LIMITS.allBytes
    expect(refusal(() => filesOfArchive(zipFile(says(most - 1))))).toBeNull()
    expect(refusal(() => filesOfArchive(zipFile(says(most))))).toBe('archive_size')
    expect(refusal(() => filesOfArchive(zipFile(says(9)), 10))).toBeNull()
    expect(refusal(() => filesOfArchive(zipFile(says(10)), 10))).toBe('archive_size')
    const many = (count: number) => zipFile(Array.from({ length: count }, (_, index) => ({ name: `${index}/`, method: 0 })))
    expect(refusal(() => filesOfArchive(many(ARCHIVE_LIMITS.lines)))).toBeNull()
    expect(refusal(() => filesOfArchive(many(ARCHIVE_LIMITS.lines + 1)))).toBe('archive_size')
  })
})
