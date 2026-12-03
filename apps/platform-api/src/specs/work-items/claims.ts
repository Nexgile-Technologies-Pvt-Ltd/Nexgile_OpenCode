/**
 * Claims (SPC-10 step 6), so two people or agents do not work on one item unknowingly:
 *
 * - an agent (any source but `person`) setting In progress on an unassigned item assigns it to the person it acts for;
 * - on an item assigned to someone else it gets 409 `assigned_to_other` (with the assignee's id and name), unless the
 *   request says `takeOver: true`, which reassigns the item to the caller (who may edit it: the route checked);
 * - checks other issues register with `registerClaimCheck` run for every move to In progress, whoever makes it (HND-02
 *   answers 409 `run_active` while another person's cloud run of the item is active), so the web app, MCP clients and
 *   the desktop all get the same answer and this issue does not depend on theirs.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import type { SpecsActor } from '../authz.ts'
import type { WorkItemRow } from './records.ts'
import { isProgram } from './rules.ts'

/** A registered check: an `ApiError` refuses the claim (its status and code are the answer), null lets it go on. */
export type ClaimCheck = (tx: OrgTx, item: WorkItemRow, actor: SpecsActor, opts: { takeOver: boolean }) => Promise<ApiError | null>

const CHECKS = new Map<string, ClaimCheck>()
const NAME = /^[a-z][a-z0-9_.-]{0,63}$/

/** Register a claim check once per name (a second registration throws). Returns a function that removes it. */
export function registerClaimCheck(name: string, check: ClaimCheck): () => void {
  if (!NAME.test(name)) throw new Error(`registerClaimCheck: "${name.slice(0, 80)}" is not a check name`)
  if (CHECKS.has(name)) throw new Error(`registerClaimCheck: "${name}" is registered already`)
  CHECKS.set(name, check)
  return () => {
    if (CHECKS.get(name) === check) CHECKS.delete(name)
  }
}

/** The registered checks' names, in registration order. */
export const claimCheckNames = (): string[] => [...CHECKS.keys()]

/** What a claim changes: the assignee to set, or nothing. */
export interface ClaimOutcome {
  assigneeId?: string
  /** The assignee the item had when someone else took it over (SPC-10 step 8 tells them). */
  previousAssigneeId?: string
}

/**
 * The claim rule of a move to In progress (`row` is the item before the change; `assigneeId` the assignee the request
 * sets, if any). Throws the refusal; answers what to assign.
 */
export async function claimInProgress(tx: OrgTx, row: WorkItemRow, actor: SpecsActor, opts: { takeOver: boolean; assigneeId?: string | null }): Promise<ClaimOutcome> {
  for (const check of CHECKS.values()) {
    const refusal = await check(tx, row, actor, { takeOver: opts.takeOver })
    if (refusal) throw refusal
  }
  // the request names the assignee itself: that is the claim
  if (opts.assigneeId !== undefined) return {}
  if (row.assigneeId && row.assigneeId !== actor.userId) {
    if (opts.takeOver) return { assigneeId: actor.userId, previousAssigneeId: row.assigneeId }
    if (isProgram(actor.source)) {
      const name = row.assigneeFormer ? 'Former member' : (row.assigneeName ?? null)
      throw new ApiError('assigned_to_other', `This item is assigned to ${name ?? 'someone else'}. Send takeOver: true to take it over.`, { details: { assigneeId: row.assigneeId, assigneeName: name } })
    }
    return {}
  }
  if (!row.assigneeId && isProgram(actor.source)) return { assigneeId: actor.userId }
  return {}
}
