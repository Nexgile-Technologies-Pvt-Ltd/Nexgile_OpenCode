-- migrate: no-transaction
-- SAG-05 M2: the indexes of feedback_attachments' state (0068), built concurrently on 0067's existing table and
-- dropped first, because a failed build leaves an invalid index and the file runs again from the top.
-- - from an object to its attachment (the class's read rule, the verify hooks and the object's cascade);
-- - a person's uploads (OPS-07's deletion sets created_by to null);
-- - the daily sweep: rows that are not ready, by age.
drop index concurrently if exists feedback_attachments_object_idx;
create index concurrently feedback_attachments_object_idx on feedback_attachments (object_id);
drop index concurrently if exists feedback_attachments_creator_idx;
create index concurrently feedback_attachments_creator_idx on feedback_attachments (org_id, created_by);
drop index concurrently if exists feedback_attachments_unready_idx;
create index concurrently feedback_attachments_unready_idx on feedback_attachments (created_at) where status <> 'ready';
