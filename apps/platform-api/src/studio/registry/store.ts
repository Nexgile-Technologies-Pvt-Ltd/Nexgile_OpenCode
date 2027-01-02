/**
 * What an organisation notes about its agents, in the database (LIB-1; migration 0441_studio_registry.sql says what the rows mean). Rules are in
 * notes.ts and outside.ts. Every function runs in the caller's organisation transaction, but `dueOrganizations` and `dueCards`, which look over all organisations for the job.
 */
import { forNobody, type OrgTx, type Tx } from '@nexgile/db'
import type { StudioAgentCard, StudioAgentDoes, StudioOutsideAgent, StudioRegistryFilters } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import { memberMay } from '../../authz/own-roles.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { entryOf, runsStudio } from '../access/store.ts'
import { textList } from '../lists.ts'

/** One change at a time in an organisation: two people who note something about the same agents are told apart, and no limit is passed by two at once. */
export async function lockRegistry(tx: OrgTx): Promise<void> {
  await tx.named('studio.registry.lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-registry:${tx.orgId}`}, 0))`
}

// ── folders ──────────────────────────────────────────────────────────────────

export interface FolderRow {
  id: string
  name: string
  nameKey: string
}

export const listFolders = (tx: OrgTx): Promise<FolderRow[]> =>
  tx.named('studio.registry.folders')<FolderRow>`select id, name, name_key as "nameKey" from studio_registry_folders where org_id = ${tx.orgId} order by name_key, id`

export async function insertFolder(tx: OrgTx, folder: FolderRow, by: string, at: Date): Promise<void> {
  await tx.named('studio.registry.folder_insert')`
    insert into studio_registry_folders (id, org_id, name, name_key, created_by, created_at) values (${folder.id}, ${tx.orgId}, ${folder.name}, ${folder.nameKey}, ${by}, ${at})`
}

export async function renameFolder(tx: OrgTx, { id, name, nameKey }: FolderRow): Promise<void> {
  await tx.named('studio.registry.folder_rename')`update studio_registry_folders set name = ${name}, name_key = ${nameKey} where org_id = ${tx.orgId} and id = ${id}`
}

/** The agents that lie in it have no folder then. The answer is how many they are. */
export async function deleteFolder(tx: OrgTx, id: string, by: string, at: Date): Promise<number> {
  const [row] = await tx.named('studio.registry.folder_empty')<{ n: number }>`
    with own as (
      update studio_registry_notes set folder_id = null, revision = revision + 1, changed_by = ${by}, changed_at = ${at} where org_id = ${tx.orgId} and folder_id = ${id} returning 1),
    outside as (
      update studio_registry_outside set folder_id = null, revision = revision + 1, changed_by = ${by}, changed_at = ${at} where org_id = ${tx.orgId} and folder_id = ${id} returning 1)
    select ((select count(*) from own) + (select count(*) from outside))::int as n`
  await tx.named('studio.registry.folder_delete')`delete from studio_registry_folders where org_id = ${tx.orgId} and id = ${id}`
  return row!.n
}

// ── notes ────────────────────────────────────────────────────────────────────

export interface Noted {
  folderId: string | null
  ownerId: string | null
  ownerName: string | null
  ownerRole: string | null
  tags: string[]
  revision: number
  changedBy: string | null
  changedByName: string | null
  changedAt: Date
}
export interface NoteRow extends Noted {
  projectId: string
  agent: string
}

const noted = (tx: OrgTx) => tx.fragment`
  n.folder_id as "folderId", n.owner_id as "ownerId", o.display_name as "ownerName", n.owner_role as "ownerRole", n.tags, n.revision,
  n.changed_by as "changedBy", c.display_name as "changedByName", n.changed_at as "changedAt"`

/** Of every agent, or of those of one project. */
export const listNotes = (tx: OrgTx, projectId: string | null = null): Promise<NoteRow[]> =>
  tx.named('studio.registry.notes')<NoteRow>`
    select n.project_id as "projectId", n.agent, ${noted(tx)} from studio_registry_notes n left join users o on o.id = n.owner_id left join users c on c.id = n.changed_by
    where n.org_id = ${tx.orgId} and (${projectId}::uuid is null or n.project_id = ${projectId})`

/** Those of these agents that have a file in some version of a project that is not deleted. */
export function thoseWithFiles(tx: OrgTx, refs: ReadonlyArray<{ projectId: string; agent: string }>): Promise<Array<{ projectId: string; agent: string }>> {
  const wanted = refs.map(({ projectId, agent }) => ({ projectId, agent }))
  return tx.named('studio.registry.with_files')<{ projectId: string; agent: string }>`
    select w."projectId", w.agent from jsonb_to_recordset((${{ wanted }}::jsonb)->'wanted') as w("projectId" uuid, agent text)
    join studio_projects p on p.org_id = ${tx.orgId} and p.id = w."projectId" and p.deleted_at is null
    where exists (select 1 from studio_files f where f.org_id = p.org_id and f.project_id = p.id and f.path = 'agents/' || w.agent || '.yaml')`
}

export interface NewNote {
  folderId: string | null
  ownerId: string | null
  ownerRole: string | null
  tags: string[]
}

/** Writes what is noted about these agents from now on. */
export async function writeNotes(tx: OrgTx, rows: ReadonlyArray<NewNote & { projectId: string; agent: string }>, by: string, at: Date): Promise<void> {
  if (rows.length === 0) return
  await tx.named('studio.registry.notes_write')`
    insert into studio_registry_notes (org_id, project_id, agent, folder_id, owner_id, owner_role, tags, changed_by, changed_at)
    select ${tx.orgId}, w."projectId", w.agent, w."folderId", w."ownerId", w."ownerRole", array(select jsonb_array_elements_text(w.tags)), ${by}, ${at}
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as w("projectId" uuid, agent text, "folderId" uuid, "ownerId" uuid, "ownerRole" text, tags jsonb)
    on conflict (org_id, project_id, agent) do update set folder_id = excluded.folder_id, owner_id = excluded.owner_id, owner_role = excluded.owner_role, tags = excluded.tags,
      revision = studio_registry_notes.revision + 1, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
}

/** The same for agents of other platforms. */
export async function writeOutsideNotes(tx: OrgTx, rows: ReadonlyArray<NewNote & { id: string }>, by: string, at: Date): Promise<void> {
  if (rows.length === 0) return
  await tx.named('studio.registry.outside_notes_write')`
    update studio_registry_outside o set folder_id = w."folderId", owner_id = w."ownerId", owner_role = w."ownerRole", tags = array(select jsonb_array_elements_text(w.tags)),
      revision = o.revision + 1, changed_by = ${by}, changed_at = ${at}
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as w(id uuid, "folderId" uuid, "ownerId" uuid, "ownerRole" text, tags jsonb) where o.org_id = ${tx.orgId} and o.id = w.id`
}

/** Every tag of the organisation, as it is written. */
export async function tagsInUse(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('studio.registry.tags')<{ tag: string }>`
    select distinct tag from (select unnest(tags) as tag from studio_registry_notes where org_id = ${tx.orgId} union all select unnest(tags) from studio_registry_outside where org_id = ${tx.orgId}) t order by tag`
  return rows.map(({ tag }) => tag)
}

export async function isMember(tx: OrgTx, userId: string): Promise<boolean> {
  return (await tx.named('studio.registry.is_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${userId}`).length > 0
}

