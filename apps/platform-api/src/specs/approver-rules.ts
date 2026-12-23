/**
 * Who may approve in a step, as pure rules of a person's role (SPC-07, SGN-1, SGN-2): shared by the approvals of a
 * spec's phases (`approvals.ts`) and the decisions on change requests (`change-requests/`), so both mean the same.
 */
import { DEFAULT_STEP_ID, type ApprovalStepRule } from '@nexgile/spec-model/approval-steps'
import { SPECS_APPROVE_SCOPE } from '@nexgile/platform-client'
import type { SpecsActor, SpecsRole } from './authz.ts'
import type { StandIn } from './deputies/store.ts'

export const ROLE_RANK: Readonly<Record<SpecsRole, number>> = { owner: 5, admin: 4, editor: 3, commenter: 2, viewer: 1 }

export type Who = Pick<ApprovalStepRule, 'approverRoles' | 'approvers'> & { id?: string }

/** Who somebody is for an approval: their role on the project, or an Approver among the spec's guests (SGN-2). */
export type ApprovingRole = SpecsRole | 'guest'

/**
 * Step 2's rule for a role: in `approverRoles`, or named in `approvers` with at least `editor`. A guest Approver counts
 * in a named step (SGN-1) that names them, and in a phase without steps by what they were invited for. Pure.
 */
export function roleMayApprove(policy: Who, userId: string, role: ApprovingRole | null): boolean {
  if (!role) return false
  if (role === 'guest') return policy.id === undefined || policy.id === DEFAULT_STEP_ID || policy.approvers.includes(userId)
  if (policy.approverRoles.includes(role)) return true
  return policy.approvers.includes(userId) && ROLE_RANK[role] >= ROLE_RANK.editor
}

/**
 * SGN-8: the lowest role with which a deputy could approve in a step for `person`; null when the person may not approve
 * there themselves. Named: `editor`, as for everybody who is named; by their role: the lowest role the step takes. Pure.
 */
export function deputyNeeds(policy: Who, person: { userId: string; role: SpecsRole | null }): SpecsRole | null {
  if (!person.role || !roleMayApprove(policy, person.userId, person.role)) return null
  const enough: SpecsRole[] = policy.approverRoles.includes(person.role) ? ([...policy.approverRoles] as SpecsRole[]) : []
  if (policy.approvers.includes(person.userId) && ROLE_RANK[person.role] >= ROLE_RANK.editor) enough.push('editor')
  return enough.reduce((low, role) => (ROLE_RANK[role] < ROLE_RANK[low] ? role : low))
}

/** SGN-8: whether somebody with `role` may approve in a step for `person`, whom they stand in for. Pure. */
export function deputyMayApprove(policy: Who, person: { userId: string; role: SpecsRole | null }, role: ApprovingRole | null): boolean {
  const needs = deputyNeeds(policy, person)
  return needs !== null && role !== null && role !== 'guest' && ROLE_RANK[role] >= ROLE_RANK[needs]
}

/** Whose turn an approval of somebody can be: their own, by their role, and that of the people they stand in for (SGN-8). */
export interface Acting {
  userId: string
  role: ApprovingRole | null
  standsInFor: Array<StandIn & { role: SpecsRole | null }>
}

/** `turnToApprove`'s view of somebody. */
export const approverOf = ({ userId, role, standsInFor }: Acting) => ({
  userId,
  mayApprove: (step: Who) => roleMayApprove(step, userId, role),
  standsInFor: standsInFor.map((p) => ({ userId: p.userId, mayApprove: (step: Who) => deputyMayApprove(step, p, role) })),
})

/** Whether somebody has a part in a step: their own, or as a deputy. */
export const belongsTo = (acting: Acting) => {
  const { mayApprove, standsInFor } = approverOf(acting)
  return (step: Who) => mayApprove(step) || standsInFor.some((p) => p.mayApprove(step))
}

/** Whether the actor's source may act on approvals: a person; an API token or MCP client with `specs:approve`. */
export function sourceMayApprove(actor: Pick<SpecsActor, 'source' | 'scopes'>): boolean {
  if (actor.source === 'person') return true
  if (actor.source === 'api' || actor.source === 'mcp') return actor.scopes?.includes(SPECS_APPROVE_SCOPE) === true
  return false
}
