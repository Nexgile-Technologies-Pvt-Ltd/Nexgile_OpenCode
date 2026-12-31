/** The shortest way between two things over the facts, whichever way round each of them is said. Pure. */
import { besideOf, type WholeGraph } from './graph.ts'

/** The facts of the way in its order, or null: none leads there. Of several short ones it is always the same. */
export function shortestWay(graph: WholeGraph, start: number, end: number): Array<{ fact: number; isBack: boolean; to: number }> | null {
  const { begin, other, by } = besideOf(graph)
  // from the end, so that the way can be gone from its start
  const far = new Int32Array(graph.ids.length).fill(-1)
  const queue = new Uint32Array(graph.ids.length)
  far[end] = 0
  queue[0] = end
  for (let [read, written] = [0, 1]; read < written && far[start] === -1; read++) {
    const thing = queue[read]!
    for (let i = begin[thing]!; i < begin[thing + 1]!; i++) {
      const next = other[i]!
      if (far[next] !== -1) continue
      far[next] = far[thing]! + 1
      queue[written++] = next
    }
  }
  if (far[start] === -1) return null
  const way: Array<{ fact: number; isBack: boolean; to: number }> = []
  for (let thing = start; thing !== end; thing = way.at(-1)!.to) {
    let best = -1
    for (let i = begin[thing]!; i < begin[thing + 1]!; i++) {
      if (far[other[i]!] !== far[thing]! - 1) continue
      if (best === -1 || other[i]! < other[best]! || (other[i] === other[best] && graph.fact[by[i]!]! < graph.fact[by[best]!]!)) best = i
    }
    way.push({ fact: by[best]!, isBack: graph.from[by[best]!] !== thing, to: other[best]! })
  }
  return way
}
