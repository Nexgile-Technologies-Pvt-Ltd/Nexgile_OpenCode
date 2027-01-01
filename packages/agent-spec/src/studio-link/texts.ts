/**
 * A text that somebody tries with the content rules, on its way to a Runtime and back (SAF-2). The order is `text` in `index.ts`.
 *
 * Studio keeps no such text, and an order lies in Studio's database until a Runtime takes it. So the text is locked with a key that only the Runtime
 * has: Studio cannot open what it has stored there, and neither can whoever reads a copy of its database. The answer is locked for the one request
 * that waits for it: its key is made for this one text, stays in memory, and is gone afterwards.
 *
 * X25519 for the shared secret, HKDF-SHA-256 for a key of each direction, AES-256-GCM for the text. The id of the order is a part of the key, so
 * nobody can put one text in the place of another.
 */
import { z } from 'zod'
import { COMPARED_LANGUAGES } from '../content-rules/compared.ts'
import { RuleToMeasureSchema } from '../content-rules/judged/measured.ts'
import { TRIED_LIMITS, TriedBeforeSchema } from '../content-rules/tried.ts'
import { TRIED_SENTENCES_LIMITS } from '../content-rules/tried-sentences.ts'
import { CONTENT_PLACES } from '../content-rules/words.ts'

/** The 32 bytes of a public key in base64url. */
export const TextKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const Locked = z.string().min(1).regex(/^[A-Za-z0-9_-]+$/)
const MB = 1024 * 1024
/** On the way to the Runtime: with the rest of an order it stays below `orderBytes`. */
export const LockedText = Locked.max(7 * MB)
/** On the way back. */
export const LockedAnswer = Locked.max(15 * MB)

/** What is in the lock on the way to the Runtime. */
export const TextToTry = z.object({
  text: z.string().max(TRIED_LIMITS.chars),
  place: z.enum(CONTENT_PLACES),
  /** The version or the draft with which it is tried, beside those that hold in the area. The strictest counts. */
  organization: z.record(z.string(), z.unknown()).nullable(),
  /** `content_rules` of the package. */
  ofPackage: z.record(z.string(), z.unknown()).nullable(),
  /** What was said before the text, the oldest first (GRD-5). An older Runtime judges the text alone. */
  before: TriedBeforeSchema.optional(),
  /** What the agent has read: then each sentence of the text is held against it (`TriedText.sentences`). */
  read: z.string().max(TRIED_SENTENCES_LIMITS.readChars).optional(),
  /** No text is looked at: how often is the model of the area right about the rules in words (GRD-4)? An older Runtime looks at the text, which is empty then. */
  measure: RuleToMeasureSchema.optional(),
  /** No text of a person is looked at: what do the services of clouds that are set up there find beside our own check, in a made-up text of this language (GRD-7)? An older Runtime looks at the text, which is empty then. */
  compare: z.object({ language: z.enum(COMPARED_LANGUAGES) }).optional(),
})
export type TextToTry = z.infer<typeof TextToTry>

const encoder = new TextEncoder()
type Bytes = Uint8Array<ArrayBuffer>
const toWord = (bytes: Uint8Array): string => {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
const toBytes = (word: string): Bytes => {
  const binary = atob(word.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = new Uint8Array(binary.length)
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at)
  return bytes
}

/** Before the 32 bytes of a private key of X25519 in PKCS #8. */
const PRIVATE_START = toBytes('MC4CAQAwBQYDK2VuBCIEIA')
const X25519 = { name: 'X25519' } as const

export interface TextKeys {
  publicKey: string
  privateKey: CryptoKey
}

/** Keys for one text. */
export async function newTextKeys(): Promise<TextKeys> {
  const { publicKey, privateKey } = (await crypto.subtle.generateKey(X25519, false, ['deriveBits'])) as CryptoKeyPair
  return { publicKey: toWord(new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))), privateKey }
}

/** The keys of a Runtime for texts, made from the key with which it signs, so that every copy of the program has the same ones and none is stored. */
export async function textKeysOf(signingKey: string): Promise<TextKeys> {
  const secret = await crypto.subtle.importKey('raw', toBytes(signingKey), 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode('nexgile-studio-text-key-1') }, secret, 256)
  const file = new Uint8Array(PRIVATE_START.length + 32)
  file.set(PRIVATE_START)
  file.set(new Uint8Array(bits), PRIVATE_START.length)
  const { x } = await crypto.subtle.exportKey('jwk', await crypto.subtle.importKey('pkcs8', file, X25519, true, ['deriveBits']))
  return { publicKey: x!, privateKey: await crypto.subtle.importKey('pkcs8', file, X25519, false, ['deriveBits']) }
}

export type TextWay = 'to-runtime' | 'to-studio'

/** Both sides name both public keys in the same order. */
async function keyFor(mine: TextKeys, other: string, way: TextWay, order: string): Promise<CryptoKey> {
  const theirs = await crypto.subtle.importKey('raw', toBytes(other), X25519, false, [])
  const shared = await crypto.subtle.deriveBits({ ...X25519, public: theirs }, mine.privateKey, 256)
  const secret = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const info = encoder.encode(`nexgile-studio-text-1 ${way} ${order} ${[mine.publicKey, other].sort().join(' ')}`)
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info }, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export interface TextLock {
  mine: TextKeys
  /** The public key of the other side. */
  other: string
  way: TextWay
  /** The id of the order. */
  order: string
}

const NONCE = 12

export async function lockText({ mine, other, way, order }: TextLock, value: unknown): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE))
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, await keyFor(mine, other, way, order), encoder.encode(JSON.stringify(value))))
  const all = new Uint8Array(NONCE + locked.length)
  all.set(nonce)
  all.set(locked, NONCE)
  return toWord(all)
}

/** Null: it was not locked for this key and this order, or somebody has changed it. */
export async function openText({ mine, other, way, order }: TextLock, locked: string): Promise<unknown> {
  try {
    const all = toBytes(locked)
    const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, NONCE) }, await keyFor(mine, other, way, order), all.subarray(NONCE))
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(open)) as unknown
  } catch {
    return null
  }
}
