-- migrate: no-transaction
-- DSI-1 (#1095): the unique indexes of a spec's documents, now that a spec may hold several contracts (0156). Built
-- concurrently on the existing table so that writes go on during the build. Each is dropped concurrently first,
-- because a failed build leaves an invalid index and the file runs again from the top.
--
-- One document of each kind in a spec, as 0012's `spec_documents_spec_id_kind_key` had it, but for contracts. The new
-- index is there before the old one goes, so the rule holds all the time.
drop index concurrently if exists spec_documents_spec_kind_key;
create unique index concurrently spec_documents_spec_kind_key
  on spec_documents (spec_id, kind) where spec_id is not null and kind <> 'contract';
drop index concurrently if exists spec_documents_spec_id_kind_key;
-- A contract's file name is unique within its spec, whatever the case of its letters (some file systems do not tell
-- `Orders.yaml` from `orders.yaml`). A deleted contract does not hold its name.
drop index concurrently if exists spec_documents_contract_name_key;
create unique index concurrently spec_documents_contract_name_key
  on spec_documents (spec_id, lower(name)) where kind = 'contract' and deleted_at is null;
-- The contracts compared with a file of a connected repository, for the foreign key's `set null (repository_id)`.
drop index concurrently if exists spec_documents_contract_repository_idx;
create index concurrently spec_documents_contract_repository_idx
  on spec_documents (org_id, repository_id) where kind = 'contract' and repository_id is not null;
-- For the foreign key's `set null` when a version goes (with its document or organisation).
drop index concurrently if exists spec_documents_approved_version_idx;
create index concurrently spec_documents_approved_version_idx
  on spec_documents (approved_version_id) where approved_version_id is not null;
