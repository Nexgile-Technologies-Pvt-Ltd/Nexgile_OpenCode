/**
 * The test run tables (TST-3 step 1): runs, their executions and the executions' history, read inside the caller's
 * `withOrg` transaction, and the answers built from them (`runJson`, `executionSummaryJson`, `executionJson`).
 *
 * An execution keeps a copy of its case (number, title, preconditions, steps) from when it was made. `caseChanged` says
 * whether the case's title, preconditions or steps differ from that copy now (a label or status change does not
 * count), `caseDeleted` whether the case was deleted since; neither changes what the run checked.
 *
 * Lists page by offset (`o.<n>`, store.ts's cursor): a run holds at most 500 executions, and the run list orders by
 * the creation time a keyset cursor would have to carry with the id.
 */
import type { OrgTx } from '@nexgile/db'
import {
  TEST_RESULTS,
  testCaseKey,
  type TestCaseExecution,
  type TestExecution,
  type TestExecutionGroup,
  type TestExecutionGroupCount,
  type TestExecutionListQuery,
  type TestExecutionSummary,
  type TestResult,
  type TestResultCounts,
  type TestResultSource,
  type TestRun,
  type TestRunListQuery,
  type TestRunStatus,
  type TestStepView,
  type TestSystem,
} from '@nexgile/platform-client'
import { byMoment, byPerson, fromMoment, fromNumber, type NumberPlace, numberCursor, pageByMoment, type Placed, placeOfPerson } from './pages.ts'
import { uuidArray } from './store.ts'
import { holdsWords } from '../text-search/looked-for.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const iso = (d: Date | string): string => new Date(d).toISOString()
const isoOrNull = (d: Date | string | null): string | null => (d ? iso(d) : null)
const cutName = (name: string | null | undefined): string | null => (name ? name.slice(0, 200) : null)
const person = (id: string | null, name: string | null) => (id ? { id, name: cutName(name) } : null)

// ---- runs ----

export interface RunRow {
  id: string
  projectId: string
  name: string
  environment: string
  /** RUL-8: null where nobody said which system the run tests. */
  system: TestSystem | null
  systemName: string | null
  /** SCP-10: null for a run that is for no variant. */
  variant: string[] | null
  status: TestRunStatus
  ownerId: string | null
  ownerName: string | null
  version: number
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedAt: Date
  startedAt: Date | null
  completedAt: Date | null
  completedBy: string | null
  completedByName: string | null
}

const RUN_COLUMNS = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.name, r.environment, r.system, r.system_name as "systemName", r.variant, r.status, r.owner_id as "ownerId", o.display_name as "ownerName",
  r.version, r.created_by as "createdBy", cb.display_name as "createdByName", r.created_at as "createdAt", r.updated_at as "updatedAt",
  r.started_at as "startedAt", r.completed_at as "completedAt", r.completed_by as "completedBy", co.display_name as "completedByName"`

const RUN_JOINS = (tx: OrgTx) => tx.fragment`
  left join users o on o.id = r.owner_id
  left join users cb on cb.id = r.created_by
  left join users co on co.id = r.completed_by`

/** A live run of the organisation, locked for the transaction with `forUpdate`. */
export async function readRun(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<RunRow | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update of r` : tx.fragment``
  const rows = await tx.named('tests.run_read')<RunRow>`
    select ${RUN_COLUMNS(tx)} from test_runs r ${RUN_JOINS(tx)}
    where r.org_id = ${tx.orgId} and r.id = ${id} and r.deleted_at is null
    ${lock}`
  return rows[0] ?? null
}

export const emptyCounts = (): TestResultCounts => ({ untested: 0, pass: 0, fail: 0, blocked: 0, skipped: 0, invalid: 0, total: 0 })

