/**
 * REG-2: pairs of files that agree become groups of near-copies. Files whose texts agree in 60 of 100 are in one group;
 * from 40 on they are when their names say that they are versions of one document (names.ts). A group is whatever these
 * pairs connect, so the versions of a document that changed a lot over the years stay together. Pure.
 */
import { namesAlike } from './names.ts'

/** From this agreement on two files are near-copies, whatever they are called. */
export const SAME_TEXT_PERCENT = 60
/** From this agreement on a pair is kept: near-copies when their names are alike. */
export const LEAST_PERCENT = 40

export interface SimilarPair {
  a: { id: string; name: string }
  b: { id: string; name: string }
  /** 0 to 100. */
  agreement: number
}

export const isNearCopy = (p: SimilarPair): boolean => p.agreement >= SAME_TEXT_PERCENT || (p.agreement >= LEAST_PERCENT && namesAlike(p.a.name, p.b.name))

/** The ids of each group, the largest group first. */
export function groupsOf(pairs: readonly SimilarPair[]): string[][] {
  const parent = new Map<string, string>()
  const root = (id: string): string => {
    let at = id
    while (parent.get(at) !== at) {
      parent.set(at, parent.get(parent.get(at)!)!)
      at = parent.get(at)!
    }
    return at
  }
  for (const pair of pairs) {
    if (!isNearCopy(pair)) continue
    for (const { id } of [pair.a, pair.b]) if (!parent.has(id)) parent.set(id, id)
    parent.set(root(pair.a.id), root(pair.b.id))
  }
  const groups = new Map<string, string[]>()
  for (const id of parent.keys()) {
    const top = root(id)
    const group = groups.get(top)
    if (group) group.push(id)
    else groups.set(top, [id])
  }
  return [...groups.values()].sort((a, b) => b.length - a.length)
}
