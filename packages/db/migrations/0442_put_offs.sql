-- SHL-3 (#1873): "Not today" in the list "Waits for you" of a project's home
-- (apps/platform-api/src/specs/home-waits, docs/specs/getting-started.md#waits-for-you).
--
-- spec_put_offs: an entry of the list that a person put off. kind and subject_id: which one it is (`approval` and the request,
-- `comment` and the thread, ...); what it is about is not kept here, and has no foreign key, since each kind is a row of another
-- table: an entry that is gone from the list leaves a row that says nothing and goes with the next one the person puts off.
-- until: the first moment of the person's next day, in the time zone of the device they used. It is hidden before that on
-- each of their devices, and there again after it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, and
-- own_only: nobody reads or writes the rows of somebody else. Expand only: a new table.
create table spec_put_offs (
  org_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (char_length(kind) between 1 and 40),
  subject_id uuid not null,
  until timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (org_id, project_id, user_id, kind, subject_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_put_offs_user_idx on spec_put_offs (user_id);
alter table spec_put_offs enable row level security;
alter table spec_put_offs force row level security;
create policy org_isolation on spec_put_offs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_put_offs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_put_offs as permissive for select to nexgile_backup using (true);
create policy own_only on spec_put_offs as restrictive for all to nexgile_app
  using (coalesce(current_setting('app.user_id', true), '') = '' or user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (coalesce(current_setting('app.user_id', true), '') = '' or user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy area_limit on spec_put_offs as restrictive for select to nexgile_app using ((select public.area_open()) or user_id = (select public.area_viewer()));
