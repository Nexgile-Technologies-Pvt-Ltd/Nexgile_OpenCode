-- LRN-4 (#1933): what the nightly automation "Improve our skills" read in a project, and what it proposes
-- (apps/platform-api/src/specs/skill-learning/, docs/specs/skills.md#proposals).
--
-- skill_learning_runs: what one run of it may read, chosen by the server when the run begins.
--   stage: nothing (there was nothing to learn from, so no model was asked), reading (the first answer notes patterns), proposing
--   (the second answer writes the proposals).
--   places: `[{ no, k, sub, id, doc, item, automation, at, p }]`, numbered from 1: the kind of the place, its ids, its time, and `p`, a
--   number that stands for a person within this row alone (never their id). No words of the place.
--   counts: how many there were of each kind in the time looked at, and how many of them are in `places`.
--   handed: how many of the places the agent was given, from number 1 on.
--   patterns: `[{ no, saw, skill, places }]`, what the first answer noted, in its words.
-- skill_proposals: one change that a person decides about.
--   kind, skill_id, automation_id: what it is about; skill_id and automation_id are null for something new, and once it is gone.
--   saw: one sentence of the agent about what it saw; seen: `{ kind: [places, read] }`, counted by the server.
--   change: for a skill `{ edits: [{ find, put }], revision }`; for a new one its name, title and Markdown; for a new automation the
--   body it is made with.
--   evidence: `[{ k, sub, id, doc, item, automation, at }]`; places, people, days: how many different ones, counted by the server.
--   for_user_id: whom a new automation is for, when all its evidence is chats that this one person shared.
--   state: waits, accepted, rejected, taken_back (accepted before); reason: the person's words with a rejection.
--
-- Customer content: patterns, saw, name, change and reason hold words of the agent and of people.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit
-- policies, keys starting with org_id. Expand only: new tables.
create table skill_learning_runs (
  org_id uuid not null references organizations(id) on delete cascade,
  run_id uuid not null,
  project_id uuid not null,
  stage text not null check (stage in ('nothing', 'reading', 'proposing')),
  read_from timestamptz not null,
  read_to timestamptz not null check (read_to >= read_from),
  places jsonb not null default '[]' check (jsonb_typeof(places) = 'array' and octet_length(places::text) <= 1048576),
  counts jsonb not null check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 4096),
  handed integer not null default 0 check (handed >= 0),
  patterns jsonb not null default '[]' check (jsonb_typeof(patterns) = 'array' and octet_length(patterns::text) <= 65536),
  primary key (org_id, run_id),
  foreign key (org_id, run_id) references automation_runs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index skill_learning_runs_project_idx on skill_learning_runs (org_id, project_id, read_to desc);

create table skill_proposals (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  kind text not null check (kind in ('change_skill', 'new_skill', 'new_automation', 'remove_skill', 'remove_automation')),
  skill_id uuid,
  automation_id uuid,
  run_id uuid,
  for_user_id uuid references users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 300),
  saw text not null check (char_length(saw) between 1 and 600),
  seen jsonb not null check (jsonb_typeof(seen) = 'object' and octet_length(seen::text) <= 4096),
  change jsonb not null check (jsonb_typeof(change) = 'object' and octet_length(change::text) <= 131072),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array' and octet_length(evidence::text) <= 262144),
  places integer not null check (places >= 1),
  people integer not null check (people >= 0),
  days integer not null check (days >= 1),
  state text not null default 'waits' check (state in ('waits', 'accepted', 'rejected', 'taken_back')),
  reason text check (char_length(reason) between 1 and 1000),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  check ((state = 'waits') = (decided_at is null)),
  check (state <> 'waits' or (decided_by is null and reason is null)),
  check (skill_id is null or kind in ('change_skill', 'remove_skill')),
  check (automation_id is null or kind = 'remove_automation'),
  check (for_user_id is null or kind = 'new_automation'),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, skill_id) references spec_documents (org_id, id) on delete set null (skill_id),
  foreign key (org_id, automation_id) references automations (org_id, id) on delete set null (automation_id),
  foreign key (org_id, run_id) references automation_runs (org_id, id) on delete set null (run_id)
);
create index skill_proposals_project_idx on skill_proposals (org_id, project_id, created_at desc, id desc);
create index skill_proposals_waits_idx on skill_proposals (org_id, project_id) where state = 'waits';
create index skill_proposals_skill_idx on skill_proposals (org_id, skill_id) where skill_id is not null;
create index skill_proposals_automation_idx on skill_proposals (org_id, automation_id) where automation_id is not null;
create index skill_proposals_run_idx on skill_proposals (org_id, run_id) where run_id is not null;
create index skill_proposals_for_user_idx on skill_proposals (for_user_id) where for_user_id is not null;
create index skill_proposals_decided_by_idx on skill_proposals (decided_by) where decided_by is not null;

do $$
declare
  t text;
begin
  foreach t in array array['skill_learning_runs', 'skill_proposals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    -- as work_item_runs: a person with a role on a part of the project sees nothing of what is learned from all of it
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]))', t);
  end loop;
end $$;
