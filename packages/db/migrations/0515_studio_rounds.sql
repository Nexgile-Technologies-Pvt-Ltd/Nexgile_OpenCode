-- QUA-4 (#2044): rounds of simulated users (apps/platform-api/src/studio/rounds, docs/agents/simulated-users.md). Each simulated user has a
-- conversation with an agent of a draft about each wish. A round is an order for a connected Runtime (studio_runtime_orders, 0359), and has the
-- same id. Everything here goes with the order after 30 days.
--
-- studio_rounds: what somebody ordered, and how it is. `users` and `wishes` hold the name or the id and the title that each of them had then, in
-- the order of the round: the conversation at the place p is that of the user p / wishes about the wish p % wishes. `usd`: the most that all of
-- it may cost. `expected_usd`: what the Runtime said before the first message; null: not yet, or it does not know a price. `cost_usd`: what is
-- spent, with that of the conversations that are under way. `ended`: every conversation took place, or the money was used up; null: neither.
-- `stored_bytes`, `is_cut`: what the conversations take, and whether the messages of some are not kept because it is too much.
--
-- studio_round_talks: one conversation that is over. `result`, `ended`, `turns`, `reached` (whether the user got what they wanted; null: nobody
-- judged) and `cost_usd` are what a list needs. The messages, the reasons and the answers are `talk_encrypted`, with the organisation's key.
-- `verdict`: what a person says of it, in place of the judge. Why is `note_encrypted`.
--
-- studio_runtime_orders.kind: a fifth kind of order, `simulate`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, keys and indexes starting with org_id. Expand only: two new tables, and a check that takes one word more.
create table studio_rounds (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  users jsonb not null check (jsonb_typeof(users) = 'array' and jsonb_array_length(users) between 1 and 20),
  wishes jsonb not null check (jsonb_typeof(wishes) = 'array' and jsonb_array_length(wishes) between 1 and 20),
  turns smallint not null check (turns between 1 and 30),
  at_once smallint not null check (at_once between 1 and 10),
  seed integer not null check (seed >= 0),
  usd numeric not null check (usd > 0),
  expected_usd numeric check (expected_usd >= 0),
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  ended text check (ended in ('all', 'money')),
  stored_bytes bigint not null default 0 check (stored_bytes >= 0),
  is_cut boolean not null default false,
  primary key (org_id, id),
  foreign key (org_id, id) references studio_runtime_orders (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_rounds_project on studio_rounds (org_id, project_id, id desc);
alter table studio_rounds enable row level security;
alter table studio_rounds force row level security;
create policy org_isolation on studio_rounds
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_rounds as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_rounds as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_rounds as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_rounds as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_round_talks (
  org_id uuid not null,
  round_id uuid not null,
  place smallint not null check (place between 0 and 199),
  result text not null check (result in ('good', 'not_good', 'unknown')),
  ended text not null check (ended in ('has_it', 'gave_up', 'turns', 'nothing_new', 'over', 'waits', 'agent_ended', 'money', 'broken')),
  turns smallint not null check (turns between 0 and 30),
  reached boolean,
  cost_usd numeric not null check (cost_usd >= 0),
  talk_encrypted bytea not null check (octet_length(talk_encrypted) <= 9437184),
  verdict text check (verdict in ('good', 'not_good')),
  note_encrypted bytea check (octet_length(note_encrypted) <= 16384),
  verdict_by uuid references users(id) on delete set null,
  verdict_at timestamptz,
  primary key (org_id, round_id, place),
  check ((verdict is null) = (verdict_at is null)),
  check ((verdict is null) = (note_encrypted is null)),
  foreign key (org_id, round_id) references studio_rounds (org_id, id) on delete cascade
);
create index studio_round_talks_verdict_by on studio_round_talks (verdict_by) where verdict_by is not null;
alter table studio_round_talks enable row level security;
alter table studio_round_talks force row level security;
create policy org_isolation on studio_round_talks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_round_talks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_round_talks as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_round_talks as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_round_talks as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or exists (select 1 from public.studio_rounds parent where parent.org_id = studio_round_talks.org_id and parent.id = studio_round_talks.round_id));

alter table studio_runtime_orders drop constraint studio_runtime_orders_kind_check;
alter table studio_runtime_orders add constraint studio_runtime_orders_kind_check check (kind in ('try', 'tests', 'judge', 'tables', 'simulate')) not valid;
alter table studio_runtime_orders validate constraint studio_runtime_orders_kind_check;
