-- CWK-4: how the change of a cloud run was tried out in the running application (apps/platform-api/src/handoff/tries.ts): an agent that
-- knows the "Done when" lines and nothing of the change says for each of them whether it holds.
--
-- work_item_run_tries: the last try of each round. `time` is which one it was in the round. `lines` holds, for each line, its number, its
-- words, the result, a sentence and the second of the recording; `extras` the same for what a user would do wrong; `refused` the hosts
-- outside the workspace that the application asked for and did not get. Sentences are an agent's, with secrets masked. `recorded_at`:
-- the results are kept as runs of the test cases of these lines (or there was none to keep). `told_key`: which try, of which pull
-- request, its first lines tell.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Rows go with their run. Expand only.

create table work_item_run_tries (
  org_id uuid not null references organizations(id) on delete cascade,
  run_id uuid not null,
  round int not null check (round between 1 and 100),
  time int not null check (time between 1 and 100),
  state text not null check (state in ('tried', 'not_started', 'not_tried')),
  kind text not null check (kind in ('web', 'api', 'command')),
  why text check (char_length(why) between 1 and 300),
  lines jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array' and octet_length(lines::text) <= 100000),
  extras jsonb not null default '[]'::jsonb check (jsonb_typeof(extras) = 'array' and octet_length(extras::text) <= 20000),
  phone boolean not null default false,
  refused jsonb not null default '[]'::jsonb check (jsonb_typeof(refused) = 'array' and octet_length(refused::text) <= 10000),
  recording_seconds int check (recording_seconds >= 0),
  tried_at timestamptz not null,
  recorded_at timestamptz,
  told_key text check (char_length(told_key) between 1 and 100),
  updated_at timestamptz not null default now(),
  primary key (org_id, run_id, round),
  foreign key (org_id, run_id) references work_item_runs (org_id, id) on delete cascade
);
alter table work_item_run_tries enable row level security;
alter table work_item_run_tries force row level security;
create policy org_isolation on work_item_run_tries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_run_tries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_run_tries as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_run_tries as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.work_item_runs r where r.org_id = work_item_run_tries.org_id and r.id = work_item_run_tries.run_id));
