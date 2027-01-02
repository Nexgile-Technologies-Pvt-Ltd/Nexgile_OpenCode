/**
 * PAS-1: the rows of `past_work`, `past_work_repositories`, `past_work_sources`, `past_work_items`, `past_work_phases` and
 * `past_work_jobs`. Whoever changes the reading of a project, or something below it, holds the row of the reading.
 */
import type { OrgTx } from '@nexgile/db'
import type { PastWorkLeftOut, PastWorkPause, PastWorkRepositoryState, PastWorkState } from '@nexgile/platform-client'
import type { MergedRelease } from '@nexgile/shared/protocol'
import { textArray } from '../../modules/oauth/clients.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { uuidArray } from '../work-items/rules.ts'
import { CAREFUL_JOBS, type EndedRead } from './estimate.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface PastWorkRow {
  id: string
  projectId: string
  state: PastWorkState
  pause: PastWorkPause | null
  error: string | null
  /** Nothing from before this day (`2024-01-31`). */
  since: string | null
  round: number
  budgetUsd: number
  spentUsd: number
  failures: number
  truncated: boolean
  gatherShare: number | null
  startedBy: string | null
  startedAt: Date
  endedAt: Date | null
}

export interface RepositoryRow {
  id: string
  pastWorkId: string
  projectId: string
  /** The project's connection (`spec_project_repositories.id`), and the repository it connects. */
  repositoryId: string
  gitRepositoryId: string
  fullName: string
  state: PastWorkRepositoryState
  error: string | null
  headSha: string | null
  cursorSha: string | null
  cursorSkip: number
  worksOver: boolean
  requestsCursor: string | null
  withoutRequests: boolean
  commitSha: string | null
  since: string | null
  nextPlace: number
  people: string[]
  releases: MergedRelease[]
  readAt: Date | null
}

export type SourceKind = 'merge' | 'commit' | 'ticket'

/** The texts of a piece of merged work as they were written, without contact data and secrets, until it is joined. */
export interface RawText {
  message: string
  subjects: string[]
  isMerge: boolean
  joins: number
  commits: number
  fileCount: number | null
  /** The pull request that the host knows for it. */
  request: { title: string; body: string } | null
}

export interface NewSource {
  id: string
  kind: SourceKind
  repositoryRow: string | null
  trackerItemId: string | null
  sha: string | null
  place: number
  at: Date
  title: string
  note: string
  raw: RawText | null
  requestNumber: number | null
  name: string | null
  url: string | null
  tickets: string[]
  files: string[]
  leftOut: PastWorkLeftOut | null
}

/** A source that nothing joined yet. */
export type LooseSource = NewSource

/** A source of a piece of work that waits for an agent. */
export interface WaitingSource {
  id: string
  bundle: string
  kind: SourceKind
  at: Date
  title: string
  note: string
  files: string[]
  connectionId: string | null
}

export interface ItemRow {
  id: string
  phaseId: string | null
  title: string
  featureId: string | null
  featureName: string | null
  from: Date
  to: Date
  gathered: boolean
}

export interface PhaseRow {
  id: string
  name: string
  from: Date
  to: Date
}

export type PastWorkStep = 'read' | 'gather' | 'phases'
export interface JobRow {
  id: string
  pastWorkId: string
  agentJobId: string | null
  step: PastWorkStep
  subjectIds: string[]
  maxCostUsd: number
  costUsd: number | null
  answered: number
  endedAt: Date | null
}

const iso = (at: Date) => at.toISOString()

// ---- the reading of a project ----

