-- migrate: no-transaction
-- BTN-1 (#1926): the indexes of what 0436 adds to feedback_items and feedback_attachments, built concurrently so that
-- writes go on during the build, each dropped first (a failed concurrent build leaves an invalid index behind, and the file
-- runs again from the top). No row has the new values before this release.
-- - a sender's messages, newest first: the same words again within a minute, a message sent again, the day's count; it also
--   serves the foreign key `sender_id`;
-- - the file a one-time address is for;
-- - the retention of who sent an item, for those of whom only the application's own id is known.
drop index concurrently if exists feedback_items_sender_idx;
create index concurrently feedback_items_sender_idx on feedback_items (org_id, sender_id, created_at desc) where sender_id is not null;
drop index concurrently if exists feedback_attachments_upload_token_key;
create unique index concurrently feedback_attachments_upload_token_key on feedback_attachments (org_id, upload_token_hash) where upload_token_hash is not null;
drop index concurrently if exists feedback_items_person_idx;
create index concurrently feedback_items_person_idx on feedback_items (org_id, created_at) where submitter->>'kind' = 'external' and submitter ? 'personId';
