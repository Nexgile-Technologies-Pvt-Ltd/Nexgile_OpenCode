/**
 * RPL-8: the changes of a merge of products (docs/specs/merge-products.md): starting one, what is chosen for each row and
 * why, joining and splitting rows, what people type about a feature, and their answers to the agent.
 *
 * - Every change holds the merge's row, and each row has a version: who changes one that somebody else changed since is
 *   refused (409 `version_conflict` with `details.rows`). Each change makes another version of the merge too, so that nobody
 *   makes the target's features from choices they did not see (`make.ts`).
 * - Whoever changes a row edits the target's documents and reads those of every side in the row (403 `old_side_hidden`), as
 *   in a parity plan.
 * - Two rows that become one, or one that becomes two, have to be chosen for again: a choice is about what stands beside
 *   each other. While the row's feature is in the target, its features and its choice stay (409 `merge_row_made`).
 * - The agent only proposes (`propose`): a difference, or that two rows are the same feature. Nothing is chosen by points.
 * - Audit entries and activity hold ids, codes and counts, never a name, a reason or what somebody typed.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PRODUCT_MERGE_LIMITS,
  type AnswerMergeProposalsBody,
  type ChooseMergeRowsBody,
  type CreateProductMergeBody,
  type JoinMergeRowsBody,
  type ProductMergeChange,
  type ProductMergeRefusal,
  type SplitMergeRowBody,
  type UpdateMergeRowBody,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { effectiveRole, findLiveProject } from '../authz.ts'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { createPlan, mayDecide } from '../parity/service.ts'
import { folderOf } from '../parity/sync.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { emptyRow, isMade, loadMerge, type Loaded } from './load.ts'
import { deleteMerge, deleteRows, insertMerge, readMerge, readMerges, touchMerge, writeFeatures, writeRows, type RowRow } from './store.ts'

export const refused = (reason: ProductMergeRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

const said = (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, merge: { id: string; projectId: string }, change: ProductMergeChange, rows?: number) =>
  recordSpecsEvent(tx, ctx, {
    projectId: merge.projectId,
    verb: 'specs.product_merge.changed',
    objectType: 'product_merge',
    objectId: merge.id,
    ...eventActor(actor),
    data: { project_id: merge.projectId, change, ...(rows === undefined ? {} : { rows }) },
    meta: actor.meta,
  })
export { said as recordMerge }

// ---- a merge ----

const LETTERS = ['a', 'b', 'c'] as const

export async function createMerge(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CreateProductMergeBody): Promise<string> {
  // one after another, so that two requests at once keep the limit
  await tx.named('specs.product_merge.lock_project')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  if ((await readMerges(tx, projectId)).length >= PRODUCT_MERGE_LIMITS.perProject) throw limitReached(ctx, 'product_merges_per_project', PRODUCT_MERGE_LIMITS.perProject)
  const plans: Awaited<ReturnType<typeof createPlan>>[] = []
  for (const s of body.sides) {
    const [old] = await tx.named('specs.product_merge.side_name')<{ name: string }>`select name from spec_projects where org_id = ${tx.orgId} and id = ${s.projectId.toLowerCase()}`
    // who may not read a side is told so by the plan, as if there was no such project
    const name = `${body.name}: ${old?.name ?? ''}`.slice(0, 200).trim()
    plans.push(await createPlan(tx, ctx, actor, projectId, { name, old: { projectId: s.projectId, folderId: s.folderId ?? null }, new: { folderId: body.targetFolderId ?? null } }))
  }
  for (const [n, plan] of plans.entries()) {
    const before = plans.slice(0, n).filter((p) => p.oldProjectId === plan.oldProjectId)
    if (before.length === 0) continue
    const all = arrangeFeatures(await liveFeatures(tx, plan.oldProjectId!))
    const idsOf = (p: typeof plan) => new Set((folderOf(all, p.oldFeatureId) ?? []).map((f) => f.id))
    const mine = idsOf(plan)
    if (before.some((p) => p.oldFeatureId === plan.oldFeatureId || [...idsOf(p)].some((id) => mine.has(id)))) throw refused('merge_sides_overlap', 'Two of the products have features in common.')
  }
  const merge = { id: Bun.randomUUIDv7(), projectId, name: body.name }
  await insertMerge(tx, merge, plans.map((p, n) => ({ side: LETTERS[n]!, planId: p.id })), actor.userId, new Date(ctx.now()))
  await loadMerge(tx, actor, projectId, merge.id, { enabled: true, now: ctx.now(), lock: true })
  await said(tx, ctx, actor, merge, 'started')
  return merge.id
}

export async function renameMerge(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, body: { version: number; name: string }): Promise<void> {
  const merge = await readMerge(tx, projectId, mergeId, { lock: true })
  if (!merge) throw new ApiError('not_found')
  if (merge.version !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: merge.version } })
  if (merge.name === body.name) return
  await touchMerge(tx, merge, new Date(ctx.now()), body.name)
  await said(tx, ctx, actor, merge, 'renamed')
}

/** The lists of the sides stay: they say what became of each old feature. */
export async function removeMerge(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string): Promise<void> {
  const merge = await readMerge(tx, projectId, mergeId, { lock: true })
  if (!merge) throw new ApiError('not_found')
  await deleteMerge(tx, merge.id)
  await said(tx, ctx, actor, merge, 'deleted')
}

