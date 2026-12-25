/** Chance that is the same everywhere: the generator sfc32, in whole numbers of 32 bits. Not for secrets. */
export interface Random {
  /** The next 32 bits, as a whole number that can be below 0. */
  bits(): number
  /** A number from 0 up to, and never at, 1. */
  share(): number
}

const SIZE = 2 ** 32

export function randomFrom(seed: number): Random {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError(`a seed is a whole number of at least 0, not ${seed}`)
  // `| 0` keeps every number in 32 bits, which engines count with much faster than with others
  let a = seed | 0
  let b = Math.floor(seed / SIZE) | 0
  let c = 0x9e3779b9 | 0
  let count = 1
  const bits = () => {
    const sum = (((a + b) | 0) + count) | 0
    count = (count + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + sum) | 0
    return sum
  }
  // two seeds beside each other begin alike
  for (let i = 0; i < 16; i++) bits()
  return { bits, share: () => (bits() >>> 0) / SIZE }
}
