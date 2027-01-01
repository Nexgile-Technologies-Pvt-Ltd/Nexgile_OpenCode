/**
 * RPL-9: the rows of closing an old system (`parity_closings`, `parity_closing_points`, `parity_closing_dates`,
 * `parity_closing_checks`). Whoever writes holds the row of the list.
 */
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { NO_CLOSING_DETAILS, type ClosingDateKind, type ClosingDetails, type ClosingKind, type ClosingPoint, type ClosingProof, type ClosingProposedPoint, type ClosingRole, type WorkItemRefView } from '@nexgile/platform-client'
import { uuidArray } from '../../work-items/rules.ts'

export interface ClosingRow {
  id: string
  projectId: string
  planId: string
  readOnlyProjectId: string | null
  version: number
  switchedOffOn: string | null
  closedAt: Date | null
  closedBy: string | null
  openReason: string | null
  proposal: { id: string; at: string; points: ClosingProposedPoint[] } | null
}

export interface PointRow {
  id: string
  version: number
  kind: ClosingKind
  madeBy: ClosingPoint['madeBy']
  name: string
  note: string | null
  unknown: string | null
  details: ClosingDetails
  sources: { documentId: string; quote: string }[]
  ownerId: string | null
  itemId: string | null
  proofKind: ClosingProof['kind'] | null
  proof: string | null
  proofBy: string | null
  proofAt: Date | null
  secondBy: string | null
  secondAt: Date | null
}

export interface DateRow {
  id: string
  version: number
  pointId: string | null
  kind: ClosingDateKind
  madeBy: 'closing' | 'person'
  name: string
  dueOn: string
  everyYears: number | null
  role: ClosingRole
  toldOn: string | null
  doneOn: string | null
}

export interface CheckRow {
  id: string
  dateId: string
  dueOn: string
  worked: boolean
  note: string
  doneBy: string | null
  doneAt: Date
  secondBy: string | null
  secondAt: Date | null
}

type ItemView = z.infer<typeof WorkItemRefView>
type Place = Pick<ClosingRow, 'id' | 'projectId'>

export async function readClosing(tx: OrgTx, planId: string, opts: { lock?: boolean } = {}): Promise<ClosingRow | null> {
  const [row] = await tx.named('specs.closing.list')<ClosingRow>`
    select id, project_id as "projectId", plan_id as "planId", read_only_project_id as "readOnlyProjectId", version, switched_off_on::text as "switchedOffOn", closed_at as "closedAt",
      closed_by as "closedBy", open_reason as "openReason", proposal
    from parity_closings where org_id = ${tx.orgId} and plan_id = ${planId} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

/** Whether a plan of the project has a list that is not closed yet. */
export async function hasOpenClosing(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.closing.any_open')<{ one: number }>`select 1 as one from parity_closings where org_id = ${tx.orgId} and project_id = ${projectId} and closed_at is null limit 1`
  return rows.length > 0
}

/** Starts the list of a plan; false when there is one. */
export async function insertClosing(tx: OrgTx, row: Pick<ClosingRow, 'id' | 'projectId' | 'planId'>, by: string, at: Date): Promise<boolean> {
  const made = await tx.named('specs.closing.insert')<{ id: string }>`
    insert into parity_closings (id, org_id, project_id, plan_id, created_by, created_at, updated_at) values (${row.id}, ${tx.orgId}, ${row.projectId}, ${row.planId}, ${by}, ${at}, ${at})
    on conflict (org_id, plan_id) do nothing returning id`
  return made.length > 0
}

/** Writes how the list stands: closed or not, and what is proposed. Everything that changes it makes another version of it. */
export async function writeClosing(tx: OrgTx, row: ClosingRow, at: Date): Promise<ClosingRow> {
  await tx.named('specs.closing.update')`
    update parity_closings set read_only_project_id = ${row.readOnlyProjectId}, switched_off_on = ${row.switchedOffOn}::date, closed_at = ${row.closedAt}, closed_by = ${row.closedBy}, open_reason = ${row.openReason},
      proposal = nullif((${{ v: row.proposal }}::jsonb) -> 'v', 'null'::jsonb), version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  return { ...row, version: row.version + 1 }
}

