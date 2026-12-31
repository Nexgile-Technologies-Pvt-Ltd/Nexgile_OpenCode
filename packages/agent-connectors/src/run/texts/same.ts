/** Which entries of two lists are the same, in their order: for the lines of two versions, and for the blocks of a page before and after a change. */

/** Above so many comparisons only what is there once in both holds the two together. Between two such entries they are compared again. */
const MOST_COMPARED = 2_000_000

/** Pairs of places, the first in `before` and the second in `after`. Both grow. */
export function sameIn(before: readonly string[], after: readonly string[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = []
  between(before, after, 0, before.length, 0, after.length, pairs)
  return pairs
}

function between(a: readonly string[], b: readonly string[], fromA: number, toA: number, fromB: number, toB: number, pairs: Array<[number, number]>): void {
  while (fromA < toA && fromB < toB && a[fromA] === b[fromB]) pairs.push([fromA++, fromB++])
  let same = 0
  while (toA - same > fromA && toB - same > fromB && a[toA - same - 1] === b[toB - same - 1]) same++
  const [endA, endB] = [toA - same, toB - same]
  if (fromA < endA && fromB < endB) {
    if ((endA - fromA) * (endB - fromB) <= MOST_COMPARED) longest(a, b, fromA, endA, fromB, endB, pairs)
    else {
      let [lastA, lastB] = [fromA, fromB]
      for (const [atA, atB] of anchors(a, b, fromA, endA, fromB, endB)) {
        // what is alike right before an anchor belongs to it, and never costs a comparison of everything
        between(a, b, lastA, atA, lastB, atB, pairs)
        pairs.push([atA, atB])
        ;[lastA, lastB] = [atA + 1, atB + 1]
      }
      if (lastA > fromA) between(a, b, lastA, endA, lastB, endB, pairs)
    }
  }
  for (let at = 0; at < same; at++) pairs.push([endA + at, endB + at])
}

/** The longest list that both have, by comparing each with each. */
function longest(a: readonly string[], b: readonly string[], fromA: number, toA: number, fromB: number, toB: number, pairs: Array<[number, number]>): void {
  const [rows, width] = [toA - fromA, toB - fromB + 1]
  const lengths = new Uint32Array((rows + 1) * width)
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = width - 2; j >= 0; j--) {
      lengths[i * width + j] = a[fromA + i] === b[fromB + j] ? lengths[(i + 1) * width + j + 1]! + 1 : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!)
    }
  }
  for (let i = 0, j = 0; i < rows && j < width - 1;) {
    if (a[fromA + i] === b[fromB + j]) pairs.push([fromA + i++, fromB + j++])
    else if (lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!) i++
    else j++
  }
}

/** What is there exactly once in both, in the longest order that both have. */
function anchors(a: readonly string[], b: readonly string[], fromA: number, toA: number, fromB: number, toB: number): Array<[number, number]> {
  const seen = new Map<string, { a: number; b: number }>()
  for (let at = fromA; at < toA; at++) seen.set(a[at]!, { a: seen.has(a[at]!) ? -1 : at, b: -1 })
  for (let at = fromB; at < toB; at++) {
    const found = seen.get(b[at]!)
    if (found) found.b = found.b === -1 ? at : -2
  }
  const once = [...seen.values()].filter((one) => one.a >= 0 && one.b >= 0).sort((one, other) => one.a - other.a)
  // the longest run of places in `b` that only grow
  const ends: number[] = []
  const before = new Array<number>(once.length).fill(-1)
  once.forEach((one, index) => {
    let [low, high] = [0, ends.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (once[ends[middle]!]!.b < one.b) low = middle + 1
      else high = middle
    }
    if (low > 0) before[index] = ends[low - 1]!
    ends[low] = index
  })
  const all: Array<[number, number]> = []
  for (let at = ends.at(-1) ?? -1; at !== -1; at = before[at]!) all.push([once[at]!.a, once[at]!.b])
  return all.reverse()
}
