/** SHA-256 without the one of the browser, which is not there in a page that came without encryption. */
export const FIRST = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
/** The first 32 bits behind the point of the cube roots of the first 64 prime numbers. */
const K = (() => {
  const found: number[] = []
  for (let n = 2; found.length < 64; n++) {
    let isPrime = true
    for (let by = 2; by * by <= n; by++) if (n % by === 0) isPrime = false
    if (isPrime) found.push(Math.floor((Math.cbrt(n) % 1) * 2 ** 32) | 0)
  }
  return Int32Array.from(found)
})()

const W = new Int32Array(64)
/** One block of 16 words. */
export function mix(state: Int32Array, block: Int32Array, at: number): void {
  for (let i = 0; i < 16; i++) W[i] = block[at + i]!
  for (let i = 16; i < 64; i++) {
    const [x, y] = [W[i - 15]!, W[i - 2]!]
    W[i] = (W[i - 16]! + W[i - 7]! + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10)) | 0
  }
  let [a, b, c, d, e, f, g, h] = state as unknown as [number, number, number, number, number, number, number, number]
  for (let i = 0; i < 64; i++) {
    const one = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i]! + W[i]!) | 0
    const two = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0
    h = g
    g = f
    f = e
    e = (d + one) | 0
    d = c
    c = b
    b = a
    a = (one + two) | 0
  }
  const next = [a, b, c, d, e, f, g, h]
  for (let i = 0; i < 8; i++) state[i] = (state[i]! + next[i]!) | 0
}

/** So long it counts at a time, so that the page answers to every key and every touch in between. */
const AT_ONCE_MS = 12

/** The digest of these bytes, in small letters as the Runtime writes it. A file of 100 MB takes a second or two. */
export async function sha256Of(bytes: Uint8Array): Promise<string> {
  const state = Int32Array.from(FIRST)
  const block = new Int32Array(16)
  const take = (from: Uint8Array, at: number): void => {
    for (let i = 0; i < 16; i++) block[i] = from[at + i * 4]! << 24 | from[at + i * 4 + 1]! << 16 | from[at + i * 4 + 2]! << 8 | from[at + i * 4 + 3]!
    mix(state, block, 0)
  }
  const whole = bytes.length - bytes.length % 64
  let until = performance.now() + AT_ONCE_MS
  for (let at = 0; at < whole; at += 64) {
    take(bytes, at)
    if (at % 65_536 !== 0 || performance.now() < until) continue
    await new Promise((done) => setTimeout(done))
    until = performance.now() + AT_ONCE_MS
  }
  const end = new Uint8Array(bytes.length % 64 < 56 ? 64 : 128)
  end.set(bytes.subarray(whole))
  end[bytes.length - whole] = 0x80
  const sign = new DataView(end.buffer)
  sign.setUint32(end.length - 8, Math.floor(bytes.length / 2 ** 29))
  sign.setUint32(end.length - 4, bytes.length * 8 % 2 ** 32)
  for (let at = 0; at < end.length; at += 64) take(end, at)
  return [...state].map((word) => (word >>> 0).toString(16).padStart(8, '0')).join('')
}
