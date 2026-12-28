-- migrate: no-transaction
-- RVW-1 (#1899): the open findings of a project by document and kind, counted from the index alone (specs.comments.counts, the
-- tree of documents and the home of a project). Built concurrently so that writes go on during the build, and dropped
-- concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists spec_comment_threads_findings_idx;
create index concurrently spec_comment_threads_findings_idx on spec_comment_threads (org_id, project_id, document_id, kind) where status = 'open' and kind is not null;
