/**
 * The rights of an organisation's own roles, wherever the server decides something (CTL-3, docs/cloud/roles.md).
 *
 * A role of the organisation adds its rights to what the built-in role of a person gives (`memberAllows`, policy.ts). Whoever needs to know what
 * somebody may do asks for the action, never for the name of a role: `authz/__tests__/role-names.test.ts` fails on a comparison with one.
 *
 * - of the caller of a route: `memberAllows(orgScope(ctx).standing, action)`;
 * - of somebody else: `standingIn(tx, userId)`;
 * - of the rows of a statement over `memberships m`: the column `standingOfRow(tx)` (`standingOfEveryRow(tx)` where it asks for everybody), or the condition
 *   `memberMay(tx, action)`;
 * - everybody who may do something, to tell them of it: `peopleWho(tx, action)`.
 *
 * The operator's switch is `cloud.own_roles`. While it is off for an organisation, nobody there has an own role.
 */
import { ownRolesOn, ownRolesSetting, type OrgTx, type SqlFragment, type Tx } from '@nexgile/db'
import { AUDITOR_ACTIONS, rightOf, STUDIO_APPROVER_ACTIONS, type OrgRole } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { Action } from './actions.ts'
import { rolesWith, type Standing } from './policy.ts'

export { ownRolesOn } from '@nexgile/db'

export const OWN_ROLES_FLAG = 'cloud.own_roles'

type Fragments = Pick<Tx, 'fragment'>

/** Who somebody is, or only their built-in role, for the functions that take both. */
export type Who = OrgRole | Standing
export type { Standing }

/** A text[] of names of the code: roles and rights, never what somebody typed. */
const names = (tx: Fragments, list: readonly string[]) => tx.fragment`${`{${list.join(',')}}`}::text[]`

/** The rights of a person's own roles in the organisation of `tx`, for a statement. */
const rightsColumn = (tx: Pick<OrgTx, 'fragment' | 'orgId'>, m: SqlFragment) => (ownRolesOn(tx.orgId) ? tx.fragment`own_rights(${m}.org_id, ${m}.user_id)` : tx.fragment`null::text[]`)
const standing = (tx: Fragments, m: SqlFragment, rights: SqlFragment) =>
  tx.fragment`jsonb_strip_nulls(jsonb_build_object('role', ${m}.role, 'studioApprover', nullif(${m}.studio_approver, false), 'auditor', nullif(${m}.auditor, false), 'rights', ${rights}))`

/** A column with who a row of `memberships` is (`Standing`), for one person or a few. */
export const standingOfRow = (tx: Pick<OrgTx, 'fragment' | 'orgId'>, m = tx.fragment`m`) => standing(tx, m, rightsColumn(tx, m))

/**
 * The same in a statement over everybody of the organisation: the own roles of all are read once, and each row only finds its person among them. Asked for
 * each row by itself, they take 4 seconds of an organisation with 10,000 people.
 */
export const standingOfEveryRow = (tx: Pick<OrgTx, 'fragment' | 'orgId'>, m = tx.fragment`m`) =>
  standing(tx, m, ownRolesOn(tx.orgId) ? tx.fragment`(select own_rights_by_person(${tx.orgId})) -> ${m}.user_id::text` : tx.fragment`null::text[]`)

/**
 * The same in a statement over several organisations, or where the row may be missing: null then. `acrossOrganisations` first, for the own roles. Where an
 * organisation has none, `own_rights` is not asked: PostgreSQL makes the plan of such a function anew for each statement, which is 4 ms of a `me` of 6 (LST-4).
 */
export const standingAcross = (tx: Fragments, m = tx.fragment`m`) =>
  tx.fragment`case when ${m}.user_id is null then null else jsonb_strip_nulls(jsonb_build_object('role', ${m}.role, 'studioApprover', nullif(${m}.studio_approver, false), 'auditor', nullif(${m}.auditor, false), 'rights', case when own_roles_on(${m}.org_id) then own_rights(${m}.org_id, ${m}.user_id) end)) end`

/** An action, or several of which one is enough. */
export type Actions = Action | readonly Action[]
const listOf = (actions: Actions): readonly Action[] => (typeof actions === 'string' ? [actions] : actions)
const rolesWithOne = (actions: Actions): string[] => [...new Set(listOf(actions).flatMap((a) => rolesWith(a)))]
const rightsOf = (actions: Actions): string[] => [...new Set(listOf(actions).flatMap((a) => rightOf(a) ?? []))]
/** What gives an action beside the role and the own roles: the marks of a Studio approver and of an auditor. */
const marks = (tx: Fragments, actions: Actions, m: SqlFragment): SqlFragment =>
  tx.fragment`${listOf(actions).some((a) => STUDIO_APPROVER_ACTIONS.includes(a)) ? tx.fragment` or ${m}.studio_approver` : tx.fragment``}${listOf(actions).some((a) => AUDITOR_ACTIONS.includes(a)) ? tx.fragment` or ${m}.auditor` : tx.fragment``}`

