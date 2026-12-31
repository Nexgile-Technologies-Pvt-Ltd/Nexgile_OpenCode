/** Messages of OpenPGP: locked for one or several keys, signed by one or several, or both. They go through here in pieces, and are never whole in the memory. */
import { constants, createHash, diffieHellman, generateKeyPairSync, hkdfSync, privateDecrypt, publicEncrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { pipeline, Readable } from 'node:stream'
import { createInflate, createInflateRaw } from 'node:zlib'
import type { SignatureProblem } from '@nexgile/agent-spec/protect'
import { asText, joined, number, once, utf8 } from '../encode.ts'
import { cannotOpen, ProtectProblem } from '../problem.ts'
import { armored, withoutArmor } from './armor.ts'
import { broken, ByteReader, Fields } from './bytes.ts'
import { AES_256, keySize, lockCfb, openCfb, openPieces, unwrapped, wrapped } from './ciphers.ts'
import { keyOfPoint, pointOfKey } from './keys.ts'
import { ALGO, CURVES, numberOf, type PgpKey, type PgpPart } from './names.ts'
import { mpi, nextPacket, type Packet, packet, packetHead, packetInPieces, sized, skipped, smallBody, TAG } from './packets.ts'
import { HASHES, Over, readSignature, type Signature, TYPE } from './signatures.ts'

export interface FoundSignature {
  /** The key that has signed, of those that were given. */
  key: PgpKey | null
  /** Its number, as the signature says it. Null: it does not say. */
  number: string | null
  at: Date | null
  /** Null: it is right. */
  problem: SignatureProblem | null
}

/** What a message says about itself. It is known when the text is over. */
export interface Said {
  /** The name of the file in it. Null: it has none. */
  name: string | null
  signatures: FoundSignature[]
  /** The part of the key that has opened it. */
  openedWith: PgpPart | null
}
export const nothingSaid = (): Said => ({ name: null, signatures: [], openedWith: null })

/** Who has signed: the keys that count, and the time at which they have to be good. */
export interface Signers {
  keys: readonly PgpKey[]
  now: Date
}

const NOBODY = '0000000000000000'
interface SessionKeyFor {
  to: string
  algo: number
  fields: Fields
}
interface SessionKey {
  cipher: number
  key: Uint8Array
  with: PgpPart
}

/** Opens a message. The text that comes out is only right when it comes to its end without an error: until then nobody may use it. */
export async function* openMessage(source: AsyncIterable<Uint8Array>, keys: readonly PgpKey[], signers: Signers, said: Said): AsyncGenerator<Uint8Array> {
  const reader = new ByteReader(withoutArmor(source))
  const locked: SessionKeyFor[] = []
  let hasPassword = false
  for (let found = await nextPacket(reader); found; found = await nextPacket(reader)) {
    const { tag } = found
    if (tag === TAG.marker || tag === TAG.padding) await skipped(found)
    else if (tag === TAG.sessionKey) {
      const fields = new Fields(await smallBody(found))
      if (fields.number(1) === 3) locked.push({ to: Buffer.from(fields.take(8)).toString('hex'), algo: fields.number(1), fields })
    } else if (tag === TAG.passwordKey) {
      hasPassword = true
      await skipped(found)
    } else if (tag === TAG.protected || tag === TAG.gnupg) {
      if (locked.length === 0 && hasPassword) throw new ProtectProblem('way_not_offered', 'This message is locked with a password and not with a key. Give its sender the public key of the area.')
      const session = sessionKeyOf(locked, keys)
      said.openedWith = session.with
      const inside = new ByteReader(await decrypted(tag, new ByteReader(found.body), session))
      yield* textIn(inside, signers, said)
      // the proof that nothing was changed stands at the end
      if (!(await inside.atEnd()) || (await nextPacket(reader)) !== null) throw broken()
      return
    } else if (tag === TAG.unprotected) {
      throw new ProtectProblem('way_not_offered', 'This message is locked in an old form in which nobody sees that something was changed. Ask its sender for a program of this century: every one since 2001 protects its messages.')
    } else if (tag === TAG.literal || tag === TAG.onePass || tag === TAG.compressed || tag === TAG.signature) throw new ProtectProblem('not_locked', 'This message is not locked. Everybody can read it.')
    else throw broken()
  }
  throw locked.length === 0 ? broken() : cannotOpen('message')
}

async function decrypted(tag: number, body: ByteReader, { key, cipher }: SessionKey): Promise<AsyncGenerator<Uint8Array>> {
  const version = await body.byte()
  if (version !== 1) throw new ProtectProblem('way_not_offered', 'This message is locked in a form of OpenPGP that the key of the area does not ask for. Ask its sender to lock it for a key of version 4.')
  if (tag === TAG.protected) return openCfb(key, body.all())
  const named = await body.byte()
  if (named !== cipher) throw cannotOpen('message')
  return openPieces(key, cipher, body)
}

/** A signed message that is not locked. */
export async function* readSigned(source: AsyncIterable<Uint8Array>, signers: Signers, said: Said): AsyncGenerator<Uint8Array> {
  const reader = new ByteReader(withoutArmor(source))
  yield* textIn(reader, signers, said)
  if (!(await reader.atEnd())) throw broken()
}

/** A compressed text in a compressed text is somebody who wants to fill the memory. */
const MOST_LEVELS = 3

async function* textIn(reader: ByteReader, signers: Signers, said: Said, level = 0): AsyncGenerator<Uint8Array> {
  /** Announced before the text, and signed behind it, in the other order. */
  const announced: Array<{ over: Announced }> = []
  /** An old way: the whole signature stands before the text. */
  const before: Array<{ signature: Signature; over: Announced }> = []
  let isRead = false
  for (let found = await nextPacket(reader); found; found = await nextPacket(reader)) {
    const { tag } = found
    if (tag === TAG.marker || tag === TAG.padding) await skipped(found)
    else if (tag === TAG.compressed && !isRead && announced.length === 0 && level < MOST_LEVELS) {
      const inside = new ByteReader(await unpacked(found))
      yield* textIn(inside, signers, said, level + 1)
      if (!(await inside.atEnd())) throw broken()
      isRead = true
    } else if (tag === TAG.onePass && !isRead) {
      const fields = new Fields(await smallBody(found))
      if (fields.number(1) !== 3) continue
      const [type, hash] = [fields.number(1), fields.number(1)]
      fields.take(1)
      announced.push({ over: overBy(signers, Buffer.from(fields.take(8)).toString('hex'), hash, type) })
    } else if (tag === TAG.signature) {
      const signature = readSignature(await smallBody(found))
      if (!isRead) {
        if (signature) before.push({ signature, over: overBy(signers, signature.by, signature.hash, signature.type) })
      } else {
        const one = announced.pop()
        if (one) said.signatures.push(judged(signature, one.over, signers.now))
      }
    } else if (tag === TAG.literal && !isRead) {
      isRead = true
      const text = new ByteReader(found.body)
      await text.byte()
      const name = asText(await text.take(await text.byte()))
      await text.take(4)
      said.name = name === '' || name === '_CONSOLE' ? null : name
      const all = [...announced, ...before]
      for await (const piece of text.all()) {
        for (const { over } of all) over.over?.update(piece)
        yield piece
      }
      for (const { signature, over } of before) said.signatures.push(judged(signature, over, signers.now))
    } else throw broken()
  }
  if (!isRead) throw level === 0 ? broken() : cannotOpen('message')
  // announced, and not there: the message was cut in a way that the lock does not see, or was never finished
  for (const { over } of announced) said.signatures.push({ key: over.key, number: over.number, at: null, problem: 'changed' })
}

interface Announced {
  key: PgpKey | null
  part: PgpPart | null
  number: string | null
  over: Over | null
}
function overBy({ keys }: Signers, by: string | null, hash: number, type: number): Announced {
  const named = keys.flatMap((key) => key.parts.filter((part) => numberOf(part) === by).map((part) => ({ key, part })))[0]
  if (!named) return { key: null, part: null, number: by, over: null }
  return { ...named, number: by, over: HASHES[hash] && (type === TYPE.file || type === TYPE.text) ? new Over(named.part, hash, type) : null }
}

/** What a signature is worth now. */
function judged(signature: Signature | null, { key, part, number: by, over }: Announced, now: Date): FoundSignature {
  const found = (problem: SignatureProblem | null): FoundSignature => ({ key, number: signature?.by ?? by, at: signature?.madeAt ?? null, problem })
  if (key === null || part === null) return found('unknown_key')
  if (signature === null || signature.asksMore) return found('changed')
  if (!HASHES[signature.hash]) return found('weak')
  if (over === null || !over.isRight(signature)) return found('changed')
  // a key that may only lock has signed nothing that counts, and one from the future neither
  if (!part.canSign || signature.madeAt < part.madeAt || signature.madeAt.getTime() > now.getTime() + 86_400_000) return found('unknown_key')
  if (part.isTakenBack) return found('key_taken_back')
  if (part.until !== null && part.until <= now) return found('key_ended')
  return found(signature.lastsS > 0 && signature.madeAt.getTime() + signature.lastsS * 1000 <= now.getTime() ? 'ended' : null)
}

/** Goes over a text for the signatures that came beside it. */
export async function signaturesBeside(signature: Uint8Array, text: AsyncIterable<Uint8Array>, signers: Signers): Promise<FoundSignature[]> {
  const reader = new ByteReader(withoutArmor((async function* () { yield signature })()))
  const all: Array<{ signature: Signature; over: Announced }> = []
  for (let found = await nextPacket(reader); found; found = await nextPacket(reader)) {
    if (found.tag !== TAG.signature) throw broken()
    const one = readSignature(await smallBody(found))
    if (one) all.push({ signature: one, over: overBy(signers, one.by, one.hash, one.type) })
  }
  if (all.length === 0) throw broken()
  for await (const piece of text) for (const { over } of all) over.over?.update(piece)
  return all.map((one) => judged(one.signature, one.over, signers.now))
}

async function unpacked(found: Packet): Promise<AsyncIterable<Uint8Array>> {
  const body = new ByteReader(found.body)
  const way = await body.byte()
  if (way === 0) return body.all()
  if (way !== 1 && way !== 2) throw new ProtectProblem('way_not_offered', 'The text in this message is packed with bzip2, which is not read here. Ask its sender to pack it with ZIP, or not at all.')
  const inflate = way === 1 ? createInflateRaw() : createInflate()
  // an error of the source comes out at the end of the pipe
  pipeline(Readable.from(body.all()), inflate, () => {})
  return (async function* () {
    try {
      for await (const piece of inflate) yield new Uint8Array(piece as Buffer)
    } catch (error) {
      throw error instanceof ProtectProblem ? error : cannotOpen('message')
    }
  })()
}

function sessionKeyOf(locked: readonly SessionKeyFor[], keys: readonly PgpKey[]): SessionKey {
  const parts = keys.flatMap((key) => key.parts).filter((part) => part.canLock)
  let hasOurs = false
  for (const one of locked) {
    for (const part of parts) {
      if (one.to !== NOBODY && one.to !== numberOf(part)) continue
      hasOurs ||= one.to !== NOBODY
      if (part.privateKey === null) throw new ProtectProblem('key_not_right', 'The area has only the public key of this one, and with that nobody opens anything. Give it the private key.')
      const session = openedSessionKey(one, part)
      if (session) return { ...session, with: part }
    }
  }
  if (hasOurs || locked.some(({ to }) => to === NOBODY)) throw cannotOpen('message')
  const others = [...new Set(locked.map(({ to }) => to.toUpperCase()))]
  throw new ProtectProblem('other_key', others.length === 0 ? 'This message names no key that opens it.' : `This message is locked for the key ${others.slice(0, 3).join(' or ')}, and the area has another one here.`)
}

/** Null: it was changed, or is for somebody else. */
function openedSessionKey({ algo, fields: given }: SessionKeyFor, part: PgpPart): Omit<SessionKey, 'with'> | null {
  if (algo !== part.algo && !(algo === ALGO.rsaLock && part.algo === ALGO.rsa) && !(algo === ALGO.rsa && part.algo === ALGO.rsaLock)) return null
  // several keys with one number may be tried
  const fields = new Fields(given.copy())
  const privateKey = part.privateKey!
  try {
    if (algo === ALGO.x25519) {
      const theirs = fields.take(32)
      const long = fields.take(fields.number(1))
      const cipher = long[0]!
      const both = diffieHellman({ privateKey, publicKey: keyOfPoint('2b060104019755010501', joined(new Uint8Array([0x40]), theirs)) })
      const key = unwrapped(wrapKeyX25519(theirs, ownPoint(part), both), long.subarray(1))
      return key && key.length === keySize(cipher) ? { cipher, key } : null
    }
    let clear: Uint8Array | null
    if (algo === ALGO.ecdh) {
      const theirs = keyOfPoint(part.curve!, fields.mpi())
      clear = withoutFill(unwrapped(wrapKey(part, diffieHellman({ privateKey, publicKey: theirs })), fields.take(fields.number(1))))
    } else clear = withoutPadding(privateDecrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, sized(fields.mpi(), part.size)))
    if (clear === null || clear.length < 19) return null
    const [cipher, key, sum] = [clear[0]!, clear.subarray(1, -2), clear.subarray(-2)]
    if (!timingSafeEqual(number(key.reduce((all, byte) => (all + byte) % 65_536, 0), 2), sum)) return null
    return key.length === keySize(cipher) ? { cipher, key } : null
  } catch (error) {
    if (error instanceof ProtectProblem && error.code === 'way_not_offered') throw error
    return null
  }
}

