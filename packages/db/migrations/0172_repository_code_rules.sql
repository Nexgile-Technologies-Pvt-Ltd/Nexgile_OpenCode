-- CIX-5: which folders of a connected repository are its own code.
--
-- spec_project_repositories.code_folders: what the project chose for single folders, a list of { folder, choice } with
-- choice count or leave_out, at most 100 (specs/design-docs/code-rules.ts writes it). code_rules_note: the project had
-- the repository before copied libraries and generated files were left out, so its coverage figure changes once and the
-- Design page says so until someone puts the note away. The rows there are now get the note, later ones do not.
--
-- workspace_repositories.index_content: what only the runner of the workspace can see of the repository's files, a list
-- of paths by reason (generated, binary, tooLarge), of the commit index_content_commit, heard at index_content_at.
alter table spec_project_repositories
  add column code_folders jsonb not null default '[]',
  add column code_rules_note boolean not null default true;
alter table spec_project_repositories
  add constraint spec_project_repositories_code_folders_check check (jsonb_typeof(code_folders) = 'array' and jsonb_array_length(code_folders) <= 100) not valid;
alter table spec_project_repositories validate constraint spec_project_repositories_code_folders_check;
alter table spec_project_repositories alter column code_rules_note set default false;

alter table workspace_repositories
  add column index_content jsonb,
  add column index_content_commit text,
  add column index_content_at timestamptz;
