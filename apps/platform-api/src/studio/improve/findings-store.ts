/** Findings, their days and their history in the database (EVA-7; migration 0601_studio_findings.sql says what each column is). Rules are in findings.ts. */
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import type { DayOfCases, Finding } from '@nexgile/agent-spec/improve'
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { STUDIO_FINDING_LIMITS as L, STUDIO_OPEN_FINDINGS, STUDIO_SEVERITIES, type StudioFindingEvent, type StudioFindingQuery, type StudioFindingState, type StudioAgentFinding } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { runsStudio } from '../access/store.ts'
import { hasProposal, isSaidOf, standsFor } from './store.ts'

/** What is encrypted, each with its own word, so that one cannot take the place of another. */
export const NAME_LABEL = 'studio-finding'
export const NEEDS_LABEL = 'studio-finding-needs'
export const EVENT_LABEL = 'studio-finding-event'

/** `needs_encrypted` */
export interface Needs {
  kind: 'document' | 'rule' | 'system' | 'tool'
  what: string
  at?: string
}
/** `body_encrypted` */
export interface EventBody {
  why?: string
  name?: string
  branch?: string
}

/** Where the work is that a finding comes from. */
export interface FindingPlace {
  projectId: string
  runtimeId: string
  area: string
}
export interface FindingRow extends FindingPlace, Omit<Finding, 'group' | 'name' | 'first' | 'last' | 'days'> {
  projectTitle: string
  /** The line of its file (`titleIn`). */
  agentTitle: string | null
  runtimeName: string
  groupId: string
  name: Uint8Array
  first: Date
  last: Date
  cases: number
  runs: number
  needs: Uint8Array | null
  givenTo: string | null
  givenToName: string | null
  until: string | null
  proposedAt: Date | null
  proposedTries: number
  version: number
  changeId: string | null
  changeOrder: 'waiting' | 'taken' | 'done' | 'failed' | 'stopped' | null
  verdict: NonNullable<StudioAgentFinding['change']>['verdict']
  decision: 'taken' | 'refused' | null
  /** The other branch that has it, while it is not here. */
  branch: { id: string; name: string; version: number } | null
}

/** The line in the file of an agent that says how it is called. `titleIn` reads it. */
export const titleLine = (tx: OrgTx) => tx.fragment`left(substring(a.content from '(?n)^title:[ \t]*([^\n]*)$'), 300)`
const titleOfAgent = (tx: OrgTx) => tx.fragment`(
  select ${titleLine(tx)} from studio_files a where a.org_id = f.org_id and a.project_id = f.project_id and a.path = 'agents/' || f.agent || '.yaml' and a.to_version is null)`
export function titleIn(line: string | null): string | null {
  if (line === null) return null
  const says = valueOfFile('agents/one.yaml', bytesOfWords(`title: ${line}`)) as { title?: unknown } | undefined
  return typeof says?.title === 'string' && says.title.trim() !== '' ? says.title.trim().slice(0, 200) : null
}

/** Whoever looks after a finding `f` of the project `p`: the one to whom it was given, else whoever answers for the agent, else whoever made the project. */
export const keeperOf = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`coalesce(f.given_to, (
  select n.owner_id from studio_registry_notes n where n.org_id = f.org_id and n.project_id = case when p.branch_of is null then p.id else p.branch_of end and n.agent = f.agent), p.created_by)`
/** Whether a finding `f` is for this person: they look after it, or nobody who is still there does and they look after Studio. */
export const isFor = (tx: OrgTx, reader: string) => tx.fragment`(${keeperOf(tx)} = ${reader}::uuid
  or (exists (select 1 from memberships me where me.org_id = ${tx.orgId} and me.user_id = ${reader}::uuid and ${runsStudio(tx, tx.fragment`me`)})
    and not exists (select 1 from memberships k where k.org_id = ${tx.orgId} and k.user_id = ${keeperOf(tx)})))`
