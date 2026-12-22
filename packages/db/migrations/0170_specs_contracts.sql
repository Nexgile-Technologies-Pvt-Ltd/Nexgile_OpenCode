-- DSI-1 (#1095): API contracts as parts of a spec. A contract is a spec's document of kind `contract`: an OpenAPI or
-- AsyncAPI file (YAML or JSON, up to 2 MB) named by its file, so it is the first document with both a spec and a
-- name. At most 10 a spec (the route counts them under the spec's row lock). apps/platform-api/src/specs/contracts.
--
-- Every check below allows each row the check before it did, so it is added `not valid` (no scan under the table's
-- lock) and validated afterwards (a scan that lets reads and writes go on). Expand only: the release before this one
-- never writes a contract, and works with either set of checks.
--
-- spec_documents:
-- - `kind` may be `contract`; a contract has a spec and a name, every other document one of the two, as before.
-- - `name` of a contract is its file name (`orders.openapi.yaml`, at most 100 characters); it is unique within the
--   spec whatever the case of its letters (the next file), and other names keep their rule.
-- - `markdown` holds a contract's text byte for byte, up to 2 MB; every other text stays at 512 KB.
-- - `repository_id` and the new `repository_path` say which API file of a connected repository a contract is compared
--   with (breaking changes and the drift check); both null when none was chosen.
-- - `approved_version_id` is the contract's version of the last approval that completed the Design phase. It stays when
--   the phase is reopened: the next approval says what changed against it. (An `approval` version alone does not say
--   that: where two people must approve, the first one writes such a version too.)
alter table spec_documents add column repository_path text check (length(repository_path) between 1 and 400);
alter table spec_documents add column approved_version_id uuid;
alter table spec_documents
  add constraint spec_documents_approved_version_id_fkey
  foreign key (approved_version_id) references spec_document_versions (id) on delete set null not valid;
alter table spec_documents validate constraint spec_documents_approved_version_id_fkey;

alter table spec_documents drop constraint if exists spec_documents_kind_check;
alter table spec_documents
  add constraint spec_documents_kind_check
  check (kind in ('requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'skill', 'knowledge', 'feature', 'contract')) not valid;

alter table spec_documents drop constraint if exists spec_documents_check;
alter table spec_documents
  add constraint spec_documents_check
  check (case when kind = 'contract' then spec_id is not null and name is not null else (spec_id is null) = (name is not null) end) not valid;

alter table spec_documents drop constraint if exists spec_documents_name_check;
alter table spec_documents
  add constraint spec_documents_name_check
  check (case when kind = 'contract' then name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,93}\.(yaml|yml|json)$' else name ~ '^[a-z0-9][a-z0-9-]{0,63}$' end) not valid;

alter table spec_documents drop constraint if exists spec_documents_markdown_check;
alter table spec_documents
  add constraint spec_documents_markdown_check
  check (octet_length(markdown) <= case when kind = 'contract' then 2097152 else 524288 end) not valid;

alter table spec_documents drop constraint if exists spec_documents_design_fields_check;
alter table spec_documents
  add constraint spec_documents_design_fields_check
  check ((kind = 'system_design' or (design_scope is null and export_path is null and (kind = 'contract' or repository_id is null)))
         and (kind = 'contract' or (repository_path is null and approved_version_id is null))) not valid;

alter table spec_documents validate constraint spec_documents_kind_check;
alter table spec_documents validate constraint spec_documents_check;
alter table spec_documents validate constraint spec_documents_name_check;
alter table spec_documents validate constraint spec_documents_markdown_check;
alter table spec_documents validate constraint spec_documents_design_fields_check;

-- The versions of a document and the text last synced with a repository hold a contract's text too. They do not know
-- the document's kind, so their limit is the larger one; the document's own check and the API keep the others smaller.
alter table spec_document_versions drop constraint if exists spec_document_versions_markdown_check;
alter table spec_document_versions
  add constraint spec_document_versions_markdown_check check (octet_length(markdown) <= 2097152) not valid;
alter table spec_document_versions drop constraint if exists spec_document_versions_size_bytes_check;
alter table spec_document_versions
  add constraint spec_document_versions_size_bytes_check check (size_bytes between 0 and 2097152) not valid;
alter table spec_document_versions validate constraint spec_document_versions_markdown_check;
alter table spec_document_versions validate constraint spec_document_versions_size_bytes_check;

alter table spec_sync_states drop constraint if exists spec_sync_states_base_markdown_check;
alter table spec_sync_states
  add constraint spec_sync_states_base_markdown_check check (octet_length(base_markdown) <= 2097152) not valid;
alter table spec_sync_states validate constraint spec_sync_states_base_markdown_check;

-- What an approval of the Design phase said about the spec's contracts: each contract with the version approved, the
-- version it was compared with and the number of breaking changes, and the reasons given for them where the spec's
-- approval policy asks for one. Null for other phases and for specs without a contract.
alter table spec_phase_approvals
  add column contracts jsonb check (contracts is null or (jsonb_typeof(contracts) = 'object' and pg_column_size(contracts) <= 1048576));

-- A release (0163) holds a spec's contracts too: the first documents with both a spec and a name, and a longer name.
alter table spec_release_documents drop constraint if exists spec_release_documents_name_check;
alter table spec_release_documents
  add constraint spec_release_documents_name_check
  check (char_length(name) between 1 and case when kind = 'contract' then 100 else 64 end) not valid;
alter table spec_release_documents drop constraint if exists spec_release_documents_check;
alter table spec_release_documents
  add constraint spec_release_documents_check
  check (case when kind = 'contract' then spec_id is not null and name is not null else (spec_id is null) = (name is not null) end) not valid;
alter table spec_release_documents validate constraint spec_release_documents_name_check;
alter table spec_release_documents validate constraint spec_release_documents_check;
