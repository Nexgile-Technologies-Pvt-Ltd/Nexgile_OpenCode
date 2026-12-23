-- IMP-6 (#1029): two open specs that change the same thing (apps/platform-api/src/specs/overlaps/, docs/specs/overlaps.md).
--
-- spec_design_files: the files that the "Modules and Files" section of a spec's design names (at most 500), read again
-- after each change of the design. git_repository_id: the repository of the organisation the file is in, so that specs of
-- two projects on one repository are compared; null while the project is connected to none (then the file counts inside
-- the project only). named_repository: as the design wrote it (`owner/name`), null for the project's own; one the project
-- is not connected to has no row in the comparison with others.
--
-- spec_overlaps: one row for each pair of specs that were found to change the same rule, feature or file (spec_a is the
-- smaller id). What they share is worked out when it is read, never stored, so a finished or canceled spec, or a link
-- that is taken away, leaves nothing behind; the row keeps what a person or a notice did. level: the most that was found,
-- `conflict` (the same rule) or `area` (the same feature or file); each is told once. agreed_*: "We have agreed", how, by
-- whom, and for which wordings (agreed_key, a digest of the changes of the shared rules): the pair is quiet while the
-- wordings have that digest. reopened_at: when the authors were told that a wording changed since.
--
-- specs.design_files_at: when the files of the spec's design were read the first time; null for a spec from before, whose
-- design is read with the next change of a spec of its project.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Rows go with either spec; a deleted person is set to null. Expand only.
create table spec_design_files (
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  position integer not null check (position between 0 and 499),
  named_repository text check (length(named_repository) between 1 and 512),
  git_repository_id uuid,
  path text not null check (length(path) between 1 and 400),
  primary key (org_id, spec_id, position),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, git_repository_id) references repositories (org_id, id) on delete set null (git_repository_id)
);
create index spec_design_files_path_idx on spec_design_files (org_id, path);
create index spec_design_files_project_idx on spec_design_files (org_id, project_id);
create index spec_design_files_repository_idx on spec_design_files (org_id, git_repository_id) where git_repository_id is not null;
alter table spec_design_files enable row level security;
alter table spec_design_files force row level security;
create policy org_isolation on spec_design_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_design_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_design_files as permissive for select to nexgile_backup using (true);

create table spec_overlaps (
  id uuid primary key,
  org_id uuid not null,
  spec_a uuid not null,
  spec_b uuid not null,
  level text not null check (level in ('conflict', 'area')),
  found_at timestamptz not null default now(),
  agreed_at timestamptz,
  agreed_by uuid references users (id) on delete set null,
  agreed_how text check (char_length(agreed_how) between 1 and 1000),
  agreed_key text check (agreed_key ~ '^[0-9a-f]{64}$'),
  reopened_at timestamptz,
  unique (org_id, id),
  unique (org_id, spec_a, spec_b),
  check (spec_a < spec_b),
  check ((agreed_at is null) = (agreed_how is null) and (agreed_at is null) = (agreed_key is null)),
  check (agreed_at is not null or (agreed_by is null and reopened_at is null)),
  foreign key (org_id, spec_a) references specs (org_id, id) on delete cascade,
  foreign key (org_id, spec_b) references specs (org_id, id) on delete cascade
);
create index spec_overlaps_spec_b_idx on spec_overlaps (org_id, spec_b);
create index spec_overlaps_agreed_by_idx on spec_overlaps (agreed_by) where agreed_by is not null;
alter table spec_overlaps enable row level security;
alter table spec_overlaps force row level security;
create policy org_isolation on spec_overlaps
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_overlaps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_overlaps as permissive for select to nexgile_backup using (true);

alter table specs add column design_files_at timestamptz;