/** The groups for which the change that stands for them has a proposal to which nobody has said yes or no. */
export const proposalWaits = (tx: OrgTx) => tx.fragment`
  select one.project_id, one.runtime_id, one.area, one.group_id from (
    select distinct on (w.project_id, o.runtime_id, w.area, w.group_id) w.project_id, o.runtime_id, w.area, w.group_id, o.state = 'done' and ${hasProposal(tx)} and d.decision is null as waits
    from studio_improvements w join studio_runtime_orders o on o.org_id = w.org_id and o.id = w.id left join studio_improve_decisions d on ${isSaidOf(tx)}
    where w.org_id = ${tx.orgId} and ${standsFor(tx)} order by w.project_id, o.runtime_id, w.area, w.group_id, w.id desc) one where one.waits`

const columns = (tx: OrgTx) => tx.fragment`
  f.id, f.project_id as "projectId", p.title as "projectTitle", f.runtime_id as "runtimeId", r.name as "runtimeName", f.area, f.group_id as "groupId", f.agent, ${titleOfAgent(tx)} as "agentTitle", f.name_encrypted as name, f.kind, f.cause,
  f.severity, f.because, f.state, f.first_at as first, f.last_at as last, f.cases, f.worst, f.is_money as "isMoney", f.versions, f.examples, f.dismissed, f.repaired, f.needs_encrypted as needs,
  f.given_to as "givenTo", keeper.display_name as "givenToName", to_char(f.until, 'YYYY-MM-DD') as until, f.proposed_at as "proposedAt", f.proposed_tries::int as "proposedTries", f.version, c.id as "changeId", c.state as "changeOrder", c.verdict, c.decision, c.branch,
  (select coalesce(sum(n.runs), 0)::int from studio_finding_runs n where n.org_id = f.org_id and n.project_id = f.project_id and n.runtime_id = f.runtime_id and n.area = f.area and n.agent = f.agent
    and n.day >= (f.first_at at time zone 'UTC')::date) as runs
  from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id join studio_runtimes r on r.org_id = f.org_id and r.id = f.runtime_id left join users keeper on keeper.id = f.given_to
  left join lateral (
    select w.id, o.state, w.verdict, d.decision, case when d.arrived_version is null and b.id is not null then jsonb_build_object('id', b.id, 'name', b.branch_name, 'version', d.version) end as branch
    from studio_improvements w join studio_runtime_orders o on o.org_id = w.org_id and o.id = w.id
      left join studio_improve_decisions d on ${isSaidOf(tx)}
      left join studio_projects b on b.org_id = d.org_id and b.id = d.branch_id and b.deleted_at is null
    where w.org_id = f.org_id and w.project_id = f.project_id and w.area = f.area and w.group_id = f.group_id and o.runtime_id = f.runtime_id and ${standsFor(tx)} order by w.id desc limit 1
  ) c on true`

export async function findFinding(tx: OrgTx, projectId: string, id: string): Promise<FindingRow | null> {
  const [row] = await tx.named('studio.findings.get')<FindingRow>`select ${columns(tx)} where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = ${id} and f.joined_into is null`
  return row ?? null
}

/** Held until the end of the transaction, so that two people do not write over each other. */
export async function holdFinding(tx: OrgTx, projectId: string, id: string): Promise<FindingRow | null> {
  const [held] = await tx.named('studio.findings.hold')`select 1 from studio_findings where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} and joined_into is null for update`
  return held ? findFinding(tx, projectId, id) : null
}

/** The finding of a group of a Runtime, held. */
export async function holdOfGroup(tx: OrgTx, { projectId, runtimeId, area }: FindingPlace, groupId: string): Promise<FindingRow | null> {
  const [held] = await tx.named('studio.findings.hold_group')<{ id: string }>`
    select id from studio_findings where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and group_id = ${groupId} and joined_into is null for update`
  return held ? findFinding(tx, projectId, held.id) : null
}

/** Which finding each of these groups is. */
export async function findingsOfGroups(tx: OrgTx, { projectId, runtimeId, area }: FindingPlace, groups: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx.named('studio.findings.of_groups')<{ id: string; groupId: string }>`
    select id, group_id as "groupId" from studio_findings
    where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and joined_into is null and group_id = any(${textArray([...groups])}::uuid[])`
  return new Map(rows.map(({ id, groupId }) => [groupId, id]))
}

// ── the list ─────────────────────────────────────────────────────────────────

