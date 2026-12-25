/** Packages and keys that never change, so that what comes out can be stored, and archives as a program that means harm would write them. */
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { gzipSync, type ZlibOptions } from 'node:zlib'
import { bytesOf, join } from '../bytes.ts'
import { keySigner, REPORT_PATH, signRelease, STATEMENT_PATH, unpackPackage, type ReleaseInput, type Signer, type TrustedKey } from '../index.ts'
import { gzip, tarOf } from '../tar.ts'

export const hex = async (bytes: Uint8Array) => Buffer.from(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))).toString('hex')

/** A valid package of three files. */
export const small = (): Map<string, Uint8Array> =>
  new Map([
    ['models.yaml', 'models:\n  main: {}\n'],
    ['agent-package.yaml', 'format: nexgile.agents/v1\nname: letter-reader\nversion: "1.2.0"\ntitle: Letter reader\ndescription: Reads a letter of a customer.\nowner: role:customer-service-lead\n'],
    ['agents/reader.yaml', 'id: reader\ntitle: Briefe lesen – für den Kundendienst ✉️\nrole: You work in the customer service of a shop.\ninstructions: Read the letter and say in one word what it is about.\nmodel: main\nmode: read\ntools: []\ninput:\n  type: object\n  properties:\n    letter: { type: string, maxLength: 20000 }\n  required: [letter]\noutput:\n  type: object\n  properties:\n    topic: { type: string, enum: [refund, other] }\n  required: [topic]\nbudget: { tokens: 20000, money: { amount: "0.10", currency: EUR } }\nmax_model_calls: 1\n'],
  ].map(([path, text]) => [path!, bytesOf(text!)]))

/** 300 files of different lengths with words that repeat, so that every part of the compression is used. */
export function large(): Map<string, Uint8Array> {
  let state = 24
  const next = (below: number) => (state = (state * 48_271) % 2_147_483_647) % below
  const words = ['refund', 'invoice', 'the', 'amount', 'über', '\n', 'approval', '  ', 'case', '€', 'a', 'policy']
  const files = small()
  for (let at = 0; at < 300; at++) files.set(`policies/p-${at}.cedar`, bytesOf(Array.from({ length: next(900) }, () => (next(4) === 0 ? String(next(100_000)) : words[next(words.length)]!)).join(' ')))
  return files
}

export interface RawEntry {
  path: string
  content?: Uint8Array | string
  /** The size that the header claims. */
  size?: number
  kind?: string
  link?: string
  /** Bytes of the header, from a place on. They are put in before the sum is made. */
  put?: Record<number, string>
  /** The sum that the header claims. */
  sum?: number
}

/**
 * gzip of another program. Its head is that of `packPackage`: the library writes the system into the tenth byte, and the level into the ninth.
 */
export function zipped(bytes: Uint8Array, options: ZlibOptions = {}): Uint8Array {
  const archive = new Uint8Array(gzipSync(bytes, options))
  archive.set([0, 3], 8)
  return archive
}

/** A `tar` file, written without the code under test. */
export function rawTar(entries: RawEntry[], end: Uint8Array = new Uint8Array(1_024)): Uint8Array {
  const parts: Uint8Array[] = []
  for (const { path, content = 'x', kind = '0', link = '', put = {}, sum, size } of entries) {
    const bytes = typeof content === 'string' ? bytesOf(content) : content
    const header = Buffer.alloc(512)
    header.write(path, 0, 100)
    header.write('0000644\0' + '0000000\0' + '0000000\0', 100)
    header.write(`${(size ?? bytes.length).toString(8).padStart(11, '0')}\0${'0'.repeat(11)}\0`, 124)
    header.write(kind, 156)
    header.write(link, 157)
    header.write('ustar\u000000', 257)
    for (const [at, text] of Object.entries(put)) header.write(text, Number(at), 'latin1')
    header.write('        ', 148)
    header.write(`${(sum ?? header.reduce((total, byte) => total + byte, 0)).toString(8).padStart(6, '0')}\0 `, 148)
    parts.push(header, bytes, new Uint8Array((512 - (bytes.length % 512)) % 512))
  }
  return join([...parts, end])
}
export const rawArchive = (entries: RawEntry[], end?: Uint8Array) => zipped(rawTar(entries, end))

/**
 * A key pair that is always the same: the third test of RFC 8032, which everybody knows. Never trust it anywhere else. `number` makes others.
 */
export function testKey(number = 0): { private_key: string; public_key: string } {
  const seed = number === 0 ? Buffer.from('c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7', 'hex') : createHash('sha256').update(`test key ${number}`).digest()
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' })
  return { private_key: key.export({ format: 'pem', type: 'pkcs8' }) as string, public_key: createPublicKey(key).export({ format: 'pem', type: 'spki' }) as string }
}
export async function signerOf(number = 0): Promise<Signer> {
  const key = await keySigner(testKey(number).private_key)
  if (!key.ok) throw new Error(key.message)
  return key.signer
}
export const trusted = (number = 0, more: Partial<TrustedKey> = {}): TrustedKey => ({ name: `Key ${number}`, public_key: testKey(number).public_key, state: 'active', ...more })

export const REPORT = bytesOf('{"cases":12,"passed":12}\n')
export const TIME = new Date('2026-12-25T10:00:00Z')

/** A release of the small package with a report, signed with the first key. */
export async function release(input: Partial<ReleaseInput> & { signers?: Signer[] } = {}): Promise<Uint8Array> {
  const signed = await signRelease({ files: small(), report: REPORT, released_by: 'person:mia@acme.test', time: TIME, signers: [await signerOf()], ...input })
  if (!signed.ok) throw new Error(JSON.stringify(signed.problems))
  return signed.archive
}

/** Everything that is in an archive, in its order. */
export async function entriesIn(archive: Uint8Array): Promise<Map<string, Uint8Array>> {
  const unpacked = unpackPackage(archive)
  if (!unpacked.ok) throw new Error(JSON.stringify(unpacked.problems))
  const { statement, report } = unpacked.release ?? {}
  return new Map([...(statement ? [[STATEMENT_PATH, statement] as const] : []), ...(report ? [[REPORT_PATH, report] as const] : []), ...unpacked.files])
}

/** The archive with a change. The code under test packs it again, so nothing but the change is wrong. */
export async function changed(archive: Uint8Array, change: (entries: Map<string, Uint8Array>) => void): Promise<Uint8Array> {
  const entries = await entriesIn(archive)
  change(entries)
  return gzip(tarOf([...entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, bytes]) => ({ path, bytes }))))
}
