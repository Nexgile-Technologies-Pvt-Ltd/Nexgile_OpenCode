import type { OrgTx, SqlFragment } from '@nexgile/db'
import { ownerOf } from './source-changes/rows.ts'

/**
 * The open comment threads of a project that wait for the person: they started one, wrote in it or were mentioned in it, and someone
 * else wrote since they last opened it or last wrote in it. A question that names nobody waits for who looks after the page, until
 * somebody of the team answers it (an agent's comment is neither a question to them nor an answer).
 *
 * Rows of `thread_id`, `document_id`, `first` and `latest` (the oldest and the newest such comment); the document may be deleted, or its
 * spec. The project's home lists them, and the side menu counts them (SHL-1).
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
      where mine.org_id = t.org_id and mine.thread_id = t.id and (mine.author_user_id = ${userId}::uuid or ${userId}::uuid = any(mine.mentions)))
      or (c.source = 'person' and not exists (
        select 1 from spec_comments other
        where other.org_id = t.org_id and other.thread_id = t.id and other.deleted_at is null and other.source = 'person' and (other.author_user_id is distinct from t.created_by or cardinality(other.mentions) > 0))
      and ${userId}::uuid = (select ${ownerOf(tx)} from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id where d.org_id = t.org_id and d.id = t.document_id)))
  group by t.id, t.document_id`
