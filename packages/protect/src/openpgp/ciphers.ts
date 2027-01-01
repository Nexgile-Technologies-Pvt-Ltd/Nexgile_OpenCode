/** The ciphers of OpenPGP: AES in the two forms that messages have, and the way in which a session key is wrapped with another key (RFC 3394). */
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { joined, number } from '../encode.ts'
import { cannotOpen, ProtectProblem } from '../problem.ts'
import type { ByteReader } from './bytes.ts'

/** The numbers of the ciphers that are good enough, with the bytes of their keys. The others are older, and are not offered. */
export const CIPHER_KEYS: Readonly<Record<number, 16 | 24 | 32>> = { 7: 16, 8: 24, 9: 32 }
export const AES_256 = 9
const OLD_CIPHERS: Readonly<Record<number, string>> = { 1: 'IDEA', 2: 'TripleDES', 3: 'CAST5', 4: 'Blowfish', 10: 'Twofish', 11: 'Camellia', 12: 'Camellia', 13: 'Camellia' }

export function keySize(cipher: number): 16 | 24 | 32 {
  const size = CIPHER_KEYS[cipher]
  if (size === undefined) throw new ProtectProblem('way_not_offered', `This message is locked with ${OLD_CIPHERS[cipher] ?? 'a cipher of its own'}, which is not offered here. Ask its sender to lock it with AES.`)
  return size
}

const BLOCK = 16
const zeros = (count: number): Uint8Array => new Uint8Array(count)
function ecb(key: Uint8Array, bytes: Uint8Array, isBack = false): Uint8Array {
  const cipher = (isBack ? createDecipheriv : createCipheriv)(`aes-${key.length * 8}-ecb`, key, null)
  cipher.setAutoPadding(false)
  // a copy with a memory of its own: numbers of four bytes are read from it
  return new Uint8Array(cipher.update(bytes))
}

const MDC = new Uint8Array([0xd3, 0x14])
const MDC_BYTES = 22
const PREFIX = BLOCK + 2

/** The body of the packet `protected`, version 1: random letters, the text, and a digest of both at the end. */
export async function* lockCfb(key: Uint8Array, clear: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const cipher = createCipheriv(`aes-${key.length * 8}-cfb`, key, zeros(BLOCK))
  const digest = createHash('sha1')
  const random = randomBytes(BLOCK)
  const prefix = joined(random, random.subarray(BLOCK - 2))
  digest.update(prefix)
  yield joined(new Uint8Array([1]), cipher.update(prefix))
  for await (const piece of clear) {
    digest.update(piece)
    yield cipher.update(piece)
  }
  digest.update(MDC)
  yield cipher.update(joined(MDC, digest.digest()))
}

/** The other way round, without the byte of the version. What it gives is only right when it comes to its end. */
export async function* openCfb(key: Uint8Array, locked: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const open = cfbOpener(key)
  const digest = createHash('sha1')
  /** What may be the digest at the end. */
  let held: Uint8Array = zeros(0)
  let prefix: Uint8Array = zeros(0)
  for await (const piece of locked) {
    let clear = open(piece)
    if (prefix.length < PREFIX) {
      const more = clear.subarray(0, PREFIX - prefix.length)
      prefix = joined(prefix, more)
      clear = clear.subarray(more.length)
      digest.update(more)
    }
    const all = held.length === 0 ? clear : joined(held, clear)
    const sure = all.subarray(0, Math.max(0, all.length - MDC_BYTES))
    held = new Uint8Array(all.subarray(sure.length))
    if (sure.length === 0) continue
    digest.update(sure)
    yield sure
  }
  if (prefix.length < PREFIX || held.length < MDC_BYTES) throw cannotOpen('message')
  digest.update(held.subarray(0, 2))
  if (held[0] !== MDC[0] || held[1] !== MDC[1] || !timingSafeEqual(digest.digest(), held.subarray(2))) throw cannotOpen('message')
}

function cfbOpener(key: Uint8Array): (piece: Uint8Array) => Uint8Array {
  if (key.length !== 24) {
    const cipher = createDecipheriv(`aes-${key.length * 8}-cfb`, key, zeros(BLOCK))
    return (piece) => cipher.update(piece)
  }
  // this program has no such cipher with 192 bits, so it is made out of single blocks
  let before: Uint8Array = zeros(BLOCK)
  let stream = ecb(key, before)
  let used = 0
  return (piece) => {
    const clear = new Uint8Array(piece.length)
    for (let at = 0; at < piece.length; ) {
      if (used === BLOCK) {
        const blocks = Math.max(1, Math.floor((piece.length - at) / BLOCK))
        // the text before each block is what makes the letters for it
        stream = ecb(key, joined(before, piece.subarray(at, at + (blocks - 1) * BLOCK)))
        for (let block = 0; block < blocks - 1; block++) for (let i = 0; i < BLOCK; i++) clear[at + block * BLOCK + i] = piece[at + block * BLOCK + i]! ^ stream[block * BLOCK + i]!
        at += (blocks - 1) * BLOCK
        stream = stream.subarray((blocks - 1) * BLOCK)
        before = zeros(BLOCK)
        used = 0
      }
      const count = Math.min(BLOCK - used, piece.length - at)
      for (let i = 0; i < count; i++) {
        clear[at + i] = piece[at + i]! ^ stream[used + i]!
        before[used + i] = piece[at + i]!
      }
      used += count
      at += count
    }
    return clear
  }
}

