-- RDY-7 (#2133): the copies of a Runtime that Nexgile runs, and what is done with them (apps/platform-api/src/studio/hosted/real/copies, docs/agents/hosted-runtime.md#backups-and-restore).
--
-- studio_hosted gets: space_id: the volume of now; null: the one that has the id of the row, as from the beginning. begins: the copy that the next machine brings back before it begins, until it has done so.
--   copies_at: its second place is there. copies_chain, copied_until: the line of the log that is copied now, and until when everything is in the second place. copies_problem: why it is not.
--   copies_looked_at: when it was looked last whether the time of a copy is over. window_day (0 is Sunday), window_hour, window_zone: when it is updated.
--
-- studio_hosted_copies: each whole copy of its database. chain, from_file, to_file: the part of the log without which it cannot be used; until_at: how far the log after it went, once another line began.
--   `deleted` when its time was over and the place said that nothing of it is left. The row stays as the proof.
--
-- studio_hosted_restores: each time that a copy is brought back. The id is also that of its volume. kind: `tried` (each month, whether a copy is whole), `update` (the new version beside the old one), `asked` (people
--   wanted it) and `lost` (the volume was). copy_id, point_id, to_kind, to_at: from which copy, and until when. state: `asked` until a second person said yes; `making`; `ready` to be looked at, until until_at;
--   `using` while it takes the place of the running one; then `done`, `failed`, `thrown`, `refused`, `withdrawn` or `expired`. label: the first part of its own address. machine_id … door_encrypted: as in studio_hosted.
--   moment: the one that its database has. result: numbers, and names of tables of ours. old_space: the volume of before, which stays until old_space_until. space_gone_at: nothing of its own volume is left.
--
-- studio_hosted_updates: each change of the version. state: `announced` until begins_at; `copying`, `checking` (beside the running one), `changing`; then `done`, `failed` (the check said no, and nothing was changed),
--   `back` (the new one did not work, and the one of before works again) or `withdrawn`. held_ms: so long whoever came had to wait. needs_ms: so long the change of the tables took beside it.
--
-- studio_hosted_exports: everything of the customer in one file, while the Runtime goes on. The file is deleted at delete_at, the row stays.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id. Expand only: columns that may be empty, and four
-- new tables.
alter table studio_hosted
  add column space_id uuid,
  add column begins jsonb check (jsonb_typeof(begins) = 'object' and octet_length(begins::text) <= 2048),
  add column copies_at timestamptz,
  add column copies_chain uuid,
  add column copied_until timestamptz,
  add column copies_problem text check (copies_problem ~ '^[a-z][a-z_]{0,59}$'),
  add column copies_looked_at timestamptz,
  add column window_day smallint not null default 0 check (window_day between 0 and 6),
  add column window_hour smallint not null default 2 check (window_hour between 0 and 23),
  add column window_zone text not null default 'UTC' check (length(window_zone) between 1 and 100);

create table studio_hosted_copies (
  id uuid not null,
  org_id uuid not null,
  hosted_id uuid not null,
  why text not null check (why in ('daily', 'update', 'restore')),
  state text not null default 'making' check (state in ('making', 'made', 'failed', 'deleted')),
  began_at timestamptz not null,
  made_at timestamptz,
  chain uuid,
  from_file text check (from_file ~ '^[0-9A-F]{24}$'),
  to_file text check (to_file ~ '^[0-9A-F]{24}$'),
  moment timestamptz,
  until_at timestamptz,
  bytes bigint check (bytes >= 0),
  rows bigint check (rows >= 0),
  version text check (length(version) between 1 and 60),
  deleted_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check (state <> 'made' or (chain is not null and from_file is not null and to_file is not null and moment is not null and bytes is not null and made_at is not null)),
  check ((state = 'deleted') = (deleted_at is not null))
);
create index studio_hosted_copies_newest on studio_hosted_copies (org_id, hosted_id, began_at desc);
-- One at a time.
create unique index studio_hosted_copies_making on studio_hosted_copies (org_id, hosted_id) where state = 'making';

create table studio_hosted_updates (
  id uuid not null,
  org_id uuid not null,
  hosted_id uuid not null,
  state text not null default 'announced' check (state in ('announced', 'copying', 'checking', 'changing', 'done', 'failed', 'back', 'withdrawn')),
  from_image text not null check (length(from_image) <= 500),
  to_image text not null check (length(to_image) between 1 and 500),
  from_version text check (length(from_version) between 1 and 60),
  to_version text not null check (length(to_version) between 1 and 60),
  is_security boolean not null default false,
  announced_at timestamptz not null,
  begins_at timestamptz not null,
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz,
  copy_id uuid,
  check_id uuid,
  begun_at timestamptz,
  changed_at timestamptz,
  ended_at timestamptz,
  held_ms integer check (held_ms >= 0),
  needs_ms integer check (needs_ms >= 0),
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  result jsonb check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 16384),
  tries integer not null default 0 check (tries >= 0),
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check ((state in ('done', 'failed', 'back', 'withdrawn')) = (ended_at is not null))
);
create index studio_hosted_updates_newest on studio_hosted_updates (org_id, hosted_id, announced_at desc);
create unique index studio_hosted_updates_open on studio_hosted_updates (org_id, hosted_id) where ended_at is null;
create index studio_hosted_updates_asked_by on studio_hosted_updates (asked_by) where asked_by is not null;

