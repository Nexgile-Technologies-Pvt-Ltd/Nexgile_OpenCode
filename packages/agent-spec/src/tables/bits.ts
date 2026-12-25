/** Sets of rows or of parts as bits of whole numbers: a table of 1,000 rows is 32 of them. */
export type Bits = Uint32Array<ArrayBuffer>

export const bitsFor = (count: number): Bits => new Uint32Array(Math.ceil(count / 32))

export function allOf(count: number): Bits {
  const bits = bitsFor(count).fill(0xffffffff)
  if (count % 32 !== 0) bits[bits.length - 1] = 2 ** (count % 32) - 1
  return bits
}

export const setBit = (bits: Bits, at: number): void => {
  bits[at >>> 5]! |= 1 << (at & 31)
}
export const hasBit = (bits: Bits, at: number): boolean => (bits[at >>> 5]! & (1 << (at & 31))) !== 0

// loops, because `map` of a typed array takes ten times as long in Bun and Safari, and a search calls these a million times
export function and(a: Bits, b: Bits): Bits {
  const result: Bits = new Uint32Array(a.length)
  for (let index = 0; index < a.length; index++) result[index] = a[index]! & b[index]!
  return result
}
export function or(a: Bits, b: Bits): Bits {
  const result: Bits = new Uint32Array(a.length)
  for (let index = 0; index < a.length; index++) result[index] = a[index]! | b[index]!
  return result
}
export function without(a: Bits, b: Bits): Bits {
  const result: Bits = new Uint32Array(a.length)
  for (let index = 0; index < a.length; index++) result[index] = a[index]! & ~b[index]!
  return result
}

export function isEmpty(bits: Bits): boolean {
  for (let index = 0; index < bits.length; index++) if (bits[index] !== 0) return false
  return true
}
export function isWithin(small: Bits, large: Bits): boolean {
  for (let index = 0; index < small.length; index++) if ((small[index]! & ~large[index]!) !== 0) return false
  return true
}

export function countBits(bits: Bits): number {
  let count = 0
  for (let word of bits) {
    word -= (word >>> 1) & 0x55555555
    word = (word & 0x33333333) + ((word >>> 2) & 0x33333333)
    count += Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
  }
  return count
}

/** The places that are in the set, from the first to the last. */
export function* placesOf(bits: Bits): Generator<number> {
  for (let index = 0; index < bits.length; index++) {
    for (let word = bits[index]!; word !== 0; word &= word - 1) yield index * 32 + (31 - Math.clz32(word & -word))
  }
}

/** The set as a short text, to find it again in a map. */
export function keyOf(bits: Bits): string {
  let key = ''
  for (const word of bits) key += String.fromCharCode(word & 0xffff, word >>> 16)
  return key
}
