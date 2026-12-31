/**
 * The riddle of the Runtime (`packages/agent-runtime/src/public-agents/riddle.ts`): a number behind a text with which its SHA-256 begins with so
 * many zeros. The browser's own SHA-256 is not there in a page of a website with only http around it, and one call of it for each number would take longer
 * than to count here.
 */
const FIRST = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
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
function mix(state: Int32Array, block: Int32Array, at: number): void {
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

/** The digest of a text of the letters of ASCII, as eight numbers of 32 bits. */
export function sha256(text: string): Int32Array {
  const blocks = new Int32Array(((text.length + 8) >> 6 << 4) + 16)
  for (let i = 0; i < text.length; i++) blocks[i >> 2] = blocks[i >> 2]! | text.charCodeAt(i) << (24 - i % 4 * 8)
  blocks[text.length >> 2] = blocks[text.length >> 2]! | 0x80 << (24 - text.length % 4 * 8)
  blocks[blocks.length - 1] = text.length * 8
  const state = Int32Array.from(FIRST)
  for (let at = 0; at < blocks.length; at += 16) mix(state, blocks, at)
  return state
}

const zerosOf = (digest: Int32Array): number => {
  let zeros = 0
  for (const word of digest) {
    zeros += Math.clz32(word)
    if (word !== 0) break
  }
  return zeros
}

/** It counts for 12 ms at a time, so that the page answers to every key and every touch in between. */
export async function solve({ text, bits }: { text: string; bits: number }): Promise<{ text: string; answer: string }> {
  for (let n = 0; ; ) {
    const until = performance.now() + 12
    while (performance.now() < until) {
      for (let some = 0; some < 200; some++, n++) if (zerosOf(sha256(`${text}:${n.toString(36)}`)) >= bits) return { text, answer: n.toString(36) }
    }
    await new Promise((done) => setTimeout(done))
  }
}
