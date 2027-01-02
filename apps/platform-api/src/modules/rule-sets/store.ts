/**
 * The named sets of rules in the database (CTL-6; migration 0722_rule_sets.sql, docs/cloud/rule-sets.md): the list, where each one holds, and what can get one.
 * What may be done with them is in service.ts, and which of them meet for a piece of work in collect.ts. Every function runs in the organisation's transaction.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { READY_SETS, RULE_DOORS, RULE_SET_LIMITS as L, SetRules, type ReadySet, type RulePlace, type RulePlaceCandidate, type RulePlaceRef, type RuleSet, type RuleSetPlace } from '@nexgile/platform-client'
import { uuidArray } from '../../notifications/preferences.ts'
import { beginsWith, holdsWords } from '../../text-search/looked-for.ts'

const PERSON = (tx: OrgTx, u: SqlFragment) => tx.fragment`coalesce(nullif(trim(${u}.display_name), ''), ${u}.primary_email::text, '')`
/** A person who made, changed or gave something: null once their account is gone. */
const person = (id: string | null, name: string | null): { id: string; name: string } | null => (id ? { id, name: (name ?? '').slice(0, 200) } : null)

export interface SetRow {
  id: string
  name: string
  description: string
  ready: ReadySet | null
  rules: SetRules
  version: number
}

/**
 * The rules of a row. A kind that this version does not know is left out here: the page of a newer version wrote it, and nothing here could hold it. `updateSet`
 * keeps it in the row.
 */
export function rulesIn(stored: unknown): SetRules {
  const all = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {}
  const known: Record<string, unknown> = {}
  for (const [kind, schema] of Object.entries(SetRules.shape)) {
    const value = all[kind] === undefined ? undefined : schema.safeParse(all[kind])
    if (value?.success && value.data !== undefined) known[kind] = value.data
  }
  return known as SetRules
}
/** What a newer version wrote and this one does not know, to be put back when a set is saved. */
export const beyond = (stored: unknown): Record<string, unknown> =>
  Object.fromEntries(Object.entries((stored ?? {}) as Record<string, unknown>).filter(([kind]) => !(kind in SetRules.shape)))

const KIND = (tx: OrgTx, p: SqlFragment) => tx.fragment`case when ${p}.repository_id is not null then 'repository' when ${p}.group_id is not null then 'group' when ${p}.directory_group_id is not null then 'directory'
  when ${p}.task is not null then 'task' when ${p}.workspace_id is not null then 'workspace' when ${p}.automation_id is not null then 'automation' else 'door' end`

/** The places of sets with their names: `place_id`, `set_id`, `kind`, `id`, `name`, `workspace_id`, `text`, `people`, `given_by`, `given_at`. */
const named = (tx: OrgTx) => tx.fragment`(
  select p.id as place_id, p.set_id, ${KIND(tx, tx.fragment`p`)} as kind,
    coalesce(p.repository_id::text, p.group_id::text, p.directory_group_id::text, p.task, p.workspace_id::text, p.automation_id::text, p.door) as id,
    coalesce(r.full_name, g.name::text, d.display_name::text, t.name, case when p.task is not null then p.task end, w.name, a.name, p.door, '') as name,
    case when p.task is not null then p.workspace_id end as workspace_id,
    case when p.task is not null then w.name when p.workspace_id is not null then ${PERSON(tx, tx.fragment`o`)} when p.automation_id is not null then s.name end as text,
    case when p.group_id is not null then ${peopleInGroup(tx, tx.fragment`p.group_id`)} when p.directory_group_id is not null then ${peopleInDirectoryGroup(tx, tx.fragment`p.directory_group_id`)} end as people,
    p.given_by, p.given_at
  from org_rule_set_places p
    left join repositories r on r.org_id = p.org_id and r.id = p.repository_id
    left join org_groups g on g.org_id = p.org_id and g.id = p.group_id
    left join org_directory_groups d on d.org_id = p.org_id and d.id = p.directory_group_id
    left join workspaces w on w.org_id = p.org_id and w.id = p.workspace_id
    left join users o on o.id = w.owner_user_id
    left join cowork_tasks t on t.org_id = p.org_id and t.workspace_id = p.workspace_id and t.task_id = p.task
    left join automations a on a.org_id = p.org_id and a.id = p.automation_id
    left join spec_projects s on s.org_id = a.org_id and s.id = a.project_id
  where p.org_id = ${tx.orgId} and (w.id is null or w.state <> 'deleted'))`

