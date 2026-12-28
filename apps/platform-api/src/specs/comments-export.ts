/**
 * A person's spec comments and suggestions in their personal export (SPC-05, OPS-07's `registerExportPart`): the part
 * `comments` writes `comments.json`, every comment the person wrote (or an agent, MCP client or API token wrote for
 * them) in each organisation they belong to, with the thread and document it is on and the thread's kind (RVW-1); `comment-reads.json`, when they
 * last opened each thread; and `suggestions.json`, every change they (or an agent for them) proposed in a document, with
 * what became of it. A deleted comment is listed with its time and no text, as it is kept.
 *
 * The bodies are written redacted, as a person typed them. The columns it carries are
 * `EXPORTED_COLUMNS.personal.spec_comments`, `.spec_comment_threads`, `.spec_comment_reads` and `.spec_suggestions`
 * (privacy/export-tables.ts), held equal to the data inventory by privacy/__tests__/export.test.ts.
 */
import { registerExportPart, type ExportPartContext } from '../privacy/index.ts'

export const COMMENTS_EXPORT_PART = 'comments'

interface CommentRow {
  id: string
  org_id: string
  thread_id: string
  project_id: string
  document_id: string
  author_user_id: string
  source: string
  source_ref: Record<string, unknown> | null
  body: string
  mentions: string[]
  kind: string | null
  edited_at: Date | null
  deleted_at: Date | null
  created_at: Date
}

interface ReadRow {
  org_id: string
  thread_id: string
  user_id: string
  last_read_at: Date
}

interface SuggestionRow {
  id: string
  org_id: string
  project_id: string
  document_id: string
  author_user_id: string
  source: string
  source_ref: Record<string, unknown> | null
  kind: string
  before_text: string
  after_text: string
  truncated: boolean
  note: string | null
  status: string
  decided_at: Date | null
  created_at: Date
}

const iso = (v: Date | null): string | null => (v ? new Date(v).toISOString() : null)

/** The part: the person's comments, read markers and suggestions, organisation by organisation, oldest first. */
export async function commentsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('specs.comments.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'specs.comments.export_orgs' },
  )
  const comments: CommentRow[] = []
  const reads: ReadRow[] = []
  const suggestions: SuggestionRow[] = []
  for (const { org_id } of orgs) {
    await ctx.db.withOrg(
      org_id,
      async (tx) => {
        comments.push(
          ...(await tx.named('specs.comments.export_mine')<CommentRow>`
            select c.id, c.org_id, c.thread_id, t.project_id, t.document_id, t.kind, c.author_user_id, c.source, c.source_ref, c.body,
              c.mentions::text[] as mentions, c.edited_at, c.deleted_at, c.created_at
            from spec_comments c join spec_comment_threads t on t.org_id = c.org_id and t.id = c.thread_id
            where c.org_id = ${tx.orgId} and c.author_user_id = ${ctx.userId}
            order by c.created_at, c.seq`),
        )
        reads.push(
          ...(await tx.named('specs.comments.export_reads')<ReadRow>`
            select org_id, thread_id, user_id, last_read_at from spec_comment_reads
            where org_id = ${tx.orgId} and user_id = ${ctx.userId}
            order by last_read_at, thread_id`),
        )
        suggestions.push(
          ...(await tx.named('specs.suggestions.export_mine')<SuggestionRow>`
            select id, org_id, project_id, document_id, author_user_id, source, source_ref, kind, before_text, after_text, truncated, note, status,
              decided_at, created_at
            from spec_suggestions
            where org_id = ${tx.orgId} and author_user_id = ${ctx.userId}
            order by created_at, id`),
        )
      },
      { name: 'specs.comments.export', userId: ctx.userId },
    )
  }
  ctx.archive.addRedactedJson(
    'comments.json',
    comments.map((c) => ({
      id: c.id,
      orgId: c.org_id,
      thread: { id: c.thread_id, projectId: c.project_id, documentId: c.document_id, kind: c.kind },
      authorUserId: c.author_user_id,
      source: c.source,
      sourceRef: c.source_ref,
      body: c.body,
      mentions: [...c.mentions],
      editedAt: iso(c.edited_at),
      deletedAt: iso(c.deleted_at),
      createdAt: iso(c.created_at),
    })),
  )
  ctx.archive.addJson(
    'comment-reads.json',
    reads.map((r) => ({ orgId: r.org_id, threadId: r.thread_id, userId: r.user_id, lastReadAt: iso(r.last_read_at) })),
  )
  ctx.archive.addRedactedJson(
    'suggestions.json',
    suggestions.map((s) => ({
      id: s.id,
      orgId: s.org_id,
      projectId: s.project_id,
      documentId: s.document_id,
      authorUserId: s.author_user_id,
      source: s.source,
      sourceRef: s.source_ref,
      kind: s.kind,
      before: s.before_text,
      after: s.after_text,
      truncated: s.truncated,
      note: s.note,
      status: s.status,
      decidedAt: iso(s.decided_at),
      createdAt: iso(s.created_at),
    })),
  )
  ctx.count('comments', comments.length)
  ctx.count('commentReads', reads.length)
  ctx.count('suggestions', suggestions.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerCommentsExportPart(): void {
  if (registered) return
  registerExportPart('personal', COMMENTS_EXPORT_PART, commentsPart)
  registered = true
}