/** Doubles a block, as OCB does (RFC 7253, section 2). */
function doubled(block: Uint8Array): Uint8Array {
  const out = new Uint8Array(BLOCK)
  for (let i = 0; i < BLOCK; i++) out[i] = ((block[i]! << 1) | (i === BLOCK - 1 ? 0 : block[i + 1]! >> 7)) & 0xff
  if ((block[0]! & 0x80) !== 0) out[BLOCK - 1]! ^= 0x87
  return out
}
const xored = (one: Uint8Array, other: Uint8Array): Uint8Array => one.map((byte, i) => byte ^ other[i]!)
const wordsOf = (bytes: Uint8Array): Uint32Array => new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
const TAG_BYTES = 16
/** How many zeros stand at the end of a number. */
const ntz = (value: number): number => 31 - Math.clz32(value & -value)

/** AES in OCB (RFC 7253) with a tag of 16 bytes, for the pieces of a message. The program has no such cipher, so it is made out of single blocks. */
export class Ocb {
  private readonly star: Uint8Array
  private readonly dollar: Uint8Array
  private readonly doubles: Uint8Array[] = []

  constructor(private readonly key: Uint8Array) {
    this.star = ecb(key, zeros(BLOCK))
    this.dollar = doubled(this.star)
    this.doubles.push(doubled(this.dollar))
  }

  private double(at: number): Uint8Array {
    while (this.doubles.length <= at) this.doubles.push(doubled(this.doubles.at(-1)!))
    return this.doubles[at]!
  }

  private first(nonce: Uint8Array): Uint8Array {
    const block = zeros(BLOCK)
    block.set(nonce, BLOCK - nonce.length)
    block[BLOCK - nonce.length - 1]! |= 1
    const bottom = block[BLOCK - 1]! & 0x3f
    block[BLOCK - 1]! &= 0xc0
    const top = ecb(this.key, block)
    const stretch = joined(top, xored(top.subarray(0, 8), top.subarray(1, 9)))
    const [bytes, bits] = [bottom >> 3, bottom & 7]
    const offset = new Uint8Array(BLOCK)
    for (let i = 0; i < BLOCK; i++) offset[i] = ((stretch[i + bytes]! << bits) | (bits === 0 ? 0 : stretch[i + bytes + 1]! >> (8 - bits))) & 0xff
    return offset
  }

  private digestOf(beside: Uint8Array): Uint8Array {
    let offset = zeros(BLOCK)
    let sum = zeros(BLOCK)
    const whole = Math.floor(beside.length / BLOCK)
    for (let block = 0; block < whole; block++) {
      offset = Uint8Array.from(xored(offset, this.double(ntz(block + 1))))
      sum = Uint8Array.from(xored(sum, ecb(this.key, xored(beside.subarray(block * BLOCK, (block + 1) * BLOCK), offset))))
    }
    const rest = beside.subarray(whole * BLOCK)
    if (rest.length === 0) return sum
    const last = zeros(BLOCK)
    last.set(rest)
    last[rest.length] = 0x80
    return xored(sum, ecb(this.key, xored(last, xored(offset, this.star))))
  }

  /** Null: it was changed, or the key is another one. */
  open(nonce: Uint8Array, beside: Uint8Array, locked: Uint8Array): Uint8Array | null {
    return this.work(nonce, beside, locked.subarray(0, locked.length - TAG_BYTES), locked.subarray(locked.length - TAG_BYTES))
  }

  lock(nonce: Uint8Array, beside: Uint8Array, clear: Uint8Array): Uint8Array {
    return this.work(nonce, beside, clear, null)!
  }