const WORK = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", state, pause, error, to_char(since, 'YYYY-MM-DD') as since, round, budget_usd::float8 as "budgetUsd", spent_usd::float8 as "spentUsd", failures, truncated, gather_share::float8 as "gatherShare",
  started_by as "startedBy", started_at as "startedAt", ended_at as "endedAt"`

/** Makes the reading of a project; false when it has one, maybe since this moment. */
export async function insertPastWork(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'projectId' | 'since' | 'budgetUsd'> & { startedBy: string; at: Date }): Promise<boolean> {
  const rows = await tx.named('specs.past_work.insert')<{ id: string }>`
    insert into past_work (id, org_id, project_id, since, budget_usd, started_by, started_at, created_at, updated_at)
    values (${p.id}, ${tx.orgId}, ${p.projectId}, ${p.since}::date, ${p.budgetUsd}, ${p.startedBy}, ${p.at}, ${p.at}, ${p.at}) on conflict (org_id, project_id) do nothing returning id`
  return rows.length > 0
}

export async function readPastWork(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<PastWorkRow | null> {
  const [row] = await tx.named('specs.past_work.read')<PastWorkRow>`select ${WORK(tx)} from past_work where org_id = ${tx.orgId} and id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function pastWorkOf(tx: OrgTx, projectId: string, opts: { lock?: boolean } = {}): Promise<PastWorkRow | null> {
  const [row] = await tx.named('specs.past_work.of_project')<PastWorkRow>`select ${WORK(tx)} from past_work where org_id = ${tx.orgId} and project_id = ${projectId} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function writePastWork(tx: OrgTx, p: PastWorkRow, at: Date): Promise<void> {
  await tx.named('specs.past_work.update')`
    update past_work set state = ${p.state}, pause = ${p.pause}, error = ${p.error}, since = ${p.since}::date, round = ${p.round}, budget_usd = ${p.budgetUsd}, spent_usd = ${p.spentUsd}, failures = ${p.failures},
      truncated = ${p.truncated}, gather_share = ${p.gatherShare}, started_by = ${p.startedBy}::uuid, started_at = ${p.startedAt}, ended_at = ${p.endedAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${p.id}`
}

export async function deletePastWork(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.past_work.delete')`delete from past_work where org_id = ${tx.orgId} and id = ${id}`
}

// ---- repositories ----

const REPOSITORY = (tx: OrgTx) => tx.fragment`
  x.id, x.past_work_id as "pastWorkId", x.project_id as "projectId", x.repository_id as "repositoryId", c.git_repository_id as "gitRepositoryId", g.full_name as "fullName", x.state, x.error, x.head_sha as "headSha",
  x.cursor_sha as "cursorSha", x.cursor_skip as "cursorSkip", x.works_over as "worksOver", x.requests_cursor as "requestsCursor", x.without_requests as "withoutRequests", x.commit_sha as "commitSha",
  to_char(x.since, 'YYYY-MM-DD') as since, x.next_place as "nextPlace", x.people, x.releases, x.read_at as "readAt"
  from past_work_repositories x join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id join repositories g on g.org_id = c.org_id and g.id = c.git_repository_id`

export async function repositoriesOf(tx: OrgTx, pastWorkId: string): Promise<RepositoryRow[]> {
  return tx.named('specs.past_work.repositories')<RepositoryRow>`select ${REPOSITORY(tx)} where x.org_id = ${tx.orgId} and x.past_work_id = ${pastWorkId} order by ${nameOrder(tx, tx.fragment`g.full_name`)}, x.id`
}

export async function readRepository(tx: OrgTx, id: string): Promise<RepositoryRow | null> {
  const [row] = await tx.named('specs.past_work.repository')<RepositoryRow>`select ${REPOSITORY(tx)} where x.org_id = ${tx.orgId} and x.id = ${id}`
  return row ?? null
}

/** The project's connections with a history: an imported database or uploaded code has none. */
const WITH_HISTORY = (tx: OrgTx, projectId: string) => tx.fragment`
  from spec_project_repositories c join repositories g on g.org_id = c.org_id and g.id = c.git_repository_id
  where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and g.provider <> 'import' and g.removed_at is null`

/** What a first reading would read. */
export async function repositoriesToRead(tx: OrgTx, projectId: string): Promise<Pick<RepositoryRow, 'repositoryId' | 'gitRepositoryId' | 'fullName'>[]> {
  return tx.named('specs.past_work.repositories_to_read')<Pick<RepositoryRow, 'repositoryId' | 'gitRepositoryId' | 'fullName'>>`
    select x.* from (select c.id as "repositoryId", c.git_repository_id as "gitRepositoryId", g.full_name as "fullName" ${WITH_HISTORY(tx, projectId)} order by c.created_at, c.id limit 200) x order by ${nameOrder(tx, tx.fragment`x."fullName"`)}, x."repositoryId"`
}

/** Adds those that are not among them yet. */
export async function addRepositories(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'projectId'>, at: Date): Promise<void> {
  await tx.named('specs.past_work.repositories_add')`
    insert into past_work_repositories (id, org_id, project_id, past_work_id, repository_id, created_at)
    select gen_random_uuid(), c.org_id, c.project_id, ${p.id}, c.id, ${at} ${WITH_HISTORY(tx, p.projectId)}
    order by c.created_at, c.id limit 200 on conflict (org_id, repository_id) do nothing`
}

export async function writeRepository(tx: OrgTx, r: RepositoryRow): Promise<void> {
  await tx.named('specs.past_work.repository_update')`
    update past_work_repositories set state = ${r.state}, error = ${r.error}, head_sha = ${r.headSha}, cursor_sha = ${r.cursorSha}, cursor_skip = ${r.cursorSkip}, works_over = ${r.worksOver}, requests_cursor = ${r.requestsCursor},
      without_requests = ${r.withoutRequests}, commit_sha = ${r.commitSha}, since = ${r.since}::date, next_place = ${r.nextPlace}, people = ${textArray(r.people)}::text[], releases = (${{ v: r.releases }}::jsonb) -> 'v', read_at = ${r.readAt}
    where org_id = ${tx.orgId} and id = ${r.id}`
}

/** The names that are kept while a repository is read are not needed any more. */
export async function forgetPeople(tx: OrgTx, pastWorkId: string): Promise<void> {
  await tx.named('specs.past_work.forget_people')`update past_work_repositories set people = '{}' where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and people <> '{}'`
}

export interface HostPlace {
  provider: string | null
  htmlUrl: string | null
  fullName: string
}
/** Where the connections are on their hosts, by the connection's id. */
export async function addressesOf(tx: OrgTx, pastWorkId: string): Promise<Map<string, HostPlace>> {
  const rows = await tx.named('specs.past_work.addresses')<HostPlace & { id: string }>`
    select c.id, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl", r.full_name as "fullName" from past_work_repositories x join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id where x.org_id = ${tx.orgId} and x.past_work_id = ${pastWorkId}`
  return new Map(rows.map((r) => [r.id, r]))
}

// ---- sources ----

/** Rows in one statement. */
const AT_ONCE = 1_000
const inParts = <T>(rows: readonly T[]): T[][] => Array.from({ length: Math.ceil(rows.length / AT_ONCE) }, (_, i) => rows.slice(i * AT_ONCE, (i + 1) * AT_ONCE))

/** Adds what was read; what is there already only gets its place in the branch as it is now. Answers how many are new. */
export async function insertSources(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'projectId'>, sources: readonly NewSource[], at: Date): Promise<number> {
  let added = 0
  for (const part of inParts(sources)) {
    const rows = part.map((s) => ({ ...s, at: iso(s.at) }))
    const done = await tx.named('specs.past_work.sources_insert')<{ isNew: boolean }>`
      insert into past_work_sources (id, org_id, project_id, past_work_id, past_work_repository_id, tracker_item_id, kind, sha, place, at, title, note, raw, request_number, name, url, tickets, files, left_out, created_at)
      select w.id, ${tx.orgId}, ${p.projectId}, ${p.id}, w."repositoryRow", w."trackerItemId", w.kind, w.sha, w.place, w.at, w.title, w.note, w.raw, w."requestNumber", w.name, w.url,
        array(select jsonb_array_elements_text(w.tickets)), array(select jsonb_array_elements_text(w.files)), w."leftOut", ${at}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as w(id uuid, "repositoryRow" uuid, "trackerItemId" uuid, kind text, sha text, place int, at timestamptz, title text, note text, raw jsonb, "requestNumber" int, name text, url text, tickets jsonb, files jsonb, "leftOut" text)
      on conflict (org_id, past_work_repository_id, sha) do update set place = excluded.place returning (xmax = 0) as "isNew"`
    added += done.filter((r) => r.isNew).length
  }
  return added
}

const LOOSE = (tx: OrgTx) => tx.fragment`
  id, kind, past_work_repository_id as "repositoryRow", tracker_item_id as "trackerItemId", sha, place, at, title, note, raw, request_number as "requestNumber", name, url, tickets, files, left_out as "leftOut"`

/** Sources that nothing joined yet, in the order of their ids. */
export async function looseSources(tx: OrgTx, pastWorkId: string, after: string | null, limit: number): Promise<LooseSource[]> {
  return tx.named('specs.past_work.sources_loose')<LooseSource>`
    select ${LOOSE(tx)} from past_work_sources where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and raw is not null and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${limit}`
}

/** Merges of a repository that a page of the host's pull requests may be about. */
export async function sourcesOfRequests(tx: OrgTx, repositoryRow: string, numbers: readonly number[], commits: readonly string[]): Promise<Array<Pick<LooseSource, 'id' | 'sha' | 'requestNumber' | 'raw' | 'name'>>> {
  return tx.named('specs.past_work.sources_of_requests')<Pick<LooseSource, 'id' | 'sha' | 'requestNumber' | 'raw' | 'name'>>`
    select id, sha, request_number as "requestNumber", raw, name from past_work_sources where org_id = ${tx.orgId} and past_work_repository_id = ${repositoryRow} and raw is not null
      and (request_number in (select (jsonb_array_elements_text((${{ v: [...numbers] }}::jsonb) -> 'v'))::int) or left(sha, 12) = any(${textArray(commits.map((c) => c.slice(0, 12)))}::text[]))`
}

/** Writes which pull requests the host knows for these merges. */
export async function writeRequests(tx: OrgTx, rows: ReadonlyArray<{ id: string; requestNumber: number; name: string; url: string | null; raw: RawText }>): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.past_work.requests_write')`
    update past_work_sources s set kind = 'merge', request_number = w."requestNumber", name = w.name, url = w.url, raw = w.raw
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, "requestNumber" int, name text, url text, raw jsonb) where s.org_id = ${tx.orgId} and s.id = w.id`
}

/** The day of the oldest merge of a repository whose pull request may still be found; null when there is none. */
export async function oldestLoose(tx: OrgTx, repositoryRow: string): Promise<Date | null> {
  const [row] = await tx.named('specs.past_work.sources_oldest')<{ at: Date | null }>`
    select min(at) as at from past_work_sources where org_id = ${tx.orgId} and past_work_repository_id = ${repositoryRow} and raw is not null`
  return row?.at ?? null
}

export async function countSources(tx: OrgTx, pastWorkId: string): Promise<number> {
  const [row] = await tx.named('specs.past_work.sources_count')<{ n: number }>`select count(*)::int as n from past_work_sources where org_id = ${tx.orgId} and past_work_id = ${pastWorkId}`
  return row!.n
}

export async function topPlace(tx: OrgTx, repositoryRow: string): Promise<number> {
  const [row] = await tx.named('specs.past_work.sources_top')<{ n: number }>`select coalesce(max(place), 0)::int as n from past_work_sources where org_id = ${tx.orgId} and past_work_repository_id = ${repositoryRow}`
  return row!.n
}

export interface JoinedSource {
  id: string
  title: string
  note: string
  tickets: string[]
  requestNumber: number | null
  bundle: string | null
  leftOut: PastWorkLeftOut | null
  /** An item of an earlier reading that it belongs to. */
  itemId: string | null
}

/** Writes what each source says and which are one piece of work; their raw texts go. */
export async function writeJoined(tx: OrgTx, sources: readonly JoinedSource[]): Promise<void> {
  for (const rows of inParts(sources)) {
    await tx.named('specs.past_work.sources_joined')`
      update past_work_sources s set title = w.title, note = case when w."leftOut" is null and w."itemId" is null then w.note else '' end, tickets = array(select jsonb_array_elements_text(w.tickets)), request_number = w."requestNumber",
        bundle = w.bundle, left_out = w."leftOut", item_id = w."itemId", raw = null
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, title text, note text, tickets jsonb, "requestNumber" int, bundle uuid, "leftOut" text, "itemId" uuid) where s.org_id = ${tx.orgId} and s.id = w.id`
  }
}

/**
 * The items that a ticket of one of these keys was done for, with the last day of the item. `#12` is a ticket of one repository only. One that
 * a person corrected, took out or took over (PAS-2) is as they want it: what comes later is an item of its own.
 */
