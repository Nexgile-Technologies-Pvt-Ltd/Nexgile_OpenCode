/**
 * The bug tables (TST-5 step 1): bugs, the work items they are planned in and their history, read inside the caller's
 * `withOrg` transaction, and the answers built from them (`bugSummaryJson`, `bugJson`).
 * A bug names where it was found (a run, an execution, a case) when it was filed from one; those links go null only
 * when the row goes for good, and a deleted run is not named. Its evidence is the execution's files it was filed with
 * that are still there (the same files, never copies). A linked work item that was deleted is named by its number,
 * `deleted`, and no longer counts as live.
 * Lists page by offset (`o.<n>`, store.ts's cursor), newest bug first.
 */
import type { OrgTx } from '@nexgile/db'
import {
  testBugKey,
  testBugTitle,
  testCaseKey,
  TEST_BUG_LIMITS,
  type AttachmentSummary,
  type TestActorSource,
  type TestBug,
  type TestBugCase,
  type TestBugCaseOrigin,
  type TestBugLinkOrigin,
  type TestBugListQuery,
  type TestBugStatus,
  type TestBugSummary,
  type TestBugWorkItem,
  type TestCaseStatus,
  type TestEventSource,
  type TestResult,
  type WorkItemStatus,
} from '@nexgile/platform-client'
import { attachmentsOfTestExecution } from '../specs/attachments.ts'
import { byMoment, fromMoment, fromNumber, numberCursor, pageByMoment, type Placed } from './pages.ts'
import { holdsWords } from '../text-search/looked-for.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BUG_KEY = /^BUG-([1-9][0-9]{0,8})$/i
const iso = (d: Date | string): string => new Date(d).toISOString()
const isoOrNull = (d: Date | string | null): string | null => (d ? iso(d) : null)
const cutName = (name: string | null | undefined): string | null => (name ? name.slice(0, 200) : null)
const person = (id: string | null, name: string | null) => (id ? { id, name: cutName(name) } : null)

export interface BugRow {
  id: string
  projectId: string
  number: number
  title: string
  description: string
  status: TestBugStatus
  declinedReason: string
  assigneeId: string | null
  assigneeName: string | null
  reporterId: string | null
  reporterName: string | null
  runId: string | null
  runName: string | null
  executionId: string | null
  executionResult: TestResult | null
  caseId: string | null
  caseNumber: number | null
  caseTitle: string | null
  evidenceIds: string[]
  source: TestActorSource
  sourceRef: string | null
  version: number
  createdAt: Date
  updatedAt: Date
  resolvedAt: Date | null
  workItemCount: number
}

const BUG_COLUMNS = (tx: OrgTx) => tx.fragment`
  b.id, b.project_id as "projectId", b.number, b.title, b.description, b.status, b.declined_reason as "declinedReason",
  b.assignee_id as "assigneeId", a.display_name as "assigneeName", b.reporter_id as "reporterId", rp.display_name as "reporterName",
  r.id as "runId", r.name as "runName", e.id as "executionId", e.result as "executionResult",
  c.id as "caseId", c.number as "caseNumber", c.title as "caseTitle", b.evidence_ids::text[] as "evidenceIds",
  b.source, b.source_ref as "sourceRef", b.version, b.created_at as "createdAt", b.updated_at as "updatedAt", b.resolved_at as "resolvedAt",
  (select count(*)::int from test_bug_work_items l where l.org_id = b.org_id and l.bug_id = b.id) as "workItemCount"`

// a deleted run (and its executions) is not named; a deleted case still is (its number and title)
const BUG_JOINS = (tx: OrgTx) => tx.fragment`
  left join users a on a.id = b.assignee_id
  left join users rp on rp.id = b.reporter_id
  left join test_runs r on r.org_id = b.org_id and r.id = b.run_id and r.deleted_at is null
  left join test_executions e on e.org_id = b.org_id and e.id = b.execution_id and r.id is not null
  left join test_cases c on c.org_id = b.org_id and c.id = b.case_id`