/** Enough to choose the ones of a page that have a word: the sentence of a finding is encrypted. */
export interface ListedFinding {
  id: string
  state: StudioFindingState
  name: Uint8Array
  /** It stands behind the one where the reader has stopped. */
  isBehind: boolean
}
/**
 * Whether `f` stands behind `after` in the order of the lists: the worst first, then the newest. `after` is looked for by itself, so its place is there
 * also when the list does not show it any more, such as when somebody has closed it or it was put into another one.
 */
export const isBehind = (tx: OrgTx, after: string | undefined) => tx.fragment`(${after === undefined} or coalesce((
  select (array_position(array['critical', 'high', 'medium', 'low'], f.severity), a.last_at, f.id) > (array_position(array['critical', 'high', 'medium', 'low'], a.severity), f.last_at, a.id)
  from studio_findings a where a.org_id = f.org_id and a.id = ${after ?? null}::uuid), true))`
/** So many sentences are read for one search: the findings of 50 projects with as many as a project can have. */
export const MOST_NAMES = 100_000
const orAll = (values: readonly string[] | undefined, all: readonly string[]) => textArray([...(values ?? all)])

export interface FindingsAsked extends Omit<StudioFindingQuery, 'state' | 'limit' | 'timeZone' | 'q'> {
  /** Who asks, and the day where they are. */
  reader: string
  today: string
}
/** Whatever its state is. What was found in a branch stands with its project too (BLD-8). */
function those(tx: OrgTx, { severity, kind, needs, mine, proposal, late, reader, today, unitId, owner, ...of }: FindingsAsked): SqlFragment {
  const [projectId, runtimeId, agent] = [of.projectId ?? null, of.runtimeId ?? null, of.agent ?? null]
  return tx.fragment`
    from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id and p.deleted_at is null
    where f.org_id = ${tx.orgId} and f.joined_into is null and (${projectId}::uuid is null or f.project_id = ${projectId}::uuid or p.branch_of = ${projectId}::uuid) and (${runtimeId}::uuid is null or f.runtime_id = ${runtimeId}::uuid)
      and (${agent}::text is null or f.agent = ${agent}) and f.severity = any(${orAll(severity, STUDIO_SEVERITIES)}::text[]) and (${kind === undefined} or f.kind = any(${orAll(kind, [])}::text[])) and (${needs === undefined} or f.needs_encrypted is not null)
      and (${unitId === undefined} or exists (
        select 1 from studio_projects m join org_units u on u.org_id = m.org_id and u.id = m.unit_id where m.org_id = f.org_id and m.id = case when p.branch_of is null then p.id else p.branch_of end and ${unitId ?? null}::uuid = any(u.path)))
      and (${owner === undefined} or ${owner ?? null}::text = coalesce((
        select case when n.owner_id is not null then 'person:' || n.owner_id when n.owner_role is not null then 'role:' || n.owner_role end from studio_registry_notes n
        where n.org_id = f.org_id and n.project_id = case when p.branch_of is null then p.id else p.branch_of end and n.agent = f.agent), 'nobody'))
      and (${mine === undefined} or ${isFor(tx, reader)}) and (${late === undefined} or f.until < ${today}::date)
      and (${proposal === undefined} or (f.project_id, f.runtime_id, f.area, f.group_id) in (select project_id, runtime_id, area, group_id from proposals))`
}

/** How many of them there are in each state, and the ids of those in these states that come next: the worst first, then the newest. */
export async function listFindings(tx: OrgTx, asked: FindingsAsked, states: readonly StudioFindingState[], limit: number): Promise<{ counts: Partial<Record<StudioFindingState, number>>; next: string[] }> {
  const [row] = await tx.named('studio.findings.list')<{ counts: Partial<Record<StudioFindingState, number>> | null; next: string[] }>`
    with proposals as materialized (${proposalWaits(tx)}), those as materialized (select f.org_id, f.id, f.state, f.severity, f.last_at ${those(tx, asked)})
    select (select jsonb_object_agg(s.state, s.n) from (select state, count(*)::int as n from those group by state) s) as counts,
      to_jsonb(array(select f.id from those f where f.state = any(${textArray([...states])}::text[]) and ${isBehind(tx, asked.after)}
        order by array_position(array['critical', 'high', 'medium', 'low'], f.severity), f.last_at desc, f.id limit ${limit})) as next`
  return { counts: row!.counts ?? {}, next: row!.next }
}

