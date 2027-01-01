-- CTL-10 (#2390): what an installation for one organisation lets out, and which newer versions it heard of (apps/platform-api/src/modules/installation,
-- docs/cloud/single-customer.md).
--
-- org_outgoing: one row for each kind of outgoing connection that an administrator switched (OUTGOING_KINDS in packages/platform-client). Without a row the
-- kind is as the list of the installation says it (outgoing.ts). Where several organisations share the product, nothing reads or writes it.
-- org_update_looks: when the update service was asked last, and the versions that it named.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: two new tables.
create table org_outgoing (
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind ~ '^[a-z_]{1,40}$'),
  is_on boolean not null,
  changed_at timestamptz not null,
  changed_by uuid references users(id) on delete set null,
  primary key (org_id, kind)
);
create index org_outgoing_changed_by on org_outgoing (changed_by) where changed_by is not null;

create table org_update_looks (
  org_id uuid primary key references organizations(id) on delete cascade,
  asked_at timestamptz not null,
  is_answered boolean not null,
  versions jsonb not null default '[]' check (jsonb_typeof(versions) = 'array')
);

alter table org_outgoing enable row level security;
alter table org_outgoing force row level security;
create policy org_isolation on org_outgoing
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_outgoing as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_outgoing as permissive for select to nexgile_backup using (true);
create policy guest_limit on org_outgoing as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table org_update_looks enable row level security;
alter table org_update_looks force row level security;
create policy org_isolation on org_update_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_update_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_update_looks as permissive for select to nexgile_backup using (true);
create policy guest_limit on org_update_looks as restrictive for select to nexgile_app using ((select public.guest_open()));