/** The agents of somebody who left: the project of each of them, and how many are of other platforms. */
export interface LeftAgents {
  projects: string[]
  outside: number
}
/** With how many skills and decision tables of the library they answered for. */
export interface LeftThings extends LeftAgents {
  skills: number
  tables: number
}

/** Nobody answers for the agents, the skills and the decision tables of this person from now on, also in projects and units that are shut to whoever takes them out. */
export async function clearOwner(tx: OrgTx, userId: string, at: Date): Promise<LeftThings> {
  // whoever changes the folder of an agent just now writes its person again with it
  await lockRegistry(tx)
  const [row] = await forNobody(tx, () => tx.named('studio.registry.owner_left')<LeftThings>`
    with own as (update studio_registry_notes set owner_id = null, revision = revision + 1, changed_by = null, changed_at = ${at} where org_id = ${tx.orgId} and owner_id = ${userId} returning project_id),
    outside as (update studio_registry_outside set owner_id = null, revision = revision + 1, changed_by = null, changed_at = ${at} where org_id = ${tx.orgId} and owner_id = ${userId} returning 1),
    skills as (update studio_texts set owner_id = null where org_id = ${tx.orgId} and owner_id = ${userId} returning 1),
    tables as (update studio_decision_tables set owner_id = null where org_id = ${tx.orgId} and owner_id = ${userId} returning 1)
    select coalesce((select array_agg(p.id::text) from own join studio_projects p on p.org_id = ${tx.orgId} and p.id = own.project_id and p.deleted_at is null), '{}') as projects,
      (select count(*) from outside)::int as outside, (select count(*) from skills)::int as skills, (select count(*) from tables)::int as tables`)
  return row!
}

