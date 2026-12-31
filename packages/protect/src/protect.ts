/**
 * Locks, opens, signs and checks a value or a file with keys of the area (STP-1). A key that was renewed goes on to open what it has locked: the text
 * says with which key that was. What cannot be opened gives nothing, never a part of it. docs/agents/protect.md is the page.
 */
import { constants, createHash, createHmac, createSign, createVerify, privateDecrypt, publicEncrypt, sign, timingSafeEqual, verify } from 'node:crypto'
import type { LockedPart, LockWay, SignatureForm, SignatureProblem, SignWay, TextForm } from '@nexgile/agent-spec/protect'
import { LOCKED_PARTS } from '@nexgile/agent-spec/protect'
import { type FileBytes, fromOrder, inOrder, lockAes, lockFileAes, NONCE_BYTES, openAes, openFileAes, TAG_BYTES } from './aes.ts'
import { asText, collected, fromText, joined, once, toText, utf8, viewOf } from './encode.ts'
import { FILE_HEAD_BYTES, fileHead, jwsHead, jwsInput, type JwsAlg, lockJwe, oaep, openJwe, readFileHead, readJwe, readJws, wayOfJwe } from './jose.ts'
import type { ProtectKey } from './keys.ts'
import { armored, signedLetter } from './openpgp/armor.ts'
import { type FoundSignature, lockMessage, nothingSaid, openMessage, readSigned, type Said, signaturesBeside, signBeside, signLetter } from './openpgp/messages.ts'
import type { PgpKey } from './openpgp/names.ts'
import { cannotOpen, ProtectProblem } from './problem.ts'

/** A named key of the area, with those that it had before. */
export interface KeyRing {
  name: string
  /** The one that holds is the first. The others only open and check. */
  keys: readonly ProtectKey[]
}
/** How a text says with which key it was locked: `north-pgp.5f0c93ab12de7781`. */
export const kidOf = ({ name }: Pick<KeyRing, 'name'>, { id }: Pick<ProtectKey, 'id'>): string => `${name}.${id}`

/** A layout of a partner: only the bytes, without a word about the key. */
export interface OwnLayout {
  as: TextForm
  order?: readonly LockedPart[] | undefined
}

export interface Locking {
  way: LockWay
  /** Of OpenPGP, each of several can open it. Else it is one. */
  rings: readonly KeyRing[]
  /** Null: the usual text of the way, which says its key. */
  layout: OwnLayout | null
  /** What the text belongs to, such as the number of a contract. It opens nowhere else. Null: anywhere. */
  boundTo: string | null
  /** Of OpenPGP: who signs it, and who has to have signed it. */
  signer: KeyRing | null
  now: Date
}

const wantedOf = (rings: readonly KeyRing[]): KeyRing => {
  const [ring] = rings
  if (!ring || ring.keys.length === 0) throw new Error('A step that protects something has no key.')
  return ring
}
const notRight = (message: string): ProtectProblem => new ProtectProblem('key_not_right', message)
const day = (date: Date): string => date.toISOString().slice(0, 10)

function aesKey(key: ProtectKey, name: string): Uint8Array {
  if (key.kind === 'secret' && key.bytes?.length === 32) return key.bytes
  const is = key.kind !== 'secret' ? 'a key of another kind' : key.bytes === null ? 'neither hex nor base64' : `${key.bytes.length} bytes long`
  throw notRight(`The key "${name}" is no key for AES-256: it is ${is}. It has to be 32 bytes, written as 64 letters of hex or as base64.`)
}
function rsaKey(key: ProtectKey, name: string): Extract<ProtectKey, { kind: 'rsa' | 'ed25519' }> {
  if (key.kind === 'rsa') return key
  throw notRight(`The key "${name}" is no RSA key.`)
}
function pgpKey(key: ProtectKey, name: string): PgpKey {
  if (key.kind === 'openpgp') return key.key
  throw notRight(`The key "${name}" is no key of OpenPGP.`)
}
/** Nobody locks for a certificate that has run out: its owner may have lost the key. */
function stillGood<Key extends ProtectKey>(key: Key, name: string, now: Date): Key {
  if ('until' in key && key.until !== null && key.until <= now) throw new ProtectProblem('key_ended', `The certificate of the key "${name}" has run out on ${day(key.until)}. Its owner has a new one.`)
  return key
}