/** Takes the letters away with which RSA fills a block (PKCS #1 v1.5). It looks at each byte, whatever it finds, so that its time says nothing. */
function withoutPadding(block: Uint8Array): Uint8Array | null {
  let wrong = block[0]! | (block[1]! ^ 2)
  let end = 0
  for (let at = 2; at < block.length; at++) {
    const isZero = block[at] === 0 ? 1 : 0
    end = end === 0 && isZero === 1 ? at : end
  }
  wrong |= end < 10 ? 1 : 0
  return wrong === 0 ? new Uint8Array(block.subarray(end + 1)) : null
}
function withoutFill(bytes: Uint8Array | null): Uint8Array | null {
  const count = bytes?.at(-1) ?? 0
  if (bytes === null || count < 1 || count > bytes.length || bytes.subarray(-count).some((byte) => byte !== count)) return null
  return bytes.subarray(0, -count)
}
const filled = (bytes: Uint8Array): Uint8Array => {
  // always 40 bytes, so that nobody sees how long the key is
  const count = 40 - bytes.length
  return joined(bytes, new Uint8Array(count).fill(count))
}

/** The key that wraps the session key, out of the secret that both sides know (RFC 9580, section 11.5). */
function wrapKey({ curve, wraps, fingerprint }: PgpPart, both: Uint8Array): Uint8Array {
  const { hash, cipher } = wraps!
  const id = Buffer.from(curve!, 'hex')
  const about = joined(number(id.length, 1), id, new Uint8Array([ALGO.ecdh, 3, 1, hash, cipher]), utf8('Anonymous Sender    '), Buffer.from(fingerprint, 'hex'))
  return createHash(HASHES[hash]!).update(number(1, 4)).update(both).update(about).digest().subarray(0, keySize(cipher))
}
const wrapKeyX25519 = (theirs: Uint8Array, ours: Uint8Array, both: Uint8Array): Uint8Array => new Uint8Array(hkdfSync('sha256', joined(theirs, ours, both), new Uint8Array(0), 'OpenPGP X25519', 16))
const ownPoint = (part: PgpPart): Uint8Array => pointOfKey('2b060104019755010501', part.publicKey).subarray(1)

