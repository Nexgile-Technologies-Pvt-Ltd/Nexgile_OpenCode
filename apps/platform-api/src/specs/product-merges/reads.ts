/**
 * RPL-8: the answers of a merge of products as one person may see them. The names of old features, what people typed about
 * them and what was chosen are the target's, for everybody who reads it. The words of a side (its rules, the clauses of its
 * contracts, and the difference, which quotes both) are only for who reads that side's documents.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PRODUCT_MERGE_LIMITS,
  type MergeFeature,
  type MergeRule,
  type MergeSide,
  type ProductMerge,
  type ProductMergeChanged,
  type ProductMergeCounts,
  type ProductMergeList,
  type ProductMergeRow,
  type ProductMergeRowList,
  type ProductMergeRowsQuery,
  type ProductMergeSide,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { peopleOf } from '../parity/reads.ts'
import { digestOf, sideState } from '../parity/sync.ts'
import { isDone, type Loaded, type Side } from './load.ts'
import { waitingProposal } from './service.ts'
import { documentsOf, promisesFor, ruleCounts, rulesOf, type FeatureRow, type PromiseRow, type RowRow, type RuleText } from './store.ts'
import { inOrder, nameOfRow } from './tree.ts'

const nameOf = (r: RowRow) => nameOfRow({ ...r, features: r.features.map((f) => ({ ...f, aboveIds: [] })) })
const sidesOf = (r: RowRow): MergeSide[] => [...new Set(r.features.map((f) => f.side))]

function countsOf(l: Loaded): ProductMergeCounts {
  const chosen = (test: (r: RowRow) => boolean) => l.rows.filter(test).length
  return {
    rows: l.rows.length,
    common: chosen((r) => sidesOf(r).length > 1),
    open: chosen((r) => r.choice === null),
    a: chosen((r) => r.side === 'a'),
    b: chosen((r) => r.side === 'b'),
    c: chosen((r) => r.side === 'c'),
    new: chosen((r) => r.choice === 'new'),
    drop: chosen((r) => r.choice === 'drop'),
    made: chosen((r) => isDone(l, r)),
    proposed: chosen((r) => waitingProposal(l, r) !== null),
  }
}

async function sideJson(tx: OrgTx, l: Loaded, s: Side): Promise<ProductMergeSide> {
  const rows = l.rows.flatMap((r) => r.features.filter((f) => f.side === s.side).map((f) => ({ r, f })))
  const count = (test: (x: { r: RowRow; f: FeatureRow }) => boolean) => rows.filter(test).length
  return {
    side: s.side,
    name: s.plan.oldProjectName,
    folder: s.plan.oldFeatureTitle,
    project: s.plan.oldProjectId ? { id: s.plan.oldProjectId, key: s.viewer.oldKey } : null,
    state: await sideState(tx, s.plan, 'old'),
    mayRead: s.viewer.old,
    planId: s.planId,
    features: {
      total: rows.length,
      taken: count(({ r }) => r.side === s.side),
      other: count(({ r }) => r.side !== null && r.side !== s.side),
      new: count(({ r }) => r.choice === 'new'),
      drop: count(({ r }) => r.choice === 'drop'),
      open: count(({ r }) => r.choice === null),
    },
    parity: {
      kept: count(({ f }) => f.state === 'kept'),
      changed: count(({ f }) => f.state === 'changed'),
      dropped: count(({ f }) => f.state === 'dropped'),
      open: count(({ f }) => f.state === 'open'),
      waiting: count(({ f }) => f.waiting),
      notDropped: count(({ r, f }) => r.choice === 'drop' && r.madeAt !== null && f.state === 'open' && !f.waiting && !f.gone),
    },
  }
}

export async function mergeJson(tx: OrgTx, l: Loaded): Promise<ProductMerge> {
  const [first] = l.sides
  if (!first) throw new ApiError('not_found')
  const sides: ProductMergeSide[] = []
  for (const s of l.sides) sides.push(await sideJson(tx, l, s))
  const names = await peopleOf(tx, [l.merge.createdBy])
  return {
    id: l.merge.id,
    version: l.merge.version,
    name: l.merge.name,
    target: { name: first.viewer.newName, key: first.viewer.newKey, folder: first.plan.newFeatureTitle },
    sides,
    counts: countsOf(l),
    mayEdit: first.viewer.edit,
    mayMake: first.viewer.edit && l.sides.every((s) => s.viewer.old),
    mayDelete: first.viewer.admin,
    createdBy: names(l.merge.createdBy),
    createdAt: l.merge.createdAt.toISOString(),
  }
}

export const mergeHead = (l: Loaded): ProductMergeList['items'][number] => ({
  id: l.merge.id,
  name: l.merge.name,
  sides: l.sides.map((s) => s.plan.oldProjectName),
  rows: l.rows.length,
  open: l.rows.filter((r) => r.choice === null).length,
})

/** The clauses that ask for the features of these rows, by the features' documents. Only of sides that the person reads. */
async function promises(tx: OrgTx, l: Loaded, rows: readonly RowRow[]): Promise<Map<string, PromiseRow[]>> {
  const found: PromiseRow[] = []
  for (const s of l.sides) {
    if (!s.viewer.old || !s.plan.oldProjectId) continue
    found.push(...(await promisesFor(tx, s.plan.oldProjectId, rows.flatMap((r) => r.features.flatMap((f) => (f.side === s.side && f.documentId && !f.gone ? [f.documentId] : []))))))
  }
  return Map.groupBy(found, (p) => p.featureId)
}