export async function readPoints(tx: OrgTx, closingId: string): Promise<PointRow[]> {
  const rows = await tx.named('specs.closing.points')<PointRow>`
    select id, version, kind, made_by as "madeBy", name, note, unknown, details, sources, owner_id as "ownerId", item_id as "itemId", proof_kind as "proofKind", proof, proof_by as "proofBy",
      proof_at as "proofAt", second_by as "secondBy", second_at as "secondAt"
    from parity_closing_points where org_id = ${tx.orgId} and closing_id = ${closingId} order by created_at, id`
  return rows.map((r) => ({ ...r, details: { ...NO_CLOSING_DETAILS, ...r.details } }))
}

/** Points that are new, or changed: a changed one gets its next version from the caller. */
export async function writePoints(tx: OrgTx, closing: Place, points: readonly PointRow[], by: string, at: Date): Promise<void> {
  if (points.length === 0) return
  const rows = points.map((p) => ({ ...p, proofAt: p.proofAt?.toISOString() ?? null, secondAt: p.secondAt?.toISOString() ?? null }))
  await tx.named('specs.closing.points_write')`
    insert into parity_closing_points (id, org_id, project_id, closing_id, version, kind, made_by, name, note, unknown, details, sources, owner_id, item_id, proof_kind, proof, proof_by, proof_at, second_by, second_at,
      created_by, created_at, updated_at)
    select w.id, ${tx.orgId}, ${closing.projectId}, ${closing.id}, w.version, w.kind, w."madeBy", w.name, w.note, w.unknown, w.details, w.sources, w."ownerId", w."itemId", w."proofKind", w.proof, w."proofBy",
      w."proofAt", w."secondBy", w."secondAt", ${by}, ${at}, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, version int, kind text, "madeBy" text, name text, note text, unknown text, details jsonb, sources jsonb, "ownerId" uuid, "itemId" uuid,
      "proofKind" text, proof text, "proofBy" uuid, "proofAt" timestamptz, "secondBy" uuid, "secondAt" timestamptz)
    on conflict (id) do update set version = excluded.version, kind = excluded.kind, name = excluded.name, note = excluded.note, unknown = excluded.unknown, details = excluded.details, sources = excluded.sources,
      owner_id = excluded.owner_id, item_id = excluded.item_id, proof_kind = excluded.proof_kind, proof = excluded.proof, proof_by = excluded.proof_by, proof_at = excluded.proof_at, second_by = excluded.second_by,
      second_at = excluded.second_at, updated_at = excluded.updated_at`
}

export async function deletePoints(tx: OrgTx, closingId: string, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('specs.closing.points_delete')`delete from parity_closing_points where org_id = ${tx.orgId} and closing_id = ${closingId} and id = any(${uuidArray(ids)}::uuid[])`
}

export async function readDates(tx: OrgTx, closingId: string): Promise<DateRow[]> {
  return tx.named('specs.closing.dates')<DateRow>`
    select id, version, point_id as "pointId", kind, made_by as "madeBy", name, due_on::text as "dueOn", every_years as "everyYears", role, told_on::text as "toldOn", done_on::text as "doneOn"
    from parity_closing_dates where org_id = ${tx.orgId} and closing_id = ${closingId} order by done_on is not null, due_on, created_at, id`
}

export async function writeDates(tx: OrgTx, closing: Place, dates: readonly DateRow[], by: string, at: Date): Promise<void> {
  if (dates.length === 0) return
  await tx.named('specs.closing.dates_write')`
    insert into parity_closing_dates (id, org_id, project_id, closing_id, version, point_id, kind, made_by, name, due_on, every_years, role, told_on, done_on, created_by, created_at, updated_at)
    select w.id, ${tx.orgId}, ${closing.projectId}, ${closing.id}, w.version, w."pointId", w.kind, w."madeBy", w.name, w."dueOn", w."everyYears", w.role, w."toldOn", w."doneOn", ${by}, ${at}, ${at}
    from jsonb_to_recordset((${{ v: dates }}::jsonb) -> 'v') as w(id uuid, version int, "pointId" uuid, kind text, "madeBy" text, name text, "dueOn" date, "everyYears" smallint, role text, "toldOn" date, "doneOn" date)
    on conflict (id) do update set version = excluded.version, point_id = excluded.point_id, name = excluded.name, due_on = excluded.due_on, every_years = excluded.every_years, role = excluded.role,
      told_on = excluded.told_on, done_on = excluded.done_on, updated_at = excluded.updated_at`
}

