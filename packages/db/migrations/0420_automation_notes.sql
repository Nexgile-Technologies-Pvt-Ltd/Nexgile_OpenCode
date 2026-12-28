-- LRN-3 (#1932): what the runs of an automation learned, for the next run (apps/platform-api/src/automations/notes.ts,
-- docs/specs/automations.md#notes).
--
-- automation_notes: one page for each automation whose notes somebody or a run wrote, or whose notes are switched off. No row:
-- an empty page that is kept.
--   keeps: false is the switch "Do not keep notes": a run gets no notes and writes none; the page stays as it was.
--   version: rises by one with each change of the page; next_no: the number of the next note (a number is never used twice).
--   notes: `[{ no, part, text, runId, runAt, v, at }]` in the order they were added: the part of the page, the words, the run the
--   words come from with its time (null: a person's) and the version in which they were written. No id of a person.
-- automation_note_versions: the page as each change left it, the newest 200 of an automation.
--   kind: run (a run that ended well), person (written, changed, removed or cleared by hand), restored (an earlier version taken
--   back, `restored_version`).
--   run_id, changed_by: whose change it was; null once the run (90 days) or the account is gone.
-- automation_note_changes: what a run wants to change, until the run ends well: then it is applied and the row goes. A run that
-- ends in another way takes its rows with it.
--   state: held (the run goes on), no_room (the page was full when the run ended: the next run and the people see the words).
--
-- Customer content: notes and change hold words of people and of the agent.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit
-- policies, keys starting with org_id. Expand only: new tables.
create table automation_notes (
  org_id uuid not null references organizations(id) on delete cascade,
  automation_id uuid not null,
  keeps boolean not null default true,
  version integer not null default 0 check (version >= 0),
  next_no integer not null default 1 check (next_no >= 1),
  notes jsonb not null default '[]' check (jsonb_typeof(notes) = 'array' and octet_length(notes::text) <= 262144),
  updated_at timestamptz not null default now(),
  primary key (org_id, automation_id),
  foreign key (org_id, automation_id) references automations (org_id, id) on delete cascade
);

create table automation_note_versions (
  org_id uuid not null references organizations(id) on delete cascade,
  automation_id uuid not null,
  version integer not null check (version >= 1),
  kind text not null check (kind in ('run', 'person', 'restored')),
  run_id uuid,
  changed_by uuid references users(id) on delete set null,
  restored_version integer check (restored_version >= 0),
  notes jsonb not null check (jsonb_typeof(notes) = 'array' and octet_length(notes::text) <= 262144),
  created_at timestamptz not null default now(),
  primary key (org_id, automation_id, version),
  foreign key (org_id, automation_id) references automation_notes (org_id, automation_id) on delete cascade,
  foreign key (org_id, run_id) references automation_runs (org_id, id) on delete set null (run_id)
);
create index automation_note_versions_run_idx on automation_note_versions (org_id, run_id) where run_id is not null;
create index automation_note_versions_changed_by_idx on automation_note_versions (changed_by) where changed_by is not null;

create table automation_note_changes (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  automation_id uuid not null,
  run_id uuid not null,
  state text not null default 'held' check (state in ('held', 'no_room')),
  change jsonb not null check (jsonb_typeof(change) = 'object' and octet_length(change::text) <= 16384),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, automation_id) references automations (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references automation_runs (org_id, id) on delete cascade
);
create index automation_note_changes_run_idx on automation_note_changes (org_id, run_id, id);
create index automation_note_changes_automation_idx on automation_note_changes (org_id, automation_id, id);

do $$
declare
  t text;
begin
  foreach t in array array['automation_notes', 'automation_note_versions', 'automation_note_changes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    -- as automation_runs: a person with a role on a part of the project sees no automation, so no notes of one
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or exists (select 1 from public.automations parent where parent.org_id = %I.org_id and parent.id = %I.automation_id))', t, t, t);
  end loop;
end $$;