export async function itemsOfTickets(tx: OrgTx, pastWorkId: string, keys: readonly string[]): Promise<Array<{ ticket: string; repositoryRow: string | null; itemId: string; to: Date }>> {
  if (keys.length === 0) return []
  return tx.named('specs.past_work.items_of_tickets')<{ ticket: string; repositoryRow: string | null; itemId: string; to: Date }>`
    select distinct k.ticket, s.past_work_repository_id as "repositoryRow", i.id as "itemId", i.to_at as "to"
    from past_work_sources s cross join lateral unnest(s.tickets) as k(ticket) join past_work_items i on i.org_id = s.org_id and i.id = s.item_id and i.corrected_at is null and i.taken_out_at is null and i.taken_over_at is null
    where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and k.ticket = any(${textArray(keys)}::text[])`
}

/** Tickets of the project's trackers that are done and in no source yet; one that has others below it is a theme, not a piece of work. */
export async function finishedTickets(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'projectId' | 'since'>, limit: number): Promise<Array<{ id: string; key: string; title: string; address: string; at: Date }>> {
  return tx.named('specs.past_work.tickets')<{ id: string; key: string; title: string; address: string; at: Date }>`
    select i.id, i.key, i.title, t.address, coalesce(i.resolved_on, i.changed_on) as at from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id
    where i.org_id = ${tx.orgId} and t.project_id = ${p.projectId} and t.state <> 'removing' and i.state = 'here' and i.category = 'done'
      and (${p.since}::date is null or coalesce(i.resolved_on, i.changed_on) >= ${p.since}::date)
      and not exists (select 1 from past_work_sources s where s.org_id = i.org_id and s.tracker_item_id = i.id and s.past_work_id = ${p.id})
      and not exists (select 1 from tracker_items b where b.org_id = i.org_id and b.tracker_id = i.tracker_id and b.parent_key = i.key)
    order by at desc, i.id limit ${limit}`
}

