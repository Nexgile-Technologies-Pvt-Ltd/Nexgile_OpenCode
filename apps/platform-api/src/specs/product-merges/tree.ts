/**
 * RPL-8: the feature tree of the target as the choices make it. A row that is taken from a side stands where it stood there:
 * below the nearest feature above it whose row is in the tree too, whichever side that row is taken from. A row that is
 * built new stands where its first side had it. Pure.
 */
import { FEATURE_TREE_MAX_DEPTH, type MergeChoice, type MergeSide } from '@nexgile/platform-client'

export interface TreeFeature {
  id: string
  side: MergeSide
  title: string
  position: number
  /** The features above it in its product, the nearest first, by their ids. */
  aboveIds: readonly string[]
  gone: boolean
}
export interface TreeRow {
  id: string
  name: string | null
  choice: MergeChoice | null
  side: MergeSide | null
  features: readonly TreeFeature[]
}
export interface TreeNode {
  row: string
  name: string
  level: number
  parent: string | null
  side: MergeSide | null
}

const ORDER: Readonly<Record<MergeSide, number>> = { a: 0, b: 1, c: 2 }
export const inOrder = (a: Pick<TreeFeature, 'side' | 'position'>, b: Pick<TreeFeature, 'side' | 'position'>): number => ORDER[a.side] - ORDER[b.side] || a.position - b.position

/** The feature that says how a row is called and where it stands: of the side it is taken from, else of its first side; one that is still there first. */
export function leading<F extends Pick<TreeFeature, 'side' | 'position' | 'gone'>>(row: { side: MergeSide | null; features: readonly F[] }): F | undefined {
  const mine = row.side === null ? [] : row.features.filter((f) => f.side === row.side)
  return [...(mine.length > 0 ? mine : row.features)].sort((a, b) => Number(a.gone) - Number(b.gone) || inOrder(a, b))[0]
}
export const nameOfRow = (row: TreeRow): string => row.name ?? leading(row)?.title ?? ''

/** `above`: the levels that the target's folder takes. */
export function targetTree(rows: readonly TreeRow[], above = 0): TreeNode[] {
  const inTree = rows.filter((r) => (r.choice === 'side' || r.choice === 'new') && r.features.length > 0)
  const rowOf = new Map(inTree.flatMap((r) => r.features.map((f) => [f.id, r.id] as const)))
  const lead = new Map(inTree.map((r) => [r.id, leading(r)!]))
  const parent = new Map<string, string | null>()
  /** Whether `row` stands somewhere below `of`, as far as places are given. */
  const below = (row: string, of: string) => {
    for (let at: string | null | undefined = row; at; at = parent.get(at)) if (at === of) return true
    return false
  }
  const depthOf = (row: string | null) => {
    let n = 0
    for (let at: string | null | undefined = row; at; at = parent.get(at)) n++
    return n
  }
  const ordered = inTree.toSorted((a, b) => inOrder(lead.get(a.id)!, lead.get(b.id)!))
  // the top of each product first, so that a parent has its place before what is below it asks for one
  const levelOf = (id: string) => lead.get(id)!.aboveIds.length
  for (const row of ordered.toSorted((a, b) => levelOf(a.id) - levelOf(b.id))) {
    // two products can have two features the other way round: the one that is placed first stays above
    const candidates = lead.get(row.id)!.aboveIds.flatMap((id) => rowOf.get(id) ?? []).filter((id) => id !== row.id && !below(id, row.id))
    parent.set(row.id, candidates.find((id) => above + depthOf(id) < FEATURE_TREE_MAX_DEPTH) ?? null)
  }
  // a branch that was put below a deeper one can pass the last level: its features go up until they fit
  for (let moved = true; moved; ) {
    moved = false
    for (const row of ordered) {
      const up = parent.get(row.id)
      if (up && above + depthOf(row.id) > FEATURE_TREE_MAX_DEPTH) {
        parent.set(row.id, parent.get(up) ?? null)
        moved = true
      }
    }
  }
  const children = Map.groupBy(ordered, (r) => parent.get(r.id) ?? null)
  const out: TreeNode[] = []
  const walk = (of: string | null, level: number) => {
    for (const r of children.get(of) ?? []) {
      out.push({ row: r.id, name: nameOfRow(r), level, parent: of, side: r.side })
      walk(r.id, level + 1)
    }
  }
  walk(null, 1)
  return out
}
