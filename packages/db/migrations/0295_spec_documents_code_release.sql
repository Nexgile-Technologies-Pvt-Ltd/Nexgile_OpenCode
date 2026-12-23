-- RPO-10 (#984): a document can describe a release: its code links and its coverage are then read at the branch, tag or
-- commit the release names (`spec_release_repositories`), not at the default branch.
-- apps/platform-api/src/specs/design-docs/document-release.ts.
--
-- Only a project's own document has one (the route refuses a spec's document and a release of another project). A release that is
-- deleted keeps its row (`deleted_at`), and the document says that its release is gone; when the row itself goes, the
-- document describes the project of today again. The column is new and null, so the checks pass on every row; they are
-- added `not valid` and validated afterwards, as 0125 does. Indexed by 0283 (concurrently). Expand only: the release
-- before this one never writes it.
alter table spec_documents add column code_release_id uuid;
alter table spec_documents add constraint spec_documents_code_release_fkey
  foreign key (org_id, code_release_id) references spec_releases (org_id, id) on delete set null (code_release_id) not valid;
alter table spec_documents validate constraint spec_documents_code_release_fkey;
alter table spec_documents add constraint spec_documents_code_release_check
  check (code_release_id is null or spec_id is null) not valid;
alter table spec_documents validate constraint spec_documents_code_release_check;