/** A live bug of the organisation, locked for the transaction with `forUpdate`. */
export async function readBug(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<BugRow | null> {
  if (!UUID.test(id)) return null
  const lock = opts.forUpdate ? tx.fragment`for no key update of b` : tx.fragment``
  const rows = await tx.named('tests.bug_read')<BugRow>`
    select ${BUG_COLUMNS(tx)} from test_bugs b ${BUG_JOINS(tx)}
    where b.org_id = ${tx.orgId} and b.id = ${id} and b.deleted_at is null
    ${lock}`
  return rows[0] ?? null
}

/** Live bugs of the project (the limit of 20,000). */
export async function liveBugCount(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('tests.bug_count')<{ n: number }>`
    select count(*)::int as n from test_bugs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null`
  return row?.n ?? 0
}

export function bugSummaryJson(row: BugRow): TestBugSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    number: row.number,
    key: testBugKey(row.number),
    title: row.title,
    displayTitle: testBugTitle(row),
    status: row.status,
    assignee: person(row.assigneeId, row.assigneeName),
    reporter: person(row.reporterId, row.reporterName),
    run: row.runId ? { id: row.runId, name: row.runName ?? '' } : null,
    execution: row.executionId && row.executionResult ? { id: row.executionId, result: row.executionResult } : null,
    case: row.caseId && row.caseNumber ? { id: row.caseId, key: testCaseKey(row.caseNumber), title: row.caseTitle ?? '' } : null,
    workItemCount: row.workItemCount,
    source: row.source,
    version: row.version,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    resolvedAt: isoOrNull(row.resolvedAt),
  }
}

export interface BugLinkRow {
  workItemId: string
  workItemNumber: number
  projectKey: string
  origin: TestBugLinkOrigin
  linkedAt: Date
  title: string | null
  status: WorkItemStatus | null
}

/** The work items a bug is planned in, in the order they were linked (a deleted one with a null title and status). */
export async function bugLinks(tx: OrgTx, bugId: string): Promise<BugLinkRow[]> {
  return tx.named('tests.bug_links')<BugLinkRow>`
    select l.work_item_id as "workItemId", l.work_item_number as "workItemNumber", p.key as "projectKey", l.origin, l.linked_at as "linkedAt",
           w.title, w.status
    from test_bug_work_items l
    join spec_projects p on p.org_id = l.org_id and p.id = l.project_id
    left join work_items w on w.org_id = l.org_id and w.id = l.work_item_id
    where l.org_id = ${tx.orgId} and l.bug_id = ${bugId}
    order by l.linked_at, l.work_item_id`
}

export function bugLinkJson(l: BugLinkRow): TestBugWorkItem {
  return {
    id: l.workItemId,
    key: `${l.projectKey}-${l.workItemNumber}`,
    title: l.title,
    status: l.status,
    origin: l.origin,
    deleted: l.status === null,
    linkedAt: iso(l.linkedAt),
  }
}

/** TST-7: the test cases that guard against a bug, in the order they were linked (a deleted one marked). */
export async function bugCases(tx: OrgTx, bugId: string): Promise<TestBugCase[]> {
  const rows = await tx.named('tests.bug_cases')<{ id: string; number: number; title: string; status: TestCaseStatus; deleted: boolean; origin: TestBugCaseOrigin; linkedAt: Date }>`
    select c.id, c.number, c.title, c.status, c.deleted_at is not null as deleted, l.origin, l.linked_at as "linkedAt"
    from test_bug_cases l join test_cases c on c.org_id = l.org_id and c.id = l.case_id
    where l.org_id = ${tx.orgId} and l.bug_id = ${bugId}
    order by l.linked_at, l.case_id
    limit ${TEST_BUG_LIMITS.casesPerBug}`
  return rows.map((r) => ({ id: r.id, key: testCaseKey(r.number), title: r.title, status: r.status, origin: r.origin, deleted: r.deleted, linkedAt: iso(r.linkedAt) }))
}

/** The execution's evidence the bug was filed with, as far as it is still there. */
async function bugEvidence(tx: OrgTx, row: BugRow): Promise<AttachmentSummary[]> {
  if (!row.executionId || row.evidenceIds.length === 0) return []
  const ids = new Set(row.evidenceIds)
  return (await attachmentsOfTestExecution(tx, row.executionId)).filter((a) => ids.has(a.id))
}