/** The part of a key that locks, and the one that signs. It has to be good at this moment. */
export function partFor(key: PgpKey, use: 'lock' | 'sign', now: Date): PgpPart {
  const all = key.parts.filter((part) => (use === 'lock' ? part.canLock : part.canSign))
  const good = all.filter((part) => !part.isTakenBack && (part.until === null || part.until > now))
  // the newest one, as other programs take it
  const best = good.toSorted((a, b) => b.madeAt.getTime() - a.madeAt.getTime())[0]
  if (best) return best
  if (all.length === 0) throw new ProtectProblem('key_not_right', use === 'lock' ? 'This OpenPGP key only signs, and has no part that locks.' : 'This OpenPGP key only locks, and has no part that signs.')
  if (all.some(({ isTakenBack }) => isTakenBack)) throw new ProtectProblem('key_ended', 'The owner of this OpenPGP key has taken it back. Ask for the new one.')
  throw new ProtectProblem('key_ended', `This OpenPGP key has run out on ${all.map(({ until }) => until!.toISOString().slice(0, 10)).toSorted().at(-1)}. Ask its owner for one that goes on.`)
}

/** The numbers of the hashes with which we sign. */
const hashFor = (part: PgpPart): number => (part.algo === ALGO.eddsa || part.algo === ALGO.ed25519 || part.curve === '2b81040023' ? 10 : part.curve === '2b81040022' ? 9 : 8)