/** Of a project's work, only what comes from these repositories (`past_work_repositories.id`); null: all of it. */
export type Visible = readonly string[] | null
const hiddenBundle = (tx: OrgTx, visible: Visible) => tx.fragment`
  (${visible !== null} and exists (select 1 from past_work_sources o where o.org_id = s.org_id and o.bundle = s.bundle and o.past_work_repository_id is not null and not (o.past_work_repository_id = any(${uuidArray(visible ?? [])}::uuid[]))))`

/** The next pieces of work that wait for an agent and are with none, the newest first; those that were asked about in vain come last. */
export async function nextBundles(tx: OrgTx, pastWorkId: string, visible: Visible, limit: number): Promise<Array<{ id: string; tries: number }>> {
  return tx.named('specs.past_work.next')<{ id: string; tries: number }>`
    select s.id, s.tries from past_work_sources s where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and s.item_id is null and s.left_out is null and s.bundle = s.id
      and not exists (select 1 from past_work_jobs j where j.org_id = s.org_id and j.past_work_id = s.past_work_id and j.ended_at is null and j.step = 'read' and s.id = any(j.subject_ids))
      and not ${hiddenBundle(tx, visible)}
    order by s.tries, s.at desc, s.id limit ${limit}`
}

export async function countWaiting(tx: OrgTx, pastWorkId: string): Promise<{ sources: number; bundles: number; joined: boolean }> {
  const [row] = await tx.named('specs.past_work.waiting')<{ sources: number; bundles: number; joined: boolean }>`
    select count(*)::int as sources, count(*) filter (where bundle = id)::int as bundles, count(*) filter (where bundle is null) = 0 as joined
    from past_work_sources where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and item_id is null and left_out is null`
  return row!
}