  private work(nonce: Uint8Array, beside: Uint8Array, given: Uint8Array, tag: Uint8Array | null): Uint8Array | null {
    const whole = Math.floor(given.length / BLOCK)
    // a copy, so that it lies where numbers of four bytes can be read
    const text = new Uint8Array(given)
    const offsets = new Uint8Array(whole * BLOCK)
    const offset = this.first(nonce)
    const [now, all] = [wordsOf(offset), wordsOf(offsets)]
    for (let block = 0; block < whole; block++) {
      const add = wordsOf(this.double(ntz(block + 1)))
      for (let i = 0; i < 4; i++) all[block * 4 + i] = now[i]! ^= add[i]!
    }
    const sum = zeros(BLOCK)
    const sums = wordsOf(sum)
    const blocks = new Uint32Array(text.buffer, text.byteOffset, whole * 4)
    const count = (words: Uint32Array) => {
      for (let i = 0; i < words.length; i++) sums[i & 3]! ^= words[i]!
    }
    if (tag === null) count(blocks)
    for (let i = 0; i < blocks.length; i++) blocks[i]! ^= all[i]!
    const made = whole === 0 ? zeros(0) : ecb(this.key, text.subarray(0, whole * BLOCK), tag !== null)
    const words = wordsOf(made)
    for (let i = 0; i < words.length; i++) words[i]! ^= all[i]!
    if (tag !== null) count(words)

    const rest = given.subarray(whole * BLOCK)
    let end: Uint8Array = offset
    let last = zeros(0)
    if (rest.length > 0) {
      end = xored(offset, this.star)
      const pad = ecb(this.key, end)
      last = Uint8Array.from(rest, (byte, i) => byte ^ pad[i]!)
      const clear = tag === null ? rest : last
      clear.forEach((byte, i) => (sum[i]! ^= byte))
      sum[clear.length]! ^= 0x80
    }
    const right = xored(ecb(this.key, xored(sum, xored(end, this.dollar))), this.digestOf(beside))
    if (tag === null) return joined(made, last, right)
    return tag.length === TAG_BYTES && timingSafeEqual(tag, right) ? joined(made, last) : null
  }
}

/** The body of the packet of GnuPG, behind the byte of its version: pieces with a tag each, and one more tag that says where the end is. */
export async function* openPieces(sessionKey: Uint8Array, cipher: number, body: ByteReader): AsyncGenerator<Uint8Array> {
  const [mode, size] = [await body.byte(), await body.byte()]
  if (mode !== 2 || size > 16) throw new ProtectProblem('way_not_offered', 'This message is locked in a form of OpenPGP that is not offered here. Ask its sender to use the usual one.')
  const head = new Uint8Array([0xd4, 1, cipher, mode, size])
  const start = await body.take(15)
  const ocb = new Ocb(sessionKey)
  const piece = 2 ** (size + 6)
  const nonceOf = (index: number): Uint8Array => {
    const nonce = start.slice()
    number(index, 8).forEach((byte, i) => (nonce[7 + i]! ^= byte))
    return nonce
  }
  let held: Uint8Array = zeros(0)
  let [index, total] = [0, 0]
  for (;;) {
    // the last tag stands behind the last piece, so a piece is one only when more comes
    const wanted = piece + 2 * TAG_BYTES
    const parts = [held]
    let has = held.length
    while (has < wanted) {
      const more = await body.some(wanted - has)
      if (more === null) break
      parts.push(more)
      has += more.length
    }
    const all = joined(...parts)
    const isLast = has < wanted || (await body.atEnd())
    const locked = isLast ? all.subarray(0, Math.max(0, all.length - TAG_BYTES)) : all.subarray(0, piece + TAG_BYTES)
    if (locked.length > 0 || !isLast) {
      if (locked.length < TAG_BYTES || locked.length > piece + TAG_BYTES) throw cannotOpen('message')
      const clear = ocb.open(nonceOf(index), joined(head, number(index, 8)), locked)
      if (clear === null) throw cannotOpen('message')
      index++
      total += clear.length
      yield clear
    }
    held = all.slice(locked.length)
    if (!isLast) continue
    if (held.length !== TAG_BYTES || ocb.open(nonceOf(index), joined(head, number(index, 8), number(total, 8)), held) === null) throw cannotOpen('message')
    return
  }
}

const WRAP = new Uint8Array(8).fill(0xa6)
/** AES Key Wrap. */
export function wrapped(key: Uint8Array, clear: Uint8Array): Uint8Array {
  const parts = clear.length / 8
  let first = WRAP.slice()
  const rest = new Uint8Array(clear)
  for (let round = 0; round < 6; round++) {
    for (let part = 0; part < parts; part++) {
      const block = ecb(key, joined(first, rest.subarray(part * 8, part * 8 + 8)))
      first = Uint8Array.from(xored(block.subarray(0, 8), number(round * parts + part + 1, 8)))
      rest.set(block.subarray(8), part * 8)
    }
  }
  return joined(first, rest)
}
/** Null: another key has wrapped it. */
export function unwrapped(key: Uint8Array, locked: Uint8Array): Uint8Array | null {
  if (locked.length % 8 !== 0 || locked.length < 24) return null
  const parts = locked.length / 8 - 1
  let first = locked.subarray(0, 8)
  const rest = new Uint8Array(locked.subarray(8))
  for (let round = 5; round >= 0; round--) {
    for (let part = parts - 1; part >= 0; part--) {
      const block = ecb(key, joined(xored(first, number(round * parts + part + 1, 8)), rest.subarray(part * 8, part * 8 + 8)), true)
      first = block.subarray(0, 8)
      rest.set(block.subarray(8), part * 8)
    }
  }
  return timingSafeEqual(first, WRAP) ? rest : null
}