const digestOf = (text: string): string => createHash('sha256').update(text).digest('base64url')
const besideOf = (boundTo: string | null): { beside?: Uint8Array } => (boundTo === null ? {} : { beside: utf8(boundTo) })

export async function lockValue(clear: Uint8Array, { way, rings, layout, boundTo, signer, now }: Locking): Promise<{ text: string; key: string }> {
  const ring = wantedOf(rings)
  const key = ring.keys[0]!
  const kid = kidOf(ring, key)
  if (way === 'openpgp') {
    const size = clear.length
    const bytes = await collected(lockMessage(once(clear), newest(rings), { name: '', size, now, by: signer ? newest([signer]) : [] }))
    return { text: armored(bytes!, 'MESSAGE'), key: kid }
  }
  if (way === 'aes-256-gcm') {
    const secret = aesKey(key, ring.name)
    if (layout === null) return { text: lockJwe(clear, kid, { alg: 'dir', key: secret }, boundTo === null ? null : digestOf(boundTo)), key: kid }
    return { text: toText(inOrder(lockAes(clear, { key: secret, ...besideOf(boundTo) }), layout.order ?? LOCKED_PARTS), layout.as), key: kid }
  }
  const { publicKey, bits } = stillGood(rsaKey(key, ring.name), ring.name, now)
  if (layout === null) return { text: lockJwe(clear, kid, { alg: 'RSA-OAEP-256', publicKey }, boundTo === null ? null : digestOf(boundTo)), key: kid }
  const most = Math.floor(bits / 8) - 66
  if (clear.length > most) throw new ProtectProblem('too_large', `One block of this RSA key holds ${most} bytes, and the text has ${clear.length}. Leave the layout out: then a text can be as long as you like.`)
  return { text: toText(publicEncrypt(oaep(publicKey), clear), layout.as), key: kid }
}

const newest = (rings: readonly KeyRing[]): PgpKey[] => rings.map((ring) => pgpKey(ring.keys[0]!, ring.name))
const allOf = (rings: readonly KeyRing[]): PgpKey[] => rings.flatMap(({ keys }) => keys.flatMap((key) => (key.kind === 'openpgp' ? [key.key] : [])))

export interface Opened {
  /** With which key it was locked. */
  key: string
  /** Of OpenPGP: who has signed it. */
  signatures: Signed[]
}

/** The keys that can have locked a text that names one, the newest first. A name that is none of ours says nothing. */
function namedKeys(ring: KeyRing, kid: string | undefined): readonly ProtectKey[] {
  if (typeof kid !== 'string') return ring.keys
  const named = ring.keys.filter((key) => kid.endsWith(`.${key.id}`))
  if (named.length > 0) return named
  if (/^[a-z0-9][a-z0-9-]{0,62}\.[0-9a-f]{16}$/.test(kid)) throw new ProtectProblem('other_key', `This text was locked with the key "${kid}", and the area has not that one under the name "${ring.name}".`)
  return ring.keys
}

