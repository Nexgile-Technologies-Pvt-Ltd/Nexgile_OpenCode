-- GRD-3 (#2181): the papers that an assessor asks for (apps/platform-api/src/studio/content-rules/papers.ts, docs/agents/papers-for-an-assessor.md).
--
-- studio_control_states: the state that somebody gave a control of a standard, one row for each. `law`: the ready set, such as `ism`. `state` and `evidence` are words of the assessor's
-- framework. `reason_encrypted`: why, with the organisation's key, because it says where a system is weak. `edition`: the edition of the standard that
-- held then. `revision` counts the changes, so that nobody overwrites what another person has just written.
--
-- studio_paper_files: a file for an assessor, whose bytes, name and digest are in `objects` (class studio_rule_paper). `law`: for which assessment, such as `irap`. `points`: which points it shows,
-- each with its set, such as `irap:Papers.1` and `ism:ISM-0393`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys
-- and indexes starting with org_id. Expand only: two new tables.
create table studio_control_states (
  org_id uuid not null references organizations(id) on delete cascade,
  law text not null check (law ~ '^[a-z][a-z0-9-]{0,18}$'),
  point text not null check (length(point) between 1 and 40),
  state text not null check (state in ('effective', 'ineffective', 'alternate', 'not_assessed', 'not_applicable', 'no_visibility', 'not_implemented')),
  evidence text check (evidence in ('excellent', 'good', 'fair', 'poor')),
  reason_encrypted bytea check (octet_length(reason_encrypted) <= 16384),
  edition text not null check (length(edition) <= 100),
  revision integer not null check (revision >= 1),
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, law, point)
);

create table studio_paper_files (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null references objects(id) on delete cascade,
  law text not null check (law ~ '^[a-z][a-z0-9-]{0,18}$'),
  points text[] not null check (cardinality(points) between 1 and 1000),
  revision integer not null check (revision >= 1),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null,
  primary key (org_id, id)
);
-- a file goes when its object goes
create index studio_paper_files_object on studio_paper_files (id);

alter table studio_control_states enable row level security;
alter table studio_control_states force row level security;
create policy org_isolation on studio_control_states
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_control_states as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_control_states as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_control_states as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_paper_files enable row level security;
alter table studio_paper_files force row level security;
create policy org_isolation on studio_paper_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_paper_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_paper_files as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_paper_files as restrictive for select to nexgile_app using ((select public.guest_open()));
