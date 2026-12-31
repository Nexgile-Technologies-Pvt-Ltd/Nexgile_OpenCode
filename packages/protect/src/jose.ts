/**
 * How a locked value stands as text when nobody asks for something else: JWE in its short form (RFC 7516), and a signature as JWS (RFC 7515). Libraries for
 * them exist in every language, and the text says itself how it was locked and with which key.
 */
import { constants, privateDecrypt, publicEncrypt, randomBytes } from 'node:crypto'
import { type Aes, lockAes, openAes } from './aes.ts'
import { asText, fromText, toText, utf8 } from './encode.ts'
import { ProtectProblem } from './problem.ts'

const b64 = (bytes: Uint8Array): string => toText(bytes, 'base64url')
export type JweWay = 'dir' | 'RSA-OAEP-256'

export interface JweHead {
  alg: string
  enc?: string
  kid?: string
  /** A digest of what the text belongs to: it opens nowhere else. */
  bound?: string
  [more: string]: unknown
}

const headOf = (part: string): JweHead | null => {
  try {
    const bytes = fromText(part, 'base64url')
    const head: unknown = bytes && JSON.parse(asText(bytes) ?? '')
    return typeof head === 'object' && head !== null && !Array.isArray(head) && typeof (head as JweHead).alg === 'string' ? (head as JweHead) : null
  } catch {
    return null
  }
}

/** A text that looks like JWE, with what it says about itself. Null: it is none. */
export function readJwe(text: string): { head: JweHead; parts: string[] } | null {
  const parts = text.replace(/\s+/g, '').split('.')
  const head = parts.length === 5 ? headOf(parts[0]!) : null
  return head && { head, parts }
}

export const oaep = (key: Parameters<typeof publicEncrypt>[0] & object) => ({ key: key as never, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' })

export type JweKey = { alg: 'dir'; key: Uint8Array } | { alg: 'RSA-OAEP-256'; publicKey: Parameters<typeof publicEncrypt>[0] & object }

export function lockJwe(clear: Uint8Array, kid: string, by: JweKey, bound: string | null): string {
  const head = b64(utf8(JSON.stringify({ alg: by.alg, enc: 'A256GCM', kid, ...(bound !== null && { bound }) })))
  const key = by.alg === 'dir' ? by.key : new Uint8Array(randomBytes(32))
  const wrapped = by.alg === 'dir' ? '' : b64(publicEncrypt(oaep(by.publicKey), key))
  const { nonce, text, tag } = lockAes(clear, { key, beside: utf8(head) })
  return [head, wrapped, b64(nonce), b64(text), b64(tag)].join('.')
}

/** Null: this key does not open it. */
export function openJwe({ parts }: { parts: readonly string[] }, by: { alg: 'dir'; key: Uint8Array } | { alg: 'RSA-OAEP-256'; privateKey: Parameters<typeof privateDecrypt>[0] & object }): Uint8Array | null {
  const [wrapped, nonce, text, tag] = parts.slice(1).map((part) => fromText(part, 'base64url'))
  if (!wrapped || !nonce || !text || !tag) return null
  const beside: Aes['beside'] = utf8(parts[0]!)
  if (by.alg === 'dir') return wrapped.length === 0 ? openAes({ nonce, text, tag }, { key: by.key, beside }) : null
  let key: Uint8Array
  try {
    key = privateDecrypt(oaep(by.privateKey), wrapped)
  } catch {
    // goes on with another key, so that its time does not say which of the two was wrong
    key = randomBytes(32)
  }
  return key.length === 32 ? openAes({ nonce, text, tag }, { key, beside }) : null
}

/** Whether it is locked in a way that is offered. Throws `way_not_offered`. */
export function wayOfJwe({ alg, enc, zip, crit }: JweHead): JweWay {
  if ((alg !== 'dir' && alg !== 'RSA-OAEP-256') || enc !== 'A256GCM' || zip !== undefined || crit !== undefined) {
    const says = [alg, enc, zip].filter((one) => typeof one === 'string' && /^[\w.+-]{1,30}$/.test(one)).join(', ')
    throw new ProtectProblem('way_not_offered', `This text is locked in a way that is not offered here (${says}). AES-256-GCM with a key that both sides have, and RSA-OAEP with SHA-256, are.`)
  }
  return alg
}

export type JwsAlg = 'HS256' | 'RS256' | 'PS256' | 'EdDSA'
export const jwsHead = (alg: JwsAlg, kid: string): string => b64(utf8(JSON.stringify({ alg, kid })))
/** What is signed: the head and the text, both as base64. */
export const jwsInput = (head: string, clear: Uint8Array): Uint8Array => utf8(`${head}.${b64(clear)}`)

/** `text`: null when the text is not in it, and is only signed. Null in all: it is no JWS. */
export function readJws(text: string): { head: JweHead; part: string; text: Uint8Array | null; signature: Uint8Array } | null {
  const parts = text.replace(/\s+/g, '').split('.')
  if (parts.length !== 3) return null
  const [head, clear, signature] = [headOf(parts[0]!), fromText(parts[1]!, 'base64url'), fromText(parts[2]!, 'base64url')]
  if (!head || !clear || !signature) return null
  return { head, part: parts[0]!, text: parts[1] === '' ? null : clear, signature }
}

/** The first line of a locked file, which says with which key it was locked. It is not secret, and nobody can change it. */
const FILE_HEAD = 'nexgile-locked 1 '
const MOST_HEAD = 200
export const fileHead = (kid: string): Uint8Array => utf8(`${FILE_HEAD}${kid}\n`)
/** Null: the file does not begin with such a line. */
export function readFileHead(beginning: Uint8Array): { kid: string; size: number } | null {
  const end = beginning.subarray(0, MOST_HEAD).indexOf(10)
  const line = end < 0 ? null : asText(beginning.subarray(0, end))
  return line?.startsWith(FILE_HEAD) && /^[a-z0-9][a-z0-9.-]{0,120}$/.test(line.slice(FILE_HEAD.length)) ? { kid: line.slice(FILE_HEAD.length), size: end + 1 } : null
}
export const FILE_HEAD_BYTES = MOST_HEAD
