-- RPO-6: which folders of a repository larger than its code index are indexed first.
--
-- spec_project_repositories.code_areas: the folders a project chose, in their order, a list of paths from the root of the
-- repository, at most 50 (specs/design-docs/code-areas.ts writes it). Empty: the files nearest the root come first.
--
-- workspace_repositories.index_changes: how often the files of each folder changed in the last year, a list of
-- { folder, changes }, the most first, as the runner of the workspace counted it in the history of its clone. Only of a
-- repository that its index has no room for; it orders the folders the project is proposed.
--
-- workspace_repositories.index_status holds the folders that come first too, with their numbers: 4 KB (0047) are not
-- enough for 150 of them. platform-api keeps at most 150 KB of folder names (code-index/store.ts).
alter table spec_project_repositories add column code_areas jsonb not null default '[]';
alter table spec_project_repositories
  add constraint spec_project_repositories_code_areas_check check (jsonb_typeof(code_areas) = 'array' and jsonb_array_length(code_areas) <= 50) not valid;
alter table spec_project_repositories validate constraint spec_project_repositories_code_areas_check;

alter table workspace_repositories add column index_changes jsonb;
alter table workspace_repositories drop constraint workspace_repositories_index_status_check;
alter table workspace_repositories
  add constraint workspace_repositories_index_status_check check (index_status is null or (jsonb_typeof(index_status) = 'object' and pg_column_size(index_status) <= 262144)) not valid;
alter table workspace_repositories validate constraint workspace_repositories_index_status_check;