// ---- rows ----

type Refs = ReadonlyArray<{ id: string; version: number }>
/** The rows as the person saw them, whom may change them: 404 for one that is not there, 409 for one that changed since. */
function wanted(l: Loaded, refs: Refs, opts: { made?: boolean } = {}): RowRow[] {
  const byId = new Map(l.rows.map((r) => [r.id, r]))
  const found = refs.map(({ id, version }) => {
    const row = byId.get(id.toLowerCase())
    if (!row) throw new ApiError('not_found', 'There is no such row any more.')
    return { row, stale: row.version !== version }
  })
  const rows = found.map((f) => f.row)
  mayChange(l, rows)
  const stale = found.filter((f) => f.stale).map((f) => f.row.id)
  if (stale.length > 0) throw new ApiError('version_conflict', undefined, { details: { rows: stale } })
  const made = opts.made ? [] : rows.filter((r) => isMade(l, r)).map((r) => r.id)
  if (made.length > 0) throw refused('merge_row_made', 'Its feature is in the target already. Change it there, or delete it there first.', { rows: made })
  return rows
}

/** Whoever changes rows edits the target and reads every side in them. */
export function mayChange(l: Loaded, rows: readonly Pick<RowRow, 'features'>[]): void {
  const inThem = new Set(rows.flatMap((r) => r.features.map((f) => f.side)))
  for (const s of l.sides) if (inThem.has(s.side)) mayDecide(s.viewer)
}

const open = (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string) => loadMerge(tx, actor, projectId, mergeId, { enabled: true, now: ctx.now(), lock: true })

/** Writes the rows as another version of each, and of the merge. Answers which changed. */
async function save(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, l: Loaded, change: ProductMergeChange, rows: readonly RowRow[], fresh: readonly RowRow[] = []): Promise<string[]> {
  await writeRows(tx, l.merge, [...rows.map((r) => ({ ...r, version: r.version + 1 })), ...fresh], l.at)
  await touchMerge(tx, l.merge, l.at)
  await said(tx, ctx, actor, l.merge, change, rows.length + fresh.length)
  return [...rows, ...fresh].map((r) => r.id)
}

const UNDECIDED = { choice: null, side: null, reason: null, ownerId: null, decidedBy: null, decidedAt: null, featureId: null, madeAt: null } as const
const UNDESCRIBED = { difference: null, differenceRules: [], differenceFrom: null, differenceBy: null, differenceAt: null } satisfies Partial<RowRow>