/** All of them with their sentences, in the same order, for a word that somebody looks for. */
export function namedFindings(tx: OrgTx, asked: FindingsAsked): Promise<ListedFinding[]> {
  return tx.named('studio.findings.named')<ListedFinding>`
    with proposals as materialized (${proposalWaits(tx)})
    select f.id, f.state, f.name_encrypted as name, ${isBehind(tx, asked.after)} as "isBehind" ${those(tx, asked)}
    order by array_position(array['critical', 'high', 'medium', 'low'], f.severity), f.last_at desc, f.id limit ${MOST_NAMES}`
}

/** In the order of `ids`. */
export async function findFindings(tx: OrgTx, ids: readonly string[]): Promise<FindingRow[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('studio.findings.of_page')<FindingRow>`select ${columns(tx)} where f.org_id = ${tx.orgId} and f.id = any(${textArray([...ids])}::uuid[])`
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

// ── what a look changes ──────────────────────────────────────────────────────

/** Those of these groups, held, with their days, the first one first. */
export async function holdFindings(tx: OrgTx, { projectId, runtimeId, area }: FindingPlace, groups: readonly string[]): Promise<Array<{ row: FindingRow; days: DayOfCases[] }>> {
  const held = await tx.named('studio.findings.hold_groups')<{ id: string }>`
    select id from studio_findings where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and joined_into is null and group_id = any(${textArray([...groups])}::uuid[])
    order by id for update`
  const ids = held.map(({ id }) => id)
  const days = await daysOf(tx, ids)
  return (await findFindings(tx, ids)).map((row) => ({ row, days: days.get(row.id) ?? [] }))
}

/** The oldest first. */
export async function daysOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, DayOfCases[]>> {
  const days = new Map<string, DayOfCases[]>(ids.map((id) => [id, []]))
  if (ids.length === 0) return days
  const rows = await tx.named('studio.findings.days')<{ id: string; day: string; cases: number }>`
    select finding_id as id, day::text as day, cases from studio_finding_days where org_id = ${tx.orgId} and finding_id = any(${textArray([...ids])}::uuid[]) order by day`
  for (const { id, day, cases } of rows) days.get(id)!.push({ day, cases })
  return days
}

/** The Runtime counts each day as a whole, and a part of an area that it has deleted since cannot take anything away. */
export async function putRuns(tx: OrgTx, { projectId, runtimeId, area }: FindingPlace, runs: ReadonlyArray<{ agent: string; day: string; runs: number }>): Promise<void> {
  if (runs.length === 0) return
  await tx.named('studio.findings.put_runs')`
    insert into studio_finding_runs (org_id, project_id, runtime_id, area, agent, day, runs)
    select ${tx.orgId}, ${projectId}, ${runtimeId}, ${area}, n.agent, n.day, max(n.runs) from jsonb_to_recordset(${JSON.stringify(runs)}::text::jsonb) as n(agent text, day date, runs int) group by n.agent, n.day
    on conflict (org_id, project_id, runtime_id, area, agent, day) do update set runs = greatest(studio_finding_runs.runs, excluded.runs)`
}

export async function runsOf(tx: OrgTx, { projectId, runtimeId, area }: FindingPlace): Promise<Array<{ agent: string; day: string; runs: number }>> {
  return tx.named('studio.findings.runs')<{ agent: string; day: string; runs: number }>`
    select agent, day::text as day, runs from studio_finding_runs where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area}`
}

/** Findings that turned out to be this one: what was said about them stands in its history from now on, and their days are in it already. */
export async function joinFindings(tx: OrgTx, into: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  const those = textArray([...ids])
  await tx.named('studio.findings.join_events')`update studio_finding_events set finding_id = ${into} where org_id = ${tx.orgId} and finding_id = any(${those}::uuid[])`
  await tx.named('studio.findings.join_days')`delete from studio_finding_days where org_id = ${tx.orgId} and finding_id = any(${those}::uuid[])`
  // whoever looks after one of them looks after all of it, if nobody has this one
  await tx.named('studio.findings.join_given')`
    update studio_findings f set given_to = g.given_to, until = g.until from (
      select given_to, until from studio_findings where org_id = ${tx.orgId} and id = any(${those}::uuid[]) and given_to is not null order by last_at desc, id limit 1) g
    where f.org_id = ${tx.orgId} and f.id = ${into} and f.given_to is null`
  // another finding can have its group now
  await tx.named('studio.findings.join')`update studio_findings set joined_into = ${into}, group_id = id where org_id = ${tx.orgId} and id = any(${those}::uuid[])`
}

export interface FindingToPut extends FindingPlace, Omit<Finding, 'name'> {
  name: Uint8Array
  cases: number
  at: Date
  /** It is back: what was tried before says nothing about it any more. */
  isBack: boolean
}
export async function putFinding(tx: OrgTx, { projectId, runtimeId, area, id, group, name, kind, cause, agent, state, severity, because, first, last, days, versions, examples, worst, isMoney, dismissed, repaired, cases, at, isBack }: FindingToPut): Promise<void> {
  const json = (value: unknown) => (value === null ? null : JSON.stringify(value))
  await tx.named('studio.findings.put')`
    insert into studio_findings (org_id, id, project_id, runtime_id, area, group_id, agent, name_encrypted, kind, cause, severity, because, state, first_at, last_at, cases, worst, is_money, versions, examples, dismissed, repaired, opened_at, changed_at)
    values (${tx.orgId}, ${id}, ${projectId}, ${runtimeId}, ${area}, ${group}, ${agent}, ${name}, ${kind}, ${cause}, ${severity}, ${textArray([...because])}::text[], ${state}, ${first}::timestamptz, ${last}::timestamptz, ${cases}, ${worst}, ${isMoney},
      ${json(versions)}::text::jsonb, ${json(examples)}::text::jsonb, ${json(dismissed)}::text::jsonb, ${json(repaired)}::text::jsonb, ${at}, ${at})
    on conflict (org_id, id) do update set group_id = excluded.group_id, agent = excluded.agent, name_encrypted = excluded.name_encrypted, kind = excluded.kind, cause = excluded.cause, severity = excluded.severity,
      because = excluded.because, state = excluded.state, first_at = excluded.first_at, last_at = excluded.last_at, cases = excluded.cases, worst = excluded.worst, is_money = excluded.is_money, versions = excluded.versions,
      examples = excluded.examples, dismissed = excluded.dismissed, repaired = excluded.repaired, changed_at = excluded.changed_at,
      needs_encrypted = case when ${isBack} then null else studio_findings.needs_encrypted end, proposed_at = case when ${isBack} then null else studio_findings.proposed_at end,
      proposed_tries = case when ${isBack} then 0 else studio_findings.proposed_tries end, until = case when ${isBack} then null else studio_findings.until end,
      version = studio_findings.version + case when studio_findings.state <> excluded.state then 1 else 0 end`
  await tx.named('studio.findings.put_days')`
    insert into studio_finding_days (org_id, finding_id, project_id, day, cases)
    select ${tx.orgId}, ${id}, ${projectId}, n.day, n.cases from jsonb_to_recordset(${JSON.stringify(days)}::text::jsonb) as n(day date, cases int)
    on conflict (org_id, finding_id, day) do update set cases = excluded.cases where studio_finding_days.cases <> excluded.cases`
}

/** Those that nobody waits for go first, then the oldest. */
export async function dropOldest(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('studio.findings.oldest')`
    delete from studio_findings where org_id = ${tx.orgId} and id in (
      select id from studio_findings where org_id = ${tx.orgId} and project_id = ${projectId}
      order by joined_into is not null, state = any(${textArray([...STUDIO_OPEN_FINDINGS])}::text[]) desc, last_at desc, id offset ${L.kept})`
}

/** Findings of an area, the newest first, for the Runtime that looks at it: it puts new cases to them, also when their records are deleted. */
export function knownFindings(tx: OrgTx, { projectId, runtimeId, area }: FindingPlace, limit: number): Promise<Array<{ id: string; groupId: string; name: Uint8Array; cause: Finding['cause']; kind: Finding['kind'] }>> {
  return tx.named('studio.findings.known')`
    select id, group_id as "groupId", name_encrypted as name, cause, kind from studio_findings
    where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and joined_into is null order by last_at desc, id limit ${limit}`
}

// ── what else changes one ────────────────────────────────────────────────────

export interface StateToPut {
  state: StudioFindingState
  dismissed?: Finding['dismissed']
  repaired?: Finding['repaired']
}
export async function putState(tx: OrgTx, id: string, { state, dismissed = null, repaired = null }: StateToPut, at: Date): Promise<void> {
  await tx.named('studio.findings.put_state')`
    update studio_findings set state = ${state}, dismissed = ${dismissed && JSON.stringify(dismissed)}::text::jsonb, repaired = ${repaired && JSON.stringify(repaired)}::text::jsonb,
      needs_encrypted = case when ${state === 'repaired'} then null else needs_encrypted end, version = version + 1, changed_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}
export async function putNeeds(tx: OrgTx, id: string, needs: Uint8Array | null): Promise<void> {
  await tx.named('studio.findings.put_needs')`update studio_findings set needs_encrypted = ${needs} where org_id = ${tx.orgId} and id = ${id}`
}
/** A change is being tried by itself, or the one before did not even begin and may be tried again. */
export async function putProposed(tx: OrgTx, id: string, at: Date | null): Promise<void> {
  await tx.named('studio.findings.put_proposed')`
    update studio_findings set proposed_at = ${at}, proposed_tries = proposed_tries + case when ${at}::timestamptz is null then 0 else 1 end where org_id = ${tx.orgId} and id = ${id}`
}

/** Who looks after it and by when. */
export async function putGiven(tx: OrgTx, id: string, { to, until }: { to: string | null; until: string | null }, at: Date): Promise<void> {
  await tx.named('studio.findings.put_given')`
    update studio_findings set given_to = ${to}, until = ${until}::date, version = version + 1, changed_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

// ── the history ──────────────────────────────────────────────────────────────

export type EventDetails = Partial<Pick<StudioFindingEvent, 'cases' | 'severity' | 'because' | 'back' | 'release' | 'state' | 'changeId' | 'version' | 'until'>> & {
  /** `given`: to nobody any more. Without it and without `to_user`, the one to whom it was given is gone. */
  isNobody?: true
  /** `taken`: it went into this other branch, and nothing is repaired here yet. */
  branchId?: string
}
export interface EventRow {
  id: string
  at: Date
  what: StudioFindingEvent['what']
  details: EventDetails
  body: Uint8Array | null
  by: string | null
  byName: string | null
  tokenName: string | null
  /** `given`: to whom. */
  to: string | null
  toName: string | null
}
export async function insertEvent(tx: OrgTx, { id, findingId, projectId, at, what, details, body, by, to, tokenId }: Pick<EventRow, 'id' | 'at' | 'what' | 'details' | 'body' | 'by' | 'to'> & { findingId: string; projectId: string; tokenId: string | null }): Promise<void> {
  await tx.named('studio.findings.insert_event')`
    insert into studio_finding_events (org_id, id, finding_id, project_id, at, what, details, body_encrypted, by_user, to_user, token_id)
    values (${tx.orgId}, ${id}, ${findingId}, ${projectId}, ${at}, ${what}, ${JSON.stringify(details)}::text::jsonb, ${body}, ${by}, ${to}, ${tokenId})`
}

/** The newest first. */
export function listEvents(tx: OrgTx, findingId: string): Promise<EventRow[]> {
  return tx.named('studio.findings.events')<EventRow>`
    select e.id, e.at, e.what, e.details, e.body_encrypted as body, e.by_user as by, u.display_name as "byName", api_token_name(e.org_id, e.token_id) as "tokenName", e.to_user as "to", t.display_name as "toName"
    from studio_finding_events e left join users u on u.id = e.by_user left join users t on t.id = e.to_user where e.org_id = ${tx.orgId} and e.finding_id = ${findingId} order by e.at desc, e.id desc limit ${L.events}`
}