const peopleInGroup = (tx: OrgTx, id: SqlFragment) => tx.fragment`(select count(*)::int from org_group_members gm where gm.org_id = ${tx.orgId} and gm.group_id = ${id})`
const peopleInDirectoryGroup = (tx: OrgTx, id: SqlFragment) => tx.fragment`(
  select count(*)::int from org_directory_members dm join org_directory_people dp on dp.org_id = dm.org_id and dp.id = dm.person_id and dp.active join memberships m on m.org_id = dp.org_id and m.user_id = dp.user_id
  where dm.org_id = ${tx.orgId} and dm.group_id = ${id})`

interface ListRow extends Omit<SetRow, 'rules'> {
  rules: unknown
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedBy: string | null
  updatedByName: string | null
  updatedAt: Date
  counts: Partial<Record<RulePlace, number>> | null
  first: Array<{ kind: RulePlace; name: string }> | null
}

const setJson = (r: ListRow): RuleSet => ({
  id: r.id,
  name: r.name,
  description: r.description,
  ready: READY_SETS.includes(r.ready as ReadySet) ? r.ready : null,
  rules: rulesIn(r.rules),
  version: r.version,
  places: { counts: r.counts ?? {}, first: (r.first ?? []).map(({ kind, name }) => ({ kind, name: name.slice(0, 400) })) },
  createdBy: person(r.createdBy, r.createdByName),
  createdAt: r.createdAt.toISOString(),
  updatedBy: person(r.updatedBy, r.updatedByName),
  updatedAt: r.updatedAt.toISOString(),
})

const setsOf = (tx: OrgTx, id: string | null) => tx.named('rule_sets.list')<ListRow>`
  with places as materialized (select n.set_id, n.kind, n.name, row_number() over (partition by n.set_id order by n.given_at, n.place_id) as nth from ${named(tx)} n where ${id}::uuid is null or n.set_id = ${id}::uuid),
  counted as (select set_id, json_object_agg(kind, n) as counts from (select set_id, kind, count(*)::int as n from places group by set_id, kind) k group by set_id),
  firsts as (select set_id, json_agg(json_build_object('kind', kind, 'name', name) order by nth) as first from places where nth <= 3 group by set_id)
  select s.id::text as id, s.name::text as name, s.description, s.ready, s.rules, s.version,
    s.created_by::text as "createdBy", ${PERSON(tx, tx.fragment`c`)} as "createdByName", s.created_at as "createdAt",
    s.updated_by::text as "updatedBy", ${PERSON(tx, tx.fragment`e`)} as "updatedByName", s.updated_at as "updatedAt", k.counts, f.first
  from org_rule_sets s left join users c on c.id = s.created_by left join users e on e.id = s.updated_by left join counted k on k.set_id = s.id left join firsts f on f.set_id = s.id
  where s.org_id = ${tx.orgId} and (${id}::uuid is null or s.id = ${id}::uuid)
  order by lower(s.name::text), s.id limit ${L.sets}`

export async function getSet(tx: OrgTx, id: string): Promise<RuleSet | null> {
  const [row] = await setsOf(tx, id)
  return row ? setJson(row) : null
}

export const listSets = async (tx: OrgTx): Promise<RuleSet[]> => (await setsOf(tx, null)).map(setJson)

/** What a set opens besides its rules (`mustMayOpen`). */
export async function openedBySet(tx: OrgTx, id: string): Promise<{ systems: boolean; signIns: boolean }> {
  const [row] = await tx.named('rule_sets.opens')<{ systems: boolean; signIns: boolean }>`
    select exists (select 1 from relay_system_openings where org_id = ${tx.orgId} and rule_set_id = ${id}) as systems,
      exists (select 1 from cloud_sign_in_places where org_id = ${tx.orgId} and rule_set_id = ${id}) as "signIns"`
  return row!
}

