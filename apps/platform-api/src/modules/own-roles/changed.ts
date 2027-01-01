/**
 * What somebody may do has changed because of an own role (CTL-3): their open connections to workspaces are checked again at once, and their open pages
 * read again who they are, as soon as the transaction commits. Whatever asks the server finds the new rights by itself, with its next request. What goes on
 * without a request (threads that work for them, approvals that wait for more, units without an administrator) hears of a loss by `registerOnRightsLost`.
 */
import { ownRolesOn, type OrgTx } from '@nexgile/db'
import { tellOpenPages } from '../../notifications/open-pages.ts'
import { uuidArray } from '../../notifications/preferences.ts'
import { runRightsLostHooks } from '../orgs/hooks.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../orgs/store.ts'

/** `lostAt`: when they may have lost a right; null: they only got more. */
export async function rightsChanged(tx: OrgTx, userIds: readonly string[], lostAt: Date | null): Promise<void> {
  const people = [...new Set(userIds)]
  if (people.length === 0 || !ownRolesOn(tx.orgId)) return
  await tx.named('own_roles.changed')`
    select pg_notify(${MEMBERSHIP_CHANGED_CHANNEL}, json_build_object('org_id', ${tx.orgId}::text, 'user_id', person::text)::text) from unnest(${uuidArray(people)}::uuid[]) as person`
  await tellOpenPages(tx, people)
  if (lostAt) await runRightsLostHooks(tx, { userIds: people, at: lostAt })
}

/** Whether a group (made here, or of the company's directory) has an own role: then whoever comes in or goes out has other rights. */
export async function groupHasRoles(tx: OrgTx, groupIds: readonly string[]): Promise<boolean> {
  if (groupIds.length === 0 || !ownRolesOn(tx.orgId)) return false
  const ids = tx.fragment`${uuidArray(groupIds)}::uuid[]`
  return (await tx.named('own_roles.group_has')`select 1 from org_role_grants where org_id = ${tx.orgId} and (group_id = any(${ids}) or directory_group_id = any(${ids})) limit 1`).length > 0
}

/** The rights that a group gives to whoever is in it, by its own roles, also while the switch is off: they would count when it is on again. */
export async function rightsOfGroup(tx: OrgTx, groupId: string): Promise<string[]> {
  const [row] = await tx.named('own_roles.group_rights')<{ rights: string[] }>`
    select coalesce(array_agg(distinct x.name order by x.name), '{}') as rights
    from org_role_grants g join org_roles r on r.org_id = g.org_id and r.id = g.role_id cross join lateral unnest(r.rights) as x (name)
    where g.org_id = ${tx.orgId} and (g.group_id = ${groupId} or g.directory_group_id = ${groupId})`
  return row?.rights ?? []
}