export async function rowsJson(tx: OrgTx, l: Loaded, rows: readonly RowRow[], known?: Map<string, PromiseRow[]>): Promise<ProductMergeRow[]> {
  const reads = new Map(l.sides.map((s) => [s.side, s.viewer.old]))
  const mayRead = (r: RowRow) => r.features.every((f) => reads.get(f.side))
  const features = rows.flatMap((r) => r.features)
  const readable = features.filter((f) => reads.get(f.side))
  const documents = await documentsOf(tx, readable.flatMap((f) => f.documentId ?? []))
  const rules = await ruleCounts(tx, readable.map((f) => f.itemId))
  const asked = known ?? (await promises(tx, l, rows))
  const cited = await rulesOf(tx, { ids: rows.filter(mayRead).flatMap((r) => [...r.differenceRules, ...(r.proposal?.rules ?? [])].map((x) => x.id)) })
  const ruleOf = new Map(cited.map((r) => [r.id, r]))
  const names = await peopleOf(tx, rows.flatMap((r) => [r.ownerId, r.decidedBy, r.differenceBy]))
  const sideOf = new Map(features.flatMap((f) => (f.documentId ? [[f.documentId, f.side] as const] : [])))
  const ruleJson = (x: RuleText): MergeRule[] => {
    const side = sideOf.get(x.featureId)
    return side ? [{ side, ruleId: x.id, featureId: x.featureId, ref: x.ref, text: x.text, code: x.code }] : []
  }
  const rulesJson = (refs: readonly { id: string }[]) => refs.flatMap(({ id }) => (ruleOf.has(id) ? ruleJson(ruleOf.get(id)!) : []))

  const feature = (f: FeatureRow): MergeFeature => {
    const clauses = f.documentId ? (asked.get(f.documentId) ?? []) : []
    const shown = clauses.filter((p) => !p.hidden).slice(0, PRODUCT_MERGE_LIMITS.promisesListed)
    const document = f.documentId ? documents.get(f.documentId) : undefined
    return {
      id: f.id,
      side: f.side,
      title: f.title,
      above: f.above.map((a) => a.title).reverse(),
      gone: f.gone,
      document: document ? { id: document.id, name: document.name } : null,
      rules: reads.get(f.side) && !f.gone ? (rules.get(f.itemId) ?? 0) : null,
      customers: f.customers,
      since: f.since,
      risk: f.risk,
      cost: f.cost,
      promises: shown.map(({ listId, list, demandId, number, text }) => ({ listId, list, demandId, number, text })),
      morePromises: clauses.length - shown.length,
      parity: { state: f.state, waiting: f.waiting },
    }
  }
  return rows.map((r): ProductMergeRow => {
    const seen = mayRead(r)
    const lost = r.choice === null ? [] : r.features.filter((f) => f.side !== r.side)
    const p = waitingProposal(l, r)
    const document = r.featureId ? l.made.get(r.featureId) : undefined
    return {
      id: r.id,
      version: r.version,
      name: nameOf(r),
      newName: r.name,
      features: r.features.map(feature),
      mayRead: seen,
      choice: r.choice && { kind: r.choice, side: r.side, reason: r.reason!, owner: names(r.ownerId), by: names(r.decidedBy), at: r.decidedAt!.toISOString() },
      touched: r.choice && { customers: lost.reduce((n, f) => n + (f.customers ?? 0), 0), unknown: lost.filter((f) => f.customers === null).length },
      difference:
        r.difference !== null && seen
          ? {
              text: r.difference,
              from: r.differenceFrom!,
              by: names(r.differenceBy),
              at: r.differenceAt!.toISOString(),
              rules: rulesJson(r.differenceRules),
              outOfDate: r.differenceRules.some((x) => !ruleOf.has(x.id) || digestOf(ruleOf.get(x.id)!.text) !== x.digest),
            }
          : null,
      proposal:
        p && (p.same || seen)
          ? { difference: p.difference, rules: p.same ? [] : rulesJson(r.proposal!.rules), same: p.same && { row: p.same.id, version: p.same.version, name: nameOf(p.same), sides: sidesOf(p.same) } }
          : null,
      made: r.madeAt && (document || r.choice === 'drop') ? { at: r.madeAt.toISOString(), document: document ? { id: document.id, name: document.name, title: document.title } : null } : null,
    }
  })
}

