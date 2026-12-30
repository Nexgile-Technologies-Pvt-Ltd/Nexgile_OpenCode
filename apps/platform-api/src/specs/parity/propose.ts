/**
 * RPL-1.2: what the agent reads and writes when it pairs an old system with the new one (`read_parity_folder` and
 * `propose_parity` in mcp/tools): the rows of a plan for `compare.ts`, which says what a page holds and checks what is
 * proposed. A run is the proposals it wrote: it can be stopped after any call, and the next one goes on with the first
 * folder that has features left.
 *
 * It works for a person who may pair and decide in the plan, and nothing here pairs or decides. What a person answered
 * stays: a feature they paired or decided on, and one whose same partners they refused.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { HOLDS } from '../rule-certainty.ts'
import { checkProposals, featuresOfPage, folderPage, nextOf, type FolderPage, type FolderQuery, type NewFeature, type NumbersDiffer, type OldDetail, type PlanRule, type ProposedFeature, type ProposeIssue } from './compare.ts'
import { readProposals, writeProposals } from './proposals.ts'
import { looksOf, targetsOf } from './reads.ts'
import { bump, mayDecide, openPlan, recordParity } from './service.ts'
import { digestOf, type PlanRow } from './sync.ts'

/** The places in the code that the rules of these documents rest on (RUL-1), each path once. */
async function codeOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, string[]>> {
  const rows = await tx.named('specs.parity.code')<{ documentId: string; path: string }>`
    select distinct s.document_id as "documentId", c.repository || '//' || c.path as path from requirement_sources s join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id
    where s.org_id = ${tx.orgId} and s.document_id = any(${uuidArray(documentIds)}::uuid[]) and s.activated_at is not null and s.anchor_gone_at is null and c.state <> 'wrong' order by 1, 2`
  return new Map([...Map.groupBy(rows, (r) => r.documentId)].map(([id, list]) => [id, list.map((r) => r.path)]))
}

/** The features on the new side of the plan now, in the order of their tree, with their rules. */
async function newSide(tx: OrgTx, planId: string): Promise<NewFeature[]> {
  // each feature of the new side is in an item of its own or in a pair; two reads, since a join of a plan that was just
  // written has no statistics to go by, and compares each pair with every item
  const places = await tx.named('specs.parity.feature_places')<{ id: string; position: number }>`
    select id, position from parity_items where org_id = ${tx.orgId} and plan_id = ${planId} and level = 'feature'`
  const placeOf = new Map(places.map((i) => [i.id, i.position]))
  const pairs = await tx.named('specs.parity.new_side')<{ item: string; id: string; name: string }>`
    select item_id as item, feature_id as id, name from parity_targets where org_id = ${tx.orgId} and plan_id = ${planId} and rule_id is null and feature_id is not null and gone is null`
  const place = (p: { item: string }) => placeOf.get(p.item) ?? Number.MAX_SAFE_INTEGER
  const features = [...new Map(pairs.toSorted((x, y) => place(y) - place(x) || (x.id < y.id ? 1 : -1)).map((p) => [p.id, { id: p.id, name: p.name, at: place(p) }])).values()]
    .toSorted((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1))
    .map(({ id, name }) => ({ id, name }))
  const ids = features.map((f) => f.id)
  const rules = await tx.named('specs.parity.new_side_rules')<PlanRule & { documentId: string }>`
    select id, document_id as "documentId", ref, text from feature_rules where org_id = ${tx.orgId} and document_id = any(${uuidArray(ids)}::uuid[]) and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)} order by document_id, position, id`
  const by = Map.groupBy(rules, (r) => r.documentId)
  const code = await codeOf(tx, ids)
  return features.map((f) => ({ ...f, rules: (by.get(f.id) ?? []).map(({ documentId: _d, ...r }) => r), code: code.get(f.id) ?? [] }))
}

type OldRule = PlanRule & { parent: string; digest: string | null }
/** The rules of old features that are still there, by the features' items; each by its own item. */
async function oldRules(tx: OrgTx, planId: string, features: readonly string[]): Promise<Map<string, OldRule[]>> {
  const rows = await tx.named('specs.parity.old_rules')<OldRule>`
    select id, parent_id as parent, old_ref as ref, old_text as text, old_digest as digest from parity_items
    where org_id = ${tx.orgId} and plan_id = ${planId} and parent_id = any(${uuidArray(features)}::uuid[]) and old_name is not null and old_gone is null order by parent_id, position, id`
  return Map.groupBy(rows, (r) => r.parent)
}

