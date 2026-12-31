/**
 * The keys of OpenPGP (RFC 9580, section 5.5 and 10.1): a first key, which says who it is, and others below it, each for one thing. What a key may
 * do and until when is signed by the first one, and counts only when that signature is right.
 */
import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'
import { asText, joined, number, once, toText, viewOf } from '../encode.ts'
import { ProtectProblem } from '../problem.ts'
import { blocksOf } from './armor.ts'
import { broken, ByteReader, Fields } from './bytes.ts'
import { ALGO, type CurveId, CURVES, fingerprintOf, overKey, type PgpKey, type PgpPart } from './names.ts'
import { nextPacket, smallBody, skipped, TAG } from './packets.ts'
import { HASHES, isRight, readSignature, type Signature, TYPE } from './signatures.ts'

const OLD_ALGOS: Readonly<Record<number, string>> = { 16: 'ElGamal', 17: 'DSA', 26: 'X448', 28: 'Ed448' }

const hex = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'hex'))
const isCurve = (id: string): id is CurveId => Object.hasOwn(CURVES, id)

const notRight = (message: string): ProtectProblem => new ProtectProblem('key_not_right', message)
const WITH_PASSWORD = 'This OpenPGP key is locked with a password, so the Runtime cannot use it. Take its password away before you export it (gpg --edit-key, then passwd with an empty one): the Runtime keeps it encrypted.'

interface Raw {
  isSecret: boolean
  part: Omit<PgpPart, 'canLock' | 'canSign' | 'until' | 'isTakenBack'> | null
  /** Why it cannot be used: it is there all the same, and another part of the same key may do. */
  problem: string | null
  body: Uint8Array
  signatures: Signature[]
  /** The names, with what was signed about each. */
  users: Array<{ body: Uint8Array; tag: number; signatures: Signature[] }>
}

/** Reads a key as `gpg --export --armor` or `--export-secret-keys --armor` writes it, or its bytes. The first key counts. */
export async function readPgpKey(given: string | Uint8Array): Promise<PgpKey> {
  const bytes = typeof given === 'string' ? blocksOf(given).filter(({ kind }) => kind.endsWith('KEY BLOCK')).map((block) => block.bytes) : [given]
  if (bytes.length === 0) throw notRight('There is no OpenPGP key in this text. It begins with "-----BEGIN PGP PUBLIC KEY BLOCK-----" or "-----BEGIN PGP PRIVATE KEY BLOCK-----".')
  const all: Raw[] = []
  let user: Raw['users'][number] | null = null
  const reader = new ByteReader(once(joined(...bytes)))
  for (let packet = await nextPacket(reader); packet; packet = await nextPacket(reader)) {
    const { tag } = packet
    if (tag === TAG.secretKey || tag === TAG.publicKey) {
      // a file with several keys: which one is meant, nobody can know
      if (all.length > 0) throw notRight('This text has several OpenPGP keys. Give one: gpg --export --armor with its fingerprint.')
      all.push(readKey(await smallBody(packet), tag === TAG.secretKey))
      user = null
    } else if (all.length === 0) throw broken()
    else if (tag === TAG.secretPart || tag === TAG.publicPart) {
      all.push(readKey(await smallBody(packet), tag === TAG.secretPart))
      user = null
    } else if (tag === TAG.user || tag === TAG.picture) {
      user = { body: await smallBody(packet), tag, signatures: [] }
      all[0]!.users.push(user)
    } else if (tag === TAG.signature) {
      const signature = readSignature(await smallBody(packet))
      if (signature) (user?.signatures ?? all.at(-1)!.signatures).push(signature)
    } else await skipped(packet)
  }
  return understood(all)
}