/** The SQL condition "`memberAllows` this action" (or one of these) for a row of `memberships` of the organisation of `tx`. */
export function memberMay(tx: Pick<OrgTx, 'fragment' | 'orgId'>, actions: Actions, m = tx.fragment`m`): SqlFragment {
  const rights = ownRolesOn(tx.orgId) ? rightsOf(actions) : []
  const own = rights.length > 0 ? tx.fragment` or ${m}.user_id in (select people_with_own_right(${tx.orgId}, ${names(tx, rights)}))` : tx.fragment``
  return tx.fragment`(${m}.role = any (${names(tx, rolesWithOne(actions))})${marks(tx, actions, m)}${own})`
}

/** A row of `memberships` of somebody without an own role. */
export const hasNoOwnRole = (tx: Pick<OrgTx, 'fragment' | 'orgId'>, m = tx.fragment`m`): SqlFragment => tx.fragment`(${rightsColumn(tx, m)} is null)`

/** The same in a statement over several organisations; `acrossOrganisations` first, for the own roles. */
export function memberMayAcross(tx: Fragments, actions: Actions, m = tx.fragment`m`): SqlFragment {
  const rights = rightsOf(actions)
  const own = rights.length > 0 ? tx.fragment` or (own_roles_on(${m}.org_id) and own_right_held(${m}.org_id, ${m}.user_id, ${names(tx, rights)}))` : tx.fragment``
  return tx.fragment`(${m}.role = any (${names(tx, rolesWithOne(actions))})${marks(tx, actions, m)}${own})`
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

/** A row of `memberships` of somebody whom a sign-in lets in: no account that is switched off or suspended, and no member whose last day is over. */
export const isActiveRow = (tx: Fragments, m = tx.fragment`m`): SqlFragment =>
  tx.fragment`((${m}.ends_at is null or ${m}.ends_at > now()) and exists (
    select 1 from users active where active.id = ${m}.user_id and active.disabled_at is null and active.suspended_at is null and active.deleted_at is null))`

/** The same for a person who may also be a guest of one project, without a row of `memberships`. */
export async function isActivePerson(tx: OrgTx, userId: string): Promise<boolean> {
  const [row] = await tx.named('authz.active_person')<{ active: boolean }>`
    select exists (select 1 from users u where u.id = ${userId} and u.disabled_at is null and u.suspended_at is null and u.deleted_at is null)
      and not exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and m.ends_at <= now()) as active`
  return row!.active
}

/**
 * `standingIn` for somebody before whom no sign-in stands, such as the writer of a message in a chat program, or the person for whom a job works: what a
 * sign-in refuses is refused here (`isActiveRow`).
 */
export async function memberNow(tx: OrgTx, userId: string): Promise<Standing | null> {
  const [row] = await tx.named('authz.member_now')<{ standing: Standing }>`
    select ${standingOfRow(tx)} as standing from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and ${isActiveRow(tx)}`
  return row?.standing ?? null
}

/** `standingIn` of the person that a route or a tool acts for: 404 for nobody of the organisation. */
export async function memberStanding(tx: OrgTx, userId: string): Promise<Standing> {
  const who = await standingIn(tx, userId)
  if (!who) throw new ApiError('not_found')
  return who
}

/** The people of the organisation of `tx` who may do this, in a fixed order: whom to tell, or to ask. Nobody whose last day is over. */
export async function peopleWho(tx: OrgTx, actions: Actions): Promise<string[]> {
  const rows = await tx.named('authz.people_who')<{ id: string }>`
    select m.user_id::text as id from memberships m where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and ${memberMay(tx, actions)} order by m.user_id`
  return rows.map((r) => r.id)
}

// ── what stays with a built-in role ──────────────────────────────────────────

/**
 * A row of `memberships` of an Owner. For what belongs to the Owners as such, which no own role can give (`BUILT_IN_ONLY_ACTIONS`): that one stays,
 * the money, the sign-in of the company, the end of the organisation. Everything else asks `memberMay`.
 */
export const isOwnerRow = (tx: Fragments, m = tx.fragment`m`): SqlFragment => tx.fragment`(${m}.role = 'owner')`

/** A row of somebody whose built-in role is Viewer: they can ask for a role that does more, whatever their own roles add. */
export const isViewerRow = (tx: Fragments, m = tx.fragment`m`): SqlFragment => tx.fragment`(${m}.role = 'viewer')`

/** The Owners of an organisation, in a fixed order. */
export async function orgOwners(tx: Pick<Tx, 'fragment' | 'named'>, orgId: string): Promise<string[]> {
  const rows = await tx.named('authz.owners')<{ id: string }>`select m.user_id::text as id from memberships m where m.org_id = ${orgId} and ${isOwnerRow(tx)} order by m.user_id`
  return rows.map((r) => r.id)
}
