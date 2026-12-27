-- The levels of a spec's plan in a tracker (apps/platform-api/src/trackers/levels, docs/specs/jira.md, "Make a whole spec in Jira"):
-- one ticket for a spec (its epic) and one for each of its requirements (a story), with the tickets of the work items under them.
--
-- plan_tickets: the tickets above the work items; the one of a work item is in tracker_links as before. `story_id` and
-- `title` say which requirement a story is (the id moves when requirements are put in another order, the title tells), and are
-- empty for the epic. A row is written before the tracker is asked, with `asked_at` and a digest of the title, so that a
-- ticket whose answer was lost is found and not made twice; `external_id` and `key` are there once it is made. `known`, `seen`
-- and `problems`: as in tracker_links, what both sides said last, the ticket that this was compared with, and what the
-- tracker did not take.
--
-- plan_ticket_runs: what a person asked for last, for a spec and a project of a tracker. `types` has the type of ticket for
-- each level. `state`: `making`, `done` (the tickets then follow the spec), or `stopped` with the reason in `problem`. One job
-- is at it at a time: `turn_by` is its turn, and before `next_at` no other one starts. `made` counts since `asked_at`,
-- `refused` has what the tracker did not make, with its words. `looked_at`: until when the spec's changes were compared.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies (somebody who sees only a part of a project sees nothing of its trackers), keys starting with org_id.
-- Everything goes with the copied project or the spec. Expand only: new tables.
create table plan_tickets (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  spec_id uuid not null,
  level text not null check (level in ('epic', 'story')),
  story_id text not null default '' check (char_length(story_id) <= 100),
  title text not null default '' check (char_length(title) <= 300),
  asked_at timestamptz not null,
  asked_title text not null check (char_length(asked_title) = 64),
  external_id bigint,
  key text check (char_length(key) between 1 and 255),
  seen bytea check (octet_length(seen) = 16),
  known jsonb not null default '{}'::jsonb check (jsonb_typeof(known) = 'object' and octet_length(known::text) <= 65536),
  problems jsonb not null default '[]'::jsonb check (jsonb_typeof(problems) = 'array' and octet_length(problems::text) <= 32768),
  primary key (org_id, id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  check ((external_id is null) = (key is null))
);
create unique index plan_tickets_epic on plan_tickets (org_id, tracker_id, spec_id) where level = 'epic';
create index plan_tickets_spec on plan_tickets (org_id, spec_id);
create unique index plan_tickets_ticket on plan_tickets (org_id, tracker_id, external_id) where external_id is not null;
alter table plan_tickets enable row level security;
alter table plan_tickets force row level security;
create policy org_isolation on plan_tickets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on plan_tickets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on plan_tickets as permissive for select to nexgile_backup using (true);
create policy area_limit on plan_tickets as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.tracker_projects p where p.org_id = plan_tickets.org_id and p.id = plan_tickets.tracker_id));

create table plan_ticket_runs (
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  spec_id uuid not null,
  types jsonb not null check (jsonb_typeof(types) = 'object' and octet_length(types::text) <= 4096),
  state text not null check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  made integer not null default 0 check (made >= 0),
  refused jsonb not null default '[]'::jsonb check (jsonb_typeof(refused) = 'array' and octet_length(refused::text) <= 262144),
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  turn_by uuid,
  next_at timestamptz,
  looked_at timestamptz,
  primary key (org_id, tracker_id, spec_id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create index plan_ticket_runs_spec on plan_ticket_runs (org_id, spec_id);
create index plan_ticket_runs_due on plan_ticket_runs (next_at) where state = 'making';
create index plan_ticket_runs_asked_by on plan_ticket_runs (asked_by) where asked_by is not null;
alter table plan_ticket_runs enable row level security;
alter table plan_ticket_runs force row level security;
create policy org_isolation on plan_ticket_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on plan_ticket_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on plan_ticket_runs as permissive for select to nexgile_backup using (true);
create policy area_limit on plan_ticket_runs as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.tracker_projects p where p.org_id = plan_ticket_runs.org_id and p.id = plan_ticket_runs.tracker_id));
