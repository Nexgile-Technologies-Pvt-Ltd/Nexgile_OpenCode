/**
 * A unit without an administrator (ORG-3, docs/agents/units.md): the last one left the organisation, may do less in it now, or gave the unit up.
 * Whoever looks after what is above it hears so once, and says who does it from now on: the administrators of the nearest unit above that has
 * some, else the Owners and Admins. It runs in the transaction in which it happens.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { roleAllows } from '@nexgile/platform-client'
import { memberMay } from '../../authz/own-roles.ts'
import { registerOnMemberLeaving, registerOnMemberRoleChanged, registerOnRightsLost } from '../../modules/orgs/hooks.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { textList, uuidList } from '../lists.ts'
import { ADMINISTRATORS, reachOf } from './people-store.ts'

interface Unit {
  id: string
  name: string
  path: string[]
}

/** The units in which the person has a place as administrator, by themselves or through a group. */
export const lookedAfterBy = (tx: OrgTx, userId: string): Promise<Unit[]> =>
  forNobody(tx, () => tx.named('studio.units.looked_after')<Unit>`
    select u.id, u.name::text as name, to_jsonb(u.path) as path from org_units u where u.org_id = ${tx.orgId} and exists (
      select 1 from org_unit_people e where e.org_id = u.org_id and e.unit_id = u.id and e.may = any(${textList(tx, ADMINISTRATORS)})
        and (e.user_id = ${userId} or e.group_id in (select g.group_id from org_group_members g where g.org_id = ${tx.orgId} and g.user_id = ${userId})
          or e.directory_group_id in (select dm.group_id from org_directory_people d join org_directory_members dm on dm.org_id = d.org_id and dm.person_id = d.id where d.org_id = ${tx.orgId} and d.user_id = ${userId})))`)

/** Who looks after each of these units by a place in it. Null as the unit: the whole organisation. */
export async function administratorsOf(tx: OrgTx, units: readonly string[]): Promise<Map<string | null, string[]>> {
  const rows = await forNobody(tx, () => tx.named('studio.units.administrators')<{ unitId: string | null; userId: string }>`
    with places as (
      select e.unit_id, e.user_id, e.group_id, e.directory_group_id from org_unit_people e where e.org_id = ${tx.orgId} and e.unit_id = any(${uuidList(tx, units)}) and e.may = any(${textList(tx, ADMINISTRATORS)})),
    people as (
      select p.unit_id, p.user_id from places p where p.user_id is not null
      union select p.unit_id, g.user_id from places p join org_group_members g on g.org_id = ${tx.orgId} and g.group_id = p.group_id
      union select p.unit_id, d.user_id from places p join org_directory_members dm on dm.org_id = ${tx.orgId} and dm.group_id = p.directory_group_id
        join org_directory_people d on d.org_id = ${tx.orgId} and d.id = dm.person_id and d.active and d.user_id is not null)
    select p.unit_id as "unitId", m.user_id::text as "userId" from people p join memberships m on m.org_id = ${tx.orgId} and m.user_id = p.user_id
      where ${memberMay(tx, 'studio.unit.manage')} and (m.ends_at is null or m.ends_at > now())
    union all
    select null, m.user_id::text from memberships m where m.org_id = ${tx.orgId} and ${memberMay(tx, 'studio.people.manage')} and (m.ends_at is null or m.ends_at > now())
    order by 1, 2`)
  return new Map([...Map.groupBy(rows, ({ unitId }) => unitId)].map(([id, people]) => [id, people.map(({ userId }) => userId)]))
}

export interface AloneDeps {
  notifier: Notifier
  /** Whether `studio.enabled` and `studio.gaps.org` are on: without them there is no page to which a notice could lead. */
  enabled: (orgId: string) => boolean
}