export interface ToSend {
  /** What the file is called in the message. */
  name: string
  size: number
  now: Date
  /** Who signs. */
  by: readonly PgpKey[]
}

/** The text with its name, and with the signatures around it. */
async function* literal(text: AsyncIterable<Uint8Array>, { name, size, now, by }: ToSend): AsyncGenerator<Uint8Array> {
  const parts = by.map((key) => secretPart(partFor(key, 'sign', now)))
  const overs = parts.map((part) => new Over(part, hashFor(part), TYPE.file, true))
  // the last one that is announced is the first one that signs
  for (const [index, part] of parts.entries()) yield packet(TAG.onePass, joined(new Uint8Array([3, TYPE.file, hashFor(part), part.algo]), Buffer.from(numberOf(part), 'hex'), new Uint8Array([index === parts.length - 1 ? 1 : 0])))
  const called = shortName(name)
  const head = joined(new Uint8Array([0x62, called.length]), called, number(0, 4))
  yield joined(packetHead(TAG.literal, head.length + size), head)
  let went = 0
  for await (const piece of text) {
    went += piece.length
    for (const over of overs) over.update(piece)
    yield piece
  }
  if (went !== size) throw new Error('The file has another size than the one that it had at the beginning.')
  for (const over of overs.toReversed()) yield over.sign({ at: now })
}