export async function openValue(text: string, { way, rings, layout, boundTo, signer, now }: Locking): Promise<Opened & { clear: Uint8Array }> {
  const ring = wantedOf(rings)
  if (way === 'openpgp') {
    if (!text.includes('-----BEGIN PGP MESSAGE-----')) throw new ProtectProblem('not_locked', 'This is no message of OpenPGP. It begins with "-----BEGIN PGP MESSAGE-----".')
    const said = nothingSaid()
    const clear = await collected(openMessage(once(utf8(text)), allPgp(ring), signersOf(signer, now), said))
    return { clear: clear!, ...openedBy(ring, said, signer) }
  }
  const found = layout === null ? readJwe(text) : null
  const alg = way === 'aes-256-gcm' ? 'dir' : 'RSA-OAEP-256'
  let bytes: Uint8Array | null = null
  if (layout === null) {
    if (found === null) throw new ProtectProblem('not_locked', 'This text is not locked in the usual form (JWE). When its sender has a layout of their own, the step has to say it.')
    if (wayOfJwe(found.head) !== alg) throw new ProtectProblem('way_not_offered', `This text is locked with ${alg === 'dir' ? 'an RSA key' : 'a key for AES'}, and the step says something else.`)
    if (found.head.bound !== undefined && boundTo === null) throw new ProtectProblem('cannot_open', 'This text opens only together with what it belongs to, and the step does not say that.')
    if (boundTo !== null && found.head.bound !== digestOf(boundTo)) throw cannotOpen()
  } else {
    bytes = fromText(text, layout.as)
    if (bytes === null) throw new ProtectProblem('not_locked', `This text is not written in ${layout.as}, as the step says.`)
  }
  let hasOne = false
  for (const key of namedKeys(ring, found?.head.kid)) {
    let clear: Uint8Array | null
    if (way === 'aes-256-gcm') {
      // the one that holds has to be right. One of before that is not is only left out
      if (key !== ring.keys[0] && !(key.kind === 'secret' && key.bytes?.length === 32)) continue
      const secret = aesKey(key, ring.name)
      const parts = bytes && fromOrder(bytes, layout!.order ?? LOCKED_PARTS)
      clear = found ? openJwe(found, { alg: 'dir', key: secret }) : parts && openAes(parts, { key: secret, ...besideOf(boundTo) })
    } else {
      if (key !== ring.keys[0] && key.kind !== 'rsa') continue
      const { privateKey } = rsaKey(key, ring.name)
      if (privateKey === null) throw onlyPublic(ring.name)
      clear = found ? openJwe(found, { alg: 'RSA-OAEP-256', privateKey }) : blockOf(privateKey, bytes!)
    }
    hasOne = true
    if (clear) return { clear, key: kidOf(ring, key), signatures: [] }
  }
  throw hasOne ? cannotOpen() : notRight(`The key "${ring.name}" is none for this way.`)
}
const onlyPublic = (name: string): ProtectProblem => notRight(`The area has only the public half of the key "${name}", and with that nobody opens anything. Give it the private one.`)

function blockOf(key: Parameters<typeof oaep>[0], bytes: Uint8Array): Uint8Array | null {
  try {
    return new Uint8Array(privateDecrypt(oaep(key), bytes))
  } catch {
    return null
  }
}

function allPgp(ring: KeyRing): PgpKey[] {
  pgpKey(ring.keys[0]!, ring.name)
  return allOf([ring])
}
const signersOf = (signer: KeyRing | null, now: Date) => ({ keys: signer ? allPgp(signer) : [], now })

function openedBy(ring: KeyRing, { openedWith, signatures }: Said, signer: KeyRing | null): Opened {
  const key = ring.keys.find((one) => one.kind === 'openpgp' && one.key.parts.some(({ fingerprint }) => fingerprint === openedWith?.fingerprint)) ?? ring.keys[0]!
  const signed = signatures.map((one) => signedBy(one, signer ? [signer] : []))
  if (signer) {
    const by = checkedOf(signed, [signer])
    if (!by.valid) throw new ProtectProblem('signature_wrong', `${WHY_NOT[by.problem!]} The step wants a signature of "${signer.name}", so nothing of it is given out.`)
  }
  return { key: kidOf(ring, key), signatures: signed }
}

/** The key that a locked file names, without reading more of it than its beginning. Null: it names none. */
async function headOfFile(file: FileBytes): Promise<{ kid: string; size: number } | null> {
  const beginning: Uint8Array[] = []
  for await (const piece of file.read(0, Math.min(file.size, FILE_HEAD_BYTES))) beginning.push(piece)
  return readFileHead(joined(...beginning))
}

