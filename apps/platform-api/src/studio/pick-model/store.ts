/**
 * What was asked and tried about the model of an agent, in the database (BLD-2; migration 0671_studio_model_tries.sql says what each column is), and the areas in which it can be
 * done. Rules are in service.ts. Every function runs in the caller's organisation transaction.
 */
import type { TaskLevel } from '@nexgile/agent-spec/pick-model'
import { STUDIO_LINK_TAKEN_AS, type StudioLinkModelFacts } from '@nexgile/agent-spec/studio-link'
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_MODEL_CHOICE_LIMITS as L, STUDIO_RELEASE_LIMITS, STUDIO_RUNTIME_LIMITS } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { LINK_OF } from '../runtimes/orders.ts'
import type { UnitId } from '../units/store.ts'

export interface AreaRow {
  runtimeId: string
  name: string
  unitId: UnitId
  area: string
  isThere: boolean
  takesTests: boolean
  takesQuestions: boolean
  models: Array<{ role: string; model: string; writes?: boolean; facts?: StudioLinkModelFacts }>
  /** What one of another currency is in US dollars there, as a text. */
  rates: Record<string, string>
}

/** The units that have a connected Runtime. */
export async function unitsOfRuntimes(tx: OrgTx): Promise<UnitId[]> {
  const rows = await tx.named('studio.model_choice.units')<{ unitId: UnitId }>`
    select distinct unit_id as "unitId" from studio_runtimes where org_id = ${tx.orgId} and public_key is not null and stands_for is null`
  return rows.map(({ unitId }) => unitId)
}

/** The areas for tests of the connected Runtimes of these units, with the models that they have. There can be more than a page shows: the one that somebody has chosen is always among them. */
export async function areasOf({ now }: { now(): number }, tx: OrgTx, units: readonly UnitId[], chosen?: string): Promise<AreaRow[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  const takes = (kind: 'tests' | 'judge') => tx.fragment`(r.link >= ${LINK_OF[kind]} and r.said->'takes' ?| ${textArray([...STUDIO_LINK_TAKEN_AS[kind]])}::text[])`
  return await tx.named('studio.model_choice.areas')<AreaRow>`
    select * from (select r.id as "runtimeId", r.name, r.unit_id as "unitId", a.value->>'id' as area, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere",
      ${takes('tests')} as "takesTests", ${takes('judge')} as "takesQuestions", case when jsonb_typeof(a.value->'models') = 'array' then a.value->'models' else '[]' end as models,
      case when jsonb_typeof(a.value->'rates') = 'object' then a.value->'rates' else '{}' end as rates
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and (a.value->>'isTest')::boolean
      and (r.unit_id = any(${uuidArray(units.filter((unit) => unit !== null))}::uuid[]) or (r.unit_id is null and ${units.includes(null)}))
    order by (r.id = ${chosen ?? null}::uuid) is true desc, lower(r.name), r.id, area limit ${STUDIO_RELEASE_LIMITS.testPlaces}) x order by lower(name), "runtimeId", area`
}

export interface TryRow {
  id: string
  setId: string
  kind: 'level' | 'tests'
  version: number
  work: string
  runtime: string
  area: string
  role: string
  model: string | null
  /** Null: the order for it is open, or ended without an answer. */
  state: 'done' | 'failed' | null
  tests: number | null
  passed: number | null
  runs: number | null
  costUsd: string | null
  ms: number | null
  level: TaskLevel | null
  message: string | null
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  /** What became of the order. Null after 30 days. */
  order: 'waiting' | 'taken' | 'done' | 'failed' | 'stopped' | null
  orderFailed: string | null
}

const ROW = (tx: OrgTx) => tx.fragment`
  t.id, t.set_id as "setId", t.kind, t.project_version as version, t.work, t.runtime, t.area, t.role, t.model, t.state, t.tests, t.passed, t.runs, t.cost_usd::text as "costUsd", t.ms, t.level, t.message,
  t.created_by as "createdBy", u.display_name as "createdByName", t.created_at as "createdAt", o.state as "order", o.failed as "orderFailed"
  from studio_model_tries t left join users u on u.id = t.created_by left join studio_runtime_orders o on o.org_id = t.org_id and o.id = t.id`