export async function deleteDates(tx: OrgTx, closingId: string, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('specs.closing.dates_delete')`delete from parity_closing_dates where org_id = ${tx.orgId} and closing_id = ${closingId} and id = any(${uuidArray(ids)}::uuid[])`
}

/** The checks of the dates, the newest first, `most` of each. */
export async function readChecks(tx: OrgTx, dateIds: readonly string[], most: number): Promise<CheckRow[]> {
  if (dateIds.length === 0) return []
  return tx.named('specs.closing.checks')<CheckRow>`
    select c.* from unnest(${uuidArray(dateIds)}::uuid[]) as d(id) cross join lateral (
      select id, date_id as "dateId", due_on::text as "dueOn", worked, note, done_by as "doneBy", done_at as "doneAt", second_by as "secondBy", second_at as "secondAt"
      from parity_closing_checks where org_id = ${tx.orgId} and date_id = d.id order by done_at desc, id desc limit ${most}) c`
}

export async function insertCheck(tx: OrgTx, closing: Place, check: CheckRow): Promise<void> {
  await tx.named('specs.closing.check_insert')`
    insert into parity_closing_checks (id, org_id, project_id, date_id, due_on, worked, note, done_by, done_at)
    values (${check.id}, ${tx.orgId}, ${closing.projectId}, ${check.dateId}, ${check.dueOn}, ${check.worked}, ${check.note}, ${check.doneBy}, ${check.doneAt})`
}

export async function confirmCheck(tx: OrgTx, id: string, by: string, at: Date): Promise<void> {
  await tx.named('specs.closing.check_confirm')`update parity_closing_checks set second_by = ${by}, second_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** The work items of points as an answer shows them. */
export async function itemViews(tx: OrgTx, ids: readonly string[]): Promise<Map<string, ItemView>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.closing.items')<ItemView>`
    select w.id, p.key || '-' || w.number as key, w.title, w.status, st.name as "statusName"
    from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id left join spec_work_item_statuses st on st.org_id = w.org_id and st.id = w.status_id
    where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

export interface SourceDocument {
  documentId: string
  projectId: string
  projectKey: string
  title: string
  kind: string
  specSlug: string | null
  name: string | null
}
/** The live documents with these ids that are in one of the projects. */
export async function sourceDocuments(tx: OrgTx, ids: readonly string[], projectIds: readonly string[]): Promise<Map<string, SourceDocument>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.closing.sources')<SourceDocument>`
    select d.id as "documentId", d.project_id as "projectId", p.key as "projectKey", left(coalesce(s.title, d.title), 200) as title, d.kind, s.slug as "specSlug", d.name
    from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.project_id = any(${uuidArray(projectIds)}::uuid[]) and d.deleted_at is null and s.deleted_at is null`
  return new Map(rows.map((r) => [r.documentId, r]))
}

export interface SwitchedOffRow {
  projectId: string
  on: string
  planId: string
  /** The project of the system that took its place. */
  by: string
}
/** Of these projects, the ones whose system was switched off, with the newest of the lists that say so. */
export async function switchedOffProjects(tx: OrgTx, projectIds: readonly string[]): Promise<Map<string, SwitchedOffRow>> {
  if (projectIds.length === 0) return new Map()
  const rows = await tx.named('specs.closing.switched_off')<SwitchedOffRow>`
    select distinct on (read_only_project_id) read_only_project_id as "projectId", switched_off_on::text as "on", plan_id as "planId", project_id as "by"
    from parity_closings where org_id = ${tx.orgId} and read_only_project_id = any(${uuidArray(projectIds)}::uuid[]) and closed_at is not null
    order by read_only_project_id, closed_at desc`
  return new Map(rows.map((r) => [r.projectId, r]))
}