export interface FileToLock extends FileBytes {
  name: string
}
const all = (file: FileBytes): AsyncIterable<Uint8Array> => file.read(0, file.size)

/** The bytes of the locked file, one piece after the other. `size` is known for the ways that say it before. */
export function lockFile(file: FileToLock, { way, rings, layout, boundTo, signer, now }: Locking): { bytes: AsyncGenerator<Uint8Array>; key: string } {
  const ring = wantedOf(rings)
  const key = ring.keys[0]!
  const kid = kidOf(ring, key)
  if (way === 'openpgp') return { bytes: lockMessage(all(file), newest(rings), { name: file.name, size: file.size, now, by: signer ? newest([signer]) : [] }), key: kid }
  if (way !== 'aes-256-gcm') throw new ProtectProblem('way_not_offered', 'A file is locked with AES-256-GCM or with OpenPGP. RSA alone holds only a few letters.')
  const secret = aesKey(key, ring.name)
  if (layout !== null) return { bytes: lockFileAes(all(file), { key: secret, ...besideOf(boundTo) }, layout.order ?? LOCKED_PARTS), key: kid }
  const head = fileHead(kid)
  const locked = lockFileAes(all(file), { key: secret, beside: joined(head, utf8(boundTo ?? '')) }, LOCKED_PARTS)
  return { bytes: (async function* () { yield head; yield* locked })(), key: kid }
}

/** What is known of a file when its last byte has come. */
export interface OpenedFile extends Opened {
  /** How it is called inside of the message. Whoever sent it wrote that. Null: it does not say. */
  name: string | null
}

/** The bytes of the opened file. They are only right when they come to their end without an error: until then nobody may use them. `done` is called at the end. */
export async function* openFile(file: FileBytes, { way, rings, layout, boundTo, signer, now }: Locking, done: (opened: OpenedFile) => void): AsyncGenerator<Uint8Array> {
  const ring = wantedOf(rings)
  if (way === 'openpgp') {
    const said = nothingSaid()
    yield* openMessage(all(file), allPgp(ring), signersOf(signer, now), said)
    return done({ ...openedBy(ring, said, signer), name: said.name })
  }
  if (way !== 'aes-256-gcm') throw new ProtectProblem('way_not_offered', 'A file is opened with AES-256-GCM or with OpenPGP.')
  aesKey(ring.keys[0]!, ring.name)
  const head = layout === null ? await headOfFile(file) : null
  if (layout === null && head === null) throw new ProtectProblem('not_locked', 'This file is not locked in our form. When its sender has a layout of their own, the step has to say it.')
  const keys = namedKeys(ring, head?.kid).filter((key) => key.kind === 'secret' && key.bytes?.length === 32)
  const from = head?.size ?? 0
  const rest: FileBytes = { size: file.size - from, read: (at, to) => file.read(from + at, from + to) }
  const order = layout?.order ?? LOCKED_PARTS
  const beside = head ? { beside: joined(fileHead(head.kid), utf8(boundTo ?? '')) } : besideOf(boundTo)
  // a file that names no key is read once for each: only its end says which one is right
  let right = keys[0]!
  if (keys.length > 1) {
    const found: ProtectKey[] = []
    for (const key of keys) if (await opens(rest, key, beside, order)) found.push(key)
    if (found.length === 0) throw cannotOpen('file')
    right = found[0]!
  }
  yield* openFileAes(rest, { key: aesKey(right, ring.name), ...beside }, order)
  done({ key: kidOf(ring, right), signatures: [], name: null })
}
async function opens(file: FileBytes, key: ProtectKey, beside: { beside?: Uint8Array }, order: readonly LockedPart[]): Promise<boolean> {
  try {
    for await (const _piece of openFileAes(file, { key: aesKey(key, ''), ...beside }, order)) void _piece
    return true
  } catch (error) {
    if (error instanceof ProtectProblem && error.code === 'cannot_open') return false
    throw error
  }
}

/** How large the locked file is at the most, before anybody locks it. */
export const lockedSize = (size: number): number => size + NONCE_BYTES + TAG_BYTES + FILE_HEAD_BYTES

