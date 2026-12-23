/**
 * RPL-3: the rows of the transition steps of a parity plan (`parity_steps`, `parity_records`). A step's features and
 * records hold only what changes with it, by id, as JSON: `TransitionStepLike` of `@nexgile/spec-model/transition` is
 * the same with maps. Everything here runs under the lock of the plan's row when it writes.
 */
import type { OrgTx } from '@nexgile/db'
import { TRANSITION_LIMITS, type ParityState } from '@nexgile/platform-client'
import type { TransitionFeatureRule, TransitionRecordRule } from '@nexgile/spec-model/transition'
import { uuidArray } from '../../work-items/rules.ts'

export interface StepRow {
  id: string
  position: number
  version: number
  name: string
  plannedOn: string | null
  doneOn: string | null
  entry: string | null
  exit: string | null
  wayBack: string | null
  features: Record<string, TransitionFeatureRule>
  records: Record<string, TransitionRecordRule>
  spec: { id: string; slug: string; name: string } | null
  /** RPL-7: the places it is for, and what a person said about them once it was over. */
  places: string[]
  placesAnswer: 'set' | 'left' | null
}

export interface RecordRow {
  id: string
  position: number
  version: number
  name: string
  features: string[]
}

export interface FeatureRow {
  itemId: string
  name: string
  depth: number
  state: ParityState
  gone: boolean
}

export async function readSteps(tx: OrgTx, planId: string): Promise<StepRow[]> {
  return tx.named('specs.transition.steps')<StepRow>`
    select s.id, s.position, s.version, s.name, s.planned_on::text as "plannedOn", s.done_on::text as "doneOn", s.entry, s.exit, s.way_back as "wayBack", s.features, s.records, s.places::text[] as places, s.places_answer as "placesAnswer",
      case when p.id is null then null else jsonb_build_object('id', p.id, 'slug', p.slug, 'name', p.title) end as spec
    from parity_steps s left join specs p on p.org_id = s.org_id and p.id = s.spec_id and p.deleted_at is null
    where s.org_id = ${tx.orgId} and s.plan_id = ${planId} order by s.position, s.id`
}

export async function readRecords(tx: OrgTx, planId: string): Promise<RecordRow[]> {
  return tx.named('specs.transition.records')<RecordRow>`
    select id, position, version, name, features::text[] as features from parity_records where org_id = ${tx.orgId} and plan_id = ${planId} order by position, id`
}

/** The features of the old system in the order of their tree: those that are still there, and those that are gone while a step or a record names them. */
export async function readFeatures(tx: OrgTx, planId: string, named: readonly string[]): Promise<{ list: FeatureRow[]; total: number }> {
  const where = tx.fragment`
    where org_id = ${tx.orgId} and plan_id = ${planId} and level = 'feature' and old_name is not null and (old_gone is null or id = any(${uuidArray(named)}::uuid[]))`
  const list = await tx.named('specs.transition.features')<FeatureRow>`
    select id as "itemId", old_name as name, depth, state, old_gone is not null as gone from parity_items ${where} order by position, id limit ${TRANSITION_LIMITS.featuresListed}`
  if (list.length < TRANSITION_LIMITS.featuresListed) return { list, total: list.length }
  const [count] = await tx.named('specs.transition.feature_count')<{ n: number }>`select count(*)::int as n from parity_items ${where}`
  return { list, total: count!.n }
}

/** Which of `ids` are features of the old system in this plan. */
export async function knownFeatures(tx: OrgTx, planId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.transition.known')<{ id: string }>`
    select id from parity_items where org_id = ${tx.orgId} and plan_id = ${planId} and level = 'feature' and old_name is not null and id = any(${uuidArray(ids)}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

export async function insertStep(tx: OrgTx, plan: { id: string; projectId: string }, step: Omit<StepRow, 'version' | 'features' | 'records' | 'spec' | 'doneOn' | 'placesAnswer'>, by: string, at: Date): Promise<void> {
  await tx.named('specs.transition.step_insert')`
    insert into parity_steps (id, org_id, project_id, plan_id, position, name, planned_on, entry, exit, way_back, places, created_by, created_at, updated_at)
    values (${step.id}, ${tx.orgId}, ${plan.projectId}, ${plan.id}, ${step.position}, ${step.name}, ${step.plannedOn}::date, ${step.entry}, ${step.exit}, ${step.wayBack}, ${uuidArray(step.places)}::uuid[], ${by}, ${at}, ${at})`
}

/** The places of a step; what a person said about them no longer holds. */
export async function writeStepPlaces(tx: OrgTx, id: string, places: readonly string[], at: Date): Promise<void> {
  await tx.named('specs.transition.step_places')`
    update parity_steps set places = ${uuidArray(places)}::uuid[], places_answer = null, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** Writes the steps as they are now, each one as another version; `writeStepPlaces` writes their places. */
export async function writeSteps(tx: OrgTx, steps: readonly StepRow[], at: Date): Promise<void> {
  if (steps.length === 0) return
  const values = { v: steps.map(({ spec, places: _places, placesAnswer: _answer, ...s }) => ({ ...s, specId: spec?.id ?? null })) }
  await tx.named('specs.transition.step_update')`
    update parity_steps s set position = w.position, name = w.name, planned_on = w."plannedOn", done_on = w."doneOn", entry = w.entry, exit = w.exit, way_back = w."wayBack",
      features = w.features, records = w.records, spec_id = coalesce(w."specId", s.spec_id), version = s.version + 1, updated_at = ${at}
    from jsonb_to_recordset((${values}::jsonb) -> 'v') as w(id uuid, position int, name text, "plannedOn" date, "doneOn" date, entry text, exit text, "wayBack" text, features jsonb, records jsonb, "specId" uuid)
    where s.org_id = ${tx.orgId} and s.id = w.id`
}

export async function deleteStepRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.transition.step_delete')`delete from parity_steps where org_id = ${tx.orgId} and id = ${id}`
}

export async function insertRecord(tx: OrgTx, plan: { id: string; projectId: string }, record: Omit<RecordRow, 'version'>, by: string, at: Date): Promise<void> {
  await tx.named('specs.transition.record_insert')`
    insert into parity_records (id, org_id, project_id, plan_id, position, name, features, created_by, created_at, updated_at)
    values (${record.id}, ${tx.orgId}, ${plan.projectId}, ${plan.id}, ${record.position}, ${record.name}, ${uuidArray(record.features)}::uuid[], ${by}, ${at}, ${at})`
}

export async function writeRecord(tx: OrgTx, record: RecordRow, at: Date): Promise<void> {
  await tx.named('specs.transition.record_update')`
    update parity_records set name = ${record.name}, features = ${uuidArray(record.features)}::uuid[], version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${record.id}`
}

/** The kind of record, and what the steps say about it. */
export async function deleteRecordRow(tx: OrgTx, planId: string, id: string, at: Date): Promise<void> {
  await tx.named('specs.transition.record_delete')`delete from parity_records where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('specs.transition.record_forget')`
    update parity_steps set records = records - ${id}::text, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and plan_id = ${planId} and records ? ${id}::text`
}
