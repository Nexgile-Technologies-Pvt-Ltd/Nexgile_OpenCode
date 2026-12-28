/**
 * DRD-13: files that need a password. Which files say so, what a right and a wrong password do, and what must not ask: a
 * PDF whose password is only for its owner, and a workbook that is only protected against changes. The files of
 * `fixtures/locked/` were written by LibreOffice and pypdf (`make-locked.py`, password `maple-42`); the two kinds of lock
 * that neither writes are built here. Everything runs through the converter process, as an upload does.
 */
import CFB from 'cfb'
import { describe, expect, spyOn, test } from 'bun:test'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { knowledgeTypeOfName } from '@nexgile/platform-client/schemas/specs-knowledge'
import { openOffice } from '@nexgile/file-readers/office-lock'
import { FileLocked } from '@nexgile/file-readers/locked'
import { createExtractService } from '../extract-service.ts'
import { ExtractError, processExtractor, serviceExtractor } from '../extractor.ts'
import { PASSWORD_FRAME_BYTES, splitPassword, withPassword } from '../password-frame.ts'

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const PASSWORD = 'maple-42'
const bytesOf = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })

/** The text of the file, or why it was not read. */
const readBytes = (bytes: Uint8Array, name: string, password?: string) =>
  extractor.extract(bytes, knowledgeTypeOfName(name)!, password === undefined ? {} : { password }).then(
    (result) => result,
    (error: unknown) => (error instanceof ExtractError ? error.reason : Promise.reject(error)),
  )
const read = (name: string, password?: string) => readBytes(bytesOf(`locked/${name}`), name, password)
const textOf = async (result: ReturnType<typeof read>) => {
  const answer = await result
  if (typeof answer === 'string') throw new Error(`not read: ${answer}`)
  return answer.markdown
}
const reasonOf = (bytes: Uint8Array, password: string | null) => {
  try {
    openOffice(bytes, password)
    return null
  } catch (error) {
    return error instanceof FileLocked ? error.reason : error
  }
}

const OPENED = [
  ['letter.docx', '# Late deliveries'],
  ['pricing.xlsx', 'Enterprise | Ask us'],
  ['roadmap.pptx', 'single sign-on for every plan'],
  ['rate-limits.pdf', '600 requests a minute'],
  ['rate-limits-2005.pdf', '600 requests a minute'],
] as const

describe('a file with a password', () => {
  for (const [name, words] of OPENED) {
    test(`${name} says that it needs one, says when it is wrong, and is read with the right one`, async () => {
      const [without, wrong, right] = await Promise.all([read(name), read(name, 'maple-43'), textOf(read(name, PASSWORD))])
      expect([without, wrong]).toEqual(['needs_password', 'wrong_password'])
      expect(right).toContain(words)
    }, 60_000)
  }

  for (const name of ['letter.doc', 'letter.odt', 'pricing.xls']) {
    test(`${name}, an old Office or OpenDocument file, says that it needs one`, async () => {
      expect(await read(name)).toBe('needs_password')
    }, 60_000)
  }

  test('a PDF with a password is read without its pictures, which are kept as files of their own', async () => {
    const answer = await read('pictures.pdf', PASSWORD)
    if (typeof answer === 'string') throw new Error(answer)
    expect(answer.markdown.length).toBeGreaterThan(20)
    expect(answer.pictures ?? []).toEqual([])
    const open = await readBytes(bytesOf('pictures.pdf'), 'pictures.pdf')
    expect(typeof open === 'string' ? open : open.pictures?.length).toBeGreaterThan(0)
  }, 60_000)

  test('an empty password and one with other letters are only wrong', async () => {
    expect([await read('letter.docx', ' '), await read('letter.docx', 'пароль-é-漢字-🔒'), await read('rate-limits.pdf', 'пароль-é-漢字-🔒')]).toEqual(['wrong_password', 'wrong_password', 'wrong_password'])
  }, 60_000)
})

describe('files that open without a password', () => {
  test('a PDF whose password is only for its owner', async () => {
    expect(await textOf(read('owner-only.pdf'))).toContain('600 requests a minute')
  }, 60_000)

  test('a workbook that is only protected against changes', async () => {
    expect(await textOf(read('protected-against-changes.xlsx'))).toBe(await textOf(read('pricing.xlsx', PASSWORD)))
  }, 60_000)

  test('a password for a file that needs none changes nothing', async () => {
    const open = bytesOf('letter.docx')
    expect(await textOf(readBytes(open, 'letter.docx', PASSWORD))).toBe(await textOf(readBytes(open, 'letter.docx')))
    expect(openOffice(open, PASSWORD)).toBe(open)
  }, 60_000)
})

/** An Office file as Office 2007 locks it ("standard" encryption), which LibreOffice does not write. */
function lockedAs2007(content: Uint8Array, password: string): Uint8Array {
  const salt = randomBytes(16)
  const verifier = randomBytes(16)
  let hash = createHash('sha1').update(salt).update(password, 'utf16le').digest()
  const number = (value: number) => {
    const out = Buffer.alloc(4)
    out.writeUInt32LE(value)
    return out
  }
  for (let i = 0; i < 50_000; i++) hash = createHash('sha1').update(number(i)).update(hash).digest()
  const base = createHash('sha1').update(hash).update(number(0)).digest()
  const pad = Buffer.alloc(64, 0x36)
  base.forEach((byte, i) => (pad[i]! ^= byte))
  const key = createHash('sha1').update(pad).digest().subarray(0, 16)
  const encrypt = (data: Buffer) => {
    const cipher = createCipheriv('aes-128-ecb', key, null).setAutoPadding(false)
    return Buffer.concat([cipher.update(data), cipher.final()])
  }
  const filled = (data: Uint8Array) => Buffer.concat([data, Buffer.alloc((16 - (data.byteLength % 16)) % 16)])
  const provider = Buffer.from('Microsoft Enhanced RSA and AES Cryptographic Provider\0', 'utf16le')
  const header = Buffer.concat([...[0x24, 0, 0x660e, 0x8004, 128, 0x18, 0, 0].map(number), provider])
  const info = Buffer.concat([Buffer.from([4, 0, 2, 0]), number(0x24), number(header.byteLength), header, number(16), salt, encrypt(verifier), number(20), encrypt(filled(createHash('sha1').update(verifier).digest()))])
  return ole({ EncryptionInfo: info, EncryptedPackage: Buffer.concat([number(content.byteLength), number(0), encrypt(filled(content))]) })
}