/** How many executions of each run have each result. */
export async function countsOf(tx: OrgTx, runIds: readonly string[]): Promise<Map<string, TestResultCounts>> {
  const out = new Map<string, TestResultCounts>()
  if (runIds.length === 0) return out
  const rows = await tx.named('tests.run_counts')<{ runId: string; result: TestResult; n: number }>`
    select run_id as "runId", result, count(*)::int as n from test_executions
    where org_id = ${tx.orgId} and run_id = any(${uuidArray(runIds)}::uuid[])
    group by run_id, result`
  for (const r of rows) {
    const c = out.get(r.runId) ?? emptyCounts()
    c[r.result] = r.n
    c.total += r.n
    out.set(r.runId, c)
  }
  return out
}

export function runJson(row: RunRow, counts: TestResultCounts): TestRun {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    environment: row.environment,
    system: row.system,
    systemName: row.systemName,
    variant: row.variant ?? [],
    status: row.status,
    owner: person(row.ownerId, row.ownerName),
    counts,
    version: row.version,
    createdBy: person(row.createdBy, row.createdByName),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    startedAt: isoOrNull(row.startedAt),
    completedAt: isoOrNull(row.completedAt),
    completedBy: person(row.completedBy, row.completedByName),
  }
}

/** A run with its counts now. */
export async function runAnswerJson(tx: OrgTx, row: RunRow): Promise<TestRun> {
  return runJson(row, (await countsOf(tx, [row.id])).get(row.id) ?? emptyCounts())
}

/** Executions of the run (the 500 limit). */
export async function executionCount(tx: OrgTx, runId: string): Promise<number> {
  const [row] = await tx.named('tests.run_execution_count')<{ n: number }>`select count(*)::int as n from test_executions where org_id = ${tx.orgId} and run_id = ${runId}`
  return row?.n ?? 0
}

/** A page of the project's live runs for the list's filters, newest first, with the total. */
export async function listRuns(tx: OrgTx, projectId: string, q: TestRunListQuery, viewerId: string | null): Promise<{ items: TestRun[]; nextCursor: string | null; total: number }> {
  const from = fromMoment(q.cursor)
  const by = byMoment(tx, tx.fragment`r.created_at`, tx.fragment`r.id`, from, 'newest')
  if (q.owner === 'me' && !viewerId) return { items: [], nextCursor: null, total: 0 }
  const owner = q.owner === 'me' ? viewerId : (q.owner ?? null)
  const where = tx.fragment`
    r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.deleted_at is null
      and (${q.status ?? null}::text is null or r.status = ${q.status ?? null}::text)
      and (${q.system ?? null}::text is null or coalesce(r.system, 'new') = ${q.system ?? null}::text)
      and (${owner}::uuid is null or r.owner_id = ${owner}::uuid)
      and ${holdsWords(tx, tx.fragment`r.name`, q.q)}
      and (${q.createdAfter ?? null}::timestamptz is null or r.created_at >= ${q.createdAfter ?? null}::timestamptz)
      and (${q.createdBefore ?? null}::timestamptz is null or r.created_at < ${q.createdBefore ?? null}::timestamptz)`
  const rows = await tx.named('tests.run_list')<RunRow & Placed>`
    select ${RUN_COLUMNS(tx)}, ${by.moment} as moment from test_runs r ${RUN_JOINS(tx)}
    where ${where} ${by.behind}
    order by ${by.order}
    limit ${q.limit + 1} offset ${from.skip}`
  const [count] = await tx.named('tests.run_total')<{ n: number }>`select count(*)::int as n from test_runs r where ${where}`
  const { rows: page, nextCursor } = pageByMoment(rows, q.limit)
  const counts = await countsOf(
    tx,
    page.map((r) => r.id),
  )
  return {
    items: page.map((r) => runJson(r, counts.get(r.id) ?? emptyCounts())),
    nextCursor,
    total: count?.n ?? 0,
  }
}

// ---- executions ----

