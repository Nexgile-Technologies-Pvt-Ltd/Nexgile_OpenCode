/** Makes a key of OpenPGP: one of Ed25519 that says who it is and signs, and one of Curve25519 below it that locks. GnuPG makes the same by itself. */
import { createPublicKey } from 'node:crypto'
import { joined, number, once, utf8 } from '../encode.ts'
import { armored, blocksOf } from './armor.ts'
import { ByteReader } from './bytes.ts'
import { keyOfSeed, pointOfKey, publicBody, userLine } from './keys.ts'
import { ALGO, type CurveId, fingerprintOf, overKey, type PgpPart } from './names.ts'
import { mpi, nextPacket, packet, smallBody, TAG } from './packets.ts'
import { line, Over, TYPE } from './signatures.ts'

const ED25519: CurveId = '2b06010401da470f01'
const X25519: CurveId = '2b060104019755010501'
const SHA_512 = 10

export interface NewPgpKey {
  /** Such as `Acme payroll <payroll@acme.test>`. */
  user: string
  at: Date
  /** The day after which nobody locks for it any more. Null: it does not run out. */
  until: Date | null
  /** 32 random bytes for each of the two. */
  seeds: { sign: Uint8Array; lock: Uint8Array }
}

/** The private key as text. */
export function makePgpKey({ user, at, until, seeds }: NewPgpKey): string {
  const seconds = Math.floor(at.getTime() / 1000)
  const oid = (curve: CurveId): Uint8Array => joined(number(curve.length / 2, 1), Buffer.from(curve, 'hex'))
  // the clamped number, written the other way round
  const scalar = new Uint8Array(seeds.lock)
  scalar[0]! &= 248
  scalar[31] = (scalar[31]! & 127) | 64
  const [signs, locks] = [keyOfSeed('Ed25519', seeds.sign), keyOfSeed('X25519', scalar)]
  const head = (algo: number): Uint8Array => joined(new Uint8Array([4]), number(seconds, 4), new Uint8Array([algo]))
  const first = joined(head(ALGO.eddsa), oid(ED25519), mpi(pointOfKey(ED25519, createPublicKey(signs))))
  // the session key is wrapped with SHA-256 and AES-128, as everybody does
  const below = joined(head(ALGO.ecdh), oid(X25519), mpi(pointOfKey(X25519, createPublicKey(locks))), new Uint8Array([3, 1, 8, 7]))
  const secret = (body: Uint8Array, value: Uint8Array): Uint8Array => {
    const written = mpi(value)
    return joined(body, new Uint8Array([0]), written, number(written.reduce((all, byte) => (all + byte) % 65_536, 0), 2))
  }
  const part = { algo: ALGO.eddsa, curve: ED25519, wraps: null, body: first, fingerprint: fingerprintOf(first), madeAt: at, publicKey: createPublicKey(signs), privateKey: signs, size: 32, canLock: false, canSign: true, until, isTakenBack: false } satisfies PgpPart
  const lasts = until === null ? [] : [line(9, number(Math.max(1, Math.floor((until.getTime() - at.getTime()) / 1000)), 4))]
  const name = utf8(user)
  const overUser = new Over(part, SHA_512, TYPE.certifiedWell, true)
  overUser.update(overKey(first))
  overUser.update(userLine(TAG.user, name))
  // what it may do, that it takes AES and strong hashes, that it wants to be packed not at all, and that it takes messages with a digest at the end
  const says = [line(27, new Uint8Array([0x03])), ...lasts, line(11, new Uint8Array([9, 8, 7])), line(21, new Uint8Array([10, 9, 8])), line(22, new Uint8Array([2, 1, 0])), line(30, new Uint8Array([1]))]
  const overBelow = new Over(part, SHA_512, TYPE.bound, true)
  overBelow.update(overKey(first))
  overBelow.update(overKey(below))
  return armored(
    joined(
      packet(TAG.secretKey, secret(first, seeds.sign)), packet(TAG.user, name), overUser.sign({ at, more: says }),
      packet(TAG.secretPart, secret(below, scalar.toReversed())), overBelow.sign({ at, more: [line(27, new Uint8Array([0x0c])), ...lasts] }),
    ),
    'PRIVATE KEY BLOCK',
  )
}

/** The same key without its secret parts, for whoever locks for it or checks its signatures. Of any key that was read. */
export async function publicPgpKey(given: string): Promise<string> {
  const reader = new ByteReader(once(joined(...blocksOf(given).map(({ bytes }) => bytes))))
  const parts: Uint8Array[] = []
  for (let found = await nextPacket(reader); found; found = await nextPacket(reader)) {
    const body = await smallBody(found)
    const isSecret = found.tag === TAG.secretKey || found.tag === TAG.secretPart
    parts.push(isSecret ? packet(found.tag === TAG.secretKey ? TAG.publicKey : TAG.publicPart, publicBody(body)) : packet(found.tag, body))
  }
  return armored(joined(...parts), 'PUBLIC KEY BLOCK')
}
