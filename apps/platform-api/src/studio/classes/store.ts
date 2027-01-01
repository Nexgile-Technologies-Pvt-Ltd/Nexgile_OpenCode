/** The marked cases of the steps `classify` in the database (FLW-6; migration 0518_studio_class_cases.sql says what the rows mean). Every function runs in the caller's organisation transaction. */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import type { Seen } from '../tests/store.ts'

/** A step of a project. */
export interface At {
  projectId: string
  workflow: string
  step: string
}
const here = (tx: OrgTx, { projectId, workflow, step }: At) => tx.fragment`org_id = ${tx.orgId} and project_id = ${projectId} and workflow = ${workflow} and step = ${step}`

/** One change of the cases, the marks and the measurements of a step at a time: so nobody adds more than there is room for, and nobody measures twice at once. */
export async function holdStep(tx: OrgTx, { projectId, workflow, step }: At): Promise<void> {
  await tx.named('studio.classes.lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-classes:${tx.orgId}:${projectId}:${workflow}:${step}`}, 0))`
}

// ── cases ────────────────────────────────────────────────────────────────────

export interface CaseRow {
  id: string
  about: Uint8Array
  class: string | null
  markedBy: string | null
  markedByName: string | null
  markedAt: Date | null
}

const CASE = (tx: OrgTx) => tx.fragment`
  c.id, c.about_encrypted as about, c.class, c.marked_by as "markedBy", w.display_name as "markedByName", c.marked_at as "markedAt"
  from (select * from studio_class_cases where org_id = ${tx.orgId}) c left join users w on w.id = c.marked_by`

export const listCases = (tx: OrgTx, { projectId, workflow, step }: At): Promise<CaseRow[]> =>
  tx.named('studio.classes.cases')<CaseRow>`select ${CASE(tx)} where c.project_id = ${projectId} and c.workflow = ${workflow} and c.step = ${step} order by c.id`

export async function findCase(tx: OrgTx, { projectId, workflow, step }: At, id: string): Promise<CaseRow | null> {
  const [row] = await tx.named('studio.classes.case')<CaseRow>`select ${CASE(tx)} where c.project_id = ${projectId} and c.workflow = ${workflow} and c.step = ${step} and c.id = ${id}`
  return row ?? null
}

/** What the step looks at, encrypted as it stands there: of one case, or of all that somebody has marked. */
export const contentsOf = (tx: OrgTx, at: At, id: string | null): Promise<Array<{ id: string; content: Uint8Array }>> =>
  tx.named('studio.classes.contents')<{ id: string; content: Uint8Array }>`
    select id, content_encrypted as content from studio_class_cases where ${here(tx, at)} and (case when ${id}::uuid is null then class is not null else id = ${id}::uuid end) order by id`

export async function takenByCases(tx: OrgTx, at: At): Promise<{ count: number; bytes: number }> {
  const [row] = await tx.named('studio.classes.room')<{ count: number; bytes: number }>`select count(*)::int as count, coalesce(sum(bytes), 0)::float8 as bytes from studio_class_cases where ${here(tx, at)}`
  return row!
}

export async function insertCase(tx: OrgTx, { projectId, workflow, step }: At, c: { id: string; about: Uint8Array; content: Uint8Array; bytes: number; class: string | null; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.classes.insert_case')`
    insert into studio_class_cases (org_id, id, project_id, workflow, step, about_encrypted, content_encrypted, bytes, class, marked_by, marked_at, added_by, created_at)
    values (${tx.orgId}, ${c.id}, ${projectId}, ${workflow}, ${step}, ${c.about}, ${c.content}, ${c.bytes}, ${c.class}, ${c.class === null ? null : c.userId}, ${c.class === null ? null : c.at}, ${c.userId}, ${c.at})`
}

/** Every case of a project, as it is kept: what belongs to one is encrypted for its id, so a copy of it is encrypted again. */
export interface KeptCase {
  id: string
  workflow: string
  step: string
  about: Uint8Array
  content: Uint8Array
  bytes: number
  class: string | null
  markedBy: string | null
  markedAt: Date | null
  addedBy: string | null
  createdAt: Date
  /** Its number where somebody added it, the branch where that was, and the one where somebody marked it. */
  firstId: string
  madeIn: string
  markedIn: string | null
}
/** With `bring`: only those that the branch `to` does not know (../promotions/seen.ts) and does not have. */
export const keptCases = (tx: OrgTx, projectId: string, after: string | null, limit: number, bring: { to: string; seen: Seen } | null = null): Promise<KeptCase[]> =>
  tx.named('studio.classes.kept')<KeptCase>`
    select id, workflow, step, about_encrypted as about, content_encrypted as content, bytes, class, marked_by as "markedBy", marked_at as "markedAt", added_by as "addedBy", created_at as "createdAt",
      coalesce(first_id, id) as "firstId", coalesce(made_in, project_id) as "madeIn", case when class is not null then coalesce(marked_in, project_id) end as "markedIn"
    from studio_class_cases c where org_id = ${tx.orgId} and project_id = ${projectId} and (${after}::uuid is null or id > ${after}::uuid)
      and (${bring?.to ?? null}::uuid is null or (coalesce(c.made_in, c.project_id) <> ${bring?.to ?? null}::uuid
        and not exists (select 1 from jsonb_to_recordset((${{ seen: bring?.seen ?? [] }}::jsonb)->'seen') as k(branch uuid, at timestamptz) where k.branch = coalesce(c.made_in, c.project_id) and c.created_at <= k.at)
        and not exists (select 1 from studio_class_cases t where t.org_id = c.org_id and t.project_id = ${bring?.to ?? null}::uuid and coalesce(t.first_id, t.id) = coalesce(c.first_id, c.id))))
    order by id limit ${limit}`
export async function insertKept(tx: OrgTx, projectId: string, c: KeptCase): Promise<void> {
  await tx.named('studio.classes.insert_kept')`
    insert into studio_class_cases (org_id, id, project_id, workflow, step, about_encrypted, content_encrypted, bytes, class, marked_by, marked_at, added_by, created_at, first_id, made_in, marked_in)
    values (${tx.orgId}, ${c.id}, ${projectId}, ${c.workflow}, ${c.step}, ${c.about}, ${c.content}, ${c.bytes}, ${c.class}, ${c.markedBy}, ${c.markedAt}, ${c.addedBy}, ${c.createdAt}, ${c.firstId}, ${c.madeIn}, ${c.markedIn})`
}

/** Which class somebody marked in one branch goes to the same case in another one that does not know it, unless somebody marked it over there meanwhile. */
export async function bringMarks(tx: OrgTx, from: string, to: string, seen: { target: Seen; source: Seen }): Promise<void> {
  await tx.named('studio.classes.bring_marks')`
    update studio_class_cases t set class = c.class, marked_by = c.marked_by, marked_at = c.marked_at, marked_in = coalesce(c.marked_in, c.project_id) from studio_class_cases c
    where c.org_id = ${tx.orgId} and c.project_id = ${from} and t.org_id = c.org_id and t.project_id = ${to} and coalesce(t.first_id, t.id) = coalesce(c.first_id, c.id)
      and c.class is not null and (c.marked_at, coalesce(c.marked_in, c.project_id)) is distinct from (t.marked_at, coalesce(t.marked_in, t.project_id)) and coalesce(c.marked_in, c.project_id) <> ${to}
      and not exists (select 1 from jsonb_to_recordset((${{ seen: seen.target }}::jsonb)->'seen') as k(branch uuid, at timestamptz) where k.branch = coalesce(c.marked_in, c.project_id) and c.marked_at <= k.at)
      and (t.marked_at is null or coalesce(t.marked_in, t.project_id) = ${from}
        or exists (select 1 from jsonb_to_recordset((${{ seen: seen.source }}::jsonb)->'seen') as k(branch uuid, at timestamptz) where k.branch = coalesce(t.marked_in, t.project_id) and t.marked_at <= k.at))`
}

export async function markCase(tx: OrgTx, at: At, id: string, mark: { class: string; userId: string; at: Date } | null): Promise<void> {
  await tx.named('studio.classes.mark')`
    update studio_class_cases set class = ${mark?.class ?? null}, marked_by = ${mark?.userId ?? null}, marked_at = ${mark?.at ?? null}, marked_in = null where ${here(tx, at)} and id = ${id}`
}

export async function deleteCases(tx: OrgTx, at: At, ids: readonly string[]): Promise<number> {
  return (await tx.named('studio.classes.delete_cases')`delete from studio_class_cases where ${here(tx, at)} and id::text = any(${textArray([...ids])}::text[]) returning 1`).length
}

/** Everything of one step goes to another one. */
export async function moveCases(tx: OrgTx, from: At, to: Pick<At, 'workflow' | 'step'>): Promise<number> {
  await tx.named('studio.classes.move_measurements')`update studio_class_measurements set workflow = ${to.workflow}, step = ${to.step} where ${here(tx, from)}`
  return (await tx.named('studio.classes.move_cases')`update studio_class_cases set workflow = ${to.workflow}, step = ${to.step} where ${here(tx, from)} returning 1`).length
}

export interface StepRow {
  workflow: string
  step: string
  cases: number
  marked: number
  measuredOf: string | null
  measuredAt: Date | null
}
export const listSteps = (tx: OrgTx, projectId: string): Promise<StepRow[]> =>
  tx.named('studio.classes.steps')<StepRow>`
    select c.workflow, c.step, c.cases, c.marked, m.of as "measuredOf", m.at as "measuredAt"
    from (select workflow, step, count(*)::int as cases, count(class)::int as marked from studio_class_cases where org_id = ${tx.orgId} and project_id = ${projectId} group by workflow, step) c
    left join lateral (
      select classes_digest as of, ended_at as at from studio_class_measurements
      where org_id = ${tx.orgId} and project_id = ${projectId} and workflow = c.workflow and step = c.step and results is not null order by id desc limit 1) m on true
    order by c.workflow, c.step`

// ── measurements ─────────────────────────────────────────────────────────────

/** By the id of the case: the class and the score, or null without a result. */
export type Results = Record<string, [string, string] | null>

export interface MeasurementRow extends At {
  id: string
  of: string
  runtime: string
  area: string
  cases: number
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  /** Null: the order for it is open, or ended without an answer. */
  state: 'done' | 'failed' | 'stopped' | null
  message: string | null
  endedAt: Date | null
  model: string | null
  costUsd: string | null
  results: Results | null
  /** What became of the order. Null after 30 days. */
  order: 'waiting' | 'taken' | 'done' | 'failed' | 'stopped' | null
  orderFailed: string | null
  orderEndedAt: Date | null
}

const MEASUREMENT = (tx: OrgTx) => tx.fragment`
  m.id, m.project_id as "projectId", m.workflow, m.step, m.classes_digest as of, m.runtime, m.area, m.cases, m.created_by as "createdBy", u.display_name as "createdByName", m.created_at as "createdAt",
  m.state, m.message, m.ended_at as "endedAt", m.model, m.cost_usd::text as "costUsd", m.results, o.state as "order", o.failed as "orderFailed", o.ended_at as "orderEndedAt"
  from (select * from studio_class_measurements where org_id = ${tx.orgId}) m left join users u on u.id = m.created_by
  left join studio_runtime_orders o on o.org_id = m.org_id and o.id = m.id and m.state is null`

/** The last one that `having` asks for. */
export async function lastMeasurement(tx: OrgTx, { projectId, workflow, step }: At, having: 'any' | 'results' = 'any'): Promise<MeasurementRow | null> {
  const [row] = await tx.named('studio.classes.last_measurement')<MeasurementRow>`
    select ${MEASUREMENT(tx)} where m.project_id = ${projectId} and m.workflow = ${workflow} and m.step = ${step} and (${having === 'any'} or m.results is not null) order by m.id desc limit 1`
  return row ?? null
}

/** For the answer of an order, which nobody in particular receives. */
export async function findMeasurement(tx: OrgTx, id: string): Promise<MeasurementRow | null> {
  const [row] = await tx.named('studio.classes.measurement')<MeasurementRow>`select ${MEASUREMENT(tx)} where m.id = ${id}`
  return row ?? null
}

export async function reasonsOf(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('studio.classes.reasons')<{ reasons: Uint8Array | null }>`select reasons_encrypted as reasons from studio_class_measurements where org_id = ${tx.orgId} and id = ${id}`
  return row?.reasons ? new Uint8Array(row.reasons) : null
}

export async function insertMeasurement(tx: OrgTx, at: At, m: { id: string; of: string; runtime: string; area: string; cases: number; userId: string; at: Date }, keep: number): Promise<void> {
  await tx.named('studio.classes.insert_measurement')`
    insert into studio_class_measurements (org_id, id, project_id, workflow, step, classes_digest, runtime, area, cases, created_by, created_at)
    values (${tx.orgId}, ${m.id}, ${at.projectId}, ${at.workflow}, ${at.step}, ${m.of}, ${m.runtime}, ${m.area}, ${m.cases}, ${m.userId}, ${m.at})`
  await tx.named('studio.classes.trim_measurements')`
    delete from studio_class_measurements where ${here(tx, at)} and id not in (select id from studio_class_measurements where ${here(tx, at)} order by id desc limit ${keep})`
}

export async function endMeasurement(
  tx: OrgTx, id: string,
  end: { state: 'failed' | 'stopped'; message: string | null; at: Date } | { state: 'done'; at: Date; model: string | null; costUsd: string; results: Results; reasons: Uint8Array },
): Promise<void> {
  if (end.state !== 'done') {
    await tx.named('studio.classes.measurement_failed')`update studio_class_measurements set state = ${end.state}, message = ${end.message}, ended_at = ${end.at} where org_id = ${tx.orgId} and id = ${id}`
    return
  }
  await tx.named('studio.classes.measurement_done')`
    update studio_class_measurements set state = 'done', ended_at = ${end.at}, model = ${end.model}, cost_usd = ${end.costUsd}::numeric, results = ${end.results}::jsonb, reasons_encrypted = ${end.reasons}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Whether a Runtime looks at the cases of this step now. */
export async function isMeasured(tx: OrgTx, { projectId, workflow, step }: At): Promise<boolean> {
  const rows = await tx.named('studio.classes.open_measurements')`
    select 1 from studio_class_measurements m join studio_runtime_orders o on o.org_id = m.org_id and o.id = m.id
    where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and m.workflow = ${workflow} and m.step = ${step} and o.state in ('waiting', 'taken') limit 1`
  return rows.length > 0
}