export async function listRows(tx: OrgTx, l: Loaded, query: { limit: number; cursor?: string | undefined; show?: ProductMergeRowsQuery['show']; q?: string | undefined }): Promise<ProductMergeRowList> {
  const words = query.q?.toLocaleLowerCase() ?? ''
  const says = (r: RowRow) => words === '' || [r.name, r.reason, ...r.features.map((f) => f.title)].some((t) => t?.toLocaleLowerCase().includes(words))
  let asked: Map<string, PromiseRow[]> | undefined
  if (query.show === 'promised') asked = await promises(tx, l, l.rows)
  const shown = (r: RowRow): boolean => {
    switch (query.show) {
      case undefined:
        return true
      case 'open':
        return r.choice === null
      case 'new':
      case 'drop':
        return r.choice === query.show
      case 'common':
        return sidesOf(r).length > 1
      case 'alone':
        return sidesOf(r).length === 1
      case 'proposed':
        return waitingProposal(l, r) !== null
      case 'promised':
        return r.features.some((f) => f.documentId !== null && asked!.has(f.documentId))
      default:
        return r.side === query.show
    }
  }
  const found = l.rows.filter((r) => shown(r) && says(r))
  // the place that the page before ended at: its row may have become part of another one since
  const [, side, position] = /^([abc])~(\d{1,9})$/.exec(query.cursor ?? '') ?? []
  const left = side === undefined ? found : found.filter((r) => inOrder(r.features[0]!, { side: side as MergeSide, position: Number(position) }) > 0)
  const page = left.slice(0, query.limit)
  const last = left.length > page.length ? page.at(-1)?.features[0] : undefined
  return { items: await rowsJson(tx, l, page, asked), nextCursor: last ? `${last.side}~${last.position}` : null, total: found.length }
}

export async function changedJson(tx: OrgTx, l: Loaded, changed: { rows: readonly string[]; gone: string[] }): Promise<ProductMergeChanged> {
  const ids = new Set(changed.rows)
  return { merge: await mergeJson(tx, l), rows: await rowsJson(tx, l, l.rows.filter((r) => ids.has(r.id))), gone: changed.gone }
}

