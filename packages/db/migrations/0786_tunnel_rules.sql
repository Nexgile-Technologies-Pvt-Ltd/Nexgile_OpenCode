-- CLI-4 (#2373): SSH into a workspace, and its ports, from a person's own computer (apps/platform-api/src/modules/tunnels, docs/cloud/ssh.md).
--
-- tunnel_rules: whether people of the organisation may do that (is_on), and whether with SSH keys of their own instead of the ones that the program makes (own_keys).
-- Without a row they may, with the program's keys (TUNNEL_RULES in packages/platform-client). Who is connected is not kept here: the audit log has an entry for each.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: one new table.
create table tunnel_rules (
  org_id uuid primary key references organizations(id) on delete cascade,
  is_on boolean not null,
  own_keys boolean not null,
  revision integer not null default 1,
  updated_at timestamptz not null,
  updated_by uuid references users(id) on delete set null
);
create index tunnel_rules_updated_by on tunnel_rules (updated_by) where updated_by is not null;

alter table tunnel_rules enable row level security;
alter table tunnel_rules force row level security;
create policy org_isolation on tunnel_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tunnel_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tunnel_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on tunnel_rules as restrictive for select to nexgile_app using ((select public.guest_open()));
