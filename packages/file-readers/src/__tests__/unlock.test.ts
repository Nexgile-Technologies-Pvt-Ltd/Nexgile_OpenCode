/** Taking the lock off a file (`../unlock.ts`). The files in `fixtures/locked` come from LibreOffice, pypdf, Info-ZIP and WinZip's own description of its AES way. */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createCipheriv, createHmac, pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { kindOfBytes, TYPES } from '@nexgile/agent-spec/file-kinds'
import { deflateSync, unzipSync, zipSync } from 'fflate'
import { filesOfArchive } from '../archive.ts'
import { insidePdf } from '../pdf-attached.ts'
import { openFile } from '../read-file.ts'
import { crcOf } from '../sum-of-32.ts'
import { type Unlocked, unlocked } from '../unlock.ts'

/** A program of its own opens each file, and the keys of Office files take long on purpose. */
setDefaultTimeout(60_000)

const PASSWORD = 'maple-42'
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', name)))
const locked = (name: string): Uint8Array => fixture(`locked/${name}`)
const typeOf = async (bytes: Uint8Array, name: string): Promise<string> => (await kindOfBytes(bytes, name)).type
const asked = async (name: string, ...passwords: string[]): Promise<Unlocked> => unlocked(locked(name), await typeOf(locked(name), name), passwords)
const opened = (found: Unlocked): Uint8Array => {
  if (found.is !== 'opened') throw new Error(`It is ${found.is}.`)
  return found.bytes
}
async function textOf(bytes: Uint8Array, name: string): Promise<string> {
  const file = await openFile(bytes, await typeOf(bytes, name), { attachments: 'named' } as unknown as Parameters<typeof openFile>[2])
  const parts: string[] = []
  for await (const part of file.parts(1)) if (part) parts.push(part.markdown)
  return parts.join('\n')
}

// --- Archives as other programs write them --------------------------------------------------------------------------------------------------

interface Entry {
  name: string
  text: Uint8Array
  /** Null: without a lock. */
  word?: string | null
  way?: 'old' | 'aes-1' | 'aes-2'
  strength?: 1 | 2 | 3
  isPacked?: boolean
  /** The sum stands behind the file, as with a program that writes while it reads. */
  isLate?: boolean
  /** The letters of the password as old programs of Windows write them. */
  isBefore?: boolean
}
const SALTS = { 1: [8, 16], 2: [12, 24], 3: [16, 32] } as const

function lockedOld(packed: Uint8Array, word: Uint8Array, last: number): Uint8Array {
  let keys: [number, number, number] = [0x12345678, 0x23456789, 0x34567890]
  const sums = Uint32Array.from({ length: 256 }, (_, byte) => crcTable(byte))
  const turn = (byte: number): void => {
    const one = sums[(keys[0] ^ byte) & 0xff]! ^ (keys[0] >>> 8)
    const two = (Math.imul((keys[1] + (one & 0xff)) | 0, 134_775_813) + 1) | 0
    keys = [one, two, sums[(keys[2] ^ (two >>> 24)) & 0xff]! ^ (keys[2] >>> 8)]
  }
  for (const byte of word) turn(byte)
  const head = new Uint8Array(12).map((_, at) => (at === 11 ? last : at * 7))
  return new Uint8Array([...head, ...packed]).map((byte) => {
    const mixed = (keys[2] | 2) & 0xffff
    const out = byte ^ ((Math.imul(mixed, mixed ^ 1) >>> 8) & 0xff)
    turn(byte)
    return out
  })
}
const crcTable = (byte: number): number => {
  let sum = byte
  for (let bit = 0; bit < 8; bit++) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
  return sum
}
function lockedAes(packed: Uint8Array, word: string, strength: 1 | 2 | 3): Uint8Array {
  const [saltBytes, keyBytes] = SALTS[strength]
  const salt = new Uint8Array(saltBytes).map((_, at) => at + 1)
  const made = pbkdf2Sync(word, salt, 1000, 2 * keyBytes + 2, 'sha1')
  const blocks = Buffer.alloc(Math.ceil(packed.length / 16) * 16)
  for (let at = 0; at < blocks.length; at += 16) blocks.writeBigUInt64LE(BigInt(at / 16 + 1), at)
  const signs = createCipheriv(`aes-${keyBytes * 8}-ecb`, made.subarray(0, keyBytes), null).setAutoPadding(false).update(blocks)
  const sealed = packed.map((byte, at) => byte ^ signs[at]!)
  return new Uint8Array([...salt, ...made.subarray(2 * keyBytes), ...sealed, ...createHmac('sha1', made.subarray(keyBytes, 2 * keyBytes)).update(sealed).digest().subarray(0, 10)])
}
function archive(...entries: Entry[]): Uint8Array {
  const [pieces, lines]: [number[], number[]] = [[], []]
  const two = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff]
  const four = (n: number): number[] => [...two(n), ...two(n >>> 16)]
  for (const { name, text, word = null, way = 'old', strength = 3, isPacked = true, isLate = false, isBefore = false } of entries) {
    const [inside, method] = [isPacked ? deflateSync(text) : text, isPacked ? 8 : 0]
    const [crc, time] = [crcOf(text), 0x5a21_7b3c]
    const isAes = word !== null && way !== 'old'
    const own = word === null ? inside : isAes ? lockedAes(inside, word, strength) : lockedOld(inside, Buffer.from(word, isBefore ? 'latin1' : 'utf8'), isLate ? (time >>> 8) & 0xff : crc >>> 24)
    const more = isAes ? [...two(0x9901), ...two(7), ...two(way === 'aes-1' ? 1 : 2), 0x41, 0x45, strength, ...two(method)] : []
    const words = new TextEncoder().encode(name)
    const sum = way === 'aes-2' && isAes ? 0 : crc
    const fields = [...two(51), ...two(0x800 | (word === null ? 0 : 1) | (isLate ? 8 : 0)), ...two(isAes ? 99 : method), ...four(time), ...four(sum), ...four(own.length), ...four(text.length), ...two(words.length), ...two(more.length)]
    lines.push(...four(0x02014b50), ...two(51), ...fields, ...two(0), ...two(0), ...two(0), ...four(0), ...four(pieces.length), ...words, ...more)
    pieces.push(...four(0x04034b50), ...fields, ...words, ...more, ...own, ...(isLate ? [...four(0x08074b50), ...four(sum), ...four(own.length), ...four(text.length)] : []))
  }
  return new Uint8Array([...pieces, ...lines, ...four(0x06054b50), ...two(0), ...two(0), ...two(entries.length), ...two(entries.length), ...four(lines.length), ...four(pieces.length), ...two(0)])
}
const words = (text: string): Uint8Array => new TextEncoder().encode(text)
const textsIn = (bytes: Uint8Array): Record<string, string> => Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, text]) => [name, new TextDecoder().decode(text)]))

