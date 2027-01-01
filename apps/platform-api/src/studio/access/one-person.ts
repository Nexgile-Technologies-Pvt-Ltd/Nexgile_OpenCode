/**
 * What one person sees and may do in Studio, and why, what they answer for, and which keys act as them (FIN-3, docs/agents/project-members.md).
 * Owners and Admins ask it before somebody changes teams or leaves. It changes nothing.
 *
 * Everything here runs for nobody (`forNobody`): the person sees projects that are shut to whoever asks. Those are named with their title, as
 * the list of the projects that are shut to an Owner or Admin names them, and nothing of what is in them.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { forNobody, type OrgTx } from '@nexgile/db'
import { type MemberStanding, type OrgRole, STUDIO_ONE_PERSON_LIMITS as L, STUDIO_PROJECT_RIGHTS, type StudioAnswersFor, type StudioOnePeople, type StudioOnePerson, type StudioPersonAccess, type StudioPersonPlace, type StudioPersonProject, type StudioPersonProjects, type StudioProjectAccessKind, type StudioProjectRight, type StudioSightReason, type StudioThrough, type StudioUnitRight } from '@nexgile/platform-client'
import { memberMay, standingOfRow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { grantOf } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { textList, uuidList } from '../lists.ts'
import { person as personJson } from '../projects/store.ts'
import { administratorsOf } from '../units/alone.ts'
import { ADMINISTRATORS } from '../units/people-store.ts'
import { nameOf, roleLets } from './store.ts'

interface MemberRow {
  id: string
  name: string | null
  email: string
  role: OrgRole
  approver: boolean
  who: MemberStanding
  endsAt: Date | null
}
const memberJson = ({ id, name, email, role, approver, endsAt }: MemberRow): StudioOnePerson => ({ id, name: nameOf(name, null), email, role, approver, endsAt: endsAt?.toISOString() ?? null })
const MEMBER = (tx: OrgTx) => tx.fragment`
  u.id, u.display_name as name, u.primary_email::text as email, m.role, m.studio_approver as approver, ${standingOfRow(tx)} as who, m.ends_at as "endsAt"
  from memberships m join users u on u.id = m.user_id
  where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and u.deleted_at is null`

export async function listPeople(tx: OrgTx, { q, offset }: { q: string; offset: number }): Promise<StudioOnePeople> {
  const has = tx.fragment`(u.display_name ~ ${lookedForIn(q)} or u.primary_email::text ~ ${lookedForIn(q)})`
  const rows = await tx.named('studio.access.people')<MemberRow>`select ${MEMBER(tx)} and ${has} order by lower(coalesce(nullif(trim(u.display_name), ''), u.primary_email::text)), u.id limit ${L.page} offset ${offset}`
  const [counted] = await tx.named('studio.access.people_count')<{ n: number }>`select count(*)::int as n from (select ${MEMBER(tx)} and ${has}) x`
  return { people: rows.map(memberJson), total: counted!.n }
}

/** Somebody of this organisation. Whoever is not in it, or not any more, is not there. */
async function openPerson(tx: OrgTx, userId: string): Promise<MemberRow> {
  const [row] = await tx.named('studio.access.one')<MemberRow>`select ${MEMBER(tx)} and u.id = ${userId}`
  if (!row) throw new ApiError('not_found', 'There is no such person in the organisation.', { details: { reason: 'who_not_found' } })
  return row
}

/** The groups in which a person is, made here or in the directory of the company: a query in brackets. */
const groupsOf = (tx: OrgTx, userId: string) => tx.fragment`(
  select g.id, 'group' as kind, g.name::text as name from org_group_members gm join org_groups g on g.org_id = gm.org_id and g.id = gm.group_id where gm.org_id = ${tx.orgId} and gm.user_id = ${userId}
  union all
  select d.id, 'directory', d.display_name::text from org_directory_people dp join org_directory_members dm on dm.org_id = dp.org_id and dm.person_id = dp.id
    join org_directory_groups d on d.org_id = dm.org_id and d.id = dm.group_id
  where dp.org_id = ${tx.orgId} and dp.user_id = ${userId} and dp.active)`

