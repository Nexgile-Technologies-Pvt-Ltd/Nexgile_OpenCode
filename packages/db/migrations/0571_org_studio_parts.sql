-- RDY-1 (#2127): what an organisation chose about the new parts of Studio (docs/agents/new-parts.md, apps/platform-api/src/studio/parts). Nexgile opens
-- a part for it (`feature_flags.rules`), and its Owners and Admins turn it on and off.
--
-- org_studio_parts: one row for each part about which somebody said something. `part`: its three letters, as in the flag `studio.gaps.<part>`. `is_on`:
-- what they chose last, null while nobody chose. `number` counts the choices, so that two people do not write over each other. `reason`: why, as they
-- wrote it. `asked_at`, `asked_by` and `asked_for`: somebody asks Nexgile to open the part, and what they want to do with it; null again once it is open.
-- Nothing of what was made with a part is deleted when it goes off.
--
-- Every instance reads the choices with the rules of the flags (`Db.system('flags')`). Everybody in the organisation reads its rows.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table org_studio_parts (
  org_id uuid not null references organizations (id) on delete cascade,
  part text not null check (part ~ '^[a-z]{3}$'),
  is_on boolean,
  number integer not null default 0 check (number >= 0),
  reason text check (char_length(reason) between 1 and 200),
  turned_by uuid references users (id) on delete set null,
  turned_at timestamptz,
  asked_for text check (char_length(asked_for) between 1 and 500),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz,
  primary key (org_id, part),
  check ((is_on is null) = (number = 0) and (is_on is null) = (turned_at is null) and (is_on is null) = (reason is null)),
  check ((asked_at is null) = (asked_for is null) and (asked_at is not null or asked_by is null))
);
create index org_studio_parts_turned_by_idx on org_studio_parts (turned_by) where turned_by is not null;
create index org_studio_parts_asked_by_idx on org_studio_parts (asked_by) where asked_by is not null;

alter table org_studio_parts enable row level security;
alter table org_studio_parts force row level security;
create policy org_isolation on org_studio_parts using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_studio_parts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_studio_parts as permissive for select to nexgile_backup using (true);
create policy guest_limit on org_studio_parts as restrictive for select to nexgile_app using ((select public.guest_open()));