// --- PDF and Office -------------------------------------------------------------------------------------------------------------------------

describe('a PDF and a file of Word, Excel or PowerPoint', () => {
  test('opens with its password, and is a file like any other then', async () => {
    for (const [name, says] of [['rate-limits.pdf', 'Each organisation may send 600 requests'], ['rate-limits-2005.pdf', 'Each organisation may send 600 requests'], ['letter.docx', 'e'], ['pricing.xlsx', 'e'], ['roadmap.pptx', 'e']] as const) {
      const bytes = opened(await asked(name, PASSWORD))
      expect({ name, ...(await kindOfBytes(bytes, name)) }).toEqual({ name, type: await typeOf(fixture(name.replace('-2005', '')), name), also: null, hasPassword: false })
      expect(await textOf(bytes, name)).toContain(says)
    }
  })

  test('keeps what is attached to a PDF', async () => {
    const bytes = opened(await asked('with-files.pdf', PASSWORD))
    const inside = await insidePdf()(bytes, 1_000_000)
    expect(inside.files.map(({ name }) => name).sort()).toEqual(['plan.dwg', 'terms.txt'])
    inside.close?.()
  })

  test('the first password that fits counts, and it says which one', async () => {
    expect(await asked('letter.docx', 'birch', 'elm', PASSWORD, 'oak')).toMatchObject({ is: 'opened', with: 2 })
  })

  test('without a password, or with a wrong one, it stays locked', async () => {
    for (const name of ['rate-limits.pdf', 'letter.docx', 'pricing.xlsx']) expect([await asked(name), await asked(name, 'birch', '')]).toEqual([{ is: 'locked' }, { is: 'locked' }])
  })

  test('one that is only protected against changes opens without any', async () => {
    for (const name of ['owner-only.pdf', 'protected-against-changes.xlsx']) expect(await asked(name, PASSWORD)).toEqual({ is: 'open' })
    expect(await unlocked(fixture('letter.docx'), TYPES.docx, [PASSWORD])).toEqual({ is: 'open' })
  })

  test('where a service says who may open it, no password does', async () => {
    expect(await asked('rights.pdf', PASSWORD)).toEqual({ is: 'rights' })
  })

  test('an old file, a picture and OpenDocument are not opened here, and a damaged one throws', async () => {
    expect(await unlocked(new Uint8Array([1, 2, 3]), 'image/png', [PASSWORD])).toEqual({ is: 'other_way' })
    expect(await asked('letter.odt', PASSWORD)).toEqual({ is: 'other_way' })
    for (const name of ['letter.doc', 'pricing.xls']) expect(await asked(name, PASSWORD)).toEqual({ is: 'other_way' })
    await expect(unlocked(words('%PDF-1.7 and nothing behind it'), TYPES.pdf, [PASSWORD])).rejects.toThrow()
  })
})