create table studio_hosted_restores (
  id uuid not null,
  org_id uuid not null,
  hosted_id uuid not null,
  kind text not null check (kind in ('tried', 'update', 'asked', 'lost')),
  state text not null check (state in ('asked', 'making', 'ready', 'using', 'done', 'failed', 'thrown', 'refused', 'withdrawn', 'expired')),
  copy_id uuid not null,
  point_id uuid not null,
  to_kind text not null check (to_kind in ('point', 'at', 'end')),
  to_at timestamptz,
  image text not null check (length(image) <= 500),
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  reason text not null default '' check (length(reason) <= 500),
  confirmed_by uuid references users(id) on delete set null,
  confirmed_at timestamptz,
  ended_by uuid references users(id) on delete set null,
  ended_at timestamptz,
  begun_at timestamptz,
  ready_at timestamptz,
  until_at timestamptz,
  label text check (label ~ '^[a-z0-9]{20}$'),
  machine_id uuid,
  machine_ref text check (length(machine_ref) between 1 and 200),
  machine_url text check (length(machine_url) between 1 and 500),
  machine_since timestamptz,
  door_encrypted bytea check (octet_length(door_encrypted) <= 4096),
  phase text check (phase ~ '^[a-z][a-z_]{0,59}$'),
  done bigint not null default 0 check (done >= 0),
  whole bigint not null default 0 check (whole >= 0),
  moment timestamptz,
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  tries integer not null default 0 check (tries >= 0),
  result jsonb check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 65536),
  old_space uuid,
  old_space_until timestamptz,
  space_gone_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check ((to_kind = 'at') = (to_at is not null)),
  check ((state in ('done', 'failed', 'thrown', 'refused', 'withdrawn', 'expired')) = (ended_at is not null)),
  check (old_space is null or old_space_until is not null)
);
create index studio_hosted_restores_newest on studio_hosted_restores (org_id, hosted_id, asked_at desc);
-- Of each kind one at a time.
create unique index studio_hosted_restores_open on studio_hosted_restores (org_id, hosted_id, kind) where ended_at is null;
create unique index studio_hosted_restores_label on studio_hosted_restores (label) where label is not null;
create index studio_hosted_restores_machine on studio_hosted_restores (machine_id) where machine_id is not null;
create index studio_hosted_restores_asked_by on studio_hosted_restores (asked_by) where asked_by is not null;
create index studio_hosted_restores_confirmed_by on studio_hosted_restores (confirmed_by) where confirmed_by is not null;
create index studio_hosted_restores_ended_by on studio_hosted_restores (ended_by) where ended_by is not null;

create table studio_hosted_exports (
  id uuid not null,
  org_id uuid not null,
  hosted_id uuid not null,
  state text not null default 'making' check (state in ('making', 'made', 'failed', 'deleted')),
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  made_at timestamptz,
  bytes bigint check (bytes >= 0),
  files integer check (files >= 0),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  tries integer not null default 0 check (tries >= 0),
  delete_at timestamptz,
  deleted_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check (state <> 'made' or (made_at is not null and bytes is not null and files is not null and sha256 is not null and delete_at is not null)),
  check ((state = 'deleted') = (deleted_at is not null))
);
create index studio_hosted_exports_newest on studio_hosted_exports (org_id, hosted_id, asked_at desc);
create unique index studio_hosted_exports_making on studio_hosted_exports (org_id, hosted_id) where state = 'making';
create index studio_hosted_exports_asked_by on studio_hosted_exports (asked_by) where asked_by is not null;

alter table studio_hosted_copies enable row level security;
alter table studio_hosted_copies force row level security;
create policy org_isolation on studio_hosted_copies
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_copies as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_copies as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_copies as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_hosted_updates enable row level security;
alter table studio_hosted_updates force row level security;
create policy org_isolation on studio_hosted_updates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_updates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_updates as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_updates as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_hosted_restores enable row level security;
alter table studio_hosted_restores force row level security;
create policy org_isolation on studio_hosted_restores
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_restores as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_restores as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_restores as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_hosted_exports enable row level security;
alter table studio_hosted_exports force row level security;
create policy org_isolation on studio_hosted_exports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_exports as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_exports as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_exports as restrictive for select to nexgile_app using ((select public.guest_open()));