/** The sources of these pieces of work that still wait, the one that says most first. */
export async function sourcesOfBundles(tx: OrgTx, bundles: readonly string[]): Promise<WaitingSource[]> {
  if (bundles.length === 0) return []
  return tx.named('specs.past_work.sources_of_bundles')<WaitingSource>`
    select s.id, s.bundle, s.kind, s.at, s.title, s.note, s.files, x.repository_id as "connectionId" from past_work_sources s left join past_work_repositories x on x.org_id = s.org_id and x.id = s.past_work_repository_id
    where s.org_id = ${tx.orgId} and s.bundle = any(${uuidArray(bundles)}::uuid[]) and s.item_id is null and s.left_out is null order by s.bundle, (s.id = s.bundle) desc, s.at, s.id`
}

/** Writes where these pieces of work ended: in an item, or in what is not told. */
export async function settleBundles(tx: OrgTx, rows: ReadonlyArray<{ bundle: string; itemId: string | null; leftOut: PastWorkLeftOut | null }>): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.past_work.settle')`
    update past_work_sources s set item_id = w."itemId", left_out = w."leftOut", note = '' from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(bundle uuid, "itemId" uuid, "leftOut" text)
    where s.org_id = ${tx.orgId} and s.bundle = w.bundle and s.item_id is null and s.left_out is null`
}

/** An agent gave no answer about these pieces of work. */
export async function countTry(tx: OrgTx, bundles: readonly string[]): Promise<void> {
  if (bundles.length === 0) return
  await tx.named('specs.past_work.try')`
    update past_work_sources set tries = tries + 1 where org_id = ${tx.orgId} and id = any(${uuidArray(bundles)}::uuid[]) and item_id is null and left_out is null`
}

export async function forgetTries(tx: OrgTx, pastWorkId: string): Promise<void> {
  await tx.named('specs.past_work.tries_forget')`update past_work_sources set tries = 0 where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and item_id is null and left_out is null and tries > 0`
}

/** Forgets what was read from before a day and is in no item: nobody wants it any more. A piece of work with something newer in it stays whole. */
export async function dropBefore(tx: OrgTx, pastWorkId: string, day: string): Promise<void> {
  await tx.named('specs.past_work.sources_before')`
    delete from past_work_sources s where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and s.item_id is null and s.at < ${day}::date
      and (s.bundle is null or not exists (select 1 from past_work_sources o where o.org_id = s.org_id and o.bundle = s.bundle and o.at >= ${day}::date))`
}

// ---- items and phases ----

/** Items whose sources went away with their repository say nothing that anybody can check; one that is a work item keeps the way back. */
export async function dropEmptyItems(tx: OrgTx, pastWorkId: string): Promise<void> {
  await tx.named('specs.past_work.items_empty')`
    delete from past_work_items i where i.org_id = ${tx.orgId} and i.past_work_id = ${pastWorkId} and i.work_item_id is null and not exists (select 1 from past_work_sources s where s.org_id = i.org_id and s.item_id = i.id)`
}

const ITEM = (tx: OrgTx) => tx.fragment`i.id, i.phase_id as "phaseId", i.title, i.feature_id as "featureId", i.feature_name as "featureName", i.from_at as "from", i.to_at as "to", i.gathered`

export async function insertItems(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'projectId'>, items: readonly Omit<ItemRow, 'phaseId'>[], at: Date): Promise<void> {
  for (const part of inParts(items)) {
    await tx.named('specs.past_work.items_insert')`
      insert into past_work_items (id, org_id, project_id, past_work_id, title, feature_id, feature_name, from_at, to_at, gathered, created_at)
      select w.id, ${tx.orgId}, ${p.projectId}, ${p.id}, w.title, w."featureId", w."featureName", w."from", w."to", w.gathered, ${at}
      from jsonb_to_recordset((${{ v: part.map((i) => ({ ...i, from: iso(i.from), to: iso(i.to) })) }}::jsonb) -> 'v') as w(id uuid, title text, "featureId" uuid, "featureName" text, "from" timestamptz, "to" timestamptz, gathered boolean)`
  }
}

/** The items that no phase has yet, the oldest first. */
export async function itemsWithoutPhase(tx: OrgTx, pastWorkId: string): Promise<ItemRow[]> {
  return tx.named('specs.past_work.items_loose')<ItemRow>`select ${ITEM(tx)} from past_work_items i where i.org_id = ${tx.orgId} and i.past_work_id = ${pastWorkId} and i.phase_id is null order by i.from_at, i.id`
}

export async function itemsById(tx: OrgTx, ids: readonly string[]): Promise<ItemRow[]> {
  if (ids.length === 0) return []
  return tx.named('specs.past_work.items_by_id')<ItemRow>`select ${ITEM(tx)} from past_work_items i where i.org_id = ${tx.orgId} and i.id = any(${uuidArray(ids)}::uuid[]) order by i.from_at, i.id`
}

/** Puts smaller items into a larger one, which has their sources from now on. */
export async function moveSources(tx: OrgTx, moves: ReadonlyArray<{ from: string; to: string }>): Promise<void> {
  if (moves.length === 0) return
  await tx.named('specs.past_work.sources_move')`
    update past_work_sources s set item_id = w."to" from jsonb_to_recordset((${{ v: moves }}::jsonb) -> 'v') as w("from" uuid, "to" uuid) where s.org_id = ${tx.orgId} and s.item_id = w."from"`
  await tx.named('specs.past_work.items_delete')`delete from past_work_items where org_id = ${tx.orgId} and id = any(${uuidArray(moves.map((m) => m.from))}::uuid[])`
}

export async function setGathered(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('specs.past_work.items_gathered')`update past_work_items set gathered = true where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}

