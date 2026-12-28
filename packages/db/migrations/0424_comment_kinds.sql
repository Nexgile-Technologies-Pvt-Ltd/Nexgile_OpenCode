-- RVW-1 (#1899): a comment thread says what is wrong with its passage (apps/platform-api/src/specs/comment-kinds.ts,
-- docs/specs/comments.md#kinds).
--
-- spec_comment_threads.kind: 'contradicts', 'missing', 'unclear', 'twice' or 'differs' (from the code); null is a normal
-- comment.
-- offer: the change that would settle it, `{ "change": insert|delete|replace, "text", "label" }`: text only, made a
-- suggestion when a person presses its button.
-- other: the place it contradicts or repeats, `{ "type": "document", "documentId", "anchor", "quote", "offer" }`,
-- `{ "type": "file", "fileId", "quote" }` or `{ "type": "code", "repository", "path", "line", "endLine" }`. A reader who may
-- not open that place is told nothing of it (checked at each read).
-- kind_set_at: when a person last set or took away the kind. The job that reads the kind of old threads from their
-- label (specs.comments.kinds_from_labels) leaves these alone.
--
-- Expand only: four nullable columns, metadata only. The checks allow every row there is, so they are added `not valid`
-- and validated afterwards, a scan that lets reads and writes go on. The release before this one neither reads nor
-- writes the columns. The index for the counts is built concurrently in 0425_comment_kinds_index.sql.
alter table spec_comment_threads add column kind text;
alter table spec_comment_threads add column offer jsonb;
alter table spec_comment_threads add column other jsonb;
alter table spec_comment_threads add column kind_set_at timestamptz;
alter table spec_comment_threads
  add constraint spec_comment_threads_kind_check check (kind is null or kind in ('contradicts', 'missing', 'unclear', 'twice', 'differs')) not valid,
  add constraint spec_comment_threads_offer_check check (offer is null or (jsonb_typeof(offer) = 'object' and offer->>'change' in ('insert', 'delete', 'replace') and pg_column_size(offer) <= 32768)) not valid,
  add constraint spec_comment_threads_other_check check (other is null or (jsonb_typeof(other) = 'object' and other->>'type' in ('document', 'file', 'code') and pg_column_size(other) <= 65536)) not valid;
alter table spec_comment_threads validate constraint spec_comment_threads_kind_check;
alter table spec_comment_threads validate constraint spec_comment_threads_offer_check;
alter table spec_comment_threads validate constraint spec_comment_threads_other_check;