async function ownerOf(tx: OrgTx, projectId: string, given: string): Promise<string> {
  const userId = given.toLowerCase()
  const project = await findLiveProject(tx, projectId)
  if (!project || (await effectiveRole(tx, { userId }, project)) === null) throw invalid('body.ownerId', 'is not a person with a role on this project')
  return userId
}

export interface Changed {
  rows: string[]
  /** Rows that became part of another one. */
  gone: string[]
}

export async function chooseRows(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, body: ChooseMergeRowsBody): Promise<Changed> {
  const l = await open(tx, ctx, actor, projectId, mergeId)
  const rows = wanted(l, body.rows)
  if (body.choice === 'open') {
    const chosen = rows.filter((r) => r.choice !== null)
    if (chosen.length > 0) await save(tx, ctx, actor, l, 'opened', chosen.map((r) => ({ ...r, ...UNDECIDED })))
    return { rows: rows.map((r) => r.id), gone: [] }
  }
  const { choice, reason = null } = body
  const side = body.side ?? null
  if (side) {
    const without = rows.filter((r) => !r.features.some((f) => f.side === side)).map((r) => r.id)
    if (without.length > 0) throw refused('merge_side_missing', 'It is not in this product, so it cannot be taken from it.', { rows: without })
  }
  const ownerId = body.ownerId ? await ownerOf(tx, projectId, body.ownerId) : actor.userId
  const chosen = rows.map((r) => ({ ...r, ...UNDECIDED, choice, side, reason, ownerId, decidedBy: actor.userId, decidedAt: l.at }))
  return { rows: await save(tx, ctx, actor, l, 'chosen', chosen), gone: [] }
}

export async function changeRow(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, rowId: string, body: UpdateMergeRowBody): Promise<Changed> {
  const l = await open(tx, ctx, actor, projectId, mergeId)
  // what is known of a feature can still change when it is made; its name is the target's then
  const [row] = wanted(l, [{ id: rowId, version: body.version }], { made: body.newName === undefined })
  const next: RowRow = { ...row! }
  if (body.newName !== undefined) next.name = body.newName
  if (body.difference !== undefined && body.difference !== next.difference) {
    Object.assign(next, UNDESCRIBED, body.difference === null ? {} : { difference: body.difference, differenceFrom: 'person', differenceBy: actor.userId, differenceAt: l.at })
    // a person's own words answer what the agent proposed to say
    if (body.difference !== null && next.proposal?.difference) next.proposal = null
  }
  if (body.features) {
    const mine = new Map(row!.features.map((f) => [f.id, f]))
    await writeFeatures(
      tx,
      l.merge,
      body.features.map(({ id, ...facts }) => {
        const f = mine.get(id.toLowerCase())
        if (!f) throw invalid('body.features', 'names a feature that is not in this row')
        return { ...f, ...Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined)) }
      }),
    )
  }
  return { rows: await save(tx, ctx, actor, l, 'row_changed', [next]), gone: [] }
}

/** The first of the rows gets the features of the others. */
async function joined(tx: OrgTx, l: Loaded, rows: readonly RowRow[]): Promise<RowRow> {
  const [first, ...rest] = rows
  const features = rows.flatMap((r) => r.features)
  if (features.length > PRODUCT_MERGE_LIMITS.rowsPerJoin * PRODUCT_MERGE_LIMITS.sides) throw invalid('body.rows', 'have too many features for one row')
  await writeFeatures(tx, l.merge, features.map((f) => ({ ...f, rowId: first!.id })))
  await deleteRows(tx, l.merge.id, rest.map((r) => r.id))
  return { ...first!, ...UNDECIDED, ...UNDESCRIBED, proposal: null, features }
}

export async function joinRows(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, body: JoinMergeRowsBody): Promise<Changed> {
  const l = await open(tx, ctx, actor, projectId, mergeId)
  const rows = wanted(l, body.rows)
  return { rows: await save(tx, ctx, actor, l, 'joined', [await joined(tx, l, rows)]), gone: rows.slice(1).map((r) => r.id) }
}

