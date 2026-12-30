/** Findings, their days and their history in the database (EVA-7; migration 0601_studio_findings.sql says what each column is). Rules are in findings.ts. */
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import type { DayOfCases, Finding } from '@nexgile/agent-spec/improve'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_FINDING_LIMITS as L, STUDIO_OPEN_FINDINGS, STUDIO_SEVERITIES, type StudioFindingEvent, type StudioFindingQuery, type StudioFindingState, type StudioAgentFinding } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'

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
  proposedAt: Date | null
  proposedTries: number
  version: number
  changeId: string | null
  changeOrder: 'waiting' | 'taken' | 'done' | 'failed' | 'stopped' | null
  verdict: NonNullable<StudioAgentFinding['change']>['verdict']
  decision: 'taken' | 'refused' | null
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

const columns = (tx: OrgTx) => tx.fragment`
  f.id, f.project_id as "projectId", p.title as "projectTitle", f.runtime_id as "runtimeId", r.name as "runtimeName", f.area, f.group_id as "groupId", f.agent, ${titleOfAgent(tx)} as "agentTitle", f.name_encrypted as name, f.kind, f.cause,
  f.severity, f.because, f.state, f.first_at as first, f.last_at as last, f.cases, f.worst, f.is_money as "isMoney", f.versions, f.examples, f.dismissed, f.repaired, f.needs_encrypted as needs,
  f.proposed_at as "proposedAt", f.proposed_tries::int as "proposedTries", f.version, c.id as "changeId", c.state as "changeOrder", c.verdict, c.decision,
  (select coalesce(sum(n.runs), 0)::int from studio_finding_runs n where n.org_id = f.org_id and n.project_id = f.project_id and n.runtime_id = f.runtime_id and n.area = f.area and n.agent = f.agent
    and n.day >= (f.first_at at time zone 'UTC')::date) as runs
  from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id join studio_runtimes r on r.org_id = f.org_id and r.id = f.runtime_id
  left join lateral (
    select w.id, o.state, w.verdict, d.decision from studio_improvements w join studio_runtime_orders o on o.org_id = w.org_id and o.id = w.id
      left join studio_improve_decisions d on d.org_id = w.org_id and d.improvement_id = w.id
    where w.org_id = f.org_id and w.project_id = f.project_id and w.area = f.area and w.group_id = f.group_id and o.runtime_id = f.runtime_id order by w.id desc limit 1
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
    where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and joined_into is null and group_id::text = any(${textArray([...groups])}::text[])`
  return new Map(rows.map(({ id, groupId }) => [groupId, id]))
}

// ── the list ─────────────────────────────────────────────────────────────────

/** Enough to choose the ones of a page: of a question without a word to look for, nothing has to be decrypted. */
export interface ListedFinding {
  id: string
  state: StudioFindingState
  /** Null: nobody looks for a word. */
  name: Uint8Array | null
}
const MOST_LISTED = 10_000
const orAll = (values: readonly string[] | undefined, all: readonly string[]) => textArray([...(values ?? all)])

/** Whatever its state is, the worst first, then the newest. */
export function listFindings(tx: OrgTx, { projectId = null, runtimeId = null, agent = null, severity, kind, needs, q }: Partial<Omit<StudioFindingQuery, 'projectId' | 'runtimeId' | 'agent'>> & { projectId?: string | null; runtimeId?: string | null; agent?: string | null }): Promise<ListedFinding[]> {
  return tx.named('studio.findings.list')<ListedFinding>`
    select f.id, f.state, case when ${q !== undefined && q !== ''} then f.name_encrypted end as name
    from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id and p.deleted_at is null
    where f.org_id = ${tx.orgId} and f.joined_into is null and (${projectId}::uuid is null or f.project_id = ${projectId}::uuid) and (${runtimeId}::uuid is null or f.runtime_id = ${runtimeId}::uuid)
      and (${agent}::text is null or f.agent = ${agent}) and f.severity = any(${orAll(severity, STUDIO_SEVERITIES)}::text[]) and (${kind === undefined} or f.kind = any(${orAll(kind, [])}::text[])) and (${needs === undefined} or f.needs_encrypted is not null)
    order by array_position(array['critical', 'high', 'medium', 'low'], f.severity), f.last_at desc, f.id limit ${MOST_LISTED}`
}

/** In the order of `ids`. */
export async function findFindings(tx: OrgTx, ids: readonly string[]): Promise<FindingRow[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('studio.findings.of_page')<FindingRow>`select ${columns(tx)} where f.org_id = ${tx.orgId} and f.id::text = any(${textArray([...ids])}::text[])`
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

// ── what a look changes ──────────────────────────────────────────────────────

/** Those of these groups, held, with their days, the first one first. */
export async function holdFindings(tx: OrgTx, { projectId, runtimeId, area }: FindingPlace, groups: readonly string[]): Promise<Array<{ row: FindingRow; days: DayOfCases[] }>> {
  const held = await tx.named('studio.findings.hold_groups')<{ id: string }>`
    select id from studio_findings where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and joined_into is null and group_id::text = any(${textArray([...groups])}::text[])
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
    select finding_id as id, day::text as day, cases from studio_finding_days where org_id = ${tx.orgId} and finding_id::text = any(${textArray([...ids])}::text[]) order by day`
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
  await tx.named('studio.findings.join_events')`update studio_finding_events set finding_id = ${into} where org_id = ${tx.orgId} and finding_id::text = any(${those}::text[])`
  await tx.named('studio.findings.join_days')`delete from studio_finding_days where org_id = ${tx.orgId} and finding_id::text = any(${those}::text[])`
  // another finding can have its group now
  await tx.named('studio.findings.join')`update studio_findings set joined_into = ${into}, group_id = id where org_id = ${tx.orgId} and id::text = any(${those}::text[])`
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
      proposed_tries = case when ${isBack} then 0 else studio_findings.proposed_tries end,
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

// ── the history ──────────────────────────────────────────────────────────────

export type EventDetails = Partial<Pick<StudioFindingEvent, 'cases' | 'severity' | 'because' | 'back' | 'release' | 'state' | 'changeId' | 'version'>>
export interface EventRow {
  id: string
  at: Date
  what: StudioFindingEvent['what']
  details: EventDetails
  body: Uint8Array | null
  by: string | null
  byName: string | null
  tokenName: string | null
}
export async function insertEvent(tx: OrgTx, { id, findingId, projectId, at, what, details, body, by, tokenId }: Pick<EventRow, 'id' | 'at' | 'what' | 'details' | 'body' | 'by'> & { findingId: string; projectId: string; tokenId: string | null }): Promise<void> {
  await tx.named('studio.findings.insert_event')`
    insert into studio_finding_events (org_id, id, finding_id, project_id, at, what, details, body_encrypted, by_user, token_id)
    values (${tx.orgId}, ${id}, ${findingId}, ${projectId}, ${at}, ${what}, ${JSON.stringify(details)}::text::jsonb, ${body}, ${by}, ${tokenId})`
}

/** The newest first. */
export function listEvents(tx: OrgTx, findingId: string): Promise<EventRow[]> {
  return tx.named('studio.findings.events')<EventRow>`
    select e.id, e.at, e.what, e.details, e.body_encrypted as body, e.by_user as by, u.display_name as "byName", api_token_name(e.org_id, e.token_id) as "tokenName"
    from studio_finding_events e left join users u on u.id = e.by_user where e.org_id = ${tx.orgId} and e.finding_id = ${findingId} order by e.at desc, e.id desc limit ${L.events}`
}