/** A set, held until the end of the transaction: `share`: nobody changes or deletes it meanwhile; `change`: nobody gives it either. `stored`: as the row has them. */
export async function holdSet(tx: OrgTx, id: string, hold: 'share' | 'change'): Promise<(SetRow & { stored: unknown }) | null> {
  const columns = tx.fragment`id::text as id, name::text as name, description, ready, rules as stored, version`
  type Row = Omit<SetRow, 'rules'> & { stored: unknown }
  const [row] =
    hold === 'share'
      ? await tx.named('rule_sets.hold')<Row>`select ${columns} from org_rule_sets where org_id = ${tx.orgId} and id = ${id} for share`
      : await tx.named('rule_sets.hold_to_change')<Row>`select ${columns} from org_rule_sets where org_id = ${tx.orgId} and id = ${id} for update`
  return row ? { ...row, rules: rulesIn(row.stored) } : null
}

export const countSets = async (tx: OrgTx): Promise<number> => (await tx.named('rule_sets.count')<{ n: number }>`select count(*)::int as n from org_rule_sets where org_id = ${tx.orgId}`)[0]!.n

type Saved = Omit<SetRow, 'version' | 'rules'> & { rules: Record<string, unknown> }
export async function insertSet(tx: OrgTx, set: Saved, by: string | null, at: Date): Promise<void> {
  await tx.named('rule_sets.insert')`
    insert into org_rule_sets (org_id, id, name, description, ready, rules, created_by, created_at, updated_by, updated_at)
    values (${tx.orgId}, ${set.id}, ${set.name}, ${set.description}, ${set.ready}, ${JSON.stringify(set.rules)}::text::jsonb, ${by}, ${at}, ${by}, ${at})`
}

export async function saveSet(tx: OrgTx, set: Saved, by: string | null, at: Date): Promise<void> {
  await tx.named('rule_sets.update')`
    update org_rule_sets set name = ${set.name}, description = ${set.description}, ready = ${set.ready}, rules = ${JSON.stringify(set.rules)}::text::jsonb, version = version + 1, updated_by = ${by}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${set.id}`
}

export async function deleteSetRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('rule_sets.delete')`delete from org_rule_sets where org_id = ${tx.orgId} and id = ${id}`
}

// ── where a set holds ────────────────────────────────────────────────────────

interface PlaceRow {
  placeId: string
  kind: RulePlace
  id: string
  name: string
  workspaceId: string | null
  text: string | null
  people: number | null
  by: string | null
  byName: string | null
  at: Date
}
const about = ({ workspaceId, text, people }: Pick<PlaceRow, 'workspaceId' | 'text' | 'people'>) => ({ workspaceId, text: text?.slice(0, 400) ?? null, people })

export async function listPlaces(tx: OrgTx, setId: string, { q, offset }: { q: string; offset: number }): Promise<{ items: RuleSetPlace[]; total: number; nextOffset: number | null }> {
  const matches = tx.fragment`n.set_id = ${setId} and ${holdsWords(tx, tx.fragment`concat_ws(' ', n.name, n.text)`, q)}`
  const rows = await tx.named('rule_sets.places')<PlaceRow>`
    select n.place_id::text as "placeId", n.kind, n.id, n.name, n.workspace_id::text as "workspaceId", n.text, n.people, n.given_by::text as by, ${PERSON(tx, tx.fragment`b`)} as "byName", n.given_at as at
    from ${named(tx)} n left join users b on b.id = n.given_by where ${matches}
    order by array_position(array['repository', 'group', 'directory', 'workspace', 'task', 'automation', 'door'], n.kind), lower(n.name), n.place_id limit ${L.page} offset ${offset}`
  const [counted] = await tx.named('rule_sets.places_count')<{ n: number }>`select count(*)::int as n from ${named(tx)} n where ${matches}`
  const total = counted!.n
  const items = rows.map(({ workspaceId, text, people, by, byName, at, ...p }): RuleSetPlace => ({ ...p, name: p.name.slice(0, 400), about: about({ workspaceId, text, people }), by: person(by, byName), at: at.toISOString() }))
  return { items, total, nextOffset: offset + items.length < total && items.length > 0 ? offset + items.length : null }
}

