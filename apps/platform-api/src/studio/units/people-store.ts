/** The people and groups with a place in a unit, in the database (ORG-3, `org_unit_people` of migration 0476). The rules are in people.ts. Every function runs in the caller's organisation transaction. */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_UNIT_LIMITS as L, type StudioUnitEntry, type StudioUnitRight } from '@nexgile/platform-client'
import { byWho, column, findWho, roleLets, whoColumns, whoJoins, whoJson, type Who, type WhoKind, type WhoRow } from '../access/store.ts'
import { textList, uuidList } from '../lists.ts'
import { person } from '../projects/store.ts'

/** Rights that make somebody an administrator of a unit. */
export const ADMINISTRATORS: readonly StudioUnitRight[] = ['people', 'manage']

interface EntryRow extends WhoRow {
  id: string
  unitId: string
  unitName: string
  may: StudioUnitRight
  addedAt: Date
  addedBy: string | null
  addedByName: string | null
}

const entryJson = (e: EntryRow): StudioUnitEntry => ({
  id: e.id, unit: { id: e.unitId, name: e.unitName }, who: whoJson(e), may: e.may,
  // whoever looks after a unit makes and shares things in it: that is what `manage` asks for on a project
  roleForbids: !roleLets(e, e.may === 'people' ? 'manage' : e.may), by: person(e.addedBy, e.addedByName), at: e.addedAt.toISOString(),
})

const entriesWith = (tx: OrgTx) => tx.fragment`
  e.id, e.unit_id as "unitId", t.name::text as "unitName", e.may, e.added_at as "addedAt", e.added_by as "addedBy", b.display_name as "addedByName", ${whoColumns(tx)}
  from org_unit_people e join org_units t on t.org_id = e.org_id and t.id = e.unit_id ${whoJoins(tx)}`

/** A page of the entries of a unit and below it, and of its administrators also those above it: those of the unit first, then from the top down. */
export async function listPeople(tx: OrgTx, unit: { id: string; path: readonly string[] }, { which, q, offset }: { which: 'administrators' | 'others'; q: string; offset: number }): Promise<{ entries: StudioUnitEntry[]; total: number }> {
  const isOne = tx.fragment`e.may = any(${textList(tx, ADMINISTRATORS)})`
  const of = tx.fragment`e.org_id = ${tx.orgId} and ${which === 'administrators' ? tx.fragment`${isOne} and (${unit.id} = any(t.path) or t.id = any(${uuidList(tx, unit.path)}))` : tx.fragment`not ${isOne} and ${unit.id} = any(t.path)`}
    and (u.display_name ~ ${lookedForIn(q)} or u.primary_email::text ~ ${lookedForIn(q)} or g.name::text ~ ${lookedForIn(q)} or d.display_name::text ~ ${lookedForIn(q)})`
  const rows = await tx.named('studio.units.people')<EntryRow>`
    select ${entriesWith(tx)} where ${of} order by t.id = ${unit.id} desc, cardinality(t.path), lower(t.name::text), t.id, e.may = 'manage' desc, ${byWho(tx)} limit ${L.page} offset ${offset}`
  const [counted] = await tx.named('studio.units.people_count')<{ n: number }>`select count(*)::int as n from org_unit_people e join org_units t on t.org_id = e.org_id and t.id = e.unit_id ${whoJoins(tx)} where ${of}`
  return { entries: rows.map(entryJson), total: counted!.n }
}

export async function readEntry(tx: OrgTx, id: string): Promise<StudioUnitEntry> {
  const [row] = await tx.named('studio.units.entry')<EntryRow>`select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.id = ${id}`
  return entryJson(row!)
}