function understood(all: readonly Raw[]): PgpKey {
  const [first, ...below] = all
  if (!first) throw notRight('There is no OpenPGP key in this text.')
  if (!first.part) throw notRight(first.problem!)
  const head = first.part
  const own = first.users.flatMap(({ body, tag, signatures }) => signatures.filter((one) => one.type >= TYPE.certified && one.type <= TYPE.certifiedWell && isRight(one, head, [overKey(head.body), userLine(tag, body)])))
  const direct = first.signatures.filter((one) => one.type === TYPE.ofKey && isRight(one, head, [overKey(head.body)]))
  const about = newest([...own, ...direct])
  if (!about) throw notRight('This OpenPGP key does not say what it is for, or its own signature is not right. Export it once more.')
  const isTakenBack = first.signatures.some((one) => one.type === TYPE.keyTakenBack && isRight(one, head, [overKey(head.body)]))
  const endOf = (raw: Raw, signature: Signature): Date | null => (signature.keyLastsS ? new Date(raw.part!.madeAt.getTime() + signature.keyLastsS * 1000) : null)
  const until = endOf(first, about)
  const parts: PgpPart[] = [{ ...head, canLock: canLock(head.algo) && (about.uses & 0x0c) !== 0, canSign: canSign(head.algo) && (about.uses & 0x02) !== 0, until, isTakenBack }]
  let problem = first.problem
  for (const raw of below) {
    problem ??= raw.problem
    if (!raw.part) continue
    const both = [overKey(head.body), overKey(raw.part.body)]
    const bound = newest(raw.signatures.filter((one) => one.type === TYPE.bound && isRight(one, head, both)))
    if (!bound) continue
    // a key that signs has to say itself that it belongs to this one: else somebody could put the key of another person below theirs
    const signs = canSign(raw.part.algo) && (bound.uses & 0x02) !== 0 && bound.inside !== null && bound.inside.type === TYPE.boundBack && isRight(bound.inside, raw.part, both)
    const ends = [until, endOf(raw, bound)].filter((end) => end !== null)
    parts.push({
      ...raw.part, canLock: canLock(raw.part.algo) && (bound.uses & 0x0c) !== 0, canSign: signs, until: ends.length === 0 ? null : new Date(Math.min(...ends.map(Number))),
      isTakenBack: isTakenBack || raw.signatures.some((one) => one.type === TYPE.partTakenBack && isRight(one, head, both)),
    })
  }
  if (!parts.some((part) => part.canLock || part.canSign)) throw notRight(problem ?? 'This OpenPGP key can neither lock nor sign.')
  if (all.some(({ isSecret }) => isSecret) && !parts.some((part) => part.privateKey !== null)) throw notRight(problem ?? WITH_PASSWORD)
  return { fingerprint: head.fingerprint, users: first.users.flatMap(({ body, tag }) => (tag === TAG.user ? [asText(body) ?? ''] : [])).filter((name) => name !== ''), parts }
}

const canLock = (algo: number): boolean => algo === ALGO.rsa || algo === ALGO.rsaLock || algo === ALGO.ecdh || algo === ALGO.x25519
const canSign = (algo: number): boolean => algo === ALGO.rsa || algo === ALGO.rsaSign || algo === ALGO.ecdsa || algo === ALGO.eddsa || algo === ALGO.ed25519
const newest = (signatures: readonly Signature[]): Signature | null => signatures.reduce<Signature | null>((best, one) => (best && best.madeAt >= one.madeAt ? best : one), null)

export const userLine = (tag: number, body: Uint8Array): Uint8Array => joined(new Uint8Array([tag === TAG.user ? 0xb4 : 0xd1]), number(body.length, 4), body)
const b64 = (bytes: Uint8Array): string => toText(bytes, 'base64url')
const LEAST_RSA_BITS = 2048

