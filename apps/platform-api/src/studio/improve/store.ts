/**
 * What went wrong, and the changes that were tried for it, in the database (QUA-5; migration 0523_studio_improve.sql says what each column is). Rules
 * are in service.ts and told.ts. Every function runs in the caller's organisation transaction.
 */
import type { ImproveReport, Missing, ProposedEdit, WrongGroup } from '@nexgile/agent-spec/improve'
import { STUDIO_LINK_TAKEN_AS } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_IMPROVE_LIMITS as L, STUDIO_RELEASE_LIMITS, STUDIO_RUNTIME_LIMITS, type StudioImprovePlace, type StudioImproveState, type StudioImproveChange } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { person } from '../projects/store.ts'
import type { OrderFailure, OrderState } from '../runtimes/orders.ts'

/** What is encrypted, each with its own word, so that one cannot take the place of another. */
export const ABOUT_LABEL = 'studio-improve-about'
export const STATE_LABEL = 'studio-improve-state'
export const DECISION_LABEL = 'studio-improve-decision'

export type GroupOfChange = Pick<WrongGroup, 'id' | 'name' | 'cause' | 'cases'>
/** `about_encrypted` */
export interface AboutChange {
  group: GroupOfChange
  /** What a person has written. */
  own: ProposedEdit[] | null
}
/** `body_encrypted` */
export interface DecisionBody {
  group: GroupOfChange
  edits: ProposedEdit[] | null
  missing: Missing | null
  /** Why the person said no. */
  reason: string | null
}

interface OfOrder {
  id: string
  runtimeId: string
  runtimeName: string
  area: string
  testArea: string
  version: number
  usd: string
  costUsd: string
  createdBy: string | null
  createdByName: string | null
  tokenName: string | null
  createdAt: Date
  endedAt: Date | null
  order: OrderState['state']
  failed: OrderFailure | null
}
export interface LookRow extends OfOrder {
  days: number
  agent: string | null
  isByItself: boolean
  looked: number | null
  cases: number | null
}
export interface ChangeRow extends OfOrder {
  ways: number
  isOwn: boolean
  isByItself: boolean
  ended: ImproveReport['end'] | null
  verdict: StudioImproveChange['verdict']
  about: Uint8Array
  decision: 'taken' | 'refused' | null
}

export const STATE_OF_ORDER: Record<OrderState['state'], StudioImproveState> = { waiting: 'waiting', taken: 'running', done: 'done', failed: 'failed', stopped: 'stopped' }

/** What a look and a change have in common. `message`: why it failed. */
export const orderJson = (row: OfOrder, message: string | null) => ({
  id: row.id,
  runtime: { id: row.runtimeId, name: row.runtimeName },
  area: row.area,
  testArea: row.testArea,
  usd: row.usd,
  costUsd: row.costUsd,
  startedBy: person(row.createdBy, row.createdByName, row.tokenName),
  startedAt: row.createdAt.toISOString(),
  endedAt: row.endedAt?.toISOString() ?? null,
  state: STATE_OF_ORDER[row.order],
  message: row.order === 'failed' ? message : null,
})

const ofOrder = (tx: OrgTx) => tx.fragment`
  w.id, r.id as "runtimeId", r.name as "runtimeName", w.area, o.area as "testArea", o.project_version as version, trim_scale(w.usd)::text as usd, trim_scale(w.cost_usd)::text as "costUsd",
  o.created_by as "createdBy", u.display_name as "createdByName", api_token_name(o.org_id, o.token_id) as "tokenName", o.created_at as "createdAt", o.ended_at as "endedAt", o.state as "order", o.failed`
const itsOrder = (tx: OrgTx) => tx.fragment`
  join studio_runtime_orders o on o.org_id = w.org_id and o.id = w.id join studio_runtimes r on r.org_id = o.org_id and r.id = o.runtime_id left join users u on u.id = o.created_by`

/** One look at a time, and one change of a group: two people who press at the same moment get the same one. It holds until the end of the transaction. */
export async function takeTurns(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('studio.improve.turns')`select pg_advisory_xact_lock(hashtextextended(${`studio-improve:${projectId}`}, 0))`
}

// ── where ────────────────────────────────────────────────────────────────────

const areasThatLet = (tx: OrgTx) => tx.fragment`
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') t cross join lateral jsonb_array_elements_text(t.value->'improves') as f (area)
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and r.said->'takes' ?| ${textArray([...STUDIO_LINK_TAKEN_AS.improve])}::text[]
      and (t.value->>'isTest')::boolean and jsonb_typeof(t.value->'improves') = 'array'`

