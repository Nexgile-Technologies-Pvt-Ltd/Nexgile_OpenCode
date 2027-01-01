/**
 * The rules of an organisation's own roles (CTL-3, docs/cloud/roles.md): who may make, change, give and take away what.
 *
 * - Nobody gives a right that they do not have: not by giving a role, not by adding a right to a role that others have, and not by putting another role in
 *   the place of a deleted one (403 `right_missing`, with the rights). Taking a right away is open to whoever manages roles.
 * - What only the built-in roles can do is no right (`BUILT_IN_ONLY_ACTIONS`), so no own role is as strong as an Owner.
 * - A change holds at once (`rightsChanged`), and each stands in the audit log.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import {
  BUILT_IN_ROLES, isRight, memberAllows, OWN_ROLE_LIMITS as L, RIGHT_IDS, rightsLackedBy, withTaken, type BuiltInRole, type OwnRole, type RoleHolderKind,
} from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { Standing } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import type { Actor, OrgStore } from '../orgs/store.ts'
import { rightsChanged } from './changed.ts'
import { countRoles, deleteRoleRow, getRole, holdRole, insertGrant, insertRole, moveGrants, peopleOfHolder, peopleOfRoles, saveRole, thoseThere, type RoleRow } from './store.ts'

export interface OwnRolesEnv {
  audit: AuditSink
  now: () => number
  orgs: Pick<OrgStore, 'updateRole'>
}

/** Who asks: the person or token for the records, and what they may do. */
export interface RoleActor extends Actor {
  standing: Standing
  /** Null for a service token, which is nobody. */
  personId: string | null
}

const missing = (): ApiError => new ApiError('not_found', 'There is no such role.')
const nameTaken = (): ApiError => new ApiError('conflict', 'There is a role with this name already.', { details: { reason: 'name_taken' } })
const wrong = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** The names of the built-in roles belong to them, however they are written. */
const RESERVED = new Set(BUILT_IN_ROLES.flatMap((id) => [id, id.replace('_', ' ')]))
const nameOf = (name: string): string => {
  const as = name.normalize('NFC')
  if (RESERVED.has(as.toLowerCase())) throw nameTaken()
  return as
}

type RoleAction = 'role.created' | 'role.changed' | 'role.deleted' | 'role.given' | 'role.taken'
const record = <A extends RoleAction>(env: OwnRolesEnv, tx: OrgTx, actor: RoleActor, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId },
      target: { type: 'role', id },
      outcome: 'success',
      details,
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
    },
    tx,
  )

/** Refuses to give what the giver does not have. */
export function mustHave(actor: { standing: Standing }, action: string, rights: readonly string[]): void {
  const lacked = rightsLackedBy(actor.standing, rights)
  if (lacked.length === 0) return
  throw new AuthzRefusal(action, 'right_missing', 'forbidden', { message: 'You cannot give a right that you do not have yourself.', details: { reason: 'right_missing', rights: lacked } })
}

async function held(tx: OrgTx, id: string, expectedVersion: number | null, hold: 'share' | 'change'): Promise<RoleRow> {
  const role = await holdRole(tx, id, hold)
  if (!role) throw missing()
  if (expectedVersion !== null && role.version !== expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: role.version } })
  return role
}

/** Two people who take the same name at the same moment: the second one hears that there is one. */
async function named<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw sqlState(error) === '23505' ? nameTaken() : error
  }
}

const answer = async (tx: OrgTx, id: string): Promise<OwnRole> => {
  const role = await getRole(tx, id)
  if (!role) throw missing()
  return role
}

export async function createRole(env: OwnRolesEnv, tx: OrgTx, actor: RoleActor, body: { name: string; description: string; madeFrom: string | null; rights: readonly string[] }): Promise<OwnRole> {
  const rights = withTaken(body.rights)
  mustHave(actor, 'role.manage', rights)
  await tx.named('own_roles.lock')`select pg_advisory_xact_lock(hashtextextended(${`own-roles:${tx.orgId}`}, 0))`
  if ((await countRoles(tx)) >= L.roles) throw new ApiError('limit_reached', `An organisation can make at most ${L.roles} roles. Delete one that nobody needs.`, { details: { limit: 'own_roles', max: L.roles } })
  let madeFrom = body.madeFrom
  if (madeFrom !== null && !BUILT_IN_ROLES.includes(madeFrom as BuiltInRole)) {
    const from = await holdRole(tx, madeFrom, 'share')
    if (!from) throw wrong('body.madeFrom', 'is no role of this organisation')
    madeFrom = from.name
  }
  const id = Bun.randomUUIDv7()
  const name = nameOf(body.name)
  await named(() => insertRole(tx, { id, name, description: body.description, madeFrom, rights, known: [...RIGHT_IDS] }, actor.personId, new Date(env.now())))
  await record(env, tx, actor, 'role.created', id, { role: name, made_from: madeFrom, rights })
  return answer(tx, id)
}

export async function updateRole(env: OwnRolesEnv, tx: OrgTx, actor: RoleActor, id: string, to: { expectedVersion: number; name?: string | undefined; description?: string | undefined; rights?: readonly string[] | undefined }): Promise<OwnRole> {
  const was = await held(tx, id, to.expectedVersion, 'change')
  // a right that this version does not know stays as it is: a newer one put it there
  const beyond = was.rights.filter((right) => !isRight(right))
  const rights = to.rights ? [...withTaken(to.rights), ...beyond] : was.rights
  const added = rights.filter((right) => !was.rights.includes(right))
  const removed = was.rights.filter((right) => !rights.includes(right))
  mustHave(actor, 'role.manage', added)
  const next = { id, name: to.name === undefined ? was.name : nameOf(to.name), description: to.description ?? was.description, rights, known: [...new Set([...was.known, ...RIGHT_IDS])] }
  const isNew = next.known.length > was.known.length
  if (next.name === was.name && next.description === was.description && added.length === 0 && removed.length === 0 && !isNew) return answer(tx, id)
  await named(() => saveRole(tx, next, actor.personId, new Date(env.now())))
  const people = await peopleOfRoles(tx, [id])
  await record(env, tx, actor, 'role.changed', id, { role: next.name, ...(next.name !== was.name && { role_before: was.name }), added, removed, people: people.length })
  if (added.length > 0 || removed.length > 0) await rightsChanged(tx, people, removed.length > 0 ? new Date(env.now()) : null)
  return answer(tx, id)
}

