-- BLD-10 (#2209): limits of a unit over several Runtimes (docs/agents/units.md#limits-over-several-runtimes, apps/platform-api/src/studio/units/limits.ts).
--
-- org_unit_rules.limits: what all Runtimes of the place may use together, for an hour, a day, a week, a month or a time that rolls, in money, tokens or
-- runs. One entry for each length and thing. Every set of before has none.
--
-- studio_limit_shares: how each of these limits is divided. One row for each Runtime that goes by a share of it. limit_id says of which unit, layer, length
-- and thing the limit is (studioLimitId in packages/agent-spec/src/studio-link/rules.ts), and stays the same while its amount changes. Amounts are whole:
-- runs, tokens, or millionths of a US dollar.
-- share, number: what Studio tells the Runtime, and the number under which it does so. target: what it is to have as soon as there is room. holds: the
-- largest share by which it can still go, because it has not said yet that it goes by a smaller one. used, wants: what it said last, in the time that ends at
-- used_until (null: the time rolls). leaves_at: it does not belong to the limit any more, and until then nobody else gets what it holds. A Runtime that somebody
-- removes works on with its last share, so the row outlives it: there is no foreign key to studio_runtimes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and unit_access
-- policies. Expand only: a new column with a constant default, and a new table.
alter table org_unit_rules add column limits jsonb not null default '[]' check (jsonb_typeof(limits) = 'array');

create table studio_limit_shares (
  org_id uuid not null references organizations (id) on delete cascade,
  limit_id text not null check (char_length(limit_id) between 1 and 100),
  runtime_id uuid not null,
  share bigint not null check (share >= 0),
  number integer not null check (number >= 0),
  target bigint not null check (target >= 0),
  holds bigint not null check (holds >= 0),
  used bigint not null default 0 check (used >= 0),
  wants bigint not null default 0 check (wants >= 0),
  used_until timestamptz,
  told_at timestamptz not null,
  leaves_at timestamptz,
  primary key (org_id, limit_id, runtime_id)
);
create index studio_limit_shares_runtime on studio_limit_shares (org_id, runtime_id);

alter table studio_limit_shares enable row level security;
alter table studio_limit_shares force row level security;
create policy org_isolation on studio_limit_shares
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_limit_shares as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_limit_shares as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_limit_shares as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy unit_access on studio_limit_shares as restrictive for select to nexgile_app
  using ((select public.org_units_open()) or exists (select 1 from public.studio_runtimes parent where parent.org_id = studio_limit_shares.org_id and parent.id = studio_limit_shares.runtime_id));
