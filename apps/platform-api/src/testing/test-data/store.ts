/**
 * The tables of test data (OLD-8, migration 0450): the sets of a project, their uploaded files while they are there, the finished tables
 * and the rows that a test case uses. What a table says of a file are kinds, counts and headings; the rows are in the object storage.
 */
import type { OrgTx } from '@nexgile/db'
import {
  TEST_DATA_LIMITS,
  type TestDataCase,
  type TestDataChecks,
  type TestDataFailure,
  type TestDataPlan,
  type TestDataSet,
  type TestDataSetDetail,
  type TestDataState,
  type TestDataTable,
  type TestDataTableDecisions,
  type TestDataTableFacts,
  type TestDataUsedBy,
  type TestDataWay,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { textArray, uuidArray } from '../store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const iso = (d: Date): string => d.toISOString()

export interface SetRow {
  id: string
  projectId: string
  name: string
  way: TestDataWay
  state: TestDataState
  usedBy: TestDataUsedBy
  /** `2027-01-31`. */
  keepUntil: string | null
  plan: TestDataPlan | null
  seed: string | null
  facts: TestDataTableFacts[] | null
  decisions: TestDataTableDecisions[] | null
  checks: TestDataChecks | null
  failure: TestDataFailure | null
  failedTable: string | null
  failedRow: number | null
  reason: string | null
  filesUntil: Date | null
  filesDeletedAt: Date | null
  version: number
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedAt: Date
  keptBy: string | null
  keptByName: string | null
  keptAt: Date | null
}

export interface FileRow {
  setId: string
  position: number
  name: string
  sizeBytes: number
  hasHeadings: boolean
  objectId: string
  arrivedAt: Date | null
}

export interface TableRow {
  setId: string
  position: number
  name: string
  columns: string[]
  rows: number
  /** Null for a draft, whose rows are made from its plan each time. */
  objectId: string | null
  marks: number[]
}

/** A set whose last day is over is there for nobody, also before the sweep comes. */
export async function readSet(tx: OrgTx, id: string, { lock = false }: { lock?: boolean } = {}): Promise<SetRow | null> {
  if (!UUID.test(id)) return null
  const rows = lock
    ? await tx.named('test_data.lock')<{ id: string }>`select id from test_data_sets where org_id = ${tx.orgId} and id = ${id} for no key update`
    : [{ id }]
  if (rows.length === 0) return null
  const [row] = await tx.named('test_data.set')<SetRow>`
    select s.id, s.project_id as "projectId", s.name, s.way, s.state, s.used_by as "usedBy", s.keep_until::text as "keepUntil", s.plan, s.seed, s.facts, s.decisions, s.checks,
      s.failure, s.failed_table as "failedTable", s.failed_row as "failedRow", s.reason, s.files_until as "filesUntil", s.files_deleted_at as "filesDeletedAt", s.version,
      s.created_by as "createdBy", c.display_name as "createdByName", s.created_at as "createdAt", s.updated_at as "updatedAt", s.kept_by as "keptBy", k.display_name as "keptByName", s.kept_at as "keptAt"
    from test_data_sets s left join users c on c.id = s.created_by left join users k on k.id = s.kept_by
    where s.org_id = ${tx.orgId} and s.id = ${id} and (s.keep_until is null or s.keep_until >= (now() at time zone 'utc')::date)`
  return row ?? null
}

export async function requireSet(tx: OrgTx, id: string, options: { lock?: boolean } = {}): Promise<SetRow> {
  const row = await readSet(tx, id, options)
  if (!row) throw new ApiError('not_found')
  return row
}

/** The sets of a project, the newest first; for those who only read tests, the ready ones that everybody may use. */
export async function setsOfProject(tx: OrgTx, projectId: string, { all }: { all: boolean }): Promise<SetRow[]> {
  const rows = await tx.named('test_data.sets')<{ id: string }>`
    select id from test_data_sets where org_id = ${tx.orgId} and project_id = ${projectId} and (keep_until is null or keep_until >= (now() at time zone 'utc')::date)
      and (${all} or (state = 'ready' and used_by = 'project')) order by created_at desc, id desc limit ${TEST_DATA_LIMITS.sets * 2}`
  if (rows.length === 0) return []
  return tx.named('test_data.set_heads')<SetRow>`
    select s.id, s.project_id as "projectId", s.name, s.way, s.state, s.used_by as "usedBy", s.keep_until::text as "keepUntil", null as plan, null as seed, null as facts, null as decisions,
      null as checks, s.failure, s.failed_table as "failedTable", s.failed_row as "failedRow", null as reason, s.files_until as "filesUntil", s.files_deleted_at as "filesDeletedAt", s.version,
      s.created_by as "createdBy", c.display_name as "createdByName", s.created_at as "createdAt", s.updated_at as "updatedAt", null as "keptBy", null as "keptByName", s.kept_at as "keptAt"
    from test_data_sets s left join users c on c.id = s.created_by
    where s.org_id = ${tx.orgId} and s.id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) order by s.created_at desc, s.id desc`
}

/** Takes the project's place in the line, so that a count of its sets holds until the transaction ends. */
export async function countSets(tx: OrgTx, projectId: string): Promise<number> {
  await tx.named('test_data.project')`select pg_advisory_xact_lock(hashtextextended(${`specs.test_data:${projectId}`}, 0))`
  const [row] = await tx.named('test_data.count')<{ count: number }>`select count(*)::int as count from test_data_sets where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row?.count ?? 0
}

export interface NewSet {
  id: string
  projectId: string
  name: string
  way: TestDataWay
  state: TestDataState
  usedBy: TestDataUsedBy
  keepUntil: string | null
  plan: TestDataPlan | null
  seed: string | null
  reason: string | null
  filesUntil: Date | null
  createdBy: string
  at: Date
}

export async function insertSet(tx: OrgTx, s: NewSet): Promise<void> {
  await tx.named('test_data.insert')`
    insert into test_data_sets (id, org_id, project_id, name, way, state, used_by, keep_until, plan, seed, reason, files_until, created_by, created_at, updated_at)
    values (${s.id}, ${tx.orgId}, ${s.projectId}, ${s.name}, ${s.way}, ${s.state}, ${s.usedBy}, ${s.keepUntil}::date, ${s.plan}::jsonb, ${s.seed}, ${s.reason}, ${s.filesUntil}, ${s.createdBy}, ${s.at}, ${s.at})`
}

export async function deleteSet(tx: OrgTx, id: string): Promise<void> {
  await tx.named('test_data.delete')`delete from test_data_sets where org_id = ${tx.orgId} and id = ${id}`
}

// ---- the uploaded files ----

export async function filesOf(tx: OrgTx, setId: string): Promise<FileRow[]> {
  return tx.named('test_data.files')<FileRow>`
    select set_id as "setId", position, name, size_bytes as "sizeBytes", has_headings as "hasHeadings", object_id as "objectId", arrived_at as "arrivedAt"
    from test_data_files where org_id = ${tx.orgId} and set_id = ${setId} order by position`
}

export async function insertFile(tx: OrgTx, projectId: string, f: Omit<FileRow, 'arrivedAt'>): Promise<void> {
  await tx.named('test_data.insert_file')`
    insert into test_data_files (set_id, position, org_id, project_id, name, size_bytes, has_headings, object_id)
    values (${f.setId}, ${f.position}, ${tx.orgId}, ${projectId}, ${f.name}, ${f.sizeBytes}, ${f.hasHeadings}, ${f.objectId})`
}

/** Forgets the uploaded files of a set and says which objects they were. */
export async function takeFiles(tx: OrgTx, setId: string, at: Date): Promise<string[]> {
  const rows = await tx.named('test_data.take_files')<{ objectId: string }>`delete from test_data_files where org_id = ${tx.orgId} and set_id = ${setId} returning object_id as "objectId"`
  await tx.named('test_data.files_deleted')`
    update test_data_sets set files_until = null, files_deleted_at = coalesce(files_deleted_at, ${at}) where org_id = ${tx.orgId} and id = ${setId} and files_until is not null`
  return rows.map((r) => r.objectId)
}

// ---- the finished tables ----

export async function tablesOf(tx: OrgTx, setIds: readonly string[]): Promise<TableRow[]> {
  if (setIds.length === 0) return []
  const rows = await tx.named('test_data.tables')<Omit<TableRow, 'marks'> & { marks: string }>`
    select set_id as "setId", position, name, to_jsonb(columns) as columns, row_count as rows, object_id as "objectId", array_to_string(marks, ',') as marks
    from test_data_tables where org_id = ${tx.orgId} and set_id = any(${uuidArray(setIds)}::uuid[]) order by set_id, position`
  return rows.map((r) => ({ ...r, marks: r.marks === '' ? [] : r.marks.split(',').map(Number) }))
}

export interface NewTable {
  name: string
  columns: readonly string[]
  rows: number
  objectId: string | null
  sizeBytes: number
  marks: readonly number[]
  /** Of made-up rows, by their number. */
  cases: ReadonlyArray<TestDataCase | null> | null
}

/** Puts these tables in the place of the set's old ones and says which objects those had. */
export async function replaceTables(tx: OrgTx, set: Pick<SetRow, 'id' | 'projectId'>, tables: readonly NewTable[]): Promise<string[]> {
  const old = await tx.named('test_data.drop_tables')<{ objectId: string | null }>`delete from test_data_tables where org_id = ${tx.orgId} and set_id = ${set.id} returning object_id as "objectId"`
  for (const [i, t] of tables.entries())
    await tx.named('test_data.insert_table')`
      insert into test_data_tables (set_id, position, org_id, project_id, name, columns, row_count, object_id, size_bytes, marks, cases)
      values (${set.id}, ${i}, ${tx.orgId}, ${set.projectId}, ${t.name}, ${textArray(t.columns)}::text[], ${t.rows}, ${t.objectId}, ${t.sizeBytes}, ${`{${t.marks.join(',')}}`}::bigint[], nullif((${{ v: t.cases }}::jsonb) -> 'v', 'null'::jsonb))`
  return old.flatMap((o) => (o.objectId ? [o.objectId] : []))
}

/** What the rows of a kept made-up table are for: `count` of them from `from`. */
export async function casesOfRows(tx: OrgTx, setId: string, position: number, from: number, count: number): Promise<Array<TestDataCase | null>> {
  const [row] = await tx.named('test_data.cases')<{ cases: Array<TestDataCase | null> | null }>`
    select jsonb_path_query_array(cases, '$[$from to $to]', jsonb_build_object('from', ${from}::int, 'to', ${from + count - 1}::int)) as cases
    from test_data_tables where org_id = ${tx.orgId} and set_id = ${setId} and position = ${position}`
  return row?.cases ?? []
}

// ---- the rows of a test case ----

export interface CaseDataItem {
  setId: string
  table: number
  rows: number[]
}

export async function dataOfCase(tx: OrgTx, caseId: string): Promise<CaseDataItem[]> {
  const rows = await tx.named('test_data.of_case')<{ setId: string; table: number; row: number }>`
    select set_id as "setId", table_position as "table", row_number as "row" from test_case_data where org_id = ${tx.orgId} and case_id = ${caseId} order by position`
  const items: CaseDataItem[] = []
  for (const r of rows) {
    const item = items.find((i) => i.setId === r.setId && i.table === r.table)
    if (item) item.rows.push(r.row)
    else items.push({ setId: r.setId, table: r.table, rows: [r.row] })
  }
  return items
}

export async function replaceDataOfCase(tx: OrgTx, target: { caseId: string; projectId: string }, items: readonly CaseDataItem[], by: string, at: Date): Promise<void> {
  await tx.named('test_data.clear_case')`delete from test_case_data where org_id = ${tx.orgId} and case_id = ${target.caseId}`
  const rows = items.flatMap((i) => i.rows.map((row) => ({ set_id: i.setId, table_position: i.table, row_number: row }))).map((r, position) => ({ ...r, position }))
  if (rows.length === 0) return
  await tx.named('test_data.set_case')`
    insert into test_case_data (case_id, set_id, table_position, row_number, org_id, project_id, position, added_by, added_at)
    select ${target.caseId}, r.set_id, r.table_position, r.row_number, ${tx.orgId}, ${target.projectId}, r.position, ${by}, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r (set_id uuid, table_position smallint, row_number integer, position smallint)`
}

/** How many test cases use rows of each set. */
export async function caseCounts(tx: OrgTx, setIds: readonly string[]): Promise<Map<string, number>> {
  if (setIds.length === 0) return new Map()
  const rows = await tx.named('test_data.case_counts')<{ setId: string; cases: number }>`
    select d.set_id as "setId", count(distinct d.case_id)::int as cases from test_case_data d join test_cases c on c.org_id = d.org_id and c.id = d.case_id and c.deleted_at is null
    where d.org_id = ${tx.orgId} and d.set_id = any(${uuidArray(setIds)}::uuid[]) group by d.set_id`
  return new Map(rows.map((r) => [r.setId, r.cases]))
}

/** Whether the organisation's owners may bring real data in (`settings.specs.realTestData`); no until one of them says so. */
export async function realTestDataAllowed(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('test_data.real_allowed')<{ enabled: unknown }>`
    select settings->'specs'->'realTestData' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
  return row?.enabled === true
}

// ---- answers ----

export const tableJson = (t: Pick<TableRow, 'name' | 'columns' | 'rows'>): TestDataTable => ({ name: t.name, columns: t.columns, rows: t.rows })

export function setJson(row: SetRow, tables: readonly TableRow[], cases: number): TestDataSet {
  const own = tables.filter((t) => t.setId === row.id).map(tableJson)
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    way: row.way,
    state: row.state,
    usedBy: row.usedBy,
    keepUntil: row.keepUntil,
    tables: own,
    rows: own.reduce((sum, t) => sum + t.rows, 0),
    cases,
    createdBy: row.createdBy ? { id: row.createdBy, name: row.createdByName?.slice(0, 200) ?? null } : null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    version: row.version,
  }
}

export async function detailJson(tx: OrgTx, row: SetRow, may: TestDataSetDetail['may']): Promise<TestDataSetDetail> {
  const cases = await caseCounts(tx, [row.id])
  return {
    ...setJson(row, await tablesOf(tx, [row.id]), cases.get(row.id) ?? 0),
    plan: row.plan,
    seed: row.seed,
    facts: row.facts,
    decisions: row.decisions,
    checks: row.checks,
    failure: row.failure ? { code: row.failure, table: row.failedTable, row: row.failedRow } : null,
    reason: row.reason,
    filesDeletedBy: row.filesUntil ? iso(row.filesUntil) : null,
    filesDeletedAt: row.filesDeletedAt ? iso(row.filesDeletedAt) : null,
    keptBy: row.keptBy ? { id: row.keptBy, name: row.keptByName?.slice(0, 200) ?? null } : null,
    keptAt: row.keptAt ? iso(row.keptAt) : null,
    may,
  }
}
