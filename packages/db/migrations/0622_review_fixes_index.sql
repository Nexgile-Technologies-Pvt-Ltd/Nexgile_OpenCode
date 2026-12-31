-- migrate: no-transaction
-- PRQ-1 (#2315): the findings that a thread repairs, and the foreign key from them to it (0621_review_fixes.sql). Built concurrently so that writes
-- go on, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists pull_request_review_findings_fix_idx;
create index concurrently pull_request_review_findings_fix_idx on pull_request_review_findings (org_id, fix_thread_id) where fix_thread_id is not null;
