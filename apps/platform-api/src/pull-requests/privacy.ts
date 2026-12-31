/**
 * In the export of a person's data (PRQ-4, PRQ-5): `pull-request-files-read.json`, the files of pull requests that they marked as read;
 * `pull-request-explanations.json`, the pull requests that they had a model explain; and what they wrote about pull requests here:
 * `pull-request-reviews.json`, the text and the comments that are not sent yet, with how the last sending ended; `pull-request-questions.json`, their questions with
 * the answers; `pull-request-repairs.json`, what they had an agent repair. What stands at the Git host is there, under their own account, and what we keep of the
 * pull requests themselves is a copy of what the Git host has: neither is part of an export.
 */
import type { OrgTx } from '@nexgile/db'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'

export const PULL_REQUESTS_EXPORT_PART = 'pull_requests'
const PAGE = 1_000

/** `cursor` orders the rows of one table, and is not written. */
type Row = Record<string, unknown> & { cursor: string }
interface Part {
  file: string
  count: string
  page: (tx: OrgTx, userId: string, after: string | null) => Promise<Row[]>
}

const PARTS: readonly Part[] = [
  {
    file: 'pull-request-files-read.json', count: 'pullRequestFilesRead',
    page: (tx, userId, after) => tx.named('pull_requests.export_read')<Row>`
      select f.pull_request_id || ' ' || f.path as cursor, p.repository_id as "repositoryId", p.number, p.url, f.path, f.read_at as "readAt"
      from pull_request_read_files f join pull_requests p on p.org_id = f.org_id and p.id = f.pull_request_id
      where f.org_id = ${tx.orgId} and f.user_id = ${userId}
        and (${after}::text is null or (f.pull_request_id, f.path) > (split_part(${after}::text, ' ', 1)::uuid, substr(${after}::text, 38)))
      order by f.pull_request_id, f.path limit ${PAGE}`,
  },
  {
    file: 'pull-request-explanations.json', count: 'pullRequestExplanationsAsked',
    page: (tx, userId, after) => tx.named('pull_requests.export_explained')<Row>`
      select e.id as cursor, p.repository_id as "repositoryId", p.number, p.url, e.asked_at as "askedAt" from pull_request_explanations e join pull_requests p on p.org_id = e.org_id and p.id = e.pull_request_id
      where e.org_id = ${tx.orgId} and e.asked_by = ${userId} and (${after}::uuid is null or e.id > ${after}::uuid) order by e.id limit ${PAGE}`,
  },
  {
    // the comments of one review are at most `PULL_REQUEST_REVIEW_LIMITS.drafts`
    file: 'pull-request-reviews.json', count: 'pullRequestReviews',
    page: (tx, userId, after) => tx.named('pull_requests.export_reviews')<Row>`
      select r.id as cursor, p.repository_id as "repositoryId", p.number, p.url, r.body as text, r.updated_at as "changedAt",
        r.state, r.decision, r.as_person as "asPerson", r.head_sha as commit, r.problem, r.part, r.words as "wordsOfHost", r.total as "comments", r.there as "commentsThere", r.asked_at as "sentAt", r.done_at as "doneAt",
        (select coalesce(jsonb_agg(jsonb_build_object('text', d.body, 'path', d.path, 'side', d.side, 'fromLine', d.line_from, 'toLine', d.line_to, 'answerTo', d.reply_to, 'commit', d.head_sha,
          'wordsOfHost', d.words, 'writtenAt', d.created_at, 'changedAt', d.updated_at) order by d.created_at, d.id), '[]'::jsonb)
          from pull_request_drafts d where d.org_id = r.org_id and d.pull_request_id = r.pull_request_id and d.user_id = r.user_id) as "notSent"
      from pull_request_own_reviews r join pull_requests p on p.org_id = r.org_id and p.id = r.pull_request_id
      where r.org_id = ${tx.orgId} and r.user_id = ${userId} and (${after}::uuid is null or r.id > ${after}::uuid) order by r.id limit ${PAGE}`,
  },
  {
    file: 'pull-request-questions.json', count: 'pullRequestQuestions',
    page: (tx, userId, after) => tx.named('pull_requests.export_questions')<Row>`
      select q.id as cursor, p.repository_id as "repositoryId", p.number, p.url, q.head_sha as commit, q.question, q.place, q.answer, q.model, q.asked_at as "askedAt", q.answered_at as "answeredAt"
      from pull_request_questions q join pull_requests p on p.org_id = q.org_id and p.id = q.pull_request_id
      where q.org_id = ${tx.orgId} and q.user_id = ${userId} and (${after}::uuid is null or q.id > ${after}::uuid) order by q.id limit ${PAGE}`,
  },
  {
    file: 'pull-request-repairs.json', count: 'pullRequestRepairsAsked',
    page: (tx, userId, after) => tx.named('pull_requests.export_repairs')<Row>`
      select f.thread_id as cursor, p.repository_id as "repositoryId", p.number, p.url, split_part(f.about, ':', 1) as about, f.thread_id as "threadId", f.asked_at as "askedAt"
      from pull_request_repairs f join pull_requests p on p.org_id = f.org_id and p.id = f.pull_request_id
      where f.org_id = ${tx.orgId} and f.asked_by = ${userId} and (${after}::uuid is null or f.thread_id > ${after}::uuid) order by f.thread_id limit ${PAGE}`,
  },
]

export async function personalPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('pull_requests.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'pull_requests.export_orgs' },
  )
  for (const { file, count, page } of PARTS) {
    const mine: object[] = []
    for (const { id: orgId } of orgs) {
      for (let after: string | null = null; ; ) {
        const rows: Row[] = await ctx.db.withOrg(orgId, (tx) => page(tx, ctx.userId, after), { name: 'pull_requests.export' })
        mine.push(...rows.map(({ cursor: _, ...row }) => ({ orgId, ...row })))
        if (rows.length < PAGE) break
        after = rows.at(-1)!.cursor
      }
    }
    ctx.archive.addRedactedJson(file, mine)
    ctx.count(count, mine.length)
  }
}

let isRegistered = false

/** Once in a process (main.ts, at the start of the worker). */
export function registerPullRequestExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', PULL_REQUESTS_EXPORT_PART, personalPart)
  isRegistered = true
}
