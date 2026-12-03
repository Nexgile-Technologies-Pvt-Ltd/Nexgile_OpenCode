/**
 * Incremental SHA-256 (FIPS 180-4) for the browser's upload hash (WEB-14, `hash.ts`).
 *
 * `crypto.subtle.digest` needs the whole file in one buffer, and `@noble/hashes` measured about 55 MB/s
 * in Chromium on the local stack, half of the issue's 100 MB/s. This one keeps the eight working
 * words in local variables, reads each block's words straight from the bytes, and compresses at
 * most 64 KiB per call, so V8 optimises the loop early in a fresh worker: about 150 to 180 MB/s for
 * a 90 MB file in the same Chromium. Tests compare it with `node:crypto` for every length up to
 * 300 bytes, every split of the input, and a hash past 2^32 bits.
 */

/** The first 32 bits of the fractional parts of the cube roots of the first 64 primes. */
const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** The first 32 bits of the fractional parts of the square roots of the first 8 primes. */
const INITIAL = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]

/** Bytes compressed per call: short enough for V8 to optimise the loop early. */
const RUN_BYTES = 64 * 1024

/** The message schedule, shared: the hash runs to completion on one thread. */
const W = new Int32Array(64)

/** Compresses the whole 64-byte blocks of `bytes[pos, pos + len)` into `state`; answers where it stopped. */
function compress(state: Int32Array, bytes: Uint8Array, pos: number, len: number): number {
  let h0 = state[0]! | 0
  let h1 = state[1]! | 0
  let h2 = state[2]! | 0
  let h3 = state[3]! | 0
  let h4 = state[4]! | 0
  let h5 = state[5]! | 0
  let h6 = state[6]! | 0
  let h7 = state[7]! | 0
  while (len >= 64) {
    for (let i = 0; i < 16; i++) {
      const j = pos + i * 4
      W[i] = (bytes[j]! << 24) | (bytes[j + 1]! << 16) | (bytes[j + 2]! << 8) | bytes[j + 3]!
    }
    for (let i = 16; i < 64; i++) {
      const x = W[i - 2]!
      const y = W[i - 15]!
      const s1 = ((x >>> 17) | (x << 15)) ^ ((x >>> 19) | (x << 13)) ^ (x >>> 10)
      const s0 = ((y >>> 7) | (y << 25)) ^ ((y >>> 18) | (y << 14)) ^ (y >>> 3)
      W[i] = (((s1 + W[i - 7]!) | 0) + ((s0 + W[i - 16]!) | 0)) | 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7
    for (let i = 0; i < 64; i++) {
      const sigma1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const choose = (e & f) ^ (~e & g)
      const t1 = (((sigma1 + choose) | 0) + ((h + ((K[i]! + W[i]!) | 0)) | 0)) | 0
      const sigma0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const majority = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (sigma0 + majority) | 0
      h = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    h0 = (h0 + a) | 0
    h1 = (h1 + b) | 0
    h2 = (h2 + c) | 0
    h3 = (h3 + d) | 0
    h4 = (h4 + e) | 0
    h5 = (h5 + f) | 0
    h6 = (h6 + g) | 0
    h7 = (h7 + h) | 0
    pos += 64
    len -= 64
  }
  state[0] = h0
  state[1] = h1
  state[2] = h2
  state[3] = h3
  state[4] = h4
  state[5] = h5
  state[6] = h6
  state[7] = h7
  return pos
}

export interface Sha256 {
  /** Adds bytes; any number of calls, of any length. */
  update(bytes: Uint8Array): Sha256
  /** The digest as lower-case hex; the hash takes no more bytes after it. */
  hex(): string
}

/** A new incremental SHA-256. */
export function createSha256(): Sha256 {
  const state = new Int32Array(INITIAL)
  // A block's worth of bytes waiting for the rest of the block
  const pending = new Uint8Array(64)
  let pendingLength = 0
  let total = 0
  let done = false
  const hash: Sha256 = {
    update(bytes) {
      if (done) throw new Error('The SHA-256 is already finished')
      total += bytes.length
      let pos = 0
      let len = bytes.length
      if (pendingLength > 0) {
        const take = Math.min(64 - pendingLength, len)
        pending.set(bytes.subarray(0, take), pendingLength)
        pendingLength += take
        pos += take
        len -= take
        if (pendingLength === 64) {
          compress(state, pending, 0, 64)
          pendingLength = 0
        }
      }
      while (len >= 64) {
        const end = compress(state, bytes, pos, Math.min(len, RUN_BYTES) & ~63)
        len -= end - pos
        pos = end
      }
      if (len > 0) {
        pending.set(bytes.subarray(pos, pos + len), 0)
        pendingLength = len
      }
      return hash
    },
    hex() {
      if (done) throw new Error('The SHA-256 is already finished')
      done = true
      // The padding: 0x80, zeros, then the message's length in bits as a big-endian 64-bit number
      const bits = total * 8
      const tail = new Uint8Array(pendingLength + 9 <= 64 ? 64 : 128)
      tail.set(pending.subarray(0, pendingLength))
      tail[pendingLength] = 0x80
      const view = new DataView(tail.buffer)
      view.setUint32(tail.length - 8, Math.floor(bits / 0x1_0000_0000))
      view.setUint32(tail.length - 4, bits >>> 0)
      compress(state, tail, 0, tail.length)
      let out = ''
      for (let i = 0; i < 8; i++) out += (state[i]! >>> 0).toString(16).padStart(8, '0')
      return out
    },
  }
  return hash
}
