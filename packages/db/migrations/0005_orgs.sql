-- PLT-04: organisations, members, invitations and slugs (apps/platform-api/src/modules/orgs, src/authz).
--
-- memberships, invitations and org_slugs follow the tenant convention (org_id first, row-level security enabled and
-- forced, the org_isolation policy). Two read paths go across organisations for the signed-in person only:
-- - memberships: a person's own memberships are readable through Db.withUser (the organisation switcher, /me);
-- - organizations: a person reads the organisations they are a member of (GET /api/v1/orgs).
-- users gains a read policy for the members of app.org_id, so a member list can show names (and, to owners and
-- admins, emails) inside Db.withOrg.
--
-- Invitation tokens are 32 random bytes; only their SHA-256 is stored. Finding an invitation by its token, before the
-- person is a member, is the system task invitations.lookup (apps/platform-api/src/SYSTEM_DB_USES.md).
--
-- Times that rules depend on (invitation expiry, slug reservations) are written by the service from its own clock,
-- so tests can move it; no rule here reads now().

alter table organizations
  add column created_by uuid references users(id),
  add column settings jsonb not null default '{}';

create table memberships (
  org_id uuid not null references organizations(id),
  user_id uuid not null references users(id),
  role text not null check (role in ('owner', 'admin', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  invited_by uuid references users(id),
  primary key (org_id, user_id)
);
-- Member lists are paged by (created_at, user_id); /me and the switcher read a person's memberships.
create index memberships_org_id_created_at_idx on memberships (org_id, created_at, user_id);
create index memberships_user_id_idx on memberships (user_id);
-- The last-owner rule locks the owner rows of one organisation.
create index memberships_owners_idx on memberships (org_id) where role = 'owner';
alter table memberships enable row level security;
alter table memberships force row level security;
create policy org_isolation on memberships
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy member_self on memberships for select
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

create policy org_member_read on organizations for select
  using (id in (select m.org_id from memberships m where m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

create policy org_members_read on users for select
  using (exists (select 1 from memberships m where m.user_id = users.id and m.org_id = nullif(current_setting('app.org_id', true), '')::uuid));

create table invitations (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  email citext not null check (length(email) <= 320),
  role text not null check (role in ('admin', 'editor', 'viewer')),
  token_hash bytea not null unique check (length(token_hash) = 32),
  invited_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users(id),
  revoked_at timestamptz
);
-- One open invitation per email and organisation (a new one replaces it).
create unique index invitations_open_email_key on invitations (org_id, email) where accepted_at is null and revoked_at is null;
create index invitations_org_id_created_at_idx on invitations (org_id, created_at, id);
-- invitations.cleanup deletes invitations closed or expired more than 30 days ago.
create index invitations_expires_at_idx on invitations (expires_at);
alter table invitations enable row level security;
alter table invitations force row level security;
create policy org_isolation on invitations
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Every slug in use, and slugs given up by a rename, which stay reserved for 30 days after released_at. The primary
-- key makes a slug unique across organisations whatever row-level security shows.
create table org_slugs (
  slug text primary key check (length(slug) between 3 and 40),
  org_id uuid not null references organizations(id),
  released_at timestamptz
);
create index org_slugs_org_id_idx on org_slugs (org_id);
create index org_slugs_released_at_idx on org_slugs (released_at) where released_at is not null;
alter table org_slugs enable row level security;
alter table org_slugs force row level security;
create policy org_isolation on org_slugs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Organisations that exist before this migration keep their slug.
insert into org_slugs (slug, org_id) select slug, id from organizations on conflict do nothing;