export interface Signing {
  way: SignWay
  /** Of OpenPGP, each of several signs, and each of them has to have signed. Else it is one. */
  rings: readonly KeyRing[]
  as: SignatureForm
  now: Date
}
export interface Signed {
  /** The key of the area. Null: nobody knows who that is. */
  key: string | null
  /** The number of the key, as the signature says it. */
  number: string | null
  at: Date | null
  problem: SignatureProblem | null
}
export interface Checked {
  /** Every key that is wanted has signed exactly this. */
  valid: boolean
  /** Null: nothing is wrong. */
  problem: SignatureProblem | null
  signatures: Signed[]
}

/** Why a signature does not count, for people. */
export const WHY_NOT: Readonly<Record<SignatureProblem, string>> = {
  no_signature: 'There is no signature.',
  unknown_key: 'The signature is by a key that is not the one of the area.',
  changed: 'The signature does not fit: something was changed after it was signed.',
  key_ended: 'The signature is right, and the key or the certificate that made it has run out.',
  key_taken_back: 'The signature is right, and its owner has taken the key back.',
  ended: 'The signature was only right until a day that is over.',
  weak: 'The signature uses an old digest, with which somebody can make another text that fits.',
}

const ALGS: Readonly<Record<Exclude<SignWay, 'openpgp'>, JwsAlg>> = { 'hmac-sha256': 'HS256', 'rsa-sha256': 'RS256', 'rsa-pss-sha256': 'PS256', ed25519: 'EdDSA' }
const LEAST_HMAC_BYTES = 24
function hmacKey(key: ProtectKey, name: string): Uint8Array {
  if (key.kind !== 'secret') throw notRight(`The key "${name}" is no secret for HMAC.`)
  if (key.text.length < LEAST_HMAC_BYTES) throw notRight(`The key "${name}" has ${key.text.length} letters, and somebody could find it out by trying. A secret for HMAC needs ${LEAST_HMAC_BYTES} or more.`)
  return key.text
}
const pss = { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }
type PairKey = Extract<ProtectKey, { kind: 'rsa' | 'ed25519' }>
function pairKey(key: ProtectKey, name: string, way: SignWay): PairKey {
  const kind = way === 'ed25519' ? 'ed25519' : 'rsa'
  if (key.kind === kind) return key as PairKey
  throw notRight(`The key "${name}" is no key for ${kind === 'rsa' ? 'RSA' : 'Ed25519'}.`)
}

/** `whole`: Ed25519 reads its text twice, so it is the one way that needs all of it at once. */
async function signed(text: AsyncIterable<Uint8Array>, way: Exclude<SignWay, 'openpgp'>, key: ProtectKey, name: string, now: Date): Promise<Uint8Array> {
  if (way === 'hmac-sha256') {
    const hmac = createHmac('sha256', hmacKey(key, name))
    for await (const piece of text) hmac.update(piece)
    return hmac.digest()
  }
  const { privateKey } = stillGood(pairKey(key, name, way), name, now)
  if (privateKey === null) throw notRight(`The area has only the public half of the key "${name}", and with that nobody signs. Give it the private one.`)
  if (way === 'ed25519') return sign(null, (await collected(text))!, privateKey)
  const signer = createSign('sha256')
  for await (const piece of text) signer.update(piece)
  return signer.sign(way === 'rsa-sha256' ? privateKey : { key: privateKey, ...pss })
}

