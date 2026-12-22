/**
 * What an approval of the Design phase says about the spec's API contracts (DSI-1): each contract compared with its
 * last approved version, how many of its changes break a client, and the reasons the approver gave where the spec's
 * policy asks for them (`requireBreakingChangeReasons`).
 *
 * The comparisons run before the approval's transaction, because they may take seconds; `approvals.ts` then holds the
 * contracts' rows and takes only what was compared at the revision it finds (409 `stale_revision` otherwise).
 */
import type { OrgTx } from '@nexgile/db'
import { APPROVAL_LIMITS, CONTRACT_NOT_COMPARED, type ApproveContract, type ApprovedContract } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { compareContract, cutTo, type ContractsEnv } from './compare.ts'
import { listContracts } from './store.ts'

export interface ContractForApproval {
  documentId: string
  name: string
  revision: number
  baseVersionId: string | null
  state: ApprovedContract['state']
  breaking: number
  notes: number
  /** What a reason is asked for: each breaking change, and one more when they are not all known. */
  asks: Array<{ id: string; text: string }>
}

/** The spec's contracts, each compared with its last approved version. */
export async function contractsForApproval(env: ContractsEnv, orgId: string, userId: string, specId: string): Promise<ContractForApproval[]> {
  const contracts = await env.db.withOrg(orgId, (tx) => listContracts(tx, specId), { userId, name: 'specs.contracts.for_approval' })
  return Promise.all(contracts.map((c) => forApproval(env, orgId, userId, { id: c.id, name: c.name, revision: c.revision, approvedVersionId: c.approvedVersionId })))
}

async function forApproval(env: ContractsEnv, orgId: string, userId: string, c: { id: string; name: string; revision: number; approvedVersionId: string | null }): Promise<ContractForApproval> {
  const base = { documentId: c.id, name: c.name, baseVersionId: c.approvedVersionId }
  const unknown = { id: CONTRACT_NOT_COMPARED, text: 'Not all changes could be found out' }
  try {
    const { result } = await compareContract(env, orgId, userId, c.id, 'approved')
    const asks = result.changes.filter((change) => change.breaking).map((change) => ({ id: change.id, text: cutTo([change.routes[0], change.place, change.message].filter(Boolean).join(' · '), 200) }))
    const known = result.state === 'never_approved' || (result.state === 'compared' && result.complete && result.breaking === asks.length)
    // the states of a repository's file never come from the approved version
    const state = result.state === 'no_repository_file' || result.state === 'repository_file_missing' ? 'not_compared' : result.state
    return { ...base, revision: result.revision, state, breaking: result.breaking, notes: result.notes, asks: known ? asks : [...asks, unknown] }
  } catch (err) {
    // a comparison that takes too long, or more files than one takes, does not hold the approval up: it says so
    if (err instanceof ApiError && (err.code === 'unavailable' || err.code === 'limit_reached')) return { ...base, revision: c.revision, state: 'not_compared', breaking: 0, notes: 0, asks: [unknown] }
    throw err
  }
}

/** The live contracts of the spec, their rows held (`for no key update`, as the phase's document's) until the transaction ends. */
export async function lockContracts(tx: OrgTx, specId: string): Promise<Array<{ id: string; name: string; revision: number }>> {
  return tx.named('specs.contracts.approval_lock')<{ id: string; name: string; revision: number }>`
    select id, name, revision::float8 as revision from spec_documents
    where org_id = ${tx.orgId} and spec_id = ${specId} and kind = 'contract' and deleted_at is null order by id for no key update`
}

const changed = (documentId: string, name: string, revision: number | null) =>
  new ApiError('stale_revision', `The API contract ${name} changed since you looked at it. Look at it again, then approve.`, { details: { documentId, name, revision } })

/**
 * The contracts of an approval, from what was compared (`found`), the versions just written (`written`: each with the
 * revision it holds) and what the approver sent. 409 `stale_revision` for a contract that came, went or changed; 409
 * `conflict` (`breaking_change_reasons_missing`, with the contracts and their changes) when `required` and a breaking
 * change has no reason.
 */
export function approvedContracts(found: readonly ContractForApproval[], written: ReadonlyMap<string, { versionId: string; revision: number; name: string }>, given: readonly ApproveContract[] | undefined, required: boolean): ApprovedContract[] {
  for (const c of found) if (!written.has(c.documentId)) throw changed(c.documentId, c.name, null)
  for (const [documentId, w] of written) {
    const compared = found.find((c) => c.documentId === documentId)
    if (!compared || compared.revision !== w.revision) throw changed(documentId, w.name, w.revision)
    if (given && given.find((g) => g.documentId === documentId)?.revision !== w.revision) throw changed(documentId, w.name, w.revision)
  }
  const gone = given?.find((g) => !written.has(g.documentId))
  if (gone) throw changed(gone.documentId, 'you looked at', null)

  const missing: Array<{ documentId: string; name: string; changeIds: string[] }> = []
  const out = found.map((c): ApprovedContract => {
    const w = written.get(c.documentId)!
    const texts = new Map(c.asks.map((a) => [a.id, a.text]))
    const reasons: ApprovedContract['reasons'] = []
    for (const { changeIds, reason } of given?.find((g) => g.documentId === c.documentId)?.reasons ?? []) {
      // the first reason given for a change counts; one for a change that is not there (any more) is left out
      const mine = changeIds.filter((id) => texts.has(id))
      const words = mine.map((id) => texts.get(id)!)
      for (const id of mine) texts.delete(id)
      if (mine.length > 0) reasons.push({ reason: reason.trim(), count: mine.length, changes: words.slice(0, APPROVAL_LIMITS.contractReasonChanges) })
    }
    if (texts.size > 0) missing.push({ documentId: c.documentId, name: c.name, changeIds: [...texts.keys()] })
    return { documentId: c.documentId, name: w.name, versionId: w.versionId, revision: w.revision, baseVersionId: c.baseVersionId, state: c.state, breaking: c.breaking, notes: c.notes, reasons }
  })
  if (required && missing.length > 0) {
    throw new ApiError('conflict', 'The approval policy asks for a reason for each breaking change of an API contract.', { details: { reason: 'breaking_change_reasons_missing', contracts: missing } })
  }
  return out
}
