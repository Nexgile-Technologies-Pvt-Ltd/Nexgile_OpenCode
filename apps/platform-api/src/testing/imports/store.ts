/**
 * DBR-7: the rows of imported test cases: where each came from (`test_case_origins`) and the columns of each tool's last file
 * (`test_case_import_tools`). Cases are written many at a time: a file can hold as many as a project.
 */
import type { OrgTx } from '@nexgile/db'
import { TEST_IMPORT_LIMITS, TestImportMapping, type TestCaseOrigin, type TestImportField, type TestImportTools, type TestStepView } from '@nexgile/platform-client'
import { lockCases, textArray, uuidArray } from '../store.ts'

/** Rows one statement writes, and the text it carries: a case can hold 400,000 characters. */
const CHUNK_ROWS = 250
const CHUNK_CHARS = 4 * 1024 * 1024

export type Digests = Partial<Record<TestImportField, string>>

/** A case that an earlier import made, as it is now. */
export interface KnownCase {
  caseId: string
  number: number
  externalKey: string
  toolName: string
  folder: string | null
  url: string | null
  refs: string | null
  imported: Digests
  title: string
  description: string
  preconditions: string
  steps: TestStepView[]
  deleted: boolean
}

/** The cases that came from the tool under one of these keys, deleted ones too. `lock`: nobody changes them until the transaction ends. */
export async function knownCases(tx: OrgTx, projectId: string, tool: string, keys: readonly string[], opts: { lock?: boolean } = {}): Promise<Map<string, KnownCase>> {
  // locked first and read then: what somebody saves at this moment is theirs, and the import has to see it
  if (opts.lock) {
    const rows = await tx.named('tests.import_known_ids')<{ id: string }>`
      select case_id as id from test_case_origins where org_id = ${tx.orgId} and project_id = ${projectId} and tool = ${tool} and external_key = any(${textArray(keys)}::text[])`
    await lockCases(tx, rows.map((r) => r.id))
  }
  const rows = await tx.named('tests.import_known')<KnownCase>`
    select o.case_id as "caseId", c.number, o.external_key as "externalKey", o.tool_name as "toolName", o.folder, o.url, o.refs, o.imported,
      c.title, c.description, c.preconditions, c.steps, c.deleted_at is not null as deleted
    from test_case_origins o join test_cases c on c.org_id = o.org_id and c.id = o.case_id
    where o.org_id = ${tx.orgId} and o.project_id = ${projectId} and o.tool = ${tool} and o.external_key = any(${textArray(keys)}::text[])`
  return new Map(rows.map((row) => [row.externalKey, row]))
}

/** Hands on the rows in portions that one statement can carry. */
async function inChunks<T>(rows: readonly T[], write: (chunk: T[]) => Promise<unknown>): Promise<void> {
  let chunk: T[] = []
  let chars = 0
  for (const row of rows) {
    const size = JSON.stringify(row).length
    if (chunk.length === CHUNK_ROWS || (chunk.length > 0 && chars + size > CHUNK_CHARS)) {
      await write(chunk)
      chunk = []
      chars = 0
    }
    chunk.push(row)
    chars += size
  }
  if (chunk.length > 0) await write(chunk)
}

/** The first of `count` numbers in a row; the counter stays locked until the transaction ends. */
export async function takeNumbers(tx: OrgTx, projectId: string, count: number): Promise<number> {
  const [row] = await tx.named('tests.import_numbers')<{ first: number }>`
    insert into test_counters (org_id, project_id, kind, next_number) values (${tx.orgId}, ${projectId}, 'case', ${count + 1})
    on conflict (org_id, project_id, kind) do update set next_number = test_counters.next_number + ${count}
    returning next_number - ${count} as first`
  if (!row) throw new Error('tests: the counter returned no number')
  return row.first
}

/** What an import knows of itself. */
export interface ImportRun {
  id: string
  projectId: string
  tool: string
  toolName: string
  userId: string | null
  source: string
  sourceRef: string | null
  at: Date
}

