-- MCH-8 (#2333): phones for the apps that workspaces build (docs/cloud/phone-apps.md, apps/platform-api/src/phones).
--
-- org_phone_licences: that a person of the organisation accepted the licence of Google's Android tools, which its workspaces fetch from then on. `licence` is
-- the date of the text. No row: nobody did, or they took it back; the audit log says who and when.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table org_phone_licences (
  org_id uuid primary key references organizations (id) on delete cascade,
  licence date not null,
  accepted_by uuid references users (id) on delete set null,
  accepted_at timestamptz not null
);
create index org_phone_licences_accepted_by_idx on org_phone_licences (accepted_by) where accepted_by is not null;

alter table org_phone_licences enable row level security;
alter table org_phone_licences force row level security;
create policy org_isolation on org_phone_licences using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_phone_licences as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_phone_licences as permissive for select to nexgile_backup using (true);
create policy guest_limit on org_phone_licences as restrictive for select to nexgile_app using ((select public.guest_open()));
