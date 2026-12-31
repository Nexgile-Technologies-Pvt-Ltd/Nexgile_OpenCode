/** Vectors as those of texts lie: each topic is a cloud of its own. The same number gives the same ones, so what is nearest can be worked out here, too. */

/** What a model writes for a text needs about so many directions, however many numbers it has. */
const DIRECTIONS = 40
const TOPICS = 200

export interface Vectors {
  /** The parts, one after the other. */
  part(at: number): Float32Array
  /** A question near one of them. */
  question(): Float32Array
}
export function vectorsOf(size: number, seed = 2130): Vectors {
  // https://en.wikipedia.org/wiki/Linear_congruential_generator, with the numbers of Numerical Recipes: enough to be spread, and the same everywhere
  let state = seed
  const one = (): number => (state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - one())) * Math.cos(2 * Math.PI * one())
  const list = (length: number, of: () => number): Float32Array => Float32Array.from({ length }, of)
  const directions = Array.from({ length: Math.min(DIRECTIONS, size) }, () => list(size, gauss))
  const topics = Array.from({ length: TOPICS }, () => list(directions.length, gauss))
  const near = (at: Float32Array, by: number): Float32Array => at.map((each) => each + by * gauss())
  const vectorOf = (inside: Float32Array): Float32Array => {
    const vector = list(size, () => 0.3 * gauss())
    for (const [n, direction] of directions.entries()) for (let i = 0; i < size; i++) vector[i]! += inside[n]! * direction[i]!
    const length = Math.hypot(...vector)
    return vector.map((each) => each / length)
  }
  const made: Float32Array[] = []
  return {
    part: (at) => {
      while (made.length <= at) made.push(vectorOf(near(topics[made.length % TOPICS]!, 0.4)))
      return made[at]!
    },
    question: () => vectorOf(near(topics[Math.floor(one() * TOPICS)]!, 0.4)),
  }
}

export function likeness(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!
  return sum
}