export interface NewCase {
  id: string
  number: number
  title: string
  description: string
  preconditions: string
  steps: TestStepView[]
}
export const insertCases = (tx: OrgTx, run: ImportRun, cases: readonly NewCase[]): Promise<void> =>
  inChunks(cases, (chunk) => tx.named('tests.import_cases')`
    insert into test_cases (id, org_id, project_id, number, title, description, preconditions, steps, status, source, source_ref, created_by, created_at, updated_at)
    select r.id, ${tx.orgId}, ${run.projectId}, r.number, r.title, r.description, r.preconditions, r.steps, 'draft', ${run.source}, ${run.sourceRef}, ${run.userId}::uuid, ${run.at}, ${run.at}
    from jsonb_to_recordset(${JSON.stringify(chunk)}::text::jsonb) as r(id uuid, number integer, title text, description text, preconditions text, steps jsonb)`)

export interface ChangedCase {
  id: string
  title: string
  description: string
  preconditions: string
  steps: TestStepView[]
}
export const updateCases = (tx: OrgTx, run: ImportRun, cases: readonly ChangedCase[]): Promise<void> =>
  inChunks(cases, (chunk) => tx.named('tests.import_updates')`
    update test_cases c set title = r.title, description = r.description, preconditions = r.preconditions, steps = r.steps, version = c.version + 1, updated_at = ${run.at}
    from jsonb_to_recordset(${JSON.stringify(chunk)}::text::jsonb) as r(id uuid, title text, description text, preconditions text, steps jsonb)
    where c.org_id = ${tx.orgId} and c.id = r.id`)

export interface OriginRow {
  caseId: string
  key: string
  folder: string | null
  url: string | null
  refs: string | null
  imported: Digests
  /** The import wrote the case; otherwise the file had it as it is. */
  wrote: boolean
}
const NO_IMPORT = '00000000-0000-0000-0000-000000000000'
/** Writes where the cases came from. A case that takes the place of a deleted one takes its key too. */
export const writeOrigins = (tx: OrgTx, run: ImportRun, origins: readonly OriginRow[]): Promise<void> =>
  inChunks(origins, (chunk) => tx.named('tests.import_origins')`
    insert into test_case_origins (org_id, project_id, case_id, tool, tool_name, external_key, folder, url, refs, imported, import_id, imported_by, first_imported_at, imported_at)
    select ${tx.orgId}, ${run.projectId}, r."caseId", ${run.tool}, ${run.toolName}, r.key, r.folder, r.url, r.refs, r.imported, case when r.wrote then ${run.id}::uuid else ${NO_IMPORT}::uuid end, ${run.userId}::uuid, ${run.at}, ${run.at}
    from jsonb_to_recordset(${JSON.stringify(chunk)}::text::jsonb) as r("caseId" uuid, key text, folder text, url text, refs text, imported jsonb, wrote boolean)
    on conflict (org_id, project_id, tool, external_key) do update set case_id = excluded.case_id, tool_name = excluded.tool_name, folder = excluded.folder, url = excluded.url,
      refs = excluded.refs, imported = excluded.imported,
      import_id = case when excluded.import_id = ${NO_IMPORT}::uuid then test_case_origins.import_id else excluded.import_id end, imported_by = excluded.imported_by, imported_at = excluded.imported_at`)

export interface CaseEvent {
  id: string
  caseId: string
  field: string
  old: unknown
  new: unknown
}
export const insertEvents = (tx: OrgTx, run: ImportRun, events: readonly CaseEvent[]): Promise<void> =>
  inChunks(events, (chunk) => tx.named('tests.import_events')`
    insert into test_case_events (id, org_id, project_id, case_id, actor_user_id, source, source_ref, field, old, new, at)
    select r.id, ${tx.orgId}, ${run.projectId}, r."caseId", ${run.userId}::uuid, ${run.source}, ${run.sourceRef}, r.field, nullif(r.old, 'null'::jsonb), nullif(r.new, 'null'::jsonb), ${run.at}
    from jsonb_to_recordset(${JSON.stringify(chunk)}::text::jsonb) as r(id uuid, "caseId" uuid, field text, old jsonb, new jsonb)`)

