/**
 * Lists of words in little space: first names, family names, and words that are no names. Each list is a row of bits in which a word sets
 * seven (a Bloom filter): a word of the list is always found, and about one in a hundred others is taken for one.
 */

const FIRST = 0x811c9dc5
/** FNV-1a: goes on with `hash` through another text, so `through(through(FIRST, 'a'), 'b')` is the one of `ab`, and nobody has to write `ab`. */
export function through(hash: number, text: string): number {
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash
}
/** The last mix, so that similar texts lie far apart. */
export function mixed(hash: number): number {
  hash ^= hash >>> 15
  hash = Math.imul(hash, 0x2c1b3c6d)
  hash ^= hash >>> 12
  return hash >>> 0
}
/** The same in the program and in the training. */
export const hashOf = (text: string, seed = FIRST): number => mixed(through(seed, text))
export const beginOf = (text: string): number => through(FIRST, text)

const BITS_FOR_ONE = 10
const TIMES = 7

export class KnownWords {
  constructor(readonly bits: Uint8Array) {}

  static of(words: Iterable<string>, count: number): KnownWords {
    const known = new KnownWords(new Uint8Array(Math.max(8, Math.ceil((count * BITS_FOR_ONE) / 8))))
    for (const word of words) known.each(word, (byte, bit) => ((known.bits[byte]! |= bit), true))
    return known
  }

  has(word: string): boolean {
    return this.each(word, (byte, bit) => (this.bits[byte]! & bit) !== 0)
  }

  private each(word: string, go: (byte: number, bit: number) => boolean): boolean {
    const size = this.bits.length * 8
    const first = hashOf(word)
    const step = hashOf(word, 0x9747b28c) | 1
    for (let i = 0; i < TIMES; i++) {
      const at = ((first + Math.imul(step, i)) >>> 0) % size
      if (!go(at >> 3, 1 << (at & 7))) return false
    }
    return true
  }
}