export async function splitRow(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, body: SplitMergeRowBody): Promise<Changed> {
  const l = await open(tx, ctx, actor, projectId, mergeId)
  const [row] = wanted(l, [body.row])
  const ids = new Set(body.features.map((id) => id.toLowerCase()))
  const leaving = row!.features.filter((f) => ids.has(f.id))
  if (leaving.length !== ids.size) throw invalid('body.features', 'names a feature that is not in this row')
  if (leaving.length === row!.features.length) throw invalid('body.features', 'has to leave a feature in the row')
  const own: RowRow = { ...emptyRow(Bun.randomUUIDv7()), features: leaving }
  const left: RowRow = { ...row!, ...UNDECIDED, ...UNDESCRIBED, proposal: null, features: row!.features.filter((f) => !ids.has(f.id)) }
  const changed = await save(tx, ctx, actor, l, 'split', [left], [own])
  await writeFeatures(tx, l.merge, leaving.map((f) => ({ ...f, rowId: own.id })))
  return { rows: changed, gone: [] }
}

// ---- the agent's proposals ----

/** The proposal of a row that waits for a person: not one that was refused, nor one that names a row that is gone or made. */
export function waitingProposal(l: Loaded, row: RowRow): { difference: string | null; same: RowRow | null } | null {
  const p = row.proposal
  if (!p || p.refused || isMade(l, row)) return null
  if (p.same === null) return p.difference === null ? null : { difference: p.difference, same: null }
  const same = l.rows.find((r) => r.id === p.same && r.id !== row.id)
  return same && !isMade(l, same) ? { difference: null, same } : null
}

export async function answerProposals(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, body: AnswerMergeProposalsBody): Promise<Changed> {
  const l = await open(tx, ctx, actor, projectId, mergeId)
  const rows = wanted(l, body.rows, { made: true })
  const waiting = rows.map((row) => ({ row, p: waitingProposal(l, row) }))
  const answered = waiting.filter((w) => !w.p).map((w) => w.row.id)
  if (answered.length > 0) throw refused('merge_proposal_gone', 'Somebody answered it already, or the row changed since.', { rows: answered })
  if (body.answer === 'refuse') return { rows: await save(tx, ctx, actor, l, 'proposal_refused', rows.map((r) => ({ ...r, proposal: { ...r.proposal!, refused: true } }))), gone: [] }

  const described = waiting.filter((w) => w.p!.same === null).map(
    ({ row }): RowRow => ({ ...row, difference: row.proposal!.difference, differenceRules: row.proposal!.rules, differenceFrom: 'agent', differenceBy: actor.userId, differenceAt: l.at, proposal: null }),
  )
  // three that are the same can be two proposals: each is answered with the row its own became part of a moment ago
  const nowIn = new Map(l.rows.map((r) => [r.id, r]))
  const place = new Map(l.rows.map((r, n) => [r.id, n]))
  const gone = new Set<string>()
  for (const { row, p } of waiting) {
    if (!p!.same) continue
    const pair = [nowIn.get(row.id)!, nowIn.get(p!.same.id)!].sort((a, b) => place.get(a.id)! - place.get(b.id)!)
    if (pair[0]!.id === pair[1]!.id) continue
    mayChange(l, pair)
    const one = await joined(tx, l, pair)
    for (const [id, r] of nowIn) if (pair.some((x) => x.id === r.id)) nowIn.set(id, one)
    gone.add(pair[1]!.id)
  }
  const into = [...new Set(waiting.flatMap((w) => (w.p!.same ? [nowIn.get(w.row.id)!] : [])))]
  return { rows: await save(tx, ctx, actor, l, 'proposal_accepted', [...described.filter((r) => nowIn.get(r.id)!.features.length === r.features.length), ...into]), gone: [...gone] }
}