// ---- the tools ----

/** The columns of the tool's last file in the project, if there is one. */
export async function toolMapping(tx: OrgTx, projectId: string, tool: string): Promise<TestImportMapping | null> {
  const [row] = await tx.named('tests.import_mapping')<{ mapping: unknown }>`
    select mapping from test_case_import_tools where org_id = ${tx.orgId} and project_id = ${projectId} and tool = ${tool}`
  const read = TestImportMapping.safeParse(row?.mapping)
  return read.success ? read.data : null
}

export async function keepTool(tx: OrgTx, run: ImportRun, mapping: TestImportMapping): Promise<void> {
  await tx.named('tests.import_tool')`
    insert into test_case_import_tools (org_id, project_id, tool, tool_name, mapping, imported_by, imported_at)
    values (${tx.orgId}, ${run.projectId}, ${run.tool}, ${run.toolName}, ${JSON.stringify(mapping)}::text::jsonb, ${run.userId}::uuid, ${run.at})
    on conflict (org_id, project_id, tool) do update set tool_name = excluded.tool_name, mapping = excluded.mapping, imported_by = excluded.imported_by, imported_at = excluded.imported_at`
  // the columns of the tools used last; cases keep where they came from
  await tx.named('tests.import_tools_trim')`
    delete from test_case_import_tools where org_id = ${tx.orgId} and project_id = ${run.projectId} and tool not in (
      select tool from test_case_import_tools where org_id = ${tx.orgId} and project_id = ${run.projectId} order by imported_at desc, tool limit ${TEST_IMPORT_LIMITS.toolsPerProject})`
}

export async function toolsOf(tx: OrgTx, projectId: string): Promise<TestImportTools> {
  const rows = await tx.named('tests.import_tools')<{ tool: string; mapping: unknown; cases: number; at: Date; userId: string | null; name: string | null }>`
    select t.tool_name as tool, t.mapping, t.imported_at as at, t.imported_by as "userId", u.display_name as name,
      (select count(*)::int from test_case_origins o join test_cases c on c.org_id = o.org_id and c.id = o.case_id
        where o.org_id = t.org_id and o.project_id = t.project_id and o.tool = t.tool and c.deleted_at is null) as cases
    from test_case_import_tools t left join users u on u.id = t.imported_by
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId}
    order by t.imported_at desc, t.tool`
  return {
    items: rows.flatMap(({ tool, mapping, cases, at, userId, name }) => {
      const read = TestImportMapping.safeParse(mapping)
      return read.success ? [{ tool, mapping: read.data, cases, importedAt: new Date(at).toISOString(), importedBy: userId ? { id: userId, name: name?.slice(0, 200) ?? null } : null }] : []
    }),
  }
}

// ---- where a case came from ----

export async function originsOf(tx: OrgTx, caseIds: readonly string[]): Promise<Map<string, TestCaseOrigin>> {
  if (caseIds.length === 0) return new Map()
  const rows = await tx.named('tests.import_origins_of')<Omit<TestCaseOrigin, 'importedAt'> & { caseId: string; at: Date }>`
    select case_id as "caseId", tool_name as tool, external_key as key, folder, url, refs, imported_at as at from test_case_origins
    where org_id = ${tx.orgId} and case_id = any(${uuidArray(caseIds)}::uuid[])`
  return new Map(rows.map(({ caseId, at, ...origin }) => [caseId, { ...origin, importedAt: new Date(at).toISOString() }]))
}

/** The cases an import wrote last, by id: what search has to read again. */
export async function casesOfImport(tx: OrgTx, projectId: string, importId: string, after: string | null, limit: number): Promise<string[]> {
  const rows = await tx.named('tests.import_cases_of')<{ id: string }>`
    select case_id as id from test_case_origins
    where org_id = ${tx.orgId} and project_id = ${projectId} and import_id = ${importId} and (${after}::uuid is null or case_id > ${after}::uuid)
    order by case_id limit ${limit}`
  return rows.map((row) => row.id)
}
