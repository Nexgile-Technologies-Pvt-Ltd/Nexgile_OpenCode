-- FLW-4 (#2065): the library of decision tables of Studio (apps/platform-api/src/studio/decision-tables, docs/agents/decision-tables.md): a table that
-- several projects use, written once.
--
-- studio_decision_tables: one table. `name` is that of its file in every project, `ontology/rules/<name>.yaml`, and never changes. `version` is the
-- newest version that projects can take, and before the first one of them the newest that waits. Who answers for the table: a person
-- (`owner_id`) or a role (`owner_role`), and nobody when both are null.
--
-- studio_decision_table_versions: each version that somebody wrote. `rule` is the whole rule as JSON, whose fields have an order. `title`, `about`, `fits` (what
-- happens when several rows fit), `rows`, `inputs` and `outputs` are what a list shows of it, so nobody reads 1,000 files for them. `state` is
-- `waits` until a second person has looked at it, then `open` or `refused`. Which version a project has stands in the file of the project.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys and indexes starting with org_id. Expand only: two new tables.
create table studio_decision_tables (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (name ~ '^[a-z][a-z0-9-]{0,63}$'),
  version integer not null check (version between 1 and 10000),
  owner_id uuid references users(id) on delete set null,
  owner_role text check (owner_role is null or (owner_id is null and length(owner_role) between 1 and 64)),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name)
);

create table studio_decision_table_versions (
  org_id uuid not null,
  table_id uuid not null,
  version integer not null check (version between 1 and 10000),
  title text not null check (length(title) between 1 and 200),
  about text not null check (length(about) <= 5000),
  fits text not null check (fits in ('one', 'any', 'first', 'priority', 'list', 'list_by_row', 'list_by_priority', 'sum', 'count', 'smallest', 'largest')),
  rows integer not null check (rows between 1 and 1000),
  inputs integer not null check (inputs >= 0),
  outputs integer not null check (outputs >= 0),
  rule json not null check (octet_length(rule::text) <= 2097152),
  state text not null check (state in ('waits', 'open', 'refused')),
  -- what is new in it
  note text not null default '' check (length(note) <= 500),
  written_by uuid references users(id) on delete set null,
  written_at timestamptz not null,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  reason text not null default '' check (length(reason) <= 500),
  primary key (org_id, table_id, version),
  check ((state = 'waits') = (decided_at is null)),
  foreign key (org_id, table_id) references studio_decision_tables (org_id, id) on delete cascade
);

do $$
declare name text;
begin
  foreach name in array array['studio_decision_tables', 'studio_decision_table_versions'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;