// --- Archives -------------------------------------------------------------------------------------------------------------------------------

describe('an archive', () => {
  const LETTER = words('Dear Ms Example, here are the payslips of May. '.repeat(40))
  const ways: ReadonlyArray<Pick<Entry, 'way' | 'strength' | 'isPacked' | 'isLate'>> = [
    { way: 'old' }, { way: 'old', isPacked: false }, { way: 'old', isLate: true }, ...([1, 2, 3] as const).flatMap((strength) => [{ way: 'aes-1', strength } as const, { way: 'aes-2', strength } as const, { way: 'aes-2', strength, isPacked: false } as const]),
  ]

  test('opens in every way in which programs lock one', async () => {
    for (const way of ways) {
      const bytes = archive({ name: 'post/letter.txt', text: LETTER, word: PASSWORD, ...way }, { name: 'größe.txt', text: words(''), word: PASSWORD, ...way })
      expect(await kindOfBytes(bytes, 'a.zip')).toMatchObject({ type: TYPES.zip, hasPassword: true })
      const open = opened(await unlocked(bytes, TYPES.zip, ['birch', PASSWORD]))
      expect({ way, ...(await kindOfBytes(open, 'a.zip')) }).toMatchObject({ way, type: TYPES.zip, hasPassword: false })
      expect(textsIn(open)).toEqual({ 'post/letter.txt': new TextDecoder().decode(LETTER), 'größe.txt': '' })
      expect(await unlocked(bytes, TYPES.zip, ['birch', 'oak'])).toEqual({ is: 'locked' })
    }
  })

  test('of 2,000 wrong passwords none opens one of the old way, although one of 256 looks right at first', async () => {
    const bytes = archive({ name: 'a.txt', text: LETTER, word: PASSWORD })
    expect(await unlocked(bytes, TYPES.zip, Array.from({ length: 2_000 }, (_, n) => `wrong-${n}`))).toEqual({ is: 'locked' })
  })

  test('a password with letters that older programs write in another way', async () => {
    for (const made of [{ isBefore: true }, {}, { way: 'aes-2' }] as const) {
      const bytes = archive({ name: 'a.txt', text: LETTER, word: 'größe 7', ...made })
      expect(textsIn(opened(await unlocked(bytes, TYPES.zip, ['größe 7'])))).toEqual({ 'a.txt': new TextDecoder().decode(LETTER) })
    }
  })

  test('two passwords: what the one opens is open, and the other opens the rest later', async () => {
    for (const isLate of [false, true]) {
      for (const way of ['old', 'aes-2'] as const) {
        const both = archive({ name: 'may.txt', text: LETTER, word: PASSWORD }, { name: 'june.txt', text: words('June'), word: 'birch', way, isLate }, { name: 'read-me.txt', text: words('open') })
        const half = opened(await unlocked(both, TYPES.zip, [PASSWORD]))
        expect(filesOfArchive(half).map(({ name, why }) => [name, why])).toEqual([['may.txt', null], ['june.txt', 'password'], ['read-me.txt', null]])
        expect(textsIn(opened(await unlocked(half, TYPES.zip, ['birch'])))).toEqual({ 'may.txt': new TextDecoder().decode(LETTER), 'june.txt': 'June', 'read-me.txt': 'open' })
      }
    }
  })

  test('a PDF with a password in it opens too, also where the archive itself has none', async () => {
    const pdf = locked('rate-limits.pdf')
    for (const bytes of [zipSync({ 'statement.pdf': pdf, 'note.txt': words('hello') }), archive({ name: 'statement.pdf', text: pdf, word: PASSWORD, way: 'aes-2' }, { name: 'note.txt', text: words('hello'), word: PASSWORD })]) {
      expect(await unlocked(bytes, TYPES.zip, [])).toEqual({ is: 'locked' })
      const files = unzipSync(opened(await unlocked(bytes, TYPES.zip, [PASSWORD])))
      expect(await textOf(files['statement.pdf']!, 'statement.pdf')).toContain('600 requests')
      expect(new TextDecoder().decode(files['note.txt'])).toBe('hello')
    }
  })

  test('one without a lock needs no password, and one with a file that only a service opens says so', async () => {
    expect(await unlocked(zipSync({ 'a.txt': words('a'), 'owner.pdf': locked('owner-only.pdf') }), TYPES.zip, [PASSWORD])).toEqual({ is: 'open' })
    expect(await unlocked(zipSync({ 'a.pdf': locked('rights.pdf') }), TYPES.zip, [PASSWORD])).toEqual({ is: 'rights' })
  })

  test('a changed byte of one that is locked with AES is no file', async () => {
    const bytes = archive({ name: 'a.txt', text: LETTER, word: PASSWORD, way: 'aes-2' })
    bytes[80]! ^= 1
    expect(await unlocked(bytes, TYPES.zip, [PASSWORD])).toEqual({ is: 'locked' })
  })
})
