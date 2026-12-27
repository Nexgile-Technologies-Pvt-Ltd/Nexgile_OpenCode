/**
 * What a person may do in Studio (STU-1). The role decides (`POLICY`, `studio.*` in authz/policy.ts), and one rule more
 * depends on the person: who wrote something in a version does not approve its release. So a release always needs two people, and in
 * a personal space it is not possible at all (`PERSONAL_SPACE_BLOCKED_ACTIONS`).
 *
 * An administrator can let a member of any role approve (`memberships.studio_approver`, `memberAllows` in authz/policy.ts), so that
 * whoever answers for a release does not have to run the organisation.
 */
import type { OrgTx } from '@nexgile/db'
import { mayApproveReleaseOf, personalSpaceAllows, STUDIO_ACTIONS, type StudioReleaseApproval, type StudioAction } from '@nexgile/platform-client'
import { AuthzRefusal } from '../authz/authorize.ts'
import { memberAllows, POLICY, type Standing } from '../authz/policy.ts'
import { textList } from './lists.ts'

/** What an approver does (`STUDIO_APPROVER_ACTIONS`). */
export type ApproverAction = 'studio.entry.approve' | 'studio.release.approve' | 'studio.store.approve'

/** Which rows of `memberships m` have the right to approve this: `memberAllows` as a condition of a query. */
export const approves = (tx: OrgTx, action: ApproverAction) => tx.fragment`(m.role = any(${textList(tx, POLICY[action] as readonly string[])}) or m.studio_approver)`

/** The actions of Studio that this member has in the space, in the order of `STUDIO_ACTIONS`. */
export function studioActionsOf(member: Standing, personal: boolean): StudioAction[] {
  return STUDIO_ACTIONS.filter((action) => memberAllows(member, action) && (!personal || personalSpaceAllows(action)))
}

/** Whether a release can get the approval of a second person in the organisation of `tx`. */
export async function releaseApprovalOf(tx: OrgTx): Promise<{ personal: boolean; releaseApproval: StudioReleaseApproval }> {
  const [row] = await tx.named('studio.approval')<{ personal: boolean; approvers: number }>`
    select o.personal, (select count(*)::int from memberships m where m.org_id = o.id and ${approves(tx, 'studio.release.approve')}) as approvers
    from organizations o where o.id = ${tx.orgId}`
  if (!row) throw new Error('the organisation of the transaction is not there')
  return { personal: row.personal, releaseApproval: row.personal ? 'personal_space' : row.approvers > 1 ? 'possible' : 'one_approver' }
}

/**
 * The second half of `studio.release.approve`, after the route's `authorize()` allowed the member: 403 `forbidden` with
 * `details.reason: 'edited_by_you'` when the person is one of those who edited the version.
 */
export function requireSecondPerson(editors: Iterable<string>, userId: string, target?: Record<string, string>): void {
  if (mayApproveReleaseOf(editors, userId)) return
  throw new AuthzRefusal('studio.release.approve', 'edited_by_you', 'forbidden', {
    message: 'You wrote, changed or put in something that is new since the last release, so somebody else has to approve this one.',
    details: { reason: 'edited_by_you' },
    ...(target ? { target } : {}),
  })
}
