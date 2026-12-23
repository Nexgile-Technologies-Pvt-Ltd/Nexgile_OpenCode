/**
 * RPL-8: what the agent reads and says of a merge of products (`propose_merge` in mcp/tools), for a person who edits the
 * target and reads every product. What it says waits on the row until a person answers, and chooses nothing.
 */
import type { OrgTx } from '@nexgile/db'
import { mayDecide } from '../parity/service.ts'
import { digestOf } from '../parity/sync.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { checkSaid, mergePage, type ComparedRow, type MergePage, type SaidOfRow } from './compare.ts'
import { isMade, loadMerge, type Loaded } from './load.ts'
import { recordMerge } from './service.ts'
import { rulesOf, touchMerge, writeRows } from './store.ts'
import { nameOfRow } from './tree.ts'

/** The rows as the agent sees them: without features that were deleted, and without a row that has no other. */
async function comparedRows(tx: OrgTx, l: Loaded): Promise<ComparedRow[]> {
  const live = l.rows.map((row) => ({ row, features: row.features.filter((f) => !f.gone) })).filter((r) => r.features.length > 0)
  const rules = Map.groupBy(await rulesOf(tx, { features: live.flatMap((r) => r.features.flatMap((f) => f.documentId ?? [])) }), (r) => r.featureId)
  return live.map(({ row: r, features }) => ({
    id: r.id,
    name: nameOfRow({ ...r, features: r.features.map((f) => ({ ...f, aboveIds: [] })) }),
    toLookAt: r.choice === null && r.difference === null && r.proposal === null,
    open: !isMade(l, r),
    features: features.map((f) => ({ side: f.side, title: f.title, rules: (f.documentId ? rules.get(f.documentId) : undefined) ?? [] })),
  }))
}

export interface MergeRead {
  l: Loaded
  page: MergePage | null
}
const load = async (tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, actor: { userId: string }, projectId: string, mergeId: string, lock: boolean): Promise<Loaded> => {
  const l = await loadMerge(tx, actor, projectId, mergeId, { enabled: true, now: ctx.now(), lock })
  for (const s of l.sides) mayDecide(s.viewer)
  return l
}

export async function readForAgent(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, actor: { userId: string }, projectId: string, mergeId: string, query: { after?: string; only?: readonly string[] }): Promise<MergeRead> {
  const l = await load(tx, ctx, actor, projectId, mergeId, false)
  return { l, page: mergePage(await comparedRows(tx, l), query) }
}

export async function proposeForRows(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, said: readonly SaidOfRow[]): Promise<{ l: Loaded; issues: string[]; left: number }> {
  const l = await load(tx, ctx, actor, projectId, mergeId, true)
  const compared = await comparedRows(tx, l)
  const checked = checkSaid(compared, said)
  if (checked.issues.length > 0) return { l, issues: checked.issues, left: 0 }
  const by = new Map(checked.said.map((s) => [s.row, s]))
  const rows = l.rows.filter((r) => by.has(r.id)).map((r) => {
    const s = by.get(r.id)!
    return { ...r, version: r.version + 1, proposal: { difference: s.difference, rules: s.rules.map((x) => ({ id: x.id, digest: digestOf(x.text) })), same: s.same, at: l.at.toISOString() } }
  })
  await writeRows(tx, l.merge, rows, l.at)
  await touchMerge(tx, l.merge, l.at)
  await recordMerge(tx, ctx, actor, l.merge, 'proposed', rows.length)
  const after = mergePage(compared.map((r) => (by.has(r.id) ? { ...r, toLookAt: false } : r)), {})
  return { l, issues: [], left: (after?.left ?? 0) + (after?.rows.length ?? 0) }
}