/** Which of the keys have signed this text. It is read once for all of them. */
async function signersIn(text: AsyncIterable<Uint8Array>, way: Exclude<SignWay, 'openpgp'>, keys: readonly ProtectKey[], name: string, signature: Uint8Array): Promise<ProtectKey[]> {
  if (way === 'hmac-sha256') {
    const all = keys.map((key) => ({ key, hmac: createHmac('sha256', hmacKey(key, name)) }))
    for await (const piece of text) for (const { hmac } of all) hmac.update(piece)
    return all.filter(({ hmac }) => {
      const right = hmac.digest()
      return right.length === signature.length && timingSafeEqual(right, signature)
    }).map(({ key }) => key)
  }
  const pairs = keys.map((key) => pairKey(key, name, way))
  if (way === 'ed25519') {
    const whole = (await collected(text))!
    return pairs.filter(({ publicKey }) => signature.length === 64 && verify(null, whole, publicKey, signature))
  }
  const all = pairs.map((key) => ({ key, look: createVerify('sha256') }))
  for await (const piece of text) for (const { look } of all) look.update(piece)
  return all.filter(({ key: { publicKey }, look }) => look.verify(way === 'rsa-sha256' ? publicKey : { key: publicKey, ...pss }, signature)).map(({ key }) => key)
}

/** The signature of a text, which stands beside it. */
export async function signText(text: AsyncIterable<Uint8Array>, { way, rings, as, now }: Signing): Promise<{ signature: string; key: string }> {
  const ring = wantedOf(rings)
  const key = ring.keys[0]!
  const kid = kidOf(ring, key)
  if (way === 'openpgp') return { signature: armored(await signBeside(text, newest(rings), now), 'SIGNATURE'), key: kid }
  if (as !== 'jws') return { signature: toText(await signed(text, way, key, ring.name, now), as), key: kid }
  const head = jwsHead(ALGS[way], kid)
  const signature = await signed(once(jwsInput(head, (await collected(text))!)), way, key, ring.name, now)
  return { signature: `${head}..${toText(signature, 'base64url')}`, key: kid }
}

/** Whether a signature that stands beside a text is right. A text of a kind that no signature can have is one that is not right, and no mistake of the step. */
export async function checkText(text: AsyncIterable<Uint8Array>, signature: string | Uint8Array, { way, rings, as, now }: Signing): Promise<Checked> {
  if (way === 'openpgp') {
    for (const ring of rings) pgpKey(ring.keys[0]!, ring.name)
    const found = await signaturesBeside(typeof signature === 'string' ? utf8(signature) : signature, text, { keys: allOf(rings), now }).catch(notReadable)
    return checkedOf(found.map((one) => signedBy(one, rings)), rings)
  }
  const ring = wantedOf(rings)
  const bytes = typeof signature === 'string' ? null : signature
  const jws = as === 'jws' && typeof signature === 'string' ? readJws(signature) : null
  const given = as === 'jws' ? jws?.signature : (bytes ?? fromText(signature as string, as))
  if (!given || given.length === 0) return checkedOf([], [ring])
  if (jws && jws.head.alg !== ALGS[way]) return checkedOf([{ key: null, number: null, at: null, problem: 'unknown_key' }], [ring])
  let over = text
  if (as === 'jws') {
    const whole = (await collected(text))!
    if (jws!.text !== null && !Buffer.from(jws!.text).equals(whole)) return checkedOf([{ key: null, number: null, at: null, problem: 'changed' }], [ring])
    over = once(jwsInput(jws!.part, whole))
  }
  const [right] = await signersIn(over, way, ring.keys, ring.name, given)
  if (!right) return checkedOf([{ key: null, number: null, at: null, problem: 'changed' }], [ring])
  const hasEnded = 'until' in right && right.until !== null && right.until <= now
  return checkedOf([{ key: kidOf(ring, right), number: right.id, at: null, problem: hasEnded ? 'key_ended' : null }], [ring])
}
/** A text with its signature below it, which people can read as it is. Its lines end as they do in the internet's mail, and blanks at their ends are gone. */
export async function signInside(text: Uint8Array, { rings, now }: Pick<Signing, 'rings' | 'now'>): Promise<Uint8Array> {
  const words = asText(text)
  if (words === null) throw new ProtectProblem('not_locked', 'Only a text can stand in a signed letter.')
  return utf8(await signLetter(words, newest(rings), now))
}
const notReadable = (error: unknown): FoundSignature[] => {
  if (error instanceof ProtectProblem && (error.code === 'not_locked' || error.code === 'cannot_open')) return []
  throw error
}

