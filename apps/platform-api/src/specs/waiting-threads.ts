import type { OrgTx, SqlFragment } from '@nexgile/db'

/**
 * The open comment threads of a project that wait for the person: they started one, wrote in it or were mentioned in it, and someone
 * else wrote since they last opened it or last wrote in it. Rows of `thread_id`, `document_id`, `first` and `latest` (the oldest and the newest such comment); the
 * document may be deleted, or its spec. The project's home lists them, and the side menu counts them (SHL-1).
 */
export const waitingThreads = (tx: OrgTx, projectId: string, userId: string): SqlFragment => tx.fragment`
  select t.id as thread_id, t.document_id, min(c.created_at) as first, max(c.created_at) as latest
  from spec_comment_threads t
  join spec_comments c on c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null and c.author_user_id is distinct from ${userId}::uuid
  left join spec_comment_reads r on r.org_id = t.org_id and r.thread_id = t.id and r.user_id = ${userId}::uuid
  left join lateral (
    select max(m.created_at) as at from spec_comments m
    where m.org_id = t.org_id and m.thread_id = t.id and m.author_user_id = ${userId}::uuid
  ) wrote on true
  where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'open'
    and c.created_at > greatest(r.last_read_at, wrote.at, '-infinity'::timestamptz)
    and (t.created_by = ${userId}::uuid or exists (
      select 1 from spec_comments mine
      where mine.org_id = t.org_id and mine.thread_id = t.id and (mine.author_user_id = ${userId}::uuid or ${userId}::uuid = any(mine.mentions))))
  group by t.id, t.document_id`
