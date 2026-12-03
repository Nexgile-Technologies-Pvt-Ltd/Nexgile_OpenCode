-- SPC-11: saved views of a project's work items (table, board, roadmap) and of "My work" (`project_id` null). A view
-- keeps its query (the filters, sort and columns of `WorkItemQuery`, parsed with that schema before it is used, so a
-- stored query can never become SQL) and its layout (columns and widths, group field, swimlanes, zoom). A personal view
-- is seen by its owner only; a shared view by everyone who can view the project. When a person leaves the
-- organisation their personal views are deleted in the same transaction (the `specs.saved_views` member hook) and
-- their shared views stay, owned by "Former member"; a person who deletes their account is set to null.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- a composite foreign key to the project, indexes starting with org_id. Rows go with their project.
create table spec_saved_views (
  id uuid primary key,
  org_id uuid not null,
  -- The project, or null for a view of "My work" (across the organisation's projects; never shared).
  project_id uuid,
  owner_user_id uuid references users(id) on delete set null,
  name text not null check (length(name) between 1 and 100),
  kind text not null check (kind in ('table', 'board', 'roadmap')),
  query jsonb not null default '{}'::jsonb check (jsonb_typeof(query) = 'object' and pg_column_size(query) <= 16384),
  layout jsonb not null default '{}'::jsonb check (jsonb_typeof(layout) = 'object' and pg_column_size(layout) <= 16384),
  shared boolean not null default false,
  position integer not null default 0 check (position >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (project_id is not null or not shared),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- a project's views in their order (the shared ones and the caller's own)
create index spec_saved_views_project_idx on spec_saved_views (org_id, project_id, position, created_at);
-- a person's views (the member hook deletes the personal ones; "My work" lists them)
create index spec_saved_views_owner_idx on spec_saved_views (org_id, owner_user_id) where owner_user_id is not null;
alter table spec_saved_views enable row level security;
alter table spec_saved_views force row level security;
create policy org_isolation on spec_saved_views
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_saved_views as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