/** At most 255 bytes, and never half a letter. */
function shortName(name: string): Uint8Array {
  let short = name
  while (utf8(short).length > 255) short = Array.from(short).slice(0, -1).join('')
  return utf8(short)
}

function secretPart(part: PgpPart): PgpPart {
  if (part.privateKey === null) throw new ProtectProblem('key_not_right', 'The area has only the public key of this one, and with that nobody signs. Give it the private key.')
  return part
}

/** Locks a text for each of these keys, with AES-256 and a digest at its end: every program since 2001 opens it. */
export async function* lockMessage(text: AsyncIterable<Uint8Array>, to: readonly PgpKey[], send: ToSend): AsyncGenerator<Uint8Array> {
  const session = randomBytes(32)
  for (const key of to) yield packet(TAG.sessionKey, lockedSessionKey(session, partFor(key, 'lock', send.now)))
  yield* packetInPieces(TAG.protected, lockCfb(session, literal(text, send)))
}

function lockedSessionKey(session: Uint8Array, part: PgpPart): Uint8Array {
  const head = joined(new Uint8Array([3]), Buffer.from(numberOf(part), 'hex'), new Uint8Array([part.algo]))
  if (part.algo === ALGO.x25519) {
    const pair = generateKeyPairSync('x25519')
    const mine = pointOfKey('2b060104019755010501', pair.publicKey).subarray(1)
    const long = wrapped(wrapKeyX25519(mine, ownPoint(part), diffieHellman({ privateKey: pair.privateKey, publicKey: part.publicKey })), session)
    return joined(head, mine, number(long.length + 1, 1), new Uint8Array([AES_256]), long)
  }
  const clear = joined(new Uint8Array([AES_256]), session, number(session.reduce((all, byte) => (all + byte) % 65_536, 0), 2))
  if (part.algo !== ALGO.ecdh) return joined(head, mpi(publicEncrypt({ key: part.publicKey, padding: constants.RSA_PKCS1_PADDING }, clear)))
  const { name } = CURVES[part.curve!]
  const pair = name === 'X25519' ? generateKeyPairSync('x25519') : generateKeyPairSync('ec', { namedCurve: name })
  const long = wrapped(wrapKey(part, diffieHellman({ privateKey: pair.privateKey, publicKey: part.publicKey })), filled(clear))
  return joined(head, mpi(pointOfKey(part.curve!, pair.publicKey)), number(long.length, 1), long)
}

/** The signatures of a text, to go beside it. `isLetter`: they are the same whatever a program does at the end of a line. */
export async function signBeside(text: AsyncIterable<Uint8Array>, by: readonly PgpKey[], now: Date, isLetter = false): Promise<Uint8Array> {
  const overs = by.map((key) => {
    const part = secretPart(partFor(key, 'sign', now))
    return new Over(part, hashFor(part), isLetter ? TYPE.text : TYPE.file, true)
  })
  for await (const piece of text) for (const over of overs) over.update(piece)
  return joined(...overs.map((over) => over.sign({ at: now })))
}

/** A letter that people can read, with its signature below: the form of the usual programs for a mail. Spaces at the end of a line are taken away, as they do. */
export async function signLetter(text: string, by: readonly PgpKey[], now: Date): Promise<string> {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/[ \t]+$/, ''))
  const signature = await signBeside(once(utf8(lines.join('\n'))), by, now, true)
  const hashes = [...new Set(by.map((key) => HASHES[hashFor(partFor(key, 'sign', now))]!.toUpperCase()))]
  return `-----BEGIN PGP SIGNED MESSAGE-----\nHash: ${hashes.join(',')}\n\n${lines.map((line) => (line.startsWith('-') ? `- ${line}` : line)).join('\n')}\n${armored(signature, 'SIGNATURE')}`
}