/**
 * Who hears that nobody answers for these agents, and for how many of them (ORG-1): the Owners and Admins, of those that they see, and in a
 * project of some people or of a unit whoever manages it.
 */
export function whoHears(tx: OrgTx, { projects, outside }: LeftAgents): Promise<Array<{ id: string; agents: number }>> {
  return forNobody(tx, () => tx.named('studio.registry.who_hears')<{ id: string; agents: number }>`
    with gone as (select p.id, p.access, p.unit_id is not null as in_unit from unnest(${uuidArray(projects)}::uuid[]) g(id) join studio_projects p on p.org_id = ${tx.orgId} and p.id = g.id),
    heard as (
      select m.user_id::text as id, case when ${runsStudio(tx)} then ${outside}::int else 0 end + (select count(*)::int from gone left join studio_project_rights(m.org_id, m.user_id) r on r.project_id = gone.id
        where case when gone.access = 'people' or gone.in_unit then r.may = 4 or (r.may is not null and ${runsStudio(tx)}) else ${runsStudio(tx)} end) as agents
      from memberships m where m.org_id = ${tx.orgId} and (${runsStudio(tx)} or (${memberMay(tx, 'studio.project.share')}
        and (exists (select 1 from gone where in_unit)
          or exists (select 1 from studio_project_people e where e.org_id = m.org_id and e.project_id in (select id from gone where access = 'people') and e.may = 'manage' and ${entryOf(tx)}))))
    )
    select id, agents from heard where agents > 0 order by id`)
}

// ── agents of other platforms ────────────────────────────────────────────────

export interface OutsideFields {
  name: string
  platform: string
  address: string
  purpose: string
  does: StudioAgentDoes
  sees: string
  contractUntil: string | null
  cardAddress: string | null
}
export interface OutsideRow extends Noted, OutsideFields {
  id: string
  askedAt: Date | null
  answers: boolean | null
  tookMs: number | null
  since: Date | null
  problem: string | null
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
}

const outsideWith = (tx: OrgTx) => tx.fragment`
  n.id, n.name, n.platform, n.address, n.purpose, n.does, n.sees, to_char(n.contract_until, 'YYYY-MM-DD') as "contractUntil", n.card_address as "cardAddress",
  n.asked_at as "askedAt", n.answers, n.took_ms as "tookMs", n.since, n.problem, n.created_by as "createdBy", b.display_name as "createdByName", n.created_at as "createdAt", ${noted(tx)}
  from studio_registry_outside n left join users o on o.id = n.owner_id left join users c on c.id = n.changed_by left join users b on b.id = n.created_by`

export const listOutside = (tx: OrgTx): Promise<OutsideRow[]> => tx.named('studio.registry.outside_list')<OutsideRow>`select ${outsideWith(tx)} where n.org_id = ${tx.orgId} order by n.id`

