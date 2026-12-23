-- RPO-11 (#985): a document's code link can lead into a submodule: a folder of the repository it names that is a commit
-- of another repository (apps/platform-api/src/specs/design-docs/submodules.ts).
--
-- `submodule_repository_id` is the project's connection to that other repository and `submodule_path` the linked path in
-- it (empty for a link to the submodule's folder itself). The link check sets both when it finds the file there; the code
-- coverage, the drift checks and the lookups of linked documents then count the link for that repository. Null for every
-- other link, and for one whose submodule is not read. The path without the connection means nothing: the connection
-- goes when the project is disconnected from the repository.
--
-- Expand only: nullable columns nothing before this release reads, checks and the key added `not valid` and validated.
-- The index is built concurrently in the next file.
alter table spec_document_links add column submodule_repository_id uuid;
alter table spec_document_links add column submodule_path text;
alter table spec_document_links add constraint spec_document_links_submodule_check
  check ((submodule_path is null or length(submodule_path) <= 400) and (submodule_repository_id is null or submodule_path is not null)) not valid;
alter table spec_document_links validate constraint spec_document_links_submodule_check;
alter table spec_document_links add constraint spec_document_links_submodule_repository_fkey
  foreign key (org_id, submodule_repository_id) references spec_project_repositories (org_id, id) on delete set null (submodule_repository_id) not valid;
alter table spec_document_links validate constraint spec_document_links_submodule_repository_fkey;