/** An OLE file with these streams. */
function ole(streams: Record<string, Buffer>): Uint8Array {
  const file = CFB.utils.cfb_new()
  for (const [name, content] of Object.entries(streams)) CFB.utils.cfb_add(file, name, content)
  return new Uint8Array(CFB.write(file, { type: 'buffer' }) as Buffer)
}

describe('locks that other programs write', () => {
  test('a Word file locked by Office 2007', async () => {
    const open = bytesOf('letter.docx')
    const locked = lockedAs2007(open, 'Größe 7')
    expect([reasonOf(locked, null), reasonOf(locked, 'Grosse 7')]).toEqual(['needs_password', 'wrong_password'])
    expect(Buffer.from(openOffice(locked, 'Größe 7')).equals(Buffer.from(open))).toBe(true)
    expect(await readBytes(locked, 'letter.docx')).toBe('needs_password')
  }, 60_000)

  test('a file under rights management, which no password opens', async () => {
    const office = ole({ EncryptedPackage: Buffer.alloc(64), 'DataSpaces/TransformInfo/DRMEncryptedTransform/Primary': Buffer.alloc(16) })
    expect([reasonOf(office, null), reasonOf(office, PASSWORD), await readBytes(office, 'letter.docx')]).toEqual(['rights_protected', 'rights_protected', 'rights_protected'])
    expect(reasonOf(ole({ '\tDRMContent': Buffer.alloc(64) }), null)).toBe('rights_protected')
    expect([await read('rights.pdf'), await read('rights.pdf', PASSWORD)]).toEqual(['rights_protected', 'rights_protected'])
  }, 60_000)

  test('a damaged lock is a file that could not be read, and asks for nothing', async () => {
    const damaged = ole({ EncryptionInfo: Buffer.from([4, 0, 4, 0, 0x40, 0, 0, 0, ...Buffer.from('<encryption/>')]), EncryptedPackage: Buffer.alloc(64) })
    expect([await readBytes(damaged, 'letter.docx'), await readBytes(damaged, 'letter.docx', PASSWORD)]).toEqual(['convert_error', 'convert_error'])
  }, 60_000)
})

describe('how the password goes to the converter', () => {
  test('before the bytes of the file, and back out of them', () => {
    const bytes = new Uint8Array([1, 2, 3])
    for (const password of ['a', 'пароль-é-漢字-🔒', 'x'.repeat(255)]) expect(splitPassword(withPassword(password, bytes))).toEqual({ password, bytes })
    expect(splitPassword(withPassword('漢'.repeat(255), bytes))).toEqual({ password: '漢'.repeat(255), bytes })
    expect([splitPassword(new Uint8Array(3)), splitPassword(new Uint8Array([0, 0, 0, 9, 1])), splitPassword(new Uint8Array(PASSWORD_FRAME_BYTES * 2).fill(1))]).toEqual([null, null, null])
  })

  test('in no argument and no environment of the converter process', async () => {
    const spawn = spyOn(Bun, 'spawn')
    try {
      expect(await textOf(read('letter.docx', PASSWORD))).toContain('# Late deliveries')
      expect(spawn.mock.calls.length).toBeGreaterThan(0)
      const said = JSON.stringify(spawn.mock.calls, (_key, value: unknown) => (value instanceof Uint8Array ? 'bytes' : value))
      expect(said).toContain('ingest-worker')
      expect(said).not.toContain(PASSWORD)
    } finally {
      spawn.mockRestore()
    }
  }, 60_000)

  test('to the extract service in the body: the same answers as here', async () => {
    const token = 'k'.repeat(24) + 'ExtractToken42'
    const seen: string[] = []
    const service = createExtractService({ token, maxBytes: bytesOf('locked/letter.docx').byteLength, extractor })
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        seen.push(request.url, JSON.stringify([...request.headers]))
        return service(request)
      },
    })
    try {
      const url = `http://127.0.0.1:${server.port}`
      const remote = serviceExtractor({ url, token, timeoutMs: 60_000, maxChars: 2_000_000 })
      const type = knowledgeTypeOfName('letter.docx')!
      const ask = (password?: string) => remote.extract(bytesOf('locked/letter.docx'), type, password === undefined ? {} : { password }).then((r) => r.markdown, (e: unknown) => (e instanceof ExtractError ? e.reason : String(e)))
      expect([await ask(), await ask('maple-43')]).toEqual(['needs_password', 'wrong_password'])
      // the password comes on top of the most bytes a file may have
      expect(await ask(PASSWORD)).toBe(await textOf(read('letter.docx', PASSWORD)))
      expect(seen.join('\n')).not.toContain('maple')
      const post = (body: Uint8Array) => fetch(`${url}/v1/extract-locked`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body }).then((r) => r.status)
      expect([await post(new Uint8Array([0, 0, 0, 200, 1])), await post(new Uint8Array(200_000))]).toEqual([400, 413])
    } finally {
      await server.stop(true)
    }
  }, 60_000)
})