export async function bugJson(tx: OrgTx, row: BugRow): Promise<TestBug> {
  return {
    ...bugSummaryJson(row),
    description: row.description,
    declinedReason: row.declinedReason,
    workItems: (await bugLinks(tx, row.id)).map(bugLinkJson),
    regressionCases: await bugCases(tx, row.id),
    evidence: await bugEvidence(tx, row),
    sourceRef: row.sourceRef ?? null,
  }
}

/**
 * The project's bugs, newest first: words of the title or description, or a key (`BUG-3`); status, assignee (`me`,
 * `none` or an id), reporter (`me` or an id), and the run, execution or case it was found in.
 */
export async function listBugs(tx: OrgTx, projectId: string, q: TestBugListQuery, viewerId: string | null): Promise<{ items: TestBugSummary[]; nextCursor: string | null; total: number }> {
  const { after, skip } = fromNumber('none', null, q.cursor)
  if ((q.assignee === 'me' || q.reporter === 'me') && !viewerId) return { items: [], nextCursor: null, total: 0 }
  const assignee = q.assignee === 'me' ? viewerId : q.assignee === 'none' ? null : (q.assignee ?? null)
  const reporter = q.reporter === 'me' ? viewerId : (q.reporter ?? null)
  const words = q.q?.trim() ?? ''
  const keyNumber = BUG_KEY.exec(words)?.[1]
  const where = tx.fragment`
    b.org_id = ${tx.orgId} and b.project_id = ${projectId} and b.deleted_at is null
      and (${q.status ?? null}::text is null or b.status = ${q.status ?? null}::text)
      and (${q.assignee !== 'none'}::boolean or b.assignee_id is null)
      and (${assignee}::uuid is null or b.assignee_id = ${assignee}::uuid)
      and (${reporter}::uuid is null or b.reporter_id = ${reporter}::uuid)
      and (${q.run ?? null}::uuid is null or b.run_id = ${q.run ?? null}::uuid)
      and (${q.execution ?? null}::uuid is null or b.execution_id = ${q.execution ?? null}::uuid)
      and (${q.case ?? null}::uuid is null or b.case_id = ${q.case ?? null}::uuid)
      and (${keyNumber ? Number(keyNumber) : null}::int is null or b.number = ${keyNumber ? Number(keyNumber) : null}::int)
      and ${holdsWords(tx, tx.fragment`concat_ws(' ', b.title, b.description)`, keyNumber ? null : words)}`
  const rows = await tx.named('tests.bug_list')<BugRow>`
    select ${BUG_COLUMNS(tx)} from test_bugs b ${BUG_JOINS(tx)}
    where ${where} ${after ? tx.fragment`and b.number < ${after.number}::int` : tx.fragment``}
    order by b.number desc
    limit ${q.limit + 1} offset ${skip}`
  const [count] = await tx.named('tests.bug_total')<{ n: number }>`select count(*)::int as n from test_bugs b where ${where}`
  const page = rows.slice(0, q.limit)
  const last = page.at(-1)
  return {
    items: page.map(bugSummaryJson),
    nextCursor: rows.length > q.limit && last ? numberCursor('none', { group: null, number: last.number }) : null,
    total: count?.n ?? 0,
  }
}

export interface BugEventRow {
  id: string
  field: string
  old: unknown
  new: unknown
  source: TestEventSource
  actorUserId: string | null
  actorName: string | null
  sourceRef: string | null
  at: Date
}

/** A bug's history, oldest first. */
export async function listBugEvents(tx: OrgTx, bugId: string, page: { limit: number; cursor?: string }): Promise<{ items: BugEventRow[]; nextCursor: string | null }> {
  const from = fromMoment(page.cursor)
  const by = byMoment(tx, tx.fragment`e.at`, tx.fragment`e.id`, from, 'oldest')
  const rows = await tx.named('tests.bug_events')<BugEventRow & Placed>`
    select ${by.moment} as moment, e.id, e.field, e.old, e.new, e.source, e.actor_user_id as "actorUserId", u.display_name as "actorName", e.source_ref as "sourceRef", e.at
    from test_bug_events e left join users u on u.id = e.actor_user_id
    where e.org_id = ${tx.orgId} and e.bug_id = ${bugId} ${by.behind}
    order by ${by.order}
    limit ${page.limit + 1} offset ${from.skip}`
  const { rows: items, nextCursor } = pageByMoment(rows, page.limit)
  return { items, nextCursor }
}