export interface ExecutionRow {
  id: string
  projectId: string
  runId: string
  runName: string
  runStatus: TestRunStatus
  runOwnerId: string | null
  runSystem: TestSystem | null
  runSystemName: string | null
  caseId: string
  caseNumber: number
  caseTitle: string
  casePreconditions: string
  caseSteps: TestStepView[]
  caseChanged: boolean
  caseDeleted: boolean
  testerId: string | null
  testerName: string | null
  result: TestResult
  comment: string
  startedAt: Date | null
  finishedAt: Date | null
  recordedBy: string | null
  recordedByName: string | null
  recordedSource: TestResultSource | null
  version: number
  createdAt: Date
}

const EXECUTION_COLUMNS = (tx: OrgTx) => tx.fragment`
  e.id, e.project_id as "projectId", e.run_id as "runId", r.name as "runName", r.status as "runStatus", r.owner_id as "runOwnerId",
  r.system as "runSystem", r.system_name as "runSystemName",
  e.case_id as "caseId", e.case_number as "caseNumber", e.case_title as "caseTitle", e.case_preconditions as "casePreconditions",
  e.case_steps as "caseSteps",
  (c.deleted_at is null and (c.title <> e.case_title or c.preconditions <> e.case_preconditions or c.steps <> e.case_steps)) as "caseChanged",
  (c.deleted_at is not null) as "caseDeleted",
  e.tester_id as "testerId", t.display_name as "testerName", e.result, e.comment, e.started_at as "startedAt", e.finished_at as "finishedAt",
  e.recorded_by as "recordedBy", rb.display_name as "recordedByName", e.recorded_source as "recordedSource", e.version, e.created_at as "createdAt"`

const EXECUTION_JOINS = (tx: OrgTx) => tx.fragment`
  join test_runs r on r.org_id = e.org_id and r.id = e.run_id
  join test_cases c on c.org_id = e.org_id and c.id = e.case_id
  left join users t on t.id = e.tester_id
  left join users rb on rb.id = e.recorded_by`

/**
 * An execution of a live run of the organisation, locked (with its run) for the transaction with `forUpdate`. The run first, as
 * whoever gives executions to testers or ends the run does: the other way round, two such changes at once end as a deadlock.
 */
