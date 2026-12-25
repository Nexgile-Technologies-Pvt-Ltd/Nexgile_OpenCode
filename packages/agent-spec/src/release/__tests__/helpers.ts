/** Packages that never change, so that their digests can be stored, and archives as a program that means harm would write them. */
import { gzipSync } from 'node:zlib'
import { bytesOf, join } from '../bytes.ts'

export const hex = async (bytes: Uint8Array) => Buffer.from(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))).toString('hex')

/** A valid package of three files. */
export const small = (): Map<string, Uint8Array> =>
  new Map([
    ['models.yaml', 'models:\n  main: {}\n'],
    ['agent-package.yaml', 'format: nexgile.agents/v1\nname: letter-reader\nversion: "1.2.0"\ntitle: Letter reader\ndescription: Reads a letter of a customer.\nowner: role:customer-service-lead\n'],
    ['agents/reader.yaml', 'id: reader\ntitle: Briefe lesen – für den Kundendienst ✉️\nrole: You work in the customer service of a shop.\ninstructions: Read the letter and say in one word what it is about.\nmodel: main\nmode: read\ntools: []\ninput:\n  type: object\n  properties:\n    letter: { type: string, maxLength: 20000 }\n  required: [letter]\noutput:\n  type: object\n  properties:\n    topic: { type: string, enum: [refund, other] }\n  required: [topic]\nlimits: { model_calls: 1, tool_calls: 0, tokens: 20000 }\n'],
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
export const rawArchive = (entries: RawEntry[], end?: Uint8Array) => new Uint8Array(gzipSync(rawTar(entries, end)))
