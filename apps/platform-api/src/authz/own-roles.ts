/**
 * The rights of an organisation's own roles, wherever the server decides something (CTL-3, docs/cloud/roles.md).
 *
 * A role of the organisation adds its rights to what the built-in role of a person gives (`memberAllows`, policy.ts). Whoever needs to know what
 * somebody may do asks for the action, never for the name of a role: `authz/__tests__/role-names.test.ts` fails on a comparison with one.
 *
 * - of the caller of a route: `standingHere(scope)`, then `memberAllows`; or `mayHere(scope, action)`;
 * - of somebody else: `standingIn(tx, userId)`;
 * - of the rows of a statement over `memberships m`: the column `standingOfRow(tx)`, or the condition `memberMay(tx, action)`;
 * - everybody who may do something, to tell them of it: `peopleWho(tx, action)`.
 *
 * The operator's switch is `cloud.own_roles`. While it is off for an organisation, nobody there has an own role.
 */
import { ownRolesOn, ownRolesSetting, type OrgTx, type SqlFragment, type Tx } from '@nexgile/db'
import { AUDITOR_ACTIONS, rightOf, standingOf, STUDIO_APPROVER_ACTIONS, type OrgRole } from '@nexgile/platform-client'
import type { Action } from './actions.ts'
import { memberAllows, rolesWith, type Standing } from './policy.ts'

export { ownRolesOn } from '@nexgile/db'

export const OWN_ROLES_FLAG = 'cloud.own_roles'

type Fragments = Pick<Tx, 'fragment'>

/** Who somebody is, or only their built-in role, for the functions that take both. */
export type Who = OrgRole | Standing

/** A text[] of names of the code: roles and rights, never what somebody typed. */
const names = (tx: Fragments, list: readonly string[]) => tx.fragment`${`{${list.join(',')}}`}::text[]`

/** The rights of a person's own roles in the organisation of `tx`, for a statement. */
const rightsColumn = (tx: Pick<OrgTx, 'fragment' | 'orgId'>, m: SqlFragment) => (ownRolesOn(tx.orgId) ? tx.fragment`own_rights(${m}.org_id, ${m}.user_id)` : tx.fragment`null::text[]`)

/** A column with who a row of `memberships` is (`Standing`). */
export const standingOfRow = (tx: Pick<OrgTx, 'fragment' | 'orgId'>, m = tx.fragment`m`) =>
  tx.fragment`jsonb_strip_nulls(jsonb_build_object('role', ${m}.role, 'studioApprover', nullif(${m}.studio_approver, false), 'auditor', nullif(${m}.auditor, false), 'rights', ${rightsColumn(tx, m)}))`

/** The same in a statement over several organisations, or where the row may be missing: null then. `acrossOrganisations` first, for the own roles. */
export const standingAcross = (tx: Fragments, m = tx.fragment`m`) =>
  tx.fragment`case when ${m}.user_id is null then null else jsonb_strip_nulls(jsonb_build_object('role', ${m}.role, 'studioApprover', nullif(${m}.studio_approver, false), 'auditor', nullif(${m}.auditor, false), 'rights', own_rights(${m}.org_id, ${m}.user_id))) end`

/** The SQL condition "`memberAllows` this action" for a row of `memberships` of the organisation of `tx`. */
export function memberMay(tx: Pick<OrgTx, 'fragment' | 'orgId'>, action: Action, m = tx.fragment`m`): SqlFragment {
  const right = ownRolesOn(tx.orgId) ? rightOf(action) : null
  const approver = STUDIO_APPROVER_ACTIONS.includes(action) ? tx.fragment` or ${m}.studio_approver` : tx.fragment``
  const auditor = AUDITOR_ACTIONS.includes(action) ? tx.fragment` or ${m}.auditor` : tx.fragment``
  const own = right ? tx.fragment` or ${m}.user_id = any (array(select people_with_own_right(${tx.orgId}, ${names(tx, [right])})))` : tx.fragment``
  return tx.fragment`(${m}.role = any (${names(tx, rolesWith(action))})${approver}${auditor}${own})`
}

/** The same in a statement over several organisations; `acrossOrganisations` first, for the own roles. */
export function memberMayAcross(tx: Fragments, action: Action, m = tx.fragment`m`): SqlFragment {
  const right = rightOf(action)
  const own = right ? tx.fragment` or own_right_held(${m}.org_id, ${m}.user_id, ${names(tx, [right])})` : tx.fragment``
  return tx.fragment`(${m}.role = any (${names(tx, rolesWith(action))})${own})`
}

/** Says to the database in which of these organisations own roles count, for a transaction that belongs to none (`withUser`, a task of the platform). */
export async function acrossOrganisations(tx: Pick<Tx, 'named'>, orgIds: readonly string[]): Promise<void> {
  const setting = ownRolesSetting(orgIds)
  if (setting) await tx.named('authz.own_roles')`select set_config('app.own_roles', ${setting}, true)`
}

/** `acrossOrganisations` with those that a person is a member of. */
export async function acrossTheirOrganisations(tx: Pick<Tx, 'named'>, userId: string): Promise<void> {
  const rows = await tx.named('authz.own_role_orgs')<{ id: string }>`select org_id::text as id from memberships where user_id = ${userId}`
  await acrossOrganisations(tx, rows.map((r) => r.id))
}

/** Who somebody is in the organisation of `tx`, or null: no member. */
export async function standingIn(tx: OrgTx, userId: string): Promise<Standing | null> {
  const [row] = await tx.named('authz.standing')<{ standing: Standing }>`select ${standingOfRow(tx)} as standing from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
  return row?.standing ?? null
}

/** The people of the organisation of `tx` who may do this, in a fixed order: whom to tell, or to ask. */
export async function peopleWho(tx: OrgTx, action: Action): Promise<string[]> {
  const rows = await tx.named('authz.people_who')<{ id: string }>`select m.user_id::text as id from memberships m where m.org_id = ${tx.orgId} and ${memberMay(tx, action)} order by m.user_id`
  return rows.map((r) => r.id)
}

/** Who the caller of a route is (`OrgScope`). A test's scope may have no more than the role. */
export const standingHere = (scope: { role: OrgRole; standing?: Standing; studioApprover?: true }): Standing => scope.standing ?? { ...standingOf(scope.role), ...(scope.studioApprover && { studioApprover: true }) }

/** Whether the caller of a route may do this too. */
export const mayHere = (scope: { role: OrgRole; standing?: Standing; studioApprover?: true }, action: Action): boolean => memberAllows(standingHere(scope), action)
