-- One step of an organisation's setup handed over to a colleague (apps/platform-api/src/modules/setup-handovers/,
-- docs/cloud/setup.md): the company sign-in, the Git host, or the limits and policies.
--
-- setup_handovers: like `invitations`: 32 random bytes in the link, stored as their SHA-256, 7 days. It makes nobody a member.
-- Whoever accepted it (`accepted_by`) may call the routes of its step (authz/handover-routes.ts) until `expires_at`, unless it was
-- taken back (`revoked_at`). At most one of a step is open; handing the step to somebody else takes it from the first.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- Expand only: a new table.
create table setup_handovers (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  step text not null check (step in ('sign_in', 'git', 'limits')),
  email citext not null check (length(email) <= 320),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  handed_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users(id) on delete set null,
  revoked_at timestamptz,
  unique (org_id, id)
);
create unique index setup_handovers_open_key on setup_handovers (org_id, step) where revoked_at is null;
create index setup_handovers_expires_idx on setup_handovers (expires_at);
create index setup_handovers_handed_by_idx on setup_handovers (handed_by) where handed_by is not null;
create index setup_handovers_accepted_by_idx on setup_handovers (accepted_by) where accepted_by is not null;

alter table setup_handovers enable row level security;
alter table setup_handovers force row level security;
create policy org_isolation on setup_handovers using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on setup_handovers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on setup_handovers as permissive for select to nexgile_backup using (true);

-- What was handed over to the signed-in person and is open now, in every organisation (`Db.withUser`): they are no member, so
-- the policies show them neither the row nor the organisation's name.
create function my_setup_handovers() returns table (id uuid, org_id uuid, slug text, org_name text, step text, asked_by text, expires_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select h.id, h.org_id, o.slug::text, o.name, h.step, nullif(btrim(u.display_name), ''), h.expires_at
  from public.setup_handovers h
  join public.organizations o on o.id = h.org_id and o.deleted_at is null and o.suspended_at is null and not o.personal
  left join public.users u on u.id = h.handed_by and u.deleted_at is null
  where h.accepted_by = nullif(current_setting('app.user_id', true), '')::uuid and h.revoked_at is null and h.expires_at > now()
  order by h.expires_at, h.id limit 200
$$;
revoke execute on function my_setup_handovers() from public;
grant execute on function my_setup_handovers() to nexgile_app;
