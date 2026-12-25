/** Comparing values as they stand in a file. */
import type { Json } from '../schema/values.ts'

export function equal(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => equal(item, b[index]))
  const names = Object.keys(a).filter((name) => a[name] !== undefined)
  return names.length === Object.keys(b).filter((name) => b[name] !== undefined).length && names.every((name) => Object.hasOwn(b, name) && equal(a[name], b[name]))
}

/** The same text for the same value, whatever the order of its fields. */
export function canonical(value: Json | undefined, without?: string): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? ''
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(',')}]`
  const names = Object.keys(value).filter((name) => value[name] !== undefined && name !== without).sort()
  return `{${names.map((name) => `${JSON.stringify(name)}:${canonical(value[name])}`).join(',')}}`
}

/** Pairs what has the same key on both sides, each once and in the order of the sides. */
export function pairBy<T>(before: readonly T[], after: readonly T[], key: (item: T) => string): { pairs: [T, T][]; removed: T[]; added: T[] } {
  const waiting = new Map<string, T[]>()
  for (const item of before) {
    const same = waiting.get(key(item))
    if (same) same.push(item)
    else waiting.set(key(item), [item])
  }
  const pairs: [T, T][] = []
  const added: T[] = []
  for (const item of after) {
    const found = waiting.get(key(item))?.shift()
    if (found === undefined) added.push(item)
    else pairs.push([found, item])
  }
  const left = new Set([...waiting.values()].flat())
  return { pairs, removed: before.filter((item) => left.has(item)), added }
}

/**
 * The names that changed their place among those that both lists have: the fewest that explain the new order. When two answers are equally
 * short, the names decide, so that the way back names the same ones.
 */
export function movedAmong(before: readonly string[], after: readonly string[]): Set<string> {
  const [a, b] = [before.filter((name) => after.includes(name)), after.filter((name) => before.includes(name))]
  let head = 0
  while (head < a.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)]
  if (x.length === 0) return new Set()
  // longest[i][j]: the most names that keep their order in x from i and y from j
  const width = y.length + 1
  const longest = new Uint16Array((x.length + 1) * width)
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      longest[i * width + j] = x[i] === y[j] ? longest[(i + 1) * width + j + 1]! + 1 : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!)
    }
  }
  const stayed = new Set<string>()
  let [i, j] = [0, 0]
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      stayed.add(x[i]!)
      i++
      j++
      continue
    }
    const [skipX, skipY] = [longest[(i + 1) * width + j]!, longest[i * width + j + 1]!]
    if (skipX > skipY || (skipX === skipY && x[i]! < y[j]!)) i++
    else j++
  }
  return new Set(x.filter((name) => !stayed.has(name)))
}