/** All that is kept of an agent, the newest first. */
export async function triesOf(tx: OrgTx, projectId: string, agent: string): Promise<TryRow[]> {
  return await tx.named('studio.model_choice.tries')<TryRow>`select ${ROW(tx)} where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.agent = ${agent} order by t.created_at desc, t.id desc`
}

/** The results of all agents of a project that count for one of these marks. */
export async function resultsOf(tx: OrgTx, projectId: string, works: readonly string[]): Promise<Array<TryRow & { agent: string }>> {
  return await tx.named('studio.model_choice.results')<TryRow & { agent: string }>`
    select t.agent, ${ROW(tx)} where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.kind = 'tests' and t.state = 'done' and t.work = any(${textArray(works)}::text[]) order by t.created_at desc, t.id desc`
}

export interface NewTry {
  id: string
  setId: string
  kind: 'level' | 'tests'
  projectId: string
  version: number
  agent: string
  work: string
  runtime: string
  area: string
  role: string
  model: string
  userId: string | null
  at: Date
}

export async function insertTry(tx: OrgTx, one: NewTry): Promise<void> {
  await tx.named('studio.model_choice.insert')`
    insert into studio_model_tries (org_id, id, set_id, kind, project_id, project_version, agent, work, runtime, area, role, model, created_by, created_at)
    values (${tx.orgId}, ${one.id}, ${one.setId}, ${one.kind}, ${one.projectId}, ${one.version}, ${one.agent}, ${one.work}, ${one.runtime}, ${one.area}, ${one.role}, ${one.model}, ${one.userId}, ${one.at})`
}

/** The newest ones of an agent stay. Whoever sees a project sees all of its rows, so none is left out here. */
export async function deleteOldTries(tx: OrgTx, projectId: string, agent: string): Promise<void> {
  await tx.named('studio.model_choice.delete_old')`
    delete from studio_model_tries where org_id = ${tx.orgId} and project_id = ${projectId} and agent = ${agent} and set_id not in (
      select set_id from studio_model_tries where org_id = ${tx.orgId} and project_id = ${projectId} and agent = ${agent} group by set_id order by max(created_at) desc, set_id desc limit ${L.sets})`
}

/** Of an order that a Runtime works on, whoever ordered it. Null: it is none of these. */
export async function tryOfOrder(tx: OrgTx, id: string): Promise<{ projectId: string; version: number; agent: string; role: string; kind: 'level' | 'tests' } | null> {
  const [row] = await forNobody(tx, () => tx.named('studio.model_choice.of_order')<{ projectId: string; version: number; agent: string; role: string; kind: 'level' | 'tests' }>`
    select project_id as "projectId", project_version as version, agent, role, kind from studio_model_tries where org_id = ${tx.orgId} and id = ${id}`)
  return row ?? null
}

export interface EndedTry {
  state: 'done' | 'failed'
  at: Date
  message?: string
  model?: string
  level?: TaskLevel
  result?: { tests: number; right: number; runs: number; costUsd: number | null; ms: number | null }
}
export async function endTry(tx: OrgTx, id: string, { state, at, message, model, level, result }: EndedTry): Promise<void> {
  await tx.named('studio.model_choice.end')`
    update studio_model_tries set state = ${state}, ended_at = ${at}, message = ${message?.slice(0, 2_000) ?? null}, model = coalesce(${model ?? null}, model), level = ${level ?? null},
      tests = ${result?.tests ?? null}, passed = ${result?.right ?? null}, runs = ${result?.runs ?? null}, cost_usd = ${result?.costUsd ?? null}, ms = ${result?.ms ?? null}
    where org_id = ${tx.orgId} and id = ${id}`
}