function readKey(bytes: Uint8Array, isSecret: boolean): Raw {
  const raw = (part: Raw['part'], problem: string | null): Raw => ({ isSecret, part, problem, body: bytes, signatures: [], users: [] })
  const fields = new Fields(bytes)
  const version = fields.number(1)
  if (version !== 4) return raw(null, version < 4 ? 'This OpenPGP key is of an old kind (version 3) that is not safe any more.' : `This OpenPGP key is of version ${version}. Keys of version 4 are read here, which all programs have.`)
  const madeAt = new Date(fields.number(4) * 1000)
  const algo = fields.number(1)
  if (OLD_ALGOS[algo]) return raw(null, `This OpenPGP key is for ${OLD_ALGOS[algo]}, which is not offered here. Use one for RSA with ${LEAST_RSA_BITS} bits or more, or for Curve25519.`)
  const known = publicPart(algo, fields)
  const body = bytes.subarray(0, bytes.length - fields.left)
  if ('problem' in known) return raw(null, known.problem)
  const part = { fingerprint: fingerprintOf(body), algo, curve: known.curve, wraps: known.wraps, body, madeAt, publicKey: known.key, privateKey: null, size: known.size }
  if (!isSecret) return raw(part, null)
  // the first byte says with what the secret part is locked. A first key can stay at home, and then stands here without it
  if (fields.number(1) !== 0) return raw(part, WITH_PASSWORD)
  const secret = fields.take(Math.max(0, fields.left - 2))
  const sum = fields.number(2)
  if (secret.reduce((all, byte) => (all + byte) % 65_536, 0) !== sum) throw broken()
  return raw({ ...part, privateKey: privatePart(algo, known, new Fields(secret)) }, null)
}

/** The public half of a secret key: what stands before the byte that says with what the secret one is locked. */
export function publicBody(bytes: Uint8Array): Uint8Array {
  const fields = new Fields(bytes)
  const algo = fields.take(6)[5]!
  publicPart(algo, fields)
  return bytes.subarray(0, bytes.length - fields.left)
}

type PublicPart = { key: KeyObject; curve: CurveId | null; wraps: PgpPart['wraps']; size: number; jwk: Record<string, string> }

function publicPart(algo: number, fields: Fields): PublicPart | { problem: string } {
  const made = (jwk: Record<string, string>, size: number, curve: CurveId | null = null, wraps: PgpPart['wraps'] = null): PublicPart => ({ key: createPublicKey({ key: jwk, format: 'jwk' }), jwk, size, curve, wraps })
  if (algo === ALGO.rsa || algo === ALGO.rsaLock || algo === ALGO.rsaSign) {
    const [n, e] = [fields.mpi(), fields.mpi()]
    if (n.length * 8 < LEAST_RSA_BITS) return { problem: `This RSA key has ${n.length * 8} bits, and somebody can break it. It needs ${LEAST_RSA_BITS} or more.` }
    return made({ kty: 'RSA', n: b64(n), e: b64(e) }, n.length)
  }
  if (algo === ALGO.x25519) return made({ kty: 'OKP', crv: 'X25519', x: b64(fields.take(32)) }, 32)
  if (algo === ALGO.ed25519) return made({ kty: 'OKP', crv: 'Ed25519', x: b64(fields.take(32)) }, 32)
  if (algo !== ALGO.ecdh && algo !== ALGO.ecdsa && algo !== ALGO.eddsa) return { problem: 'This OpenPGP key is of a kind that is not known here. Use one for RSA or for Curve25519.' }
  const id = toText(fields.take(fields.number(1)), 'hex')
  const point = fields.mpi()
  if (algo === ALGO.ecdh && fields.left < 4) throw broken()
  const wraps = algo === ALGO.ecdh ? (fields.take(2), { hash: fields.number(1), cipher: fields.number(1) }) : null
  if (!isCurve(id)) return { problem: 'This OpenPGP key has a curve that is not offered here. Use Curve25519, P-256, P-384 or P-521.' }
  if (wraps && (!HASHES[wraps.hash] || ![7, 8, 9].includes(wraps.cipher))) return { problem: 'This OpenPGP key wants an old hash or cipher, which is not offered here.' }
  const { name, size } = CURVES[id]
  return made(pointOf(id, point), size, id, wraps && { ...wraps })
  function pointOf(curve: CurveId, bytes: Uint8Array): Record<string, string> {
    if (name === 'X25519' || name === 'Ed25519') {
      if (bytes.length !== 33 || bytes[0] !== 0x40) throw broken()
      return { kty: 'OKP', crv: name, x: b64(bytes.subarray(1)) }
    }
    if (bytes.length !== 1 + 2 * size || bytes[0] !== 4) throw broken()
    return { kty: 'EC', crv: CURVES[curve].name, x: b64(bytes.subarray(1, 1 + size)), y: b64(bytes.subarray(1 + size)) }
  }
}