interface ThroughRow {
  groupId: string | null
  groupKind: 'group' | 'directory' | null
  groupName: string | null
}
const throughJson = ({ groupId, groupKind, groupName }: ThroughRow): StudioThrough | null => (groupId === null ? null : { kind: groupKind!, id: groupId, name: groupName ?? '' })
/** The entries `e` of a table of people and groups that count for the person, with the group `g` through which they do. */
const theirs = (tx: OrgTx, userId: string) => tx.fragment`left join ${groupsOf(tx, userId)} g on g.id = case g.kind when 'group' then e.group_id else e.directory_group_id end`
const isTheirs = (tx: OrgTx, userId: string) => tx.fragment`(e.user_id = ${userId} or g.id is not null)`
const THROUGH = (tx: OrgTx) => tx.fragment`g.id as "groupId", g.kind as "groupKind", g.name as "groupName"`

const firsts = <T, R>(rows: ReadonlyArray<T & { total: number }>, of: (row: T) => R): { items: R[]; total: number } => ({ items: rows.map(of), total: rows[0]?.total ?? 0 })

async function placesOf(tx: OrgTx, userId: string): Promise<{ items: StudioPersonPlace[]; total: number }> {
  const rows = await tx.named('studio.access.one_units')<ThroughRow & { id: string; name: string; may: StudioUnitRight; total: number }>`
    select t.id, t.name::text as name, e.may, ${THROUGH(tx)}, count(*) over ()::int as total
    from org_unit_people e join org_units t on t.org_id = e.org_id and t.id = e.unit_id ${theirs(tx, userId)}
    where e.org_id = ${tx.orgId} and ${isTheirs(tx, userId)} order by lower(t.name::text), t.id, g.name nulls first, g.id limit ${L.shown}`
  const runs = rows.filter(({ may }) => ADMINISTRATORS.includes(may)).map(({ id }) => id)
  const administrators = runs.length === 0 ? null : await administratorsOf(tx, runs)
  const isAlone = ({ id, may }: { id: string; may: StudioUnitRight }): boolean => ADMINISTRATORS.includes(may) && (administrators?.get(id) ?? []).every((one) => one === userId)
  return firsts(rows, (row) => ({ unit: { id: row.id, name: row.name }, may: row.may, through: throughJson(row), isAlone: isAlone(row) }))
}

async function answersFor(tx: OrgTx, userId: string): Promise<{ items: StudioAnswersFor[]; total: number }> {
  const rows = await tx.named('studio.access.one_answers')<{ kind: StudioAnswersFor['kind']; id: string; name: string; projectId: string | null; projectTitle: string | null; total: number }>`
    select x.*, count(*) over ()::int as total from (
      select 1 as place, 'agent' as kind, n.agent as id, n.agent as name, p.id as "projectId", p.title as "projectTitle" from studio_registry_notes n
        join studio_projects p on p.org_id = n.org_id and p.id = n.project_id and p.deleted_at is null where n.org_id = ${tx.orgId} and n.owner_id = ${userId}
      union all select 2, 'outside', o.id::text, o.name, null, null from studio_registry_outside o where o.org_id = ${tx.orgId} and o.owner_id = ${userId}
      union all select 3, 'skill', t.id::text, t.name, null, null from studio_texts t where t.org_id = ${tx.orgId} and t.owner_id = ${userId}
      union all select 4, 'table', t.id::text, coalesce(v.title, t.name), null, null from studio_decision_tables t
        left join studio_decision_table_versions v on v.org_id = t.org_id and v.table_id = t.id and v.version = t.version where t.org_id = ${tx.orgId} and t.owner_id = ${userId}
      union all select 5, 'tests', s.id::text, s.title, p.id, p.title || case when p.branch_of is null then '' else ' (' || p.branch_name || ')' end from studio_test_sets s
        join studio_projects p on p.org_id = s.org_id and p.id = s.project_id and p.deleted_at is null where s.org_id = ${tx.orgId} and s.owner_id = ${userId}
    ) x order by x.place, lower(x.name), x."projectId", x.id limit ${L.shown}`
  return firsts(rows, ({ kind, id, name, projectId, projectTitle }) => ({ kind, id, name, project: projectId === null ? null : { id: projectId, name: projectTitle ?? '' } }))
}