/** A text of OpenPGP that has its signatures in it, as a letter that people can read or as a message. What it says is given only when they are right. */
export async function* readSignedText(file: AsyncIterable<Uint8Array>, { rings, now }: Pick<Signing, 'rings' | 'now'>, done: (checked: Checked, name: string | null) => void): AsyncGenerator<Uint8Array> {
  for (const ring of rings) pgpKey(ring.keys[0]!, ring.name)
  const [isLetter, whole] = await startsWith(file, LETTER)
  if (isLetter) {
    const bytes = await collected(whole, MOST_LETTER)
    if (bytes === null) throw new ProtectProblem('too_large', `This is a letter with its signature below, and one of more than ${MOST_LETTER / 1024 / 1024} MB is not read here. Ask its sender to sign the file as a message, or beside it.`)
    const text = asText(bytes)
    const letter = text === null ? null : await readSignedLetter(text, { rings, now })
    if (letter === null) throw new ProtectProblem('not_locked', 'This is no signed letter that can be read: its text is not in UTF-8.')
    yield* once(utf8(letter.text))
    return done(letter.checked, null)
  }
  const said = nothingSaid()
  yield* readSigned(whole, { keys: allOf(rings), now }, said)
  done(checkedOf(said.signatures.map((one) => signedBy(one, rings)), rings), said.name)
}
const LETTER = '-----BEGIN PGP SIGNED MESSAGE-----'
/** The signature stands below the text, so all of it has to be there before a word of it can be given. */
const MOST_LETTER = 16 * 1024 * 1024
/** Whether the bytes begin with these letters, and all of the bytes. */
async function startsWith(source: AsyncIterable<Uint8Array>, letters: string): Promise<[boolean, AsyncGenerator<Uint8Array>]> {
  const from = source[Symbol.asyncIterator]()
  let head: Uint8Array = new Uint8Array()
  while (head.length < letters.length) {
    const { done, value } = await from.next()
    if (done) break
    head = head.length === 0 ? value : joined(head, value)
  }
  const whole = (async function* () {
    if (head.length > 0) yield head
    yield* { [Symbol.asyncIterator]: () => from }
  })()
  return [viewOf(head).toString('latin1', 0, letters.length) === letters, whole]
}
/** The same for a letter with its signature below. Null: it is none. */
export async function readSignedLetter(text: string, { rings, now }: Pick<Signing, 'rings' | 'now'>): Promise<{ text: string; checked: Checked } | null> {
  const letter = signedLetter(text)
  if (!letter) return null
  for (const ring of rings) pgpKey(ring.keys[0]!, ring.name)
  const found = await signaturesBeside(letter.signature, once(utf8(letter.text)), { keys: allOf(rings), now }).catch(notReadable)
  return { text: letter.text, checked: checkedOf(found.map((one) => signedBy(one, rings)), rings) }
}

function signedBy({ key, number, at, problem }: FoundSignature, rings: readonly KeyRing[]): Signed {
  const named = rings.flatMap((ring) => ring.keys.map((one) => ({ ring, one }))).find(({ one }) => one.kind === 'openpgp' && one.key.fingerprint === key?.fingerprint)
  return { key: named ? kidOf(named.ring, named.one) : null, number, at, problem }
}

/** Each key that is wanted has to have signed, and none of theirs may be wrong. A signature of somebody else beside them says nothing. */
function checkedOf(signatures: Signed[], rings: readonly KeyRing[]): Checked {
  const problems = rings.flatMap((ring): SignatureProblem[] => {
    const theirs = signatures.filter(({ key }) => key?.startsWith(`${ring.name}.`))
    const wrong = theirs.find(({ problem }) => problem !== null)
    if (wrong) return [wrong.problem!]
    return theirs.length > 0 ? [] : [signatures.find(({ key, problem }) => key === null && problem !== null)?.problem ?? (signatures.length === 0 ? 'no_signature' : 'unknown_key')]
  })
  return { valid: problems.length === 0, problem: problems[0] ?? null, signatures }
}
