/**
 * Two versions of a text laid side by side, block by block: a Word file that came back beside the document (SGN-3.3), and a
 * page of Confluence that somebody edited beside the page as it was published (SRC-18).
 */

/** Where a block of the file is now: the block that says the same, or the gaps of the document it can only be in. */
export type Counterpart = { same: number } | { between: [number, number][] }

/**
 * Lays the file's blocks beside the document's. A fingerprint that is once in both is a fixed point, wherever it moved
 * to; from each, equal neighbours are paired both ways. What is left is in the gap behind the block before it, or in the
 * one before the block behind it.
 */
export function alignBlocks(file: readonly string[], live: readonly string[]): Counterpart[] {
  const placesOf = (list: readonly string[]) => {
    const places = new Map<string, number[]>()
    for (const [i, print] of list.entries()) {
      const known = places.get(print)
      if (known) known.push(i)
      else places.set(print, [i])
    }
    return places
  }
  const [inFile, inLive] = [placesOf(file), placesOf(live)]
  const pairs = new Array<number>(file.length).fill(-1)
  const taken = new Array<boolean>(live.length).fill(false)
  const pair = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= file.length || j >= live.length || pairs[i] !== -1 || taken[j] || file[i] !== live[j]) return false
    pairs[i] = j
    return (taken[j] = true)
  }
  for (const [print, [i, more]] of inFile) {
    const there = inLive.get(print)
    if (more === undefined && there?.length === 1) pair(i!, there[0]!)
  }
  const fixed = pairs.flatMap((j, i) => (j >= 0 ? [i] : []))
  for (const i of fixed) for (let n = 1; pair(i + n, pairs[i]! + n); ) n++
  for (const i of fixed) for (let n = 1; pair(i - n, pairs[i]! - n); ) n++
  // the ends hold on to the ends of the document
  for (let i = 0; pair(i, i); ) i++
  for (let n = 1; pair(file.length - n, live.length - n); ) n++

  // the next and the previous taken block of the document, for each of its places
  const [next, previous] = [new Array<number>(live.length + 1).fill(live.length), new Array<number>(live.length + 1).fill(-1)]
  for (let j = live.length - 1; j >= 0; j--) next[j] = taken[j] ? j : next[j + 1]!
  for (let j = 1; j <= live.length; j++) previous[j] = taken[j - 1] ? j - 1 : previous[j - 1]!
  const behind = new Array<number>(file.length)
  for (let i = file.length - 1, j = live.length; i >= 0; i--) {
    behind[i] = j
    if (pairs[i]! >= 0) j = pairs[i]!
  }
  let before = -1
  return pairs.map((j, i): Counterpart => {
    if (j >= 0) {
      before = j
      return { same: j }
    }
    const gap = (from: number, to: number): [number, number][] => (from < to ? [[from, to]] : [])
    const between = gap(before + 1, next[before + 1]!)
    const other = gap(previous[behind[i]!]! + 1, behind[i]!)
    if (other[0] && other[0][1] !== between[0]?.[1]) between.push(...other)
    // the first there that says the same, in their order
    const same = inLive.get(file[i]!)?.find((k) => !taken[k] && between.some(([from, to]) => k >= from && k < to))
    if (same === undefined) return { between }
    taken[same] = true
    before = same
    return { same }
  })
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]|[\p{L}\p{N}]+/gu) ?? []

/** How much of their words two texts share, from 0 to 1. */
export function likeness(a: string, b: string): number {
  const [left, right] = [wordsOf(a), wordsOf(b)]
  if (left.length === 0 || right.length === 0) return 0
  const count = new Map<string, number>()
  for (const word of left) count.set(word, (count.get(word) ?? 0) + 1)
  let shared = 0
  for (const word of right) {
    const n = count.get(word) ?? 0
    if (n === 0) continue
    count.set(word, n - 1)
    shared++
  }
  return (2 * shared) / (left.length + right.length)
}

/** Below this, two blocks at the same place are different ones. */
export const LIKE = 0.4
