/**
 * RPL-1.2: what the agent proposed for the old features of a parity plan (`parity_proposals`), one row for each feature
 * it looked at. A row holds ids, hashes and the agent's sentences; the words of the rules are read from the documents,
 * and `outOfDate` says that they changed since. It pairs and decides nothing: `answerProposals` does, for a person.
 */
import type { OrgTx } from '@nexgile/db'
import type { ParityProposalState } from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'

/** A rule the agent compared; one of the feature's that is not here is in none of the features it found. */
export interface ComparedRule {
  /** The old rule's item. */
  item: string
  result: 'same' | 'different'
  /** The hash of the old words when they were compared. */
  digest: string
  new: Array<{ id: string; feature: string; digest: string }>
  note: string | null
}

export interface ProposalRow {
  itemId: string
  state: ParityProposalState
  /** Empty: it found no partner. */
  features: Array<{ id: string; name: string }>
  rules: ComparedRule[]
  note: string
  createdBy: string | null
  createdAt: Date
}

export async function readProposals(tx: OrgTx, planId: string, itemIds: readonly string[]): Promise<Map<string, ProposalRow>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx.named('specs.parity.proposals')<ProposalRow>`
    select item_id as "itemId", state, features, rules, note, created_by as "createdBy", created_at as "createdAt"
    from parity_proposals where org_id = ${tx.orgId} and plan_id = ${planId} and item_id = any(${uuidArray(itemIds)}::uuid[])`
  return new Map(rows.map((r) => [r.itemId, r]))
}

/** Writes proposals; one that was made before for the same feature is replaced, and waits again. */
export async function writeProposals(tx: OrgTx, plan: { id: string; projectId: string }, rows: ReadonlyArray<Pick<ProposalRow, 'itemId' | 'features' | 'rules' | 'note'>>, userId: string, at: Date): Promise<void> {
  if (rows.length === 0) return
  const values = rows.map((r) => ({ id: Bun.randomUUIDv7(), item_id: r.itemId, features: r.features, rules: r.rules, note: r.note }))
  await tx.named('specs.parity.proposals_write')`
    insert into parity_proposals (id, org_id, project_id, plan_id, item_id, state, features, rules, note, created_by, created_at)
    select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, w.item_id, 'waiting', w.features, w.rules, w.note, ${userId}, ${at}
    from jsonb_to_recordset(${values}::jsonb) as w(id uuid, item_id uuid, features jsonb, rules jsonb, note text)
    on conflict (org_id, item_id) do update set state = 'waiting', features = excluded.features, rules = excluded.rules, note = excluded.note, created_by = excluded.created_by, created_at = excluded.created_at,
      answered_by = null, answered_at = null`
}

export async function setProposals(tx: OrgTx, rows: ReadonlyArray<{ itemId: string; state: ParityProposalState }>, userId: string, at: Date): Promise<void> {
  for (const state of ['waiting', 'accepted', 'rejected'] as const) {
    const ids = rows.filter((r) => r.state === state).map((r) => r.itemId)
    if (ids.length === 0) continue
    await tx.named('specs.parity.proposals_set')`
      update parity_proposals set state = ${state}, answered_by = ${state === 'waiting' ? null : userId}, answered_at = ${state === 'waiting' ? null : at}
      where org_id = ${tx.orgId} and item_id = any(${uuidArray(ids)}::uuid[])`
  }
}

/** The agent looks at these features again with its next run. */
export async function deleteProposals(tx: OrgTx, itemIds: readonly string[]): Promise<void> {
  await tx.named('specs.parity.proposals_delete')`delete from parity_proposals where org_id = ${tx.orgId} and item_id = any(${uuidArray(itemIds)}::uuid[])`
}