/** What can have a set, by name, those that begin with the words first. The doors are few and always the same: the page shows all of them, in its own words. */
export async function findPlaces(tx: OrgTx, setId: string | null, kind: RulePlace, q: string): Promise<{ found: RulePlaceCandidate[]; more: boolean }> {
  const has = (column: SqlFragment, id: SqlFragment) => tx.fragment`exists (select 1 from org_rule_set_places p where p.org_id = ${tx.orgId} and p.set_id = ${setId}::uuid and p.${column} = ${id})`
  const none = tx.fragment`null::uuid as "workspaceId", null::text as text, null::int as people`
  if (kind === 'door') {
    const given = new Set((await tx.named('rule_sets.doors')<{ door: string }>`select door from org_rule_set_places where org_id = ${tx.orgId} and set_id = ${setId}::uuid and door is not null`).map((r) => r.door))
    return { found: RULE_DOORS.map((door) => ({ kind, id: door, name: door, about: about({ workspaceId: null, text: null, people: null }), has: given.has(door) })), more: false }
  }
  const from: Record<Exclude<RulePlace, 'door'>, SqlFragment> = {
    repository: tx.fragment`select r.id::text as id, r.full_name as name, ${none}, ${has(tx.fragment`repository_id`, tx.fragment`r.id`)} as has from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null`,
    group: tx.fragment`select g.id::text as id, g.name::text as name, null::uuid as "workspaceId", null::text as text, ${peopleInGroup(tx, tx.fragment`g.id`)} as people, ${has(tx.fragment`group_id`, tx.fragment`g.id`)} as has from org_groups g where g.org_id = ${tx.orgId}`,
    directory: tx.fragment`select d.id::text as id, d.display_name::text as name, null::uuid as "workspaceId", null::text as text, ${peopleInDirectoryGroup(tx, tx.fragment`d.id`)} as people, ${has(tx.fragment`directory_group_id`, tx.fragment`d.id`)} as has from org_directory_groups d where d.org_id = ${tx.orgId}`,
    workspace: tx.fragment`select w.id::text as id, w.name, null::uuid as "workspaceId", ${PERSON(tx, tx.fragment`o`)} as text, null::int as people,
      exists (select 1 from org_rule_set_places p where p.org_id = ${tx.orgId} and p.set_id = ${setId}::uuid and p.workspace_id = w.id and p.task is null) as has
      from workspaces w join users o on o.id = w.owner_user_id where w.org_id = ${tx.orgId} and w.kind = 'interactive' and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'`,
    task: tx.fragment`select t.task_id as id, t.name, t.workspace_id as "workspaceId", w.name as text, null::int as people,
      exists (select 1 from org_rule_set_places p where p.org_id = ${tx.orgId} and p.set_id = ${setId}::uuid and p.workspace_id = t.workspace_id and p.task = t.task_id) as has
      from cowork_tasks t join workspaces w on w.id = t.workspace_id and w.state not in ('deleting', 'deleted') where t.org_id = ${tx.orgId} and t.gone_at is null`,
    automation: tx.fragment`select a.id::text as id, a.name, null::uuid as "workspaceId", s.name as text, null::int as people, ${has(tx.fragment`automation_id`, tx.fragment`a.id`)} as has
      from automations a join spec_projects s on s.org_id = a.org_id and s.id = a.project_id where a.org_id = ${tx.orgId}`,
  }
  const rows = await tx.named('rule_sets.find')<{ id: string; name: string; workspaceId: string | null; text: string | null; people: number | null; has: boolean }>`
    select f.* from (${from[kind]}) f where ${holdsWords(tx, tx.fragment`concat_ws(' ', f.name, f.text)`, q)} order by f.has, ${beginsWith(tx, tx.fragment`f.name`, q)} desc, lower(f.name), f.id limit ${L.found + 1}`
  return { found: rows.slice(0, L.found).map(({ id, name, has: had, ...rest }) => ({ kind, id, name: name.slice(0, 400), about: about(rest), has: had })), more: rows.length > L.found }
}