/** The ids of the people with a place in a unit or below it, by themselves or through a group: a query in brackets. */
export const peopleOf = (tx: OrgTx, unitId: string) => tx.fragment`(
  with places as (select e.user_id, e.group_id, e.directory_group_id from org_unit_people e join org_units u on u.org_id = e.org_id and u.id = e.unit_id where e.org_id = ${tx.orgId} and ${unitId} = any(u.path))
  select p.user_id as id from places p where p.user_id is not null
  union select g.user_id from places p join org_group_members g on g.org_id = ${tx.orgId} and g.group_id = p.group_id
  union select d.user_id from places p join org_directory_members dm on dm.org_id = ${tx.orgId} and dm.group_id = p.directory_group_id
    join org_directory_people d on d.org_id = ${tx.orgId} and d.id = dm.person_id and d.active where d.user_id is not null)`

export async function countPeopleIn(tx: OrgTx, id: string): Promise<number> {
  const [row] = await tx.named('studio.units.count_people')<{ n: number }>`
    select count(*)::int as n from ${peopleOf(tx, id)} people join memberships m on m.org_id = ${tx.orgId} and m.user_id = people.id and (m.ends_at is null or m.ends_at > now())`
  return row!.n
}

export interface OwnPlace {
  id: string
  may: StudioUnitRight
  kind: WhoKind
  whoId: string
}
const PLACE = (tx: OrgTx) => tx.fragment`id, may, case when user_id is not null then 'person' when group_id is not null then 'group' else 'directory' end as kind, coalesce(user_id, group_id, directory_group_id) as "whoId"`

export async function findPlace(tx: OrgTx, unitId: string, entryId: string): Promise<OwnPlace | null> {
  const [row] = await tx.named('studio.units.place_of')<OwnPlace>`select ${PLACE(tx)} from org_unit_people where org_id = ${tx.orgId} and unit_id = ${unitId} and id = ${entryId} for update`
  return row ?? null
}

export async function placeFor(tx: OrgTx, unitId: string, who: Who): Promise<OwnPlace | null> {
  const [row] = await tx.named('studio.units.place_for')<OwnPlace>`select ${PLACE(tx)} from org_unit_people where org_id = ${tx.orgId} and unit_id = ${unitId} and ${column(tx, who.kind)} = ${who.id}`
  return row ?? null
}

export async function countPlaces(tx: OrgTx, unitId: string): Promise<number> {
  const [row] = await tx.named('studio.units.count_places')<{ n: number }>`select count(*)::int as n from org_unit_people where org_id = ${tx.orgId} and unit_id = ${unitId}`
  return row!.n
}

export async function insertPlace(tx: OrgTx, p: { id: string; unitId: string; who: Who; may: StudioUnitRight; by: string; at: Date }): Promise<void> {
  await tx.named('studio.units.insert_place')`
    insert into org_unit_people (id, org_id, unit_id, ${column(tx, p.who.kind)}, may, added_by, added_at) values (${p.id}, ${tx.orgId}, ${p.unitId}, ${p.who.id}, ${p.may}, ${p.by}, ${p.at})`
}

export async function changePlace(tx: OrgTx, id: string, may: StudioUnitRight): Promise<void> {
  await tx.named('studio.units.change_place')`update org_unit_people set may = ${may} where org_id = ${tx.orgId} and id = ${id}`
}

export async function deletePlace(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.units.delete_place')`delete from org_unit_people where org_id = ${tx.orgId} and id = ${id}`
}

/** People and groups whose name or address holds the words, with what each may in the unit by an entry of its own. */
export const findForUnit = (tx: OrgTx, unitId: string, q: string) =>
  findWho<StudioUnitRight>(tx, (kind, id) => tx.fragment`(select e.may from org_unit_people e where e.org_id = ${tx.orgId} and e.unit_id = ${unitId} and e.${column(tx, kind)} = ${id})`, q)

/** What a person may do in each unit, as one number for each: more is more. */
export async function reachOf(tx: OrgTx, userId: string): Promise<Map<string, { may: number; runs: number }>> {
  const rows = await tx.named('studio.units.reach')<{ id: string; may: number; runs: number }>`select unit_id as id, may::int as may, runs::int as runs from org_unit_rights(${tx.orgId}, ${userId})`
  return new Map(rows.map(({ id, may, runs }) => [id, { may, runs }]))
}