/** The point of another one, as a key. */
export function keyOfPoint(curve: CurveId, bytes: Uint8Array): KeyObject {
  const { name, size } = CURVES[curve]
  if (name === 'X25519') {
    if (bytes.length !== 33 || bytes[0] !== 0x40) throw broken()
    return createPublicKey({ key: { kty: 'OKP', crv: name, x: b64(bytes.subarray(1)) }, format: 'jwk' })
  }
  if (bytes.length !== 1 + 2 * size || bytes[0] !== 4) throw broken()
  return createPublicKey({ key: { kty: 'EC', crv: name, x: b64(bytes.subarray(1, 1 + size)), y: b64(bytes.subarray(1 + size)) }, format: 'jwk' })
}
export function pointOfKey(curve: CurveId, key: KeyObject): Uint8Array {
  const { x, y } = key.export({ format: 'jwk' }) as { x: string; y?: string }
  const bytes = (text: string): Uint8Array => viewOf(Buffer.from(text, 'base64url'))
  return y === undefined ? joined(new Uint8Array([0x40]), bytes(x)) : joined(new Uint8Array([4]), fill(bytes(x), CURVES[curve].size), fill(bytes(y), CURVES[curve].size))
}
const fill = (bytes: Uint8Array, size: number): Uint8Array => (bytes.length >= size ? bytes : joined(new Uint8Array(size - bytes.length), bytes))

/** The beginning of a private key of 32 bytes, as `node:crypto` reads it. */
const PKCS8 = { X25519: hex('302e020100300506032b656e04220420'), Ed25519: hex('302e020100300506032b657004220420') }
export const keyOfSeed = (curve: keyof typeof PKCS8, seed: Uint8Array): KeyObject => createPrivateKey({ key: Buffer.from(joined(PKCS8[curve], seed)), format: 'der', type: 'pkcs8' })

function privatePart(algo: number, { jwk, size }: PublicPart, fields: Fields): KeyObject {
  if (jwk.kty === 'RSA') {
    const [d, p, q] = [fields.mpi(), fields.mpi(), fields.mpi()]
    const [bd, bp, bq] = [d, p, q].map((bytes) => BigInt(`0x${toText(bytes, 'hex')}`)) as [bigint, bigint, bigint]
    // the format has other helping numbers than everybody else, so they are made again
    const text = (value: bigint): string => b64(hex(value.toString(16).padStart(2 * Math.ceil(value.toString(16).length / 2), '0')))
    return createPrivateKey({ key: { ...jwk, d: b64(d), p: b64(p), q: b64(q), dp: text(bd % (bp - 1n)), dq: text(bd % (bq - 1n)), qi: text(inverseOf(bq, bp)) }, format: 'jwk' })
  }
  if (algo === ALGO.x25519 || algo === ALGO.ed25519) return keyOfSeed(algo === ALGO.x25519 ? 'X25519' : 'Ed25519', fields.take(32))
  const secret = fill(fields.mpi(), size)
  // the number of this curve is written the other way round
  if (jwk.crv === 'X25519') return keyOfSeed('X25519', secret.slice().reverse())
  if (jwk.crv === 'Ed25519') return keyOfSeed('Ed25519', secret)
  return createPrivateKey({ key: { ...jwk, d: b64(secret) }, format: 'jwk' })
}

/** The number that gives 1 with this one, in the numbers below `modulus`. */
export function inverseOf(value: bigint, modulus: bigint): bigint {
  let [one, other] = [value % modulus, modulus]
  let [x, y] = [1n, 0n]
  while (other !== 0n) {
    const times = one / other
    ;[one, other] = [other, one - times * other]
    ;[x, y] = [y, x - times * y]
  }
  return ((x % modulus) + modulus) % modulus
}