export async function deleteRole(env: OwnRolesEnv, tx: OrgTx, actor: RoleActor, id: string, { expectedVersion, instead }: { expectedVersion: number; instead?: string | undefined }): Promise<void> {
  if (instead === id) throw wrong('query.instead', 'is the role that is deleted')
  // two roles are always held in the same order, so that nobody waits for somebody who waits for them
  const other = instead && instead !== 'nothing' ? instead : null
  if (other && other < id && !(await holdRole(tx, other, 'share'))) throw wrong('query.instead', 'is no role of this organisation')
  const role = await held(tx, id, expectedVersion, 'change')
  const { holders } = await answer(tx, id)
  if (instead === undefined && holders.people + holders.groups + holders.tokens > 0) {
    throw new ApiError('conflict', 'Somebody has this role. Say what they get instead.', { details: { reason: 'role_in_use', people: holders.people, groups: holders.groups, tokens: holders.tokens } })
  }
  const people = await peopleOfRoles(tx, [id])
  if (other) {
    const next = await holdRole(tx, other, 'share')
    if (!next) throw wrong('query.instead', 'is no role of this organisation')
    mustHave(actor, 'role.manage', next.rights)
    await moveGrants(tx, id, other, actor.personId, new Date(env.now()))
  }
  await deleteRoleRow(tx, id)
  await record(env, tx, actor, 'role.deleted', id, { role: role.name, people: holders.people, groups: holders.groups, programs: holders.tokens, instead: other })
  await rightsChanged(tx, people, new Date(env.now()))
}

export async function giveRole(env: OwnRolesEnv, tx: OrgTx, actor: RoleActor, id: string, { to, only }: { to: ReadonlyArray<{ kind: RoleHolderKind; id: string }>; only: boolean }): Promise<number> {
  const role = await held(tx, id, null, 'share')
  mustHave(actor, 'role.manage', role.rights)
  if (only && to.some(({ kind }) => kind !== 'person')) throw wrong('body.only', 'is for people only')
  if (only && !memberAllows(actor.standing, 'member.role.update')) throw new AuthzRefusal('member.role.update', 'role', 'forbidden')
  // a service token is a key: whoever gives it more has to be somebody who may make one
  if (to.some(({ kind }) => kind === 'token') && !memberAllows(actor.standing, 'api_token.service.manage')) throw new AuthzRefusal('api_token.service.manage', 'role', 'forbidden')
  const at = new Date(env.now())
  const changed: string[] = []
  let given = 0
  // always in the same order: two who give the same role to the same people at once wait for each other once
  const each = [...new Map(to.map((who) => [`${who.kind}:${who.id}`, who])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, who]) => who)
  for (const kind of new Set(each.map((who) => who.kind))) {
    const wanted = each.filter((who) => who.kind === kind)
    const there = await thoseThere(tx, kind, wanted.map((who) => who.id))
    const gone = wanted.find((who) => !there.has(who.id))
    if (gone) throw new ApiError('not_found', 'One of them is not in this organisation any more.', { details: { reason: 'holder_not_found', kind, id: gone.id } })
  }
  for (const who of each) {
    if (only) {
      await env.orgs.updateRole(tx, actor, actor.standing, who.id, 'viewer')
      const taken = await tx.named('own_roles.take_others')<{ roleId: string; name: string }>`
        with gone as (delete from org_role_grants where org_id = ${tx.orgId} and user_id = ${who.id} and role_id <> ${id} returning role_id)
        select r.id::text as "roleId", r.name::text as name from gone g join org_roles r on r.org_id = ${tx.orgId} and r.id = g.role_id order by lower(r.name::text)`
      for (const other of taken) await record(env, tx, actor, 'role.taken', other.roleId, { role: other.name, kind: 'person', from: who.id })
    }
    if (await insertGrant(tx, id, who, actor.personId, at)) {
      given++
      await record(env, tx, actor, 'role.given', id, { role: role.name, kind: who.kind, to: who.id })
      changed.push(...(await peopleOfHolder(tx, who)))
    } else if (only) changed.push(who.id)
  }
  await rightsChanged(tx, changed, only ? at : null)
  return given
}

export async function takeRole(env: OwnRolesEnv, tx: OrgTx, actor: RoleActor, id: string, grantId: string): Promise<void> {
  const role = await held(tx, id, null, 'share')
  const [gone] = await tx.named('own_roles.take')<{ kind: RoleHolderKind; id: string }>`
    delete from org_role_grants where org_id = ${tx.orgId} and role_id = ${id} and id = ${grantId}
    returning case when user_id is not null then 'person' when group_id is not null then 'group' when directory_group_id is not null then 'directory' else 'token' end as kind,
      coalesce(user_id, group_id, directory_group_id, token_id)::text as id`
  if (!gone) throw new ApiError('not_found', 'They do not have this role any more.', { details: { reason: 'grant_gone' } })
  await record(env, tx, actor, 'role.taken', id, { role: role.name, kind: gone.kind, from: gone.id })
  await rightsChanged(tx, await peopleOfHolder(tx, gone), new Date(env.now()))
}

