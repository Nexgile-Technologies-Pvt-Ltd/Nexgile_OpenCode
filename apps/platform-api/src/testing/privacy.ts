/**
 * QAL-4 (#2107): what a person wrote while they tested and worked, in their personal export. The part `tests` writes
 *   test-comments.json   their comments on test cases and bugs
 *   test-results.json    the results they recorded, each with its comment and the title the case had then
 *   test-bugs.json       the bugs they filed, as these stand now
 *   work-reasons.json    their other words of one or two sentences: notes for the test agent, fixes that went live before their document,
 *                        exceptions from a standard, folders they left out, fixes that the default branch does not need, why real test
 *                        data is needed; and the lines of work items that they ticked
 * organisation by organisation, oldest first, with whatever looks like a credential masked. The test cases, runs and work items themselves are the project's, and in the organisation's
 * export (privacy/export-test-tables.ts).
 *
 * The columns it carries are in `EXPORTED_COLUMNS.personal` (privacy/export-tables.ts), held equal to the data inventory by
 * privacy/__tests__/export.test.ts. When an account is deleted, the rows stay without the person.
 */
import { registerExportPart, type ExportPartContext } from '../privacy/index.ts'

export const TESTS_EXPORT_PART = 'tests'

/** Results a page reads: somebody can have recorded many thousands. */
const PAGE = 1000

interface CommentRow {
  id: string
  org_id: string
  project_id: string
  target_type: string
  target_id: string
  source: string
  body: string
  mentions: string[]
  created_at: Date
}

interface ResultRow {
  id: string
  org_id: string
  project_id: string
  run_id: string
  case_id: string
  case_number: number
  case_title: string
  result: string
  comment: string
  recorded_source: string | null
  finished_at: Date | null
}

interface BugRow {
  id: string
  org_id: string
  project_id: string
  number: number
  title: string
  description: string
  status: string
  created_at: Date
}

interface ReasonRow {
  org_id: string
  project_id: string
  what: string
  id: string
  at: Date | null
  words: string | null
}

const iso = (v: Date | null): string | null => (v ? new Date(v).toISOString() : null)

export async function testsPersonalPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('testing.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'testing.export_orgs' },
  )
  const comments: CommentRow[] = []
  const results: ResultRow[] = []
  const bugs: BugRow[] = []
  const reasons: ReasonRow[] = []
  for (const { org_id } of orgs) {
    await ctx.db.withOrg(
      org_id,
      async (tx) => {
        comments.push(
          ...(await tx.named('testing.export_my_comments')<CommentRow>`
            select id, org_id, project_id, target_type, target_id, source, body, mentions::text[] as mentions, created_at from test_comments
            where org_id = ${tx.orgId} and author_user_id = ${ctx.userId} order by created_at, id`),
        )
        bugs.push(
          ...(await tx.named('testing.export_my_bugs')<BugRow>`
            select id, org_id, project_id, number, title, description, status, created_at from test_bugs
            where org_id = ${tx.orgId} and reporter_id = ${ctx.userId} order by created_at, id`),
        )
        reasons.push(
          ...(await tx.named('testing.export_my_reasons')<ReasonRow>`
            select ${tx.orgId}::uuid as org_id, r.project_id, r.what, r.id, r.at, r.words from (
              select project_id, 'test_agent_notes' as what, id::text as id, created_at as at, notes as words from test_agent_runs
                where org_id = ${tx.orgId} and started_by = ${ctx.userId} and notes <> ''
              union all select project_id, 'urgent_fix', id::text, recorded_at, body from urgent_fixes where org_id = ${tx.orgId} and recorded_by = ${ctx.userId}
              union all select f.project_id, 'urgent_fix_closed', f.id::text, f.closed_at, x.words from urgent_fixes f
                cross join lateral (values (f.close_note), (f.no_test_reason)) as x (words)
                where f.org_id = ${tx.orgId} and f.closed_by = ${ctx.userId} and x.words is not null
              union all select project_id, 'standard_exception', id::text, requested_at, reason from design_standard_exceptions where org_id = ${tx.orgId} and requested_by = ${ctx.userId}
              union all select project_id, 'standard_exception_decided', id::text, decided_at, note from design_standard_exceptions
                where org_id = ${tx.orgId} and decided_by = ${ctx.userId}
              union all select project_id, 'code_left_out', id::text, left_out_at, left_out_reason from uncovered_code where org_id = ${tx.orgId} and left_out_by = ${ctx.userId}
              union all select project_id, 'release_fix_not_needed', id::text, closed_at, close_reason from release_fixes where org_id = ${tx.orgId} and closed_by = ${ctx.userId}
              union all select project_id, 'real_test_data', id::text, created_at, reason from test_data_sets
                where org_id = ${tx.orgId} and created_by = ${ctx.userId} and reason is not null
              union all select w.project_id, 'work_item_line_ticked', k.work_item_id::text, k.ticked_at, nullif(k.criterion, '') from work_item_ticks k
                join work_items w on w.org_id = k.org_id and w.id = k.work_item_id where k.org_id = ${tx.orgId} and k.ticked_by = ${ctx.userId}
            ) r order by r.at, r.what, r.id`),
        )
      },
      { name: 'testing.export', userId: ctx.userId },
    )
    for (let after: string | null = null; ; ) {
      if (ctx.signal.aborted) throw new Error('the job was taken over')
      const page: ResultRow[] = await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('testing.export_my_results')<ResultRow>`
          select id, org_id, project_id, run_id, case_id, case_number, case_title, result, comment, recorded_source, finished_at from test_executions
          where org_id = ${tx.orgId} and recorded_by = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid)
          order by id limit ${PAGE}`,
        { name: 'testing.export_results', userId: ctx.userId },
      )
      results.push(...page)
      if (page.length < PAGE) break
      after = page.at(-1)!.id
    }
  }
  ctx.archive.addJson(
    'test-comments.json',
    comments.map((c) => ({
      id: c.id,
      orgId: c.org_id,
      projectId: c.project_id,
      on: { type: c.target_type, id: c.target_id },
      source: c.source,
      body: c.body,
      mentions: [...c.mentions],
      createdAt: iso(c.created_at),
    })),
  )
  ctx.archive.addJson(
    'test-results.json',
    results.map((r) => ({
      id: r.id,
      orgId: r.org_id,
      projectId: r.project_id,
      runId: r.run_id,
      case: { id: r.case_id, number: r.case_number, title: r.case_title },
      result: r.result,
      comment: r.comment,
      source: r.recorded_source,
      recordedAt: iso(r.finished_at),
    })),
  )
  ctx.archive.addJson(
    'test-bugs.json',
    bugs.map((b) => ({ id: b.id, orgId: b.org_id, projectId: b.project_id, number: b.number, title: b.title, description: b.description, status: b.status, createdAt: iso(b.created_at) })),
  )
  ctx.archive.addJson(
    'work-reasons.json',
    reasons.map((r) => ({ orgId: r.org_id, projectId: r.project_id, what: r.what, id: r.id, at: iso(r.at), words: r.words })),
  )
  ctx.count('test_comments', comments.length)
  ctx.count('test_results', results.length)
  ctx.count('test_bugs', bugs.length)
  ctx.count('work_reasons', reasons.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerTestsExportPart(): void {
  if (registered) return
  registerExportPart('personal', TESTS_EXPORT_PART, testsPersonalPart)
  registered = true
}
