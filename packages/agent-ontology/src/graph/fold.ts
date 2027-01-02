/** Groups that somebody folded (GRF-1): each is one box that says how many are in it, and its lines to the same box are one with a number. Pure. */
import type { Graph, GraphBox, GraphGroup, GraphLine } from './graph.ts'

export interface FoldedLine extends GraphLine {
  /** It stands for so many lines. */
  count: number
}
export interface Folded {
  /** Those that are in no folded group. */
  boxes: GraphBox[]
  /** `count`: the entries in it, with what stands in its boxes and the links that go out from them. */
  groups: Array<GraphGroup & { key: string; isFolded: boolean; count: number }>
  /** An end of a line is a box, or the key of a folded group. */
  lines: FoldedLine[]
}
/** No entry has such a key: the kinds of entries are known. */
export const groupKey = (name: string): string => `group/${name}`

export function foldedOf({ boxes, lines }: Graph, groups: readonly GraphGroup[], folded: readonly string[]): Folded {
  const closed = new Set(folded)
  const out = new Map<string, number>()
  for (const { from, entry } of groups.length > 0 ? lines : []) if (entry) out.set(from, (out.get(from) ?? 0) + 1)
  const all = groups.map((group) => ({ ...group, key: groupKey(group.name), isFolded: closed.has(group.name), count: group.boxes.reduce((sum, { key, parts }) => sum + 1 + parts.length + (out.get(key) ?? 0), 0) }))
  const inside = new Map(all.flatMap(({ key, isFolded, boxes: own }) => (isFolded ? own.map((box) => [box.key, key] as const) : [])))
  if (inside.size === 0) return { boxes, groups: all, lines: lines.map((line) => ({ ...line, count: 1 })) }
  const own: FoldedLine[] = []
  const joined = new Map<string, FoldedLine>()
  for (const line of lines) {
    const [from, to] = [inside.get(line.from) ?? line.from, inside.get(line.to) ?? line.to]
    if (from === line.from && to === line.to) {
      own.push({ ...line, count: 1 })
      continue
    }
    if (from === to) continue
    const key = from < to ? `${from} ${to}` : `${to} ${from}`
    const there = joined.get(key)
    if (!there) joined.set(key, { key: line.key, kind: line.kind, from, to, ...(line.word !== undefined && { word: line.word }), state: line.state, ...(line.entry && { entry: line.entry }), nth: 0, of: 1, count: 1 })
    else {
      // one that is approved makes the whole line one, and one with a word of its own is more than a number that speaks about something
      const { state, kind } = line.state === 'approved' ? line : there
      joined.set(key, { key, kind: kind === 'link' || there.kind === 'link' ? 'link' : kind, from: there.from, to: there.to, state, nth: 0, of: 1, count: there.count + 1 })
    }
  }
  return { boxes: boxes.filter(({ key }) => !inside.has(key)), groups: all, lines: [...own, ...joined.values()] }
}