/** The next features of the old side to look at. Null: nothing is left; `missing`: what the query names is not there. */
export async function readFolder(tx: OrgTx, plan: PlanRow, query: FolderQuery): Promise<FolderPage | { missing: 'folder' | 'named' | 'after' } | null> {
  const old = (await looksOf(tx, plan.id)).filter((r) => !r.gone)
  const found = featuresOfPage(old, query)
  if (!found || 'missing' in found) return found
  const ids = found.page.map((r) => r.id)
  const rules = await oldRules(tx, plan.id, ids)
  const documents = await tx.named('specs.parity.old_documents')<{ item: string; id: string }>`
    select id as item, old_feature_id as id from parity_items where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and old_feature_id is not null`
  const code = await codeOf(tx, documents.map((d) => d.id))
  const before = await readProposals(tx, plan.id, ids)
  const details = new Map(
    ids.map((id): [string, OldDetail] => {
      const p = before.get(id)
      return [id, { rules: rules.get(id) ?? [], code: code.get(documents.find((d) => d.item === id)?.id ?? '') ?? [], before: p ? { state: p.state, with: p.features.map((f) => f.name) } : null }]
    }),
  )
  return folderPage(old, found, details, await newSide(tx, plan.id), query.named ?? [])
}

export interface Proposed {
  plan: PlanRow
  proposed: Array<{ item: string; name: string; with: string[]; same: number; different: number; onlyOld: number; onlyNew: number }>
  /** Left as they are: a person paired or decided on them, or refused the same partners before. */
  skipped: Array<{ item: string; name: string; why: 'answered' | 'refused_before' }>
  numbers: NumbersDiffer[]
  left: number
  next: FolderPage['next']
}

export async function propose(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, input: readonly ProposedFeature[]): Promise<Proposed | { issues: ProposeIssue[] }> {
  const { plan, viewer, at } = await openPlan(tx, ctx, actor, projectId, planId)
  mayDecide(viewer)
  const old = (await looksOf(tx, plan.id)).filter((r) => !r.gone)
  const rules = await oldRules(tx, plan.id, old.filter((r) => input.some((f) => f.item.toLowerCase() === r.id)).map((r) => r.id))
  const checked = checkProposals(old, rules, await newSide(tx, plan.id), input)
  if (checked.issues.length > 0) return { issues: checked.issues }

  const ids = checked.proposals.map((p) => p.itemId)
  const before = await readProposals(tx, plan.id, ids)
  const paired = await targetsOf(tx, ids)
  const decided = await tx.named('specs.parity.decided_already')<{ id: string }>`select id from parity_items where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and decision is not null`
  const skipped: Proposed['skipped'] = []
  const fresh = checked.proposals.filter((p) => {
    const was = before.get(p.itemId)
    const why = paired.has(p.itemId) || decided.some((d) => d.id === p.itemId) ? 'answered' : was?.state === 'rejected' && sameFeatures(was.features, p.features) ? 'refused_before' : null
    if (why) skipped.push({ item: p.itemId, name: p.name, why })
    return !why
  })
  if (fresh.length > 0) {
    const digests = new Map([...rules.values()].flat().map((r) => [r.id, r.digest]))
    await writeProposals(
      tx,
      plan,
      fresh.map((p) => ({
        itemId: p.itemId,
        features: p.features,
        note: p.note,
        rules: p.rules.map((r) => ({ item: r.old.id, result: r.result, digest: digests.get(r.old.id) ?? digestOf(r.old.text), new: r.new.map((n) => ({ id: n.id, feature: n.feature, digest: digestOf(n.text) })), note: r.note })),
      })),
      actor.userId,
      at,
    )
    // who had the feature open sees the proposal before they answer it
    await bump(tx, fresh.map((p) => p.itemId), at)
    await recordParity(tx, ctx, actor, plan, 'specs.parity.proposed', { project_id: projectId, features: fresh.length, without_partner: fresh.filter((p) => p.features.length === 0).length })
  }
  const done = new Set(fresh.map((p) => p.itemId))
  const then = old.map((r) => (done.has(r.id) ? { ...r, left: false } : r))
  return {
    plan,
    proposed: fresh.map((p) => {
      const count = (result: 'same' | 'different') => p.rules.filter((r) => r.result === result).length
      return { item: p.itemId, name: p.name, with: p.features.map((f) => f.name), same: count('same'), different: count('different'), onlyOld: p.onlyOld, onlyNew: p.onlyNew }
    }),
    skipped,
    numbers: checked.numbers.filter((n) => done.has(n.item)),
    left: then.filter((r) => r.left).length,
    next: nextOf(then),
  }
}

const sameFeatures = (a: ReadonlyArray<{ id: string }>, b: ReadonlyArray<{ id: string }>) => a.length === b.length && a.every((x) => b.some((y) => y.id === x.id))