/** The areas with real work that let their work be used, and the area for tests that each of them names. `name`: of the package. */
export function placesOf({ now }: { now(): number }, tx: OrgTx, name: string | null): Promise<StudioImprovePlace[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  return tx.named('studio.improve.places')<StudioImprovePlace>`
    select r.id as "runtimeId", r.name, f.area, t.value->>'id' as "testArea", coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere",
      exists (select 1 from jsonb_array_elements(r.said->'areas') a cross join lateral jsonb_array_elements(a.value->'active') p where a.value->>'id' = f.area and p.value->>'package' = ${name}) as "hasPackage"
    ${areasThatLet(tx)}
    order by "hasPackage" desc, lower(r.name), r.id, f.area limit ${STUDIO_RELEASE_LIMITS.testPlaces}`
}

/** The same areas of all Runtimes, `<runtime> <area>` each. */
export async function allPlaces(tx: OrgTx): Promise<Set<string>> {
  return new Set((await tx.named('studio.improve.all_places')<{ id: string; area: string }>`select distinct r.id, f.area ${areasThatLet(tx)}`).map(({ id, area }) => `${id} ${area}`))
}

/** The head of a package is YAML, and `name` is a word of small letters, digits and "-". Null: the version has no head, or none with a name. */
export async function packageNameOf(tx: OrgTx, projectId: string): Promise<string | null> {
  const [head] = await tx.named('studio.improve.package')<{ content: string }>`
    select content from studio_files where org_id = ${tx.orgId} and project_id = ${projectId} and path = 'agent-package.yaml' and to_version is null`
  return /^name:[ \t]*["']?([a-z0-9][a-z0-9-]{0,99})["']?[ \t]*(?:#.*)?\r?$/m.exec(head?.content ?? '')?.[1] ?? null
}

// ── looks ────────────────────────────────────────────────────────────────────

/** `watchId`: Studio has begun it by itself, and what it costs is counted for that month. */
export async function insertLook(tx: OrgTx, projectId: string, { id, area, days, usd, agent, watchId }: Pick<LookRow, 'id' | 'area' | 'days' | 'usd' | 'agent'> & { watchId: string | null }): Promise<void> {
  await tx.named('studio.improve.insert_look')`
    insert into studio_wrong_looks (org_id, id, project_id, area, days, usd, agent, watch_id, is_counted) values (${tx.orgId}, ${id}, ${projectId}, ${area}, ${days}, ${usd}::numeric, ${agent}, ${watchId}, false)`
}

const looksWith = (tx: OrgTx) => tx.fragment`${ofOrder(tx)}, w.days::int as days, w.looked, w.cases, w.agent, w.watch_id is not null as "isByItself" from studio_wrong_looks w ${itsOrder(tx)}`

/** The newest one, or the newest one that has a result. */
export async function newestLook(tx: OrgTx, projectId: string, { isDone }: { isDone: boolean }): Promise<LookRow | null> {
  const [row] = await tx.named('studio.improve.newest_look')<LookRow>`
    select ${looksWith(tx)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and (${!isDone} or o.state = 'done') order by w.id desc limit 1`
  return row ?? null
}

export async function findLook(tx: OrgTx, projectId: string, id: string): Promise<LookRow | null> {
  const [row] = await tx.named('studio.improve.find_look')<LookRow>`select ${looksWith(tx)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = ${id}`
  return row ?? null
}

// ── changes ──────────────────────────────────────────────────────────────────

export type NewChange = Pick<ChangeRow, 'id' | 'area' | 'ways' | 'isOwn' | 'usd' | 'about'> & { groupId: string; watchId: string | null }
export async function insertChange(tx: OrgTx, projectId: string, { id, area, groupId, ways, isOwn, usd, about, watchId }: NewChange): Promise<void> {
  await tx.named('studio.improve.insert_change')`
    insert into studio_improvements (org_id, id, project_id, area, group_id, is_own, ways, usd, about_encrypted, watch_id, is_counted)
    values (${tx.orgId}, ${id}, ${projectId}, ${area}, ${groupId}, ${isOwn}, ${ways}, ${usd}::numeric, ${about}, ${watchId}, false)`
}

const changesWith = (tx: OrgTx) => tx.fragment`
  ${ofOrder(tx)}, w.ways::int as ways, w.is_own as "isOwn", w.watch_id is not null as "isByItself", w.ended, w.verdict, w.about_encrypted as about, d.decision
  from studio_improvements w ${itsOrder(tx)} left join studio_improve_decisions d on d.org_id = w.org_id and d.improvement_id = w.id`

/** The newest of each group, the newest first. */
export function newestChanges(tx: OrgTx, projectId: string): Promise<ChangeRow[]> {
  return tx.named('studio.improve.newest_changes')<ChangeRow>`
    select ${changesWith(tx)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId}
      and w.id in (select distinct on (group_id) id from studio_improvements where org_id = ${tx.orgId} and project_id = ${projectId} order by group_id, id desc)
    order by w.id desc limit ${L.changes}`
}

export async function findChange(tx: OrgTx, projectId: string, id: string): Promise<(ChangeRow & { groupId: string; state: Uint8Array | null }) | null> {
  const [row] = await tx.named('studio.improve.find_change')<ChangeRow & { groupId: string; state: Uint8Array | null }>`
    select w.group_id as "groupId", w.state_encrypted as state, ${changesWith(tx)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = ${id}`
  return row ?? null
}

/** Whether a look is under way, or with a group a change for it. */
export async function isUnderWay(tx: OrgTx, projectId: string, groupId: string | null): Promise<boolean> {
  const rows = groupId === null
    ? await tx.named('studio.improve.look_under_way')`select 1 from studio_wrong_looks w join studio_runtime_orders o on o.org_id = w.org_id and o.id = w.id where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and o.state in ('waiting', 'taken') limit 1`
    : await tx.named('studio.improve.change_under_way')`
        select 1 from studio_improvements w join studio_runtime_orders o on o.org_id = w.org_id and o.id = w.id
        where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.group_id = ${groupId} and o.state in ('waiting', 'taken') limit 1`
  return rows.length > 0
}

/** The number of the messages that a Runtime knows, as it said itself. */
export async function linkOf(tx: OrgTx, runtimeId: string): Promise<number> {
  const [row] = await tx.named('studio.improve.link')<{ link: number | null }>`select link from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId}`
  return row?.link ?? 0
}

/** Whether this order is a look or a change of this project. */
export async function isOfProject(tx: OrgTx, projectId: string, orderId: string): Promise<boolean> {
  return (await tx.named('studio.improve.is_of_project')`
    select 1 from studio_wrong_looks where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${orderId} union all
    select 1 from studio_improvements where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${orderId}`).length > 0
}

// ── what people said ─────────────────────────────────────────────────────────

export interface DecisionRow {
  id: string
  changeId: string
  groupId: string
  decision: 'taken' | 'refused'
  version: number | null
  body: Uint8Array
  by: string | null
  byName: string | null
  at: Date
}
const decisionsWith = (tx: OrgTx) => tx.fragment`
  d.id, d.improvement_id as "changeId", d.group_id as "groupId", d.decision, d.version, d.body_encrypted as body, d.decided_by as by, u.display_name as "byName", d.decided_at as at
  from studio_improve_decisions d left join users u on u.id = d.decided_by`

/** The newest first. `area`: only what came of the work of this area. */
export function listDecisions(tx: OrgTx, projectId: string, area: string | null = null): Promise<DecisionRow[]> {
  return tx.named('studio.improve.decisions')<DecisionRow>`
    select ${decisionsWith(tx)} where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and (${area}::text is null or d.area = ${area}) order by d.decided_at desc, d.id desc limit ${L.decided}`
}

export async function decisionOf(tx: OrgTx, projectId: string, changeId: string): Promise<DecisionRow | null> {
  const [row] = await tx.named('studio.improve.decision_of')<DecisionRow>`select ${decisionsWith(tx)} where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.improvement_id = ${changeId}`
  return row ?? null
}

export type NewDecision = Pick<DecisionRow, 'id' | 'changeId' | 'groupId' | 'decision' | 'version' | 'body' | 'at'> & { area: string; by: string }
export async function insertDecision(tx: OrgTx, projectId: string, { id, changeId, area, groupId, decision, version, body, by, at }: NewDecision): Promise<void> {
  await tx.named('studio.improve.decide')`
    insert into studio_improve_decisions (org_id, id, project_id, improvement_id, area, group_id, decision, version, body_encrypted, decided_by, decided_at)
    values (${tx.orgId}, ${id}, ${projectId}, ${changeId}, ${area}, ${groupId}, ${decision}, ${version}, ${body}, ${by}, ${at})`
  await tx.named('studio.improve.oldest')`
    delete from studio_improve_decisions where org_id = ${tx.orgId} and id = any(array(
      select id from studio_improve_decisions where org_id = ${tx.orgId} and project_id = ${projectId} order by decided_at desc, id desc offset ${L.decided}))`
}

/** What it said, or null when the project has no such decision. Only a refusal goes. */
export async function takeBack(tx: OrgTx, projectId: string, id: string): Promise<DecisionRow['decision'] | null> {
  const [row] = await tx.named('studio.improve.find_decision')<{ decision: DecisionRow['decision'] }>`
    select decision from studio_improve_decisions where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} for update`
  if (row?.decision === 'refused') await tx.named('studio.improve.take_back')`delete from studio_improve_decisions where org_id = ${tx.orgId} and id = ${id}`
  return row?.decision ?? null
}
