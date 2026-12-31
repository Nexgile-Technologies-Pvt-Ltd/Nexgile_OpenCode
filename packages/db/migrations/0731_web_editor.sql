-- SHW-6 (#2344): the editor in the browser (apps/platform-api/src/modules/web-editor, docs/cloud/web-editor.md).
--
-- previews.kind: app, an app that somebody shared; web_editor, the address of one person's own editor in this workspace. Such a row names nobody else
-- (audience people without preview_people), is opened by created_by alone, and stands in no list of shared apps.
--
-- web_editor_profiles: what a person has in every workspace of the organisation: the settings files of the editor and the list of their extensions, as one
-- JSON, encrypted with the organisation's key (a settings file can hold a token). id is the value's associated data. revision counts the changes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: a column with a default, one new table.
alter table previews add column kind text not null default 'app';
alter table previews add constraint previews_kind_check check (kind in ('app', 'web_editor')) not valid;
alter table previews validate constraint previews_kind_check;

create table web_editor_profiles (
  org_id uuid not null,
  user_id uuid not null,
  id uuid not null,
  revision integer not null default 1,
  profile_encrypted bytea not null check (octet_length(profile_encrypted) <= 2097152),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
alter table web_editor_profiles enable row level security;
alter table web_editor_profiles force row level security;
create policy org_isolation on web_editor_profiles
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on web_editor_profiles as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on web_editor_profiles as permissive for select to nexgile_backup using (true);
create policy guest_limit on web_editor_profiles as restrictive for select to nexgile_app using ((select public.guest_open()));
