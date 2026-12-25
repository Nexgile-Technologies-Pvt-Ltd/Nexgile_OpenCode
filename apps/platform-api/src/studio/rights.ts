/**
 * What a person may do in Studio (STU-1). The role decides (`POLICY`, `studio.*` in authz/policy.ts), and one rule more
 * depends on the person: who wrote something in a version does not approve its release. So a release always needs two people, and in
 * a personal space it is not possible at all (`PERSONAL_SPACE_BLOCKED_ACTIONS`).
 */
import type { OrgTx } from '@nexgile/db'
import { mayApproveReleaseOf, personalSpaceAllows, STUDIO_ACTIONS, type OrgRole, type StudioReleaseApproval, type StudioAction } from '@nexgile/platform-client'
import { textArray } from '../modules/oauth/clients.ts'
import { AuthzRefusal } from '../authz/authorize.ts'
import { POLICY, roleAllows } from '../authz/policy.ts'

/** The actions of Studio a member with this role has in the space, in the order of `STUDIO_ACTIONS`. */
export function studioActionsOf(role: OrgRole, personal: boolean): StudioAction[] {
  return STUDIO_ACTIONS.filter((action) => roleAllows(role, action) && (!personal || personalSpaceAllows(action)))
}

/** Whether a release can get the approval of a second person in the organisation of `tx`. */
export async function releaseApprovalOf(tx: OrgTx): Promise<{ personal: boolean; releaseApproval: StudioReleaseApproval }> {
  const roles = POLICY['studio.release.approve']
  if (roles === 'resource') throw new Error('studio.release.approve is an action of roles')
  const [row] = (await tx.sql`
    select o.personal, (select count(*)::int from memberships m where m.org_id = o.id and m.role = any(${textArray([...roles])}::text[])) as approvers
    from organizations o where o.id = ${tx.orgId}`) as Array<{ personal: boolean; approvers: number }>
  if (!row) throw new Error('the organisation of the transaction is not there')
  return { personal: row.personal, releaseApproval: row.personal ? 'personal_space' : row.approvers > 1 ? 'possible' : 'one_approver' }
}

/**
 * The second half of `studio.release.approve`, after the route's `authorize()` allowed the role: 403 `forbidden` with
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