/** The days of these items as their sources say them. */
export async function datesFromSources(tx: OrgTx, itemIds: readonly string[]): Promise<void> {
  if (itemIds.length === 0) return
  await tx.named('specs.past_work.items_dates')`
    update past_work_items i set from_at = d."from", to_at = d."to"
    from (select item_id, min(at) as "from", max(at) as "to" from past_work_sources where org_id = ${tx.orgId} and item_id = any(${uuidArray(itemIds)}::uuid[]) group by item_id) d where i.org_id = ${tx.orgId} and i.id = d.item_id`
}

export async function phasesOf(tx: OrgTx, pastWorkId: string): Promise<PhaseRow[]> {
  return tx.named('specs.past_work.phases')<PhaseRow>`
    select id, name, from_at as "from", to_at as "to" from past_work_phases where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} order by from_at, to_at, id`
}

export async function insertPhases(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'projectId'>, phases: readonly PhaseRow[], at: Date): Promise<void> {
  if (phases.length === 0) return
  await tx.named('specs.past_work.phases_insert')`
    insert into past_work_phases (id, org_id, project_id, past_work_id, name, from_at, to_at, created_at)
    select w.id, ${tx.orgId}, ${p.projectId}, ${p.id}, w.name, w."from", w."to", ${at}
    from jsonb_to_recordset((${{ v: phases.map((x) => ({ ...x, from: iso(x.from), to: iso(x.to) })) }}::jsonb) -> 'v') as w(id uuid, name text, "from" timestamptz, "to" timestamptz)`
}

