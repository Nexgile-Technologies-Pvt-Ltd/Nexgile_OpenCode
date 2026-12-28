-- FLW-10 (#2071): answers that somebody pinned for tries of a draft (apps/platform-api/src/studio/tries/pins.ts,
-- docs/agents/try-a-draft.md#pinned-answers). A step or a read of a system gives them again in the next try, without being done. They go
-- with the order of a try and nowhere else: no file of a project and no release has one.
--
-- studio_try_pins: user_id: whose tries have it; null: those of everybody in the project. The pins of a person hang on their membership, and
-- go when they leave. pin_encrypted: as JSON, encrypted with the organisation's key, what is pinned (a step of a workflow, by its place, or a
-- read of the package) and the answer. place_hash: the SHA-256 of what is pinned, because the place of a step can have a value of the data in
-- it: one answer for each place and holder. answered_at, from_try: when the try gave the answer, and which one it was; that try is deleted
-- after 30 days, and the pin stays. used_at: the last try that had it, or its making: a pin that no try had for 90 days is deleted.
-- pinned_by: who pinned it.
--
-- studio_tries.pins: how many pinned answers a try began with, for the list of tries.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, keys starting with org_id. Expand only: one new table, and a column with a default.
create table studio_try_pins (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  user_id uuid,
  place_hash bytea not null check (octet_length(place_hash) = 32),
  pin_encrypted bytea not null check (octet_length(pin_encrypted) <= 262144),
  bytes integer not null check (bytes between 1 and 102400),
  from_try uuid,
  answered_at timestamptz not null,
  pinned_by uuid references users(id) on delete set null,
  pinned_at timestamptz not null,
  used_at timestamptz not null,
  primary key (org_id, id),
  constraint studio_try_pins_place unique nulls not distinct (org_id, project_id, user_id, place_hash),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, from_try) references studio_tries (org_id, id) on delete set null (from_try)
);
create index studio_try_pins_person on studio_try_pins (org_id, user_id) where user_id is not null;
create index studio_try_pins_from on studio_try_pins (org_id, from_try) where from_try is not null;
create index studio_try_pins_pinned_by on studio_try_pins (pinned_by) where pinned_by is not null;
create index studio_try_pins_used on studio_try_pins (used_at);
alter table studio_try_pins enable row level security;
alter table studio_try_pins force row level security;
create policy org_isolation on studio_try_pins
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_try_pins as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_try_pins as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_try_pins as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_try_pins as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_tries add column pins integer not null default 0;
alter table studio_tries add constraint studio_tries_pins_check check (pins between 0 and 100) not valid;
alter table studio_tries validate constraint studio_tries_pins_check;
