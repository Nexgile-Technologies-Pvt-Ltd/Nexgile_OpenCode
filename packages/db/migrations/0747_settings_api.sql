-- CLI-10 (#2379): settings of an organisation through the API (docs/cloud/settings-api.md).
--
-- settings_marks: a setting that a token keeps in code. The page says so to whoever wants to change it there. kind and item_id name the setting as the API
--   does (`network` and `org`, `roles` and the id of the role), without a reference: a setting that goes leaves its mark, which is then said nowhere. A token
--   that is deleted takes its marks along.
-- api_tokens.scopes: up to 200 of them, because the settings bring a pair for each area.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- Expand only: a new table, and a wider check that every row meets.
create table settings_marks (
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind ~ '^[a-z][a-z-]{0,59}$'),
  item_id text not null check (item_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  token_id uuid not null references api_tokens(id) on delete cascade,
  marked_at timestamptz not null default now(),
  primary key (org_id, kind, item_id)
);
create index settings_marks_token_idx on settings_marks (token_id);

alter table settings_marks enable row level security;
alter table settings_marks force row level security;
create policy org_isolation on settings_marks using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on settings_marks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on settings_marks as permissive for select to nexgile_backup using (true);

alter table api_tokens drop constraint api_tokens_scopes_check;
alter table api_tokens add constraint api_tokens_scopes_check check (cardinality(scopes) between 1 and 200) not valid;
alter table api_tokens validate constraint api_tokens_scopes_check;