export async function putIntoPhases(tx: OrgTx, rows: ReadonlyArray<{ itemId: string; phaseId: string }>): Promise<void> {
  for (const part of inParts(rows)) {
    await tx.named('specs.past_work.items_phase')`
      update past_work_items i set phase_id = w."phaseId" from jsonb_to_recordset((${{ v: part }}::jsonb) -> 'v') as w("itemId" uuid, "phaseId" uuid) where i.org_id = ${tx.orgId} and i.id = w."itemId" and i.phase_id is null`
  }
}

/** A phase begins with its first item and ends with its last one. Added up once, not again for each phase (`materialized`). */
export async function datesOfPhases(tx: OrgTx, pastWorkId: string): Promise<void> {
  await tx.named('specs.past_work.phases_dates')`
    with d as materialized (select phase_id, min(from_at) as "from", max(from_at) as "to" from past_work_items where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and phase_id is not null group by phase_id)
    update past_work_phases p set from_at = d."from", to_at = d."to" from d where p.org_id = ${tx.orgId} and p.id = d.phase_id`
}

/** The names of features that the project does not have, the ones with the most items first. */
export async function newFeatureNames(tx: OrgTx, pastWorkId: string, limit: number): Promise<string[]> {
  const rows = await tx.named('specs.past_work.feature_names')<{ name: string }>`
    select feature_name as name from past_work_items where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and feature_id is null and feature_name is not null group by feature_name order by count(*) desc, feature_name limit ${limit}`
  return rows.map((r) => r.name)
}

