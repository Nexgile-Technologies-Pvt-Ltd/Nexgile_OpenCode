/**
 * RPL-8: a merge of products as it is now, with its rows. The features of its sides are the items of their parity plans, so
 * those are brought up to date first. A feature that came into an old product since gets its row here. One that was deleted
 * there stays in its row, marked as gone; one that was moved out of the side before anybody did something with it leaves its
 * row, and a row without features goes.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { viewerOf, type Viewer } from '../parity/reads.ts'
import { syncPlan, type PlanRow } from '../parity/sync.ts'
import { placeFeatures } from './place.ts'
import { deleteRows, documentsOf, readFeatures, readMerge, readRows, readSides, touchMerge, writeFeatures, writeRows, type DocumentRef, type FeatureRow, type ItemOfSide, type MergeRow, type RowRow, type SideRow } from './store.ts'

export interface Side extends SideRow {
  plan: PlanRow
  viewer: Viewer
}
export interface Loaded {
  merge: MergeRow
  sides: Side[]
  rows: RowRow[]
  /** The live features of the target that rows were made into, by their ids. */
  made: Map<string, DocumentRef>
  at: Date
}

/** Whether the row's feature is in the target: its choice stays then, until somebody deletes the feature. */
export const isMade = (l: Pick<Loaded, 'made'>, row: Pick<RowRow, 'featureId'>): boolean => row.featureId !== null && l.made.has(row.featureId)
/** Whether the row's choice was carried out: its feature is there, or its drop was asked for. */
export const isDone = (l: Pick<Loaded, 'made'>, row: Pick<RowRow, 'featureId' | 'madeAt' | 'choice'>): boolean => isMade(l, row) || (row.madeAt !== null && row.choice === 'drop')

export const emptyRow = (id: string): Omit<RowRow, 'features'> => ({
  id,
  version: 1,
  name: null,
  choice: null,
  side: null,
  reason: null,
  ownerId: null,
  decidedBy: null,
  decidedAt: null,
  difference: null,
  differenceRules: [],
  differenceFrom: null,
  differenceBy: null,
  differenceAt: null,
  proposal: null,
  featureId: null,
  madeAt: null,
})

/** The features above each one, the nearest first: a tree in its order, by the depths. */
function aboves(items: readonly ItemOfSide[]): Map<string, ItemOfSide[]> {
  const out = new Map<string, ItemOfSide[]>()
  for (const [, mine] of Map.groupBy(items, (i) => i.side)) {
    const path: ItemOfSide[] = []
    for (const i of mine) {
      // one that is gone is listed after the tree, below nothing
      if (i.gone) {
        out.set(i.itemId, [])
        continue
      }
      while (path.length > 0 && path.at(-1)!.depth >= i.depth) path.pop()
      out.set(i.itemId, path.toReversed())
      path.push(i)
    }
  }
  return out
}

export async function loadMerge(tx: OrgTx, actor: { userId: string }, projectId: string, mergeId: string, opts: { enabled: boolean; now: number; lock?: boolean }): Promise<Loaded> {
  let merge = await readMerge(tx, projectId, mergeId)
  if (!merge) throw new ApiError('not_found')
  const at = new Date(opts.now)
  const sides: Side[] = []
  for (const s of await readSides(tx, merge.id)) {
    const plan = await syncPlan(tx, projectId, s.planId, at, { lock: opts.lock })
    if (plan) sides.push({ ...s, plan, viewer: await viewerOf(tx, plan, { userId: actor.userId }, opts.enabled) })
  }
  // the lists of the sides before the merge: whoever only opens it brings them up to date, and may have to write rows then
  const held = async () => {
    const now = await readMerge(tx, projectId, mergeId, { lock: true })
    if (!now) throw new ApiError('not_found')
    return now
  }
  if (opts.lock) merge = await held()
  let items = await readFeatures(tx, sides)
  let rows = await readRows(tx, merge.id)
  const used = new Set(items.map((i) => i.rowId))
  if (used.has(null) || rows.some((r) => !used.has(r.id))) {
    // held for writing, and read again: somebody else may have done it a moment ago
    if (!opts.lock) merge = await held()
    items = await readFeatures(tx, sides)
    rows = await readRows(tx, merge.id)
    const above = aboves(items)
    const placeable = (i: ItemOfSide) => ({ side: i.side, title: i.title, above: above.get(i.itemId)!.map((a) => a.title).reverse() })
    const loose = items.filter((i) => i.rowId === null)
    const ofRow = Map.groupBy(items, (i) => i.rowId)
    const placed = placeFeatures(rows.map((r) => ({ open: r.choice === null && r.featureId === null, features: (ofRow.get(r.id) ?? []).map(placeable) })), loose.map(placeable))
    const fresh = Array.from({ length: Math.max(0, ...placed.map((n) => n + 1 - rows.length)) }, () => emptyRow(Bun.randomUUIDv7()))
    const all = [...rows, ...fresh]
    // what was said of a row was said of the features it had
    const grown = [...new Set(placed.filter((n) => n < rows.length))].map((n) => ({ ...rows[n]!, version: rows[n]!.version + 1, proposal: null }))
    await writeRows(tx, merge, [...grown, ...fresh], at)
    await writeFeatures(tx, merge, loose.map((i, n) => ({ id: Bun.randomUUIDv7(), rowId: all[placed[n]!]!.id, side: i.side, itemId: i.itemId, customers: null, since: null, risk: null, cost: null })))
    const before = rows.length
    await deleteRows(tx, merge.id, rows.filter((r, n) => !ofRow.has(r.id) && !placed.includes(n)).map((r) => r.id))
    if (before > 0) merge = await touchMerge(tx, merge, at)
    items = await readFeatures(tx, sides)
    rows = await readRows(tx, merge.id)
  }
  const above = aboves(items)
  const idOf = new Map(items.map((i) => [i.itemId, i.id!]))
  const features = items.map((i): FeatureRow => ({ ...i, id: i.id!, rowId: i.rowId!, above: above.get(i.itemId)!.map((a) => ({ id: idOf.get(a.itemId)!, title: a.title })) }))
  const byRow = Map.groupBy(features, (f) => f.rowId)
  const place = new Map(features.map((f, n) => [f.id, n]))
  const full = rows.map((r): RowRow => ({ ...r, features: byRow.get(r.id) ?? [] })).sort((a, b) => place.get(a.features[0]!.id)! - place.get(b.features[0]!.id)!)
  return { merge, sides, rows: full, made: await documentsOf(tx, rows.flatMap((r) => r.featureId ?? [])), at }
}
