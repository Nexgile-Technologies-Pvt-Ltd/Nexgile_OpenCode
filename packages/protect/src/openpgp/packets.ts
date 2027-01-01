/** The packets of OpenPGP (RFC 9580, section 4): each has a number for what it is, and its length, which can come in pieces. */
import { joined, number } from '../encode.ts'
import { broken, type ByteReader } from './bytes.ts'
import { cannotOpen } from '../problem.ts'

export const TAG = {
  sessionKey: 1, signature: 2, passwordKey: 3, onePass: 4, secretKey: 5, publicKey: 6, secretPart: 7, compressed: 8, unprotected: 9, marker: 10, literal: 11, trust: 12, user: 13, publicPart: 14, picture: 17,
  /** Encrypted, with a digest of the text at its end. */
  protected: 18,
  /** What GnuPG writes for a key that says it can take it: each piece has a tag of its own. */
  gnupg: 20,
  padding: 21,
} as const

export interface Packet {
  tag: number
  /** Has to be read to its end before the next packet. */
  body: AsyncGenerator<Uint8Array>
}

/** Null: the end. */
export async function nextPacket(reader: ByteReader): Promise<Packet | null> {
  if (await reader.atEnd()) return null
  const first = await reader.byte()
  if ((first & 0x80) === 0) throw broken()
  if ((first & 0x40) !== 0) return { tag: first & 0x3f, body: inPieces(reader) }
  const tag = (first >> 2) & 0x0f
  switch (first & 3) {
    case 0: return { tag, body: reader.upTo(await reader.byte()) }
    case 1: return { tag, body: reader.upTo(await reader.number(2)) }
    case 2: return { tag, body: reader.upTo(await reader.number(4)) }
    // the old way to say: until the end
    default: return { tag, body: reader.all() }
  }
}

async function* inPieces(reader: ByteReader): AsyncGenerator<Uint8Array> {
  for (;;) {
    const first = await reader.byte()
    if (first < 192) return yield* reader.upTo(first)
    if (first < 224) return yield* reader.upTo((first - 192) * 256 + (await reader.byte()) + 192)
    if (first === 255) return yield* reader.upTo(await reader.number(4))
    yield* reader.upTo(2 ** (first & 0x1f))
  }
}

/** A key, a signature or a name is small. Whoever says something else wants to fill the memory. */
const MOST_OF_A_SMALL_ONE = 1024 * 1024

export async function smallBody({ body }: Packet): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of body) {
    size += part.length
    if (size > MOST_OF_A_SMALL_ONE) throw broken()
    parts.push(part)
  }
  return joined(...parts)
}

export async function skipped({ body }: Packet): Promise<void> {
  for await (const _piece of body) void _piece
}

const lengthOf = (size: number): Uint8Array =>
  size < 192 ? number(size, 1) : size < 8384 ? new Uint8Array([((size - 192) >> 8) + 192, (size - 192) & 0xff]) : joined(new Uint8Array([255]), number(size, 4))

export const packet = (tag: number, body: Uint8Array): Uint8Array => joined(new Uint8Array([0xc0 | tag]), lengthOf(body.length), body)
/** The beginning of a packet whose size is known before its bytes are. */
export const packetHead = (tag: number, size: number): Uint8Array => joined(new Uint8Array([0xc0 | tag]), lengthOf(size))

/** Pieces of 64 KB: every program reads them. */
const PIECE = 16
/** A packet of which nobody knows the size before its end. */
export async function* packetInPieces(tag: number, body: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const size = 2 ** PIECE
  yield new Uint8Array([0xc0 | tag])
  let held = new Uint8Array(size)
  let filled = 0
  for await (let bytes of body) {
    while (bytes.length > 0) {
      // the last piece has a length of its own, so a full one waits until more comes
      if (filled === size) {
        yield new Uint8Array([224 + PIECE])
        yield held
        held = new Uint8Array(size)
        filled = 0
      }
      const taken = bytes.subarray(0, size - filled)
      held.set(taken, filled)
      filled += taken.length
      bytes = bytes.subarray(taken.length)
    }
  }
  yield lengthOf(filled)
  yield held.subarray(0, filled)
}

/** A large number as OpenPGP writes it. */
export function mpi(bytes: Uint8Array): Uint8Array {
  let from = 0
  while (from < bytes.length && bytes[from] === 0) from++
  const value = bytes.subarray(from)
  const bits = value.length === 0 ? 0 : value.length * 8 - Math.clz32(value[0]!) + 24
  return joined(number(bits, 2), value)
}

/** The same number with as many bytes as its key has. */
export function sized(bytes: Uint8Array, size: number): Uint8Array {
  if (bytes.length > size) throw cannotOpen('message')
  return bytes.length === size ? bytes : joined(new Uint8Array(size - bytes.length), bytes)
}