/** Items under a name of a feature get another name, or a feature of the project; not those whose feature a person said. */
export async function renameFeatures(tx: OrgTx, pastWorkId: string, rows: ReadonlyArray<{ from: string; to: string; featureId: string | null }>): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.past_work.features_rename')`
    update past_work_items i set feature_name = w."to", feature_id = w."featureId" from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w("from" text, "to" text, "featureId" uuid)
    where i.org_id = ${tx.orgId} and i.past_work_id = ${pastWorkId} and i.feature_id is null and i.corrected_at is null and i.feature_name = w."from"`
}

/** The files and folders that a project's feature documents name as their code, with the connection that these are in, where they say it. */
export async function featureCode(tx: OrgTx, projectId: string): Promise<Array<{ documentId: string; connectionId: string | null; path: string }>> {
  return tx.named('specs.past_work.feature_code')<{ documentId: string; connectionId: string | null; path: string }>`
    select distinct s.document_id as "documentId", c.repository_id as "connectionId", c.path from requirement_sources s join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.kind = 'code' and s.removed_at is null
    union select l.document_id, l.link_repository_id, l.target_path from spec_document_links l join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    where l.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.deleted_at is null and l.target_path is not null
    limit 100000`
}

/** The newest run of the project with features that somebody agreed to. */
export async function latestTreeOf(tx: OrgTx, projectId: string): Promise<string | null> {
  const [run] = await tx.named('specs.past_work.latest_tree')<{ id: string }>`
    select r.id from recovery_runs r where r.org_id = ${tx.orgId} and r.project_id = ${projectId}
      and exists (select 1 from recovery_features f where f.org_id = r.org_id and f.run_id = r.id and f.state = 'in' and f.approved_at is not null) order by r.created_at desc, r.id desc limit 1`
  return run?.id ?? null
}

// ---- jobs ----

const JOB = (tx: OrgTx) => tx.fragment`
  id, past_work_id as "pastWorkId", agent_job_id as "agentJobId", step, subject_ids as "subjectIds", max_cost_usd::float8 as "maxCostUsd", cost_usd::float8 as "costUsd", answered, ended_at as "endedAt"`

export async function insertJob(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'projectId'>, j: Pick<JobRow, 'id' | 'agentJobId' | 'step' | 'subjectIds' | 'maxCostUsd'>, at: Date): Promise<void> {
  await tx.named('specs.past_work.job_insert')`
    insert into past_work_jobs (id, org_id, project_id, past_work_id, agent_job_id, step, subject_ids, max_cost_usd, created_at)
    values (${j.id}, ${tx.orgId}, ${p.projectId}, ${p.id}, ${j.agentJobId}::uuid, ${j.step}, ${uuidArray(j.subjectIds)}::uuid[], ${j.maxCostUsd}, ${at})`
}

export async function runningJobs(tx: OrgTx, pastWorkId: string): Promise<JobRow[]> {
  return tx.named('specs.past_work.jobs_running')<JobRow>`select ${JOB(tx)} from past_work_jobs where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and ended_at is null order by id`
}

/** The job at work of an agent job. */
export async function jobOf(tx: OrgTx, agentJobId: string): Promise<JobRow | null> {
  const [row] = await tx.named('specs.past_work.job_of')<JobRow>`select ${JOB(tx)} from past_work_jobs where org_id = ${tx.orgId} and agent_job_id = ${agentJobId} and ended_at is null`
  return row ?? null
}

/** How many jobs that read work the reading made since somebody started it the last time; `before`: up to this one. */
export async function readJobs(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'startedAt'>, before: string | null = null): Promise<number> {
  const [row] = await tx.named('specs.past_work.read_jobs')<{ n: number }>`
    select count(*)::int as n from past_work_jobs where org_id = ${tx.orgId} and past_work_id = ${p.id} and step = 'read' and created_at >= ${p.startedAt} and (${before}::uuid is null or id < ${before}::uuid)`
  return row!.n
}

export async function setAnswered(tx: OrgTx, id: string, answered: number): Promise<void> {
  await tx.named('specs.past_work.job_answered')`update past_work_jobs set answered = ${answered} where org_id = ${tx.orgId} and id = ${id}`
}

export async function endJob(tx: OrgTx, id: string, end: { costUsd: number; error: string | null }, at: Date): Promise<void> {
  await tx.named('specs.past_work.job_end')`update past_work_jobs set cost_usd = ${end.costUsd}, error = ${end.error}, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** What the last jobs that read pieces of work cost, and how many each read. */
export async function jobCosts(tx: OrgTx, p: Pick<PastWorkRow, 'id' | 'startedAt'>): Promise<EndedRead[]> {
  return tx.named('specs.past_work.job_costs')<EndedRead>`
    select cardinality(subject_ids)::int as works, cost_usd::float8 as "costUsd", nth <= ${CAREFUL_JOBS} as careful
    from (select *, row_number() over (partition by created_at >= ${p.startedAt} order by id) as nth from past_work_jobs where org_id = ${tx.orgId} and past_work_id = ${p.id} and step = 'read') j
    where answered > 0 and cost_usd is not null order by ended_at desc limit 50`
}
