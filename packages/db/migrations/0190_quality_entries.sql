-- SCP-5: what an organisation changed in the catalogue of quality targets (apps/platform-api/src/specs/quality.ts,
-- docs/specs/quality-targets.md).
--
-- The catalogue itself is part of the product (`QUALITY_CATALOGUE` of `@nexgile/spec-model/quality-catalogue`): this
-- table holds only the differences. One row per organisation and entry: entry_id is the product's name of the entry
-- (`answer-time`), or a UUID for an entry of the organisation's own. hidden leaves the entry out of the questions.
-- content is the whole entry in the organisation's words (its question, its sentences, the usual values with their
-- sources, how it is tested), checked by the API; null keeps the product's words.
-- revision counts the changes, so that two people who edit an entry at once do not overwrite each other.
--
-- People: created_by and updated_by become null when the person is deleted. Tenant convention: org_id, row-level
-- security enabled and forced, the org_isolation, platform_roles and backup_read policies, the primary key starting
-- with org_id. Everything goes with its organisation. Expand only.
create table quality_entries (
  org_id uuid not null references organizations(id) on delete cascade,
  entry_id text not null check (length(entry_id) between 1 and 60),
  hidden boolean not null default false,
  content jsonb check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 65536),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, entry_id)
);
alter table quality_entries enable row level security;
alter table quality_entries force row level security;
create policy org_isolation on quality_entries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on quality_entries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on quality_entries as permissive for select to nexgile_backup using (true);