/** Projects of some people that this person manages and nobody else who may say who sees a project. */
async function onlyManagerOf(tx: OrgTx, userId: string): Promise<{ items: Array<{ id: string; name: string }>; total: number }> {
  // whoever else manages one through the entry `o`
  const another = tx.fragment`exists (
    select 1 from memberships m where m.org_id = o.org_id and m.user_id <> ${userId} and ${memberMay(tx, 'studio.project.share')} and (m.ends_at is null or m.ends_at > now())
      and (m.user_id = o.user_id
        or (o.group_id is not null and exists (select 1 from org_group_members gm where gm.org_id = o.org_id and gm.group_id = o.group_id and gm.user_id = m.user_id))
        or (o.directory_group_id is not null and exists (select 1 from org_directory_members dm join org_directory_people dp on dp.org_id = dm.org_id and dp.id = dm.person_id and dp.active
          where dm.org_id = o.org_id and dm.group_id = o.directory_group_id and dp.user_id = m.user_id))))`
  const rows = await tx.named('studio.access.one_manages')<{ id: string; name: string; total: number }>`
    select p.id, p.title as name, count(*) over ()::int as total from studio_projects p
    where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null and p.access = 'people'
      and exists (select 1 from studio_project_people e ${theirs(tx, userId)} where e.org_id = p.org_id and e.project_id = p.id and e.may = 'manage' and ${isTheirs(tx, userId)})
      and not exists (select 1 from studio_project_people o where o.org_id = p.org_id and o.project_id = p.id and o.may = 'manage' and ${another})
    order by lower(p.title), p.id limit ${L.shown}`
  return firsts(rows, ({ id, name }) => ({ id, name }))
}

export const personAccess = (tx: OrgTx, userId: string): Promise<StudioPersonAccess> =>
  forNobody(tx, async () => {
    const person = await openPerson(tx, userId)
    const groups = await tx.named('studio.access.one_groups')<StudioThrough & { total: number }>`select g.id, g.kind, g.name, count(*) over ()::int as total from ${groupsOf(tx, userId)} g order by lower(g.name), g.id limit ${L.shown}`
    const keys = await tx.named('studio.access.one_keys')<{ id: string; name: string; lastUsedAt: Date | null; endsAt: Date; total: number }>`
      select id, name, last_used_at as "lastUsedAt", expires_at as "endsAt", count(*) over ()::int as total from api_tokens
      where org_id = ${tx.orgId} and user_id = ${userId} and revoked_at is null and expires_at > now() order by last_used_at desc nulls last, id limit ${L.shown}`
    return {
      person: memberJson(person),
      groups: firsts(groups, ({ id, kind, name }) => ({ kind, id, name })),
      units: await placesOf(tx, userId),
      answersFor: await answersFor(tx, userId),
      onlyManagerOf: await onlyManagerOf(tx, userId),
      keys: firsts(keys, ({ id, name, lastUsedAt, endsAt }) => ({ id, name, lastUsedAt: lastUsedAt?.toISOString() ?? null, endsAt: endsAt.toISOString() })),
    }
  })

// ── the projects that they see ───────────────────────────────────────────────

interface ProjectRow {
  id: string
  title: string
  access: StudioProjectAccessKind
  unitId: string | null
  unitName: string | null
  may: number | null
}
interface EntryRow extends ThroughRow {
  projectId: string
  may: StudioProjectRight
  how: 'made' | 'added' | 'took'
  reason: string | null
  addedAt: Date
  addedBy: string | null
  addedByName: string | null
}
interface PlaceRow extends ThroughRow {
  projectId: string
  unitId: string
  unitName: string
  may: StudioUnitRight
  isBelow: boolean
}

/** What a place in a unit lets somebody do in the projects of the unit that are for everybody: `org_unit_rights` of migration 0476. */
const inProjects = ({ may, isBelow }: Pick<PlaceRow, 'may' | 'isBelow'>): StudioProjectRight => (isBelow || may === 'people' ? 'look' : may)