export async function findOutside(tx: OrgTx, id: string): Promise<OutsideRow | null> {
  const [row] = await tx.named('studio.registry.outside_get')<OutsideRow>`select ${outsideWith(tx)} where n.org_id = ${tx.orgId} and n.id = ${id}`
  return row ?? null
}

export async function cardOf(tx: OrgTx, id: string): Promise<StudioAgentCard | null> {
  const [row] = await tx.named('studio.registry.outside_card')<{ card: StudioAgentCard | null }>`select card from studio_registry_outside where org_id = ${tx.orgId} and id = ${id}`
  return row?.card ?? null
}

export async function countOutside(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('studio.registry.outside_count')<{ n: number }>`select count(*)::int as n from studio_registry_outside where org_id = ${tx.orgId}`
  return row!.n
}

export async function insertOutside(tx: OrgTx, id: string, o: OutsideFields & NewNote, by: string, at: Date): Promise<void> {
  await tx.named('studio.registry.outside_insert')`
    insert into studio_registry_outside (id, org_id, name, platform, address, purpose, does, sees, contract_until, card_address, folder_id, owner_id, owner_role, tags, created_by, created_at, changed_by, changed_at)
    values (${id}, ${tx.orgId}, ${o.name}, ${o.platform}, ${o.address}, ${o.purpose}, ${o.does}, ${o.sees}, ${o.contractUntil}::date, ${o.cardAddress}, ${o.folderId}, ${o.ownerId}, ${o.ownerRole}, ${textList(tx, o.tags)}, ${by}, ${at}, ${by}, ${at})`
}