export async function readExecution(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<ExecutionRow | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update of r, e` : tx.fragment``
  const rows = await tx.named('tests.execution_read')<ExecutionRow>`
    select ${EXECUTION_COLUMNS(tx)} from test_executions e ${EXECUTION_JOINS(tx)}
    where e.org_id = ${tx.orgId} and e.id = ${id} and r.deleted_at is null
    ${lock}`
  return rows[0] ?? null
}

export function executionSummaryJson(row: Omit<ExecutionRow, 'casePreconditions' | 'caseSteps' | 'runName' | 'runStatus' | 'runOwnerId' | 'runSystem' | 'runSystemName' | 'recordedBy' | 'recordedByName' | 'createdAt'>): TestExecutionSummary {
  return {
    id: row.id,
    runId: row.runId,
    caseId: row.caseId,
    caseKey: testCaseKey(row.caseNumber),
    caseTitle: row.caseTitle,
    caseChanged: row.caseChanged,
    caseDeleted: row.caseDeleted,
    tester: person(row.testerId, row.testerName),
    result: row.result,
    hasComment: row.comment.length > 0,
    recordedSource: row.recordedSource,
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
    version: row.version,
  }
}

export function executionJson(row: ExecutionRow): TestExecution {
  return {
    ...executionSummaryJson(row),
    runName: row.runName,
    runStatus: row.runStatus,
    runSystem: row.runSystem,
    runSystemName: row.runSystemName,
    casePreconditions: row.casePreconditions,
    caseSteps: row.caseSteps.map((s) => ({ action: s.action, expected: s.expected })),
    comment: row.comment,
    recordedBy: person(row.recordedBy, row.recordedByName),
  }
}

/**
 * The next Untested execution of the same tester (nobody's after nobody's) in the run, by case number: after this one,
 * then from the start. Null when there is none but this one.
 */
export async function nextUntestedId(tx: OrgTx, row: Pick<ExecutionRow, 'id' | 'runId' | 'caseNumber' | 'testerId'>): Promise<string | null> {
  const rows = await tx.named('tests.execution_next')<{ id: string }>`
    select id from test_executions
    where org_id = ${tx.orgId} and run_id = ${row.runId} and result = 'untested' and id <> ${row.id}
      and tester_id is not distinct from ${row.testerId}::uuid
    order by case_number <= ${row.caseNumber}, case_number
    limit 1`
  return rows[0]?.id ?? null
}

interface ExecutionFilters {
  result: TestResult | null
  tester: string | null
  noTester: boolean
  words: string | null
  keyNumber: number | null
}

function executionWhere(tx: OrgTx, runId: string, f: ExecutionFilters) {
  return tx.fragment`
    e.org_id = ${tx.orgId} and e.run_id = ${runId}
      and (${f.result}::text is null or e.result = ${f.result}::text)
      and (${f.tester}::uuid is null or e.tester_id = ${f.tester}::uuid)
      and (not ${f.noTester}::boolean or e.tester_id is null)
      and ${holdsWords(tx, tx.fragment`e.case_title`, f.words)}
      and (${f.keyNumber}::int is null or e.case_number = ${f.keyNumber}::int)`
}

const RESULT_ORDER = `{${TEST_RESULTS.join(',')}}`

function executionOrder(tx: OrgTx, groupBy: TestExecutionGroup) {
  switch (groupBy) {
    case 'result':
      return tx.fragment`array_position(${RESULT_ORDER}::text[], e.result), e.case_number`
    case 'tester':
      return tx.fragment`${byPerson(tx, tx.fragment`t.display_name`, tx.fragment`e.tester_id`)}, e.case_number`
    default:
      return tx.fragment`e.case_number`
  }
}

/** SQL: what comes after this place in the same order. */
function behind(tx: OrgTx, groupBy: TestExecutionGroup, place: NumberPlace | null) {
  if (!place) return tx.fragment``
  if (groupBy === 'none') return tx.fragment`and e.case_number > ${place.number}::int`
  const there = groupBy === 'result' ? tx.fragment`array_position(${RESULT_ORDER}::text[], ${place.group}::text)` : placeOfPerson(tx, place.group)
  return tx.fragment`and (${executionOrder(tx, groupBy)}) > (${there}, ${place.number}::int)`
}

async function executionGroups(tx: OrgTx, runId: string, f: ExecutionFilters, groupBy: TestExecutionGroup): Promise<TestExecutionGroupCount[]> {
  if (groupBy === 'none') return []
  const where = executionWhere(tx, runId, f)
  if (groupBy === 'result') {
    return tx.named('tests.execution_groups_result')<TestExecutionGroupCount>`
      select e.result as value, count(*)::int as count from test_executions e where ${where}
      group by e.result order by array_position(${RESULT_ORDER}::text[], e.result)`
  }
  return tx.named('tests.execution_groups_tester')<TestExecutionGroupCount>`
    select e.tester_id::text as value, count(*)::int as count from test_executions e left join users t on t.id = e.tester_id
    where ${where} group by e.tester_id, t.display_name order by t.display_name is null, lower(t.display_name), e.tester_id`
}

/** A page of the run's executions for the filters, with the total and the group sizes. */
export async function listExecutions(
  tx: OrgTx,
  runId: string,
  q: TestExecutionListQuery,
  viewerId: string | null,
): Promise<{ items: TestExecutionSummary[]; nextCursor: string | null; total: number; groups: TestExecutionGroupCount[] }> {
  const from = fromNumber(q.groupBy, q.groupBy === 'result' ? TEST_RESULTS : q.groupBy === 'tester' ? 'people' : null, q.cursor)
  if (q.tester === 'me' && !viewerId) return { items: [], nextCursor: null, total: 0, groups: [] }
  const keyed = q.q ? /^tc-([1-9][0-9]{0,8})$/i.exec(q.q.trim()) : null
  const f: ExecutionFilters = {
    result: q.result ?? null,
    tester: q.tester === 'me' ? viewerId : q.tester && q.tester !== 'none' ? q.tester : null,
    noTester: q.tester === 'none',
    words: keyed ? null : (q.q ?? null),
    keyNumber: keyed ? Number(keyed[1]) : null,
  }
  const where = executionWhere(tx, runId, f)
  const rows = await tx.named('tests.execution_list')<ExecutionRow>`
    select ${EXECUTION_COLUMNS(tx)} from test_executions e ${EXECUTION_JOINS(tx)}
    where ${where} ${behind(tx, q.groupBy, from.after)}
    order by ${executionOrder(tx, q.groupBy)}
    limit ${q.limit + 1} offset ${from.skip}`
  const [count] = await tx.named('tests.execution_total')<{ n: number }>`select count(*)::int as n from test_executions e where ${where}`
  const page = rows.slice(0, q.limit)
  const last = page.at(-1)
  return {
    items: page.map(executionSummaryJson),
    nextCursor: rows.length > q.limit && last ? numberCursor(q.groupBy, { group: q.groupBy === 'result' ? last.result : q.groupBy === 'tester' ? last.testerId : null, number: last.caseNumber }) : null,
    total: count?.n ?? 0,
    groups: await executionGroups(tx, runId, f, q.groupBy),
  }
}

/** Every execution of the run by case number (the CSV export: no filter). */
export async function allExecutions(tx: OrgTx, runId: string): Promise<ExecutionRow[]> {
  return tx.named('tests.execution_all')<ExecutionRow>`
    select ${EXECUTION_COLUMNS(tx)} from test_executions e ${EXECUTION_JOINS(tx)}
    where e.org_id = ${tx.orgId} and e.run_id = ${runId}
    order by e.case_number`
}

/** A case in every live run (the case page's execution history), newest run first. */
export async function caseExecutions(tx: OrgTx, caseId: string, page: { limit: number; cursor?: string }): Promise<{ items: TestCaseExecution[]; nextCursor: string | null }> {
  const from = fromMoment(page.cursor)
  const by = byMoment(tx, tx.fragment`r.created_at`, tx.fragment`r.id`, from, 'newest')
  const rows = await tx.named('tests.case_executions')<{
    id: string
    moment: string
    runId: string
    runName: string
    runStatus: TestRunStatus
    runSystem: TestSystem | null
    runSystemName: string | null
    variant: string[] | null
    result: TestResult
    testerId: string | null
    testerName: string | null
    finishedAt: Date | null
    createdAt: Date
  }>`
    select e.id, ${by.moment} as moment, e.run_id as "runId", r.name as "runName", r.status as "runStatus", r.system as "runSystem", r.system_name as "runSystemName", r.variant, e.result, e.tester_id as "testerId", t.display_name as "testerName",
      e.finished_at as "finishedAt", r.created_at as "createdAt"
    from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id left join users t on t.id = e.tester_id
    where e.org_id = ${tx.orgId} and e.case_id = ${caseId} and r.deleted_at is null ${by.behind}
    order by ${by.order}
    limit ${page.limit + 1} offset ${from.skip}`
  // the place is that of the run
  const { nextCursor } = pageByMoment(rows.map(({ runId, moment }) => ({ id: runId, moment })), page.limit)
  return {
    items: rows.slice(0, page.limit).map((r) => ({
      id: r.id,
      runId: r.runId,
      runName: r.runName,
      runStatus: r.runStatus,
      runSystem: r.runSystem,
      runSystemName: r.runSystemName,
      variant: r.variant ?? [],
      result: r.result,
      tester: person(r.testerId, r.testerName),
      finishedAt: isoOrNull(r.finishedAt),
      createdAt: iso(r.createdAt),
    })),
    nextCursor,
  }
}