/** Tells it for those of `units` that have no administrator now. `person`: who was the last one. */
export async function tellAlone(tx: OrgTx, { notifier }: Pick<AloneDeps, 'notifier'>, units: readonly Unit[], person: { id: string; name: string | null }, at: Date): Promise<void> {
  if (units.length === 0) return
  const people = await administratorsOf(tx, [...new Set(units.flatMap(({ path }) => path))])
  for (const { id, name, path } of units) {
    if (people.has(id)) continue
    const above = path.slice(0, -1).reverse().find((one) => people.has(one)) ?? null
    const recipients = (people.get(above) ?? []).filter((one) => one !== person.id)
    if (recipients.length === 0) continue
    await notifier.notify(tx, {
      type: 'studio.unit.no_administrator', orgId: tx.orgId, recipients, actorId: null, dedupeKey: `studio:unit:alone:${id}:${person.id}:${at.getTime()}`,
      payload: { unitId: id, name: name.slice(0, 200), personName: person.name?.slice(0, 200) || null },
    })
  }
}

async function nameOf(tx: OrgTx, userId: string): Promise<string | null> {
  const [person] = await tx.named('studio.units.person')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return person?.name ?? null
}

/** After somebody changed or took away a place in this unit: when it was their own, and nobody looks after the unit now, those above hear so. */
export async function tellGivenUp(tx: OrgTx, env: Pick<AloneDeps, 'notifier'> & { now(): number }, by: { userId: string }, unit: Unit): Promise<void> {
  if (((await reachOf(tx, by.userId)).get(unit.id)?.runs ?? 0) > 0) return
  await tellAlone(tx, env, [unit], { id: by.userId, name: await nameOf(tx, by.userId) }, new Date(env.now()))
}

/** Those of these people with a place as administrator somewhere who may not look after a unit any more. */
async function unableNow(tx: OrgTx, userIds: readonly string[]): Promise<string[]> {
  const rows = await forNobody(tx, () => tx.named('studio.units.unable_now')<{ id: string }>`
    with places as (select e.user_id, e.group_id, e.directory_group_id from org_unit_people e where e.org_id = ${tx.orgId} and e.may = any(${textList(tx, ADMINISTRATORS)})),
    people as (
      select user_id from places where user_id is not null
      union select g.user_id from places p join org_group_members g on g.org_id = ${tx.orgId} and g.group_id = p.group_id
      union select d.user_id from places p join org_directory_members dm on dm.org_id = ${tx.orgId} and dm.group_id = p.directory_group_id join org_directory_people d on d.org_id = ${tx.orgId} and d.id = dm.person_id and d.user_id is not null)
    select m.user_id::text as id from people p join memberships m on m.org_id = ${tx.orgId} and m.user_id = p.user_id
    where m.user_id = any(${uuidList(tx, userIds)}) and not ${memberMay(tx, 'studio.unit.manage')} order by 1`)
  return rows.map(({ id }) => id)
}

/** For everybody who leaves the organisation, whoever ends it, and for a role that lets nobody look after a unit. */
export function registerStudioUnitLeavers(deps: AloneDeps): () => void {
  const lessNow = async (tx: OrgTx, userIds: readonly string[], at: Date): Promise<void> => {
    for (const id of await unableNow(tx, userIds)) await tellAlone(tx, deps, await lookedAfterBy(tx, id), { id, name: await nameOf(tx, id) }, at)
  }
  const removals = [
    registerOnMemberLeaving('studio.units.alone', async (tx, { orgId, userId }) => {
      if (!deps.enabled(orgId)) return null
      const units = await lookedAfterBy(tx, userId)
      return units.length === 0 ? null : (after, { name, at }) => tellAlone(after, deps, units, { id: userId, name }, at)
    }),
    registerOnMemberRoleChanged('studio.units.alone', async (tx, { orgId, userId, from, to, at }) => {
      if (deps.enabled(orgId) && roleAllows(from, 'studio.unit.manage') && !roleAllows(to, 'studio.unit.manage')) await lessNow(tx, [userId], at)
    }),
    registerOnRightsLost('studio.units.alone', async (tx, { userIds, at }) => {
      if (deps.enabled(tx.orgId)) await lessNow(tx, userIds, at)
    }),
  ]
  return () => removals.forEach((remove) => remove())
}