/** What was asked of another address says nothing about the new one. */
export async function updateOutside(tx: OrgTx, id: string, o: OutsideFields, by: string, at: Date): Promise<void> {
  await tx.named('studio.registry.outside_update')`
    update studio_registry_outside set name = ${o.name}, platform = ${o.platform}, address = ${o.address}, purpose = ${o.purpose}, does = ${o.does}, sees = ${o.sees}, contract_until = ${o.contractUntil}::date,
      card = case when card_address is not distinct from ${o.cardAddress} then card end, asked_at = case when card_address is not distinct from ${o.cardAddress} then asked_at end,
      answers = case when card_address is not distinct from ${o.cardAddress} then answers end, took_ms = case when card_address is not distinct from ${o.cardAddress} then took_ms end,
      since = case when card_address is not distinct from ${o.cardAddress} then since end, problem = case when card_address is not distinct from ${o.cardAddress} then problem end,
      card_address = ${o.cardAddress}, revision = revision + 1, changed_by = ${by}, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteOutside(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.registry.outside_delete')`delete from studio_registry_outside where org_id = ${tx.orgId} and id = ${id}`
}

export interface DueCard {
  orgId: string
  id: string
  cardAddress: string
}
/** The organisations, not deleted, that have an agent which nobody asked since `before`, those that wait longest first. */
export async function dueOrganizations(tx: Tx, before: Date): Promise<string[]> {
  const rows = await tx.named('studio.registry.due_organizations')<{ id: string }>`
    select a.org_id as id from studio_registry_outside a
    where ${isOpenOrg(tx, tx.fragment`a.org_id`)} and a.card_address is not null and (a.asked_at is null or a.asked_at < ${before}) group by a.org_id order by min(coalesce(a.asked_at, 'epoch')), a.org_id`
  return rows.map(({ id }) => id)
}

/** Their agents that nobody asked since `before`, those that wait longest first. */
export const dueCards = (tx: Tx, organizations: readonly string[], before: Date, limit: number): Promise<DueCard[]> =>
  tx.named('studio.registry.due_cards')<DueCard>`
    select org_id as "orgId", id, card_address as "cardAddress" from studio_registry_outside
    where org_id = any(array(select jsonb_array_elements_text((${{ organizations }}::jsonb)->'organizations')::uuid)) and card_address is not null and (asked_at is null or asked_at < ${before})
    order by asked_at nulls first, id limit ${limit}`

export interface Answer {
  askedAt: Date
  tookMs: number
  /** Null: it did not answer with a card. */
  card: StudioAgentCard | null
  problem: string | null
}
/** Keeps what came of a question, unless somebody changed the address meanwhile. The last card stays when none came. */
export async function keepAnswer(tx: OrgTx, { id, cardAddress }: DueCard, a: Answer): Promise<void> {
  const answers = a.card !== null
  await tx.named('studio.registry.keep_answer')`
    update studio_registry_outside set since = case when answers is not distinct from ${answers} then since else ${a.askedAt} end, answers = ${answers}, asked_at = ${a.askedAt}, took_ms = ${a.tookMs},
      problem = ${a.problem}, card = coalesce(${a.card ? JSON.stringify(a.card) : null}::text::jsonb, card)
    where org_id = ${tx.orgId} and id = ${id} and card_address = ${cardAddress}`
}

// ── how agents do in the connected Runtimes ──────────────────────────────────

export interface WorkRow {
  runtimeId: string
  area: string
  package: string
  agent: string
  runs: number
  failed: number
  costUsd: string
}
/** Since this day, one line for each agent in each area. */
export const worksSince = (tx: OrgTx, from: string): Promise<WorkRow[]> =>
  tx.named('studio.registry.works')<WorkRow>`
    select runtime_id as "runtimeId", area, package, agent, sum(runs)::float8 as runs, sum(failed)::float8 as failed, trim_scale(sum(cost_usd))::text as "costUsd"
    from studio_runtime_agent_numbers where org_id = ${tx.orgId} and day >= ${from}::date group by runtime_id, area, package, agent`

/** The same day by day, for one agent in these packages. */
export const workDays = (tx: OrgTx, from: string, agent: string, packages: readonly string[]): Promise<Array<WorkRow & { day: string }>> =>
  tx.named('studio.registry.work_days')<WorkRow & { day: string }>`
    select runtime_id as "runtimeId", area, package, agent, to_char(day, 'YYYY-MM-DD') as day, runs::float8 as runs, failed::float8 as failed, trim_scale(cost_usd)::text as "costUsd"
    from studio_runtime_agent_numbers where org_id = ${tx.orgId} and day >= ${from}::date and agent = ${agent} and package = any(${textList(tx, packages)}) order by day`

export interface HeardRow {
  runtimeId: string
  area: string
  package: string
  agent: string
  knownSince: Date
  lastUsedAt: Date | null
  askedAt: Date | null
  answers: boolean | null
  tookMs: number | null
  since: Date | null
  problem: string | null
  /** How people reach it there beside the Console. Null: this Runtime does not tell it. */
  doors: string[] | null
}
/** What the Runtimes told of their agents. */
export const heardOfAgents = (tx: OrgTx): Promise<HeardRow[]> =>
  tx.named('studio.registry.heard')<HeardRow>`
    select runtime_id as "runtimeId", area, package, agent, known_since as "knownSince", last_used_at as "lastUsedAt", asked_at as "askedAt", answers, took_ms as "tookMs", since, problem, to_jsonb(doors) as doors
    from studio_runtime_agents where org_id = ${tx.orgId}`

/**
 * The project from which each package was released last for the real work, or for tests when it never was for the real work. Also one that is
 * shut to the person: then its numbers belong to no line that they see, and not to another project with the same package.
 */
export const projectsOfPackages = (tx: OrgTx): Promise<Array<{ package: string; projectId: string }>> =>
  forNobody(tx, () => tx.named('studio.registry.packages')<{ package: string; projectId: string }>`
    select distinct on (r.package) r.package, coalesce(p.branch_of, p.id) as "projectId" from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
    where r.org_id = ${tx.orgId} and r.state in ('published', 'taken_back') order by r.package, r.for_tests, r.published_at desc, r.id desc`)

/** The projects of some people, or of a unit, at which the reader of the transaction may only look (ORG-1, ORG-3). */
export async function lookedAt(tx: OrgTx): Promise<Set<string>> {
  const rows = await tx.named('studio.registry.looked_at')<{ id: string }>`
    select p.id::text as id from studio_projects p join studio_project_rights(${tx.orgId}, studio_reader()) r on r.project_id = p.id where p.org_id = ${tx.orgId} and (p.access = 'people' or p.unit_id is not null) and r.may = 1`
  return new Set(rows.map(({ id }) => id))
}

// ── the page of one agent ────────────────────────────────────────────────────

export interface VersionRow {
  version: string
  at: Date
  forTests: boolean
  isTakenBack: boolean
  projectVersion: number
  sha256: string
}
/** The releases of a project that have this agent, the newest first. */
export const releasesWith = (tx: OrgTx, projectId: string, agent: string, limit: number): Promise<VersionRow[]> =>
  tx.named('studio.registry.releases')<VersionRow>`
    select r.version, r.published_at as at, r.for_tests as "forTests", r.state = 'taken_back' as "isTakenBack", r.project_version as "projectVersion", f.sha256
    from studio_releases r join studio_files f on f.org_id = r.org_id and f.project_id = r.project_id and f.path = ${`agents/${agent}.yaml`}
      and f.from_version <= r.project_version and (f.to_version is null or f.to_version > r.project_version)
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.state in ('published', 'taken_back') order by r.published_at desc, r.id desc limit ${limit}`

// ── views and settings ───────────────────────────────────────────────────────

export interface ViewRow {
  id: string
  name: string
  nameKey: string
  query: StudioRegistryFilters
}
export const listViews = (tx: OrgTx, userId: string): Promise<ViewRow[]> =>
  tx.named('studio.registry.views')<ViewRow>`select id, name, name_key as "nameKey", query from studio_registry_views where org_id = ${tx.orgId} and user_id = ${userId} order by name_key, id`

export async function lockViews(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('studio.registry.views_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-registry-views:${tx.orgId}:${userId}`}, 0))`
}

export async function putView(tx: OrgTx, userId: string, view: ViewRow, at: Date): Promise<void> {
  await tx.named('studio.registry.view_put')`
    insert into studio_registry_views (id, org_id, user_id, name, name_key, query, created_at) values (${view.id}, ${tx.orgId}, ${userId}, ${view.name}, ${view.nameKey}, ${JSON.stringify(view.query)}::text::jsonb, ${at})
    on conflict (org_id, id) do update set name = excluded.name, name_key = excluded.name_key, query = excluded.query`
}

export async function deleteView(tx: OrgTx, userId: string, id: string): Promise<boolean> {
  return (await tx.named('studio.registry.view_delete')`delete from studio_registry_views where org_id = ${tx.orgId} and user_id = ${userId} and id = ${id} returning 1`).length > 0
}

export async function ownersNeeded(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('studio.registry.settings')<{ needed: boolean }>`select owners_needed as needed from studio_release_settings where org_id = ${tx.orgId}`
  return row?.needed ?? false
}

export async function setOwnersNeeded(tx: OrgTx, needed: boolean): Promise<void> {
  await tx.named('studio.registry.settings_set')`
    insert into studio_release_settings (org_id, owners_needed) values (${tx.orgId}, ${needed}) on conflict (org_id) do update set owners_needed = excluded.owners_needed`
}

/** Those of these agents of a project for which somebody answers. */
export async function agentsWithOwner(tx: OrgTx, projectId: string): Promise<Set<string>> {
  const rows = await tx.named('studio.registry.with_owner')<{ agent: string }>`
    select distinct agent from studio_registry_notes where org_id = ${tx.orgId} and project_id in (${projectId}::uuid, studio_main_project(${projectId}::uuid)) and (owner_id is not null or owner_role is not null)`
  return new Set(rows.map(({ agent }) => agent))
}