const refKey = (ref: RulePlaceRef): string => (ref.kind === 'task' ? `${ref.workspaceId}/${ref.id}` : ref.id)

/** Those of `refs` (all of one kind) that are there and can have a set, held against being deleted meanwhile. By `refKey`. */
export async function placesThere(tx: OrgTx, kind: RulePlace, refs: readonly RulePlaceRef[]): Promise<Set<string>> {
  if (kind === 'door') return new Set(refs.map(refKey))
  const ids = tx.fragment`${uuidArray(refs.map((ref) => (ref.kind === 'task' ? ref.workspaceId : ref.id)))}::uuid[]`
  if (kind === 'task') {
    const rows = await tx.named('rule_sets.tasks_there')<{ workspaceId: string; id: string }>`
      select t.workspace_id::text as "workspaceId", t.task_id as id from cowork_tasks t where t.org_id = ${tx.orgId} and t.workspace_id = any(${ids}) and t.gone_at is null for key share`
    return new Set(rows.map((r) => `${r.workspaceId}/${r.id}`))
  }
  const rows =
    kind === 'repository'
      ? await tx.named('rule_sets.repositories_there')<{ id: string }>`select id::text as id from repositories where org_id = ${tx.orgId} and id = any(${ids}) and removed_at is null order by id for key share`
      : kind === 'group'
        ? await tx.named('rule_sets.groups_there')<{ id: string }>`select id::text as id from org_groups where org_id = ${tx.orgId} and id = any(${ids}) order by id for key share`
        : kind === 'directory'
          ? await tx.named('rule_sets.directory_there')<{ id: string }>`select id::text as id from org_directory_groups where org_id = ${tx.orgId} and id = any(${ids}) order by id for key share`
          : kind === 'workspace'
            ? await tx.named('rule_sets.workspaces_there')<{ id: string }>`
                select id::text as id from workspaces where org_id = ${tx.orgId} and id = any(${ids}) and kind = 'interactive' and state not in ('deleting', 'deleted') and desired_state <> 'deleted' order by id for key share`
            : await tx.named('rule_sets.automations_there')<{ id: string }>`select id::text as id from automations where org_id = ${tx.orgId} and id = any(${ids}) order by id for key share`
  return new Set(rows.map((r) => r.id))
}
export { refKey }

/** Gives a set to one place. False: it had it. */
export async function insertPlace(tx: OrgTx, setId: string, ref: RulePlaceRef, by: string | null, at: Date): Promise<boolean> {
  const is = (kind: RulePlace) => (ref.kind === kind ? ref.id : null)
  const rows = await tx.named('rule_sets.give')`
    insert into org_rule_set_places (org_id, id, set_id, repository_id, group_id, directory_group_id, workspace_id, task, automation_id, door, given_by, given_at)
    values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${setId}, ${is('repository')}, ${is('group')}, ${is('directory')}, ${ref.kind === 'task' ? ref.workspaceId : is('workspace')}, ${is('task')}, ${is('automation')}, ${is('door')}, ${by}, ${at})
    on conflict do nothing returning id`
  return rows.length > 0
}

export async function removePlace(tx: OrgTx, setId: string, placeId: string): Promise<{ kind: RulePlace; id: string } | null> {
  const [gone] = await tx.named('rule_sets.take')<{ kind: RulePlace; id: string }>`
    delete from org_rule_set_places p where p.org_id = ${tx.orgId} and p.set_id = ${setId} and p.id = ${placeId}
    returning ${KIND(tx, tx.fragment`p`)} as kind,
      coalesce(p.repository_id::text, p.group_id::text, p.directory_group_id::text, p.workspace_id::text || case when p.task is null then '' else '/' || p.task end, p.automation_id::text, p.door) as id`
  return gone ?? null
}


