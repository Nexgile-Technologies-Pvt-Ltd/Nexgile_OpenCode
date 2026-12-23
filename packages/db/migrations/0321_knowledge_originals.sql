-- SRC-11 (#914): a source of which only the searchable text and a link are kept, for a library that is too large to copy.
--
-- knowledge_sources.originals: `copied` (the bytes of each file are stored here, as before) or `at_source` (they stay at
-- the document system: each file is read into memory for its text, and again when somebody needs it). Never for a source
-- that a script feeds: nothing here can read its originals.
-- knowledge_sources.originals_at: when a person changed that. A sync that listed before then is followed by a full one.
-- knowledge_versions.original_ref: the id of the original at the source, or `attached` for a file attached to an email there,
-- for a version whose bytes stay there; null for one whose bytes are stored here, or were deleted (0168). Such a version has
-- no object, and its sha256, size_bytes and content_type say what the source gave.
-- knowledge_versions.text_bytes: the bytes of the text of such a version, once it was read. The size of a source in this
-- mode is the sum of them.
-- knowledge_files.failed_reason gets `source_unavailable`: the source did not give the original for its first reading. The
-- next sync asks for it again.
-- expand-contract: the release before does not know the columns and never writes `at_source`; it leaves a file without an
-- object alone, as one whose bytes were refused.
alter table knowledge_sources add column originals text not null default 'copied'
  constraint knowledge_sources_originals_check check (originals in ('copied', 'at_source'));
alter table knowledge_sources add column originals_at timestamptz;
alter table knowledge_sources add constraint knowledge_sources_originals_kind check (originals = 'copied' or kind <> 'api') not valid;
alter table knowledge_sources validate constraint knowledge_sources_originals_kind;
alter table knowledge_versions add column original_ref text;
alter table knowledge_versions add column text_bytes bigint;
alter table knowledge_versions add constraint knowledge_versions_original_ref_check
  check (original_ref is null or (object_id is null and length(original_ref) between 1 and 4000)) not valid;
alter table knowledge_versions validate constraint knowledge_versions_original_ref_check;
alter table knowledge_versions add constraint knowledge_versions_text_bytes_check check (text_bytes >= 0) not valid;
alter table knowledge_versions validate constraint knowledge_versions_text_bytes_check;
alter table knowledge_files drop constraint knowledge_files_failed_reason_check;
alter table knowledge_files add constraint knowledge_files_failed_reason_check
  check (failed_reason in ('timeout', 'too_large', 'convert_error', 'upload_rejected', 'needs_password', 'wrong_password', 'rights_protected', 'source_unavailable')) not valid;
alter table knowledge_files validate constraint knowledge_files_failed_reason_check;
