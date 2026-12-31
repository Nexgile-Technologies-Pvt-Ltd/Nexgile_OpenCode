-- PRQ-1 (#2315): an agent repairs a finding of the automatic review (apps/platform-api/src/review/fix.ts).
--
-- fix_thread_id: the newest thread (cowork_threads) that somebody asked to repair it; null when there was none, or when that thread was deleted.
-- fix_asked_in, fix_reply_id: the comment on the host that asked for it, and our answer there, which says how the thread stands; null when it was asked
-- for in Nexgile.
-- The index on fix_thread_id is built in 0629_review_fixes_index.sql. Expand only.
alter table pull_request_review_findings
  add column fix_thread_id uuid,
  add column fix_asked_in bigint check (fix_asked_in >= 1),
  add column fix_reply_id bigint check (fix_reply_id >= 1);
alter table pull_request_review_findings add constraint pull_request_review_findings_fix_thread_fkey
  foreign key (org_id, fix_thread_id) references cowork_threads (org_id, id) on delete set null (fix_thread_id) not valid;
alter table pull_request_review_findings validate constraint pull_request_review_findings_fix_thread_fkey;