/** The projects that the person sees, by title, with every reason for each. */
export const personProjects = (tx: OrgTx, userId: string, { q, offset }: { q: string; offset: number }): Promise<StudioPersonProjects> =>
  forNobody(tx, async () => {
    const member = await openPerson(tx, userId)
    const seen = tx.fragment`from studio_projects p left join studio_project_rights(${tx.orgId}, ${userId}) r on r.project_id = p.id left join org_units t on t.org_id = p.org_id and t.id = p.unit_id
      where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null and p.title ~ ${lookedForIn(q)} and (r.may is not null or (p.access = 'everyone' and p.unit_id is null))`
    const rows = await tx.named('studio.access.one_projects')<ProjectRow>`
      select p.id, p.title, p.access, t.id as "unitId", t.name::text as "unitName", r.may::int as may ${seen} order by lower(p.title), p.id limit ${L.page} offset ${offset}`
    const [counted] = await tx.named('studio.access.one_projects_count')<{ n: number }>`select count(*)::int as n ${seen}`
    const entries = await entriesOf(tx, userId, rows.map(({ id }) => id))
    const places = await placesFor(tx, userId, rows.filter(({ access, unitId }) => access === 'everyone' && unitId !== null).map(({ id }) => id))
    const runsAll = memberAllows(member.who, 'studio.people.manage')
    return {
      projects: rows.map((row): StudioPersonProject => {
        const isOpen = row.access === 'everyone'
        const { may } = grantOf({ access: row.access, inUnit: row.unitId !== null }, row.may, member.who)!
        const why: StudioSightReason[] = [
          ...(isOpen && runsAll ? [{ kind: 'role' as const }] : []),
          ...(isOpen && !runsAll && row.unitId === null ? [{ kind: 'everyone' as const }] : []),
          ...(places.get(row.id) ?? []).map((place) => ({ kind: 'unit' as const, unit: { id: place.unitId, name: place.unitName }, isBelow: place.isBelow, may: inProjects(place), through: throughJson(place) })),
          ...(entries.get(row.id) ?? []).map((entry) => ({
            kind: 'entry' as const, may: entry.may, through: throughJson(entry), how: entry.how, reason: entry.reason, by: personJson(entry.addedBy, entry.addedByName), at: entry.addedAt.toISOString(),
          })),
        ]
        return {
          id: row.id, title: row.title, access: row.access, unit: row.unitId === null ? null : { id: row.unitId, name: row.unitName ?? '' }, may, why,
          roleForbids: STUDIO_PROJECT_RIGHTS.slice(0, STUDIO_PROJECT_RIGHTS.indexOf(may) + 1).filter((right) => !roleLets({ userId, member: member.who }, right)),
        }
      }),
      total: counted!.n,
    }
  })

async function entriesOf(tx: OrgTx, userId: string, projects: readonly string[]): Promise<Map<string, EntryRow[]>> {
  if (projects.length === 0) return new Map()
  const rows = await tx.named('studio.access.one_entries')<EntryRow>`
    select e.project_id as "projectId", e.may, e.how, e.reason, e.added_at as "addedAt", e.added_by as "addedBy", b.display_name as "addedByName", ${THROUGH(tx)}
    from studio_project_people e ${theirs(tx, userId)} left join users b on b.id = e.added_by
    where e.org_id = ${tx.orgId} and e.project_id = any(${uuidList(tx, projects)}) and ${isTheirs(tx, userId)} order by g.name nulls first, e.id`
  return Map.groupBy(rows, ({ projectId }) => projectId)
}

/** Their places in the units of these projects, above them and below them. */
async function placesFor(tx: OrgTx, userId: string, projects: readonly string[]): Promise<Map<string, PlaceRow[]>> {
  if (projects.length === 0) return new Map()
  const rows = await tx.named('studio.access.one_places')<PlaceRow>`
    select p.id as "projectId", t.id as "unitId", t.name::text as "unitName", e.may, not (t.id = any(own.path)) as "isBelow", ${THROUGH(tx)}
    from studio_projects p join org_units own on own.org_id = p.org_id and own.id = p.unit_id
      join org_units t on t.org_id = p.org_id and (t.id = any(own.path) or own.id = any(t.path))
      join org_unit_people e on e.org_id = t.org_id and e.unit_id = t.id ${theirs(tx, userId)}
    where p.org_id = ${tx.orgId} and p.id = any(${uuidList(tx, projects)}) and ${isTheirs(tx, userId)} order by "isBelow", cardinality(t.path) desc, lower(t.name::text), t.id, g.name nulls first, e.id`
  return Map.groupBy(rows, ({ projectId }) => projectId)
}
