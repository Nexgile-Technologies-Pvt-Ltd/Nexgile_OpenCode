/**
 * Roles from groups (#1147): an owner says which group of the identity provider has which role here, and each sign-in through the
 * provider sets the role of the person who signs in by it.
 *
 * - The groups are a claim (OIDC) or an attribute (SAML), `groups` unless the attribute map names another. A name counts exactly as the
 *   provider sends it: Microsoft Entra ID sends the ids of groups.
 * - Somebody in several groups of the table gets the highest of their roles. The role follows the groups: it is set again at each sign-in,
 *   also over one that somebody chose by hand.
 * - Somebody in none of them keeps a role that was chosen for them. One that a group gave goes back to the role for new members, since
 *   the company took them out of the group.
 * - An owner stays an owner, and no group makes one: the organisation must not depend on a list kept elsewhere.
 * - When the provider leaves the groups out because there are too many for a token (Entra ID: more than 200, or 150 with SAML), nothing is
 *   known, and the role stays.
 */
import type { OrgTx } from '@nexgile/db'
import { isOwner, type OrgRole, type SsoAttributeMap, type SsoGroupRole } from '@nexgile/platform-client'
import { SSO_GROUP_NAME_MAX, SSO_GROUPS_ATTRIBUTE } from '@nexgile/platform-client'
import { cutTitle } from '../../audit/activity.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { runMemberRoleChangedHooks } from '../orgs/hooks.ts'
import { notifyMembershipChanged } from '../orgs/store.ts'

/** Who changes a role that a group gives, in the log: nobody of the organisation did. */
export const SSO_GROUPS_ACTOR = 'sso.groups'
/** What Entra ID sends in a SAML assertion in place of the groups when they are too many. */
const ENTRA_GROUPS_LINK = 'http://schemas.microsoft.com/claims/groups.link'

/** The groups the provider sent for this person: none when it named none, null when it left them out because they are too many. */
export function groupsOf(claims: Readonly<Record<string, unknown>>, map: SsoAttributeMap): string[] | null {
  const name = map.groups ?? SSO_GROUPS_ATTRIBUTE
  const value = claims[name]
  if (value === undefined) {
    const elsewhere = claims._claim_names
    if (claims.hasgroups === true || claims.hasgroups === 'true' || claims[ENTRA_GROUPS_LINK] !== undefined) return null
    if (typeof elsewhere === 'object' && elsewhere !== null && Object.hasOwn(elsewhere, name)) return null
  }
  const names = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= SSO_GROUP_NAME_MAX)
  return [...new Set(names)]
}

const RANK: Readonly<Record<SsoGroupRole['role'], number>> = { admin: 3, editor: 2, viewer: 1 }

/** The highest role that the groups give, and the group that gives it (the first in the owner's table), or null. */
export function roleOfGroups(table: readonly SsoGroupRole[], groups: readonly string[]): SsoGroupRole | null {
  const mine = new Set(groups)
  let best: SsoGroupRole | null = null
  for (const row of table) if (mine.has(row.group) && (!best || RANK[row.role] > RANK[best.role])) best = row
  return best
}

export interface GroupRolesProvider {
  id: string
  defaultRole: 'editor' | 'viewer'
  groupRoles: readonly SsoGroupRole[]
}

/** Sets the role of a member who signs in by their groups, with everything that follows a change of a role. */
export async function followGroups(
  tx: OrgTx,
  provider: GroupRolesProvider,
  groups: readonly string[] | null,
  member: { userId: string; role: OrgRole; roleGroup: string | null },
  opts: { auditSink: AuditSink; at: Date; request?: { requestId: string; ip: string; userAgent: string | null } },
): Promise<void> {
  if (provider.groupRoles.length === 0 || groups === null || isOwner(member.role)) return
  const given = roleOfGroups(provider.groupRoles, groups)
  if (!given && member.roleGroup === null) return
  const role = given?.role ?? provider.defaultRole
  const group = given?.group ?? null
  if (role === member.role && group === member.roleGroup) return
  await tx.named('sso.group_role')`update memberships set role = ${role}, role_group = ${group} where org_id = ${tx.orgId} and user_id = ${member.userId}`
  if (role === member.role) return
  await opts.auditSink.record(
    {
      action: 'sso.member.role_changed',
      orgId: tx.orgId,
      actor: { type: 'system', id: SSO_GROUPS_ACTOR },
      target: { type: 'user', id: member.userId },
      outcome: 'success',
      details: { from: member.role, to: role, group: group && cutTitle(group), provider_id: provider.id },
      requestId: opts.request?.requestId ?? null,
      ip: opts.request?.ip ?? null,
      userAgent: opts.request?.userAgent ?? null,
    },
    tx,
  )
  await notifyMembershipChanged(tx, member.userId)
  await runMemberRoleChangedHooks(tx, { orgId: tx.orgId, userId: member.userId, from: member.role, to: role, at: opts.at, audit: opts.auditSink })
}

/** The organisation's roles no longer come from groups: each stays as it is, and is the organisation's own from now on. */
export async function forgetGroups(tx: OrgTx): Promise<void> {
  await tx.named('sso.group_roles_forget')`update memberships set role_group = null where org_id = ${tx.orgId} and role_group is not null`
}
