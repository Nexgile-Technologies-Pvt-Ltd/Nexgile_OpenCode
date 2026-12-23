-- SGN-2 (#1069): guests of an organisation: people outside it who read, comment on or approve chosen documents
-- (apps/platform-api/src/specs/guests/; docs/adr/0025-guests.md, docs/specs/guests.md).
--
-- org_guests: one row for each stay of a person as a guest of an organisation. It is not a membership: every rule that
-- asks for a membership refuses them as before. `email_domain` is the mail domain they accepted with (shown beside
-- their approvals, and what "end all of a domain" goes by). A stay that ended keeps its row (`end_reason`), so the list
-- of who had access stays; a person who comes back gets a new row.
--
-- org_guest_grants: what a guest may see: one document, or one spec with its documents (`role`), until `ends_at`. A
-- grant of an invitation that is not accepted has no `guest_id` yet and gives nothing.
--
-- guest_invitations: like `invitations`: 32 random bytes, stored as their SHA-256, 7 days, one use.
--
-- org_guest_settings: guests on or off, the mail domains they may have, and whether they may come in while the
-- organisation demands its own sign-in. No row: on, every domain, not beside an enforced sign-in.
--
-- org_guest_reads: that a guest read a document on a day, so the audit log gets one entry a document and day.
--
-- spec_phase_approvals.guest_domain, signed_name: an approval a guest gave, with the name it was signed with.
--
-- A guest's own transaction (`Db.withGuest`) sets `app.guest_org_id` and `app.guest_user_id` and never `app.org_id`, so
-- the `org_isolation` policy of every table, today's and tomorrow's, shows a guest nothing. The `guest_read` policies
-- below open the few tables a guest reads, for the rows of the documents `guest_documents()` answers, and only to read.
-- What a guest writes (a comment, an approval) goes through the same functions as a member's, after the check.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies. Expand only: new tables, new nullable columns, new policies.
create table org_guests (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  email_domain text not null check (char_length(email_domain) between 1 and 255 and email_domain = lower(email_domain)),
  invited_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  ended_at timestamptz,
  ended_by uuid references users(id) on delete set null,
  end_reason text check (end_reason in ('ended', 'expired', 'member')),
  check ((ended_at is null) = (end_reason is null)),
  unique (org_id, id)
);
create unique index org_guests_open_key on org_guests (org_id, user_id) where ended_at is null;
create index org_guests_org_idx on org_guests (org_id, created_at desc, id desc);
create index org_guests_user_idx on org_guests (user_id);
create index org_guests_invited_by_idx on org_guests (invited_by) where invited_by is not null;
create index org_guests_ended_by_idx on org_guests (ended_by) where ended_by is not null;

create table guest_invitations (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  email citext not null check (length(email) <= 320),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  message text check (char_length(message) between 1 and 500),
  invited_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users(id) on delete set null,
  revoked_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index guest_invitations_org_idx on guest_invitations (org_id, created_at desc, id desc);
create index guest_invitations_open_email_idx on guest_invitations (org_id, email) where accepted_at is null and revoked_at is null;
create index guest_invitations_project_idx on guest_invitations (org_id, project_id);
create index guest_invitations_expires_idx on guest_invitations (expires_at);
create index guest_invitations_invited_by_idx on guest_invitations (invited_by) where invited_by is not null;
create index guest_invitations_accepted_by_idx on guest_invitations (accepted_by) where accepted_by is not null;

create table org_guest_grants (
  id uuid primary key,
  org_id uuid not null,
  guest_id uuid,
  invitation_id uuid,
  project_id uuid not null,
  spec_id uuid,
  document_id uuid,
  role text not null check (role in ('viewer', 'commenter', 'approver')),
  ends_at timestamptz not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  ended_at timestamptz,
  ended_by uuid references users(id) on delete set null,
  constraint org_guest_grants_target_check check ((spec_id is null) <> (document_id is null)),
  check (guest_id is not null or invitation_id is not null),
  foreign key (org_id, guest_id) references org_guests (org_id, id) on delete cascade,
  foreign key (org_id, invitation_id) references guest_invitations (org_id, id) on delete set null (invitation_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create unique index org_guest_grants_spec_key on org_guest_grants (org_id, guest_id, spec_id) where ended_at is null and guest_id is not null and spec_id is not null;
create unique index org_guest_grants_document_key on org_guest_grants (org_id, guest_id, document_id) where ended_at is null and guest_id is not null and document_id is not null;
create index org_guest_grants_guest_idx on org_guest_grants (org_id, guest_id) where guest_id is not null;
create index org_guest_grants_invitation_idx on org_guest_grants (org_id, invitation_id) where invitation_id is not null;
create index org_guest_grants_project_idx on org_guest_grants (org_id, project_id);
create index org_guest_grants_spec_idx on org_guest_grants (org_id, spec_id) where spec_id is not null;
create index org_guest_grants_document_idx on org_guest_grants (org_id, document_id) where document_id is not null;
create index org_guest_grants_ends_idx on org_guest_grants (ends_at) where ended_at is null;
create index org_guest_grants_created_by_idx on org_guest_grants (created_by) where created_by is not null;
create index org_guest_grants_ended_by_idx on org_guest_grants (ended_by) where ended_by is not null;

create table org_guest_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  enabled boolean not null default true,
  allowed_domains text[] not null default '{}' check (cardinality(allowed_domains) <= 50),
  allow_with_sso boolean not null default false,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null
);
create index org_guest_settings_updated_by_idx on org_guest_settings (updated_by) where updated_by is not null;

create table org_guest_reads (
  org_id uuid not null,
  guest_id uuid not null,
  document_id uuid not null,
  day date not null,
  primary key (org_id, guest_id, document_id, day),
  foreign key (org_id, guest_id) references org_guests (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index org_guest_reads_document_idx on org_guest_reads (org_id, document_id);
create index org_guest_reads_day_idx on org_guest_reads (day);

alter table spec_phase_approvals add column guest_domain text;
alter table spec_phase_approvals add column signed_name text;
alter table spec_phase_approvals add constraint spec_phase_approvals_guest_check
  check ((guest_domain is null or char_length(guest_domain) between 1 and 255) and (signed_name is null or char_length(signed_name) between 1 and 200)) not valid;
alter table spec_phase_approvals validate constraint spec_phase_approvals_guest_check;

do $$
declare t text;
begin
  foreach t in array array['org_guests', 'guest_invitations', 'org_guest_grants', 'org_guest_settings', 'org_guest_reads'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;

-- The one rule of who is a guest now: the stays of a person whose organisation lets them in, in every organisation
-- (`p_org` null) or in one. A member is never a guest of their own organisation. Not for the service to call: the
-- functions below say whose rows a transaction may ask about.
create function guest_stays_of(p_org uuid, p_user uuid) returns table (org_id uuid, user_id uuid, guest_id uuid, email_domain text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select g.org_id, g.user_id, g.id, g.email_domain
  from public.org_guests g
  join public.organizations o on o.id = g.org_id and o.deleted_at is null and o.suspended_at is null
  join public.users u on u.id = g.user_id and u.deleted_at is null and u.disabled_at is null
  left join public.org_guest_settings s on s.org_id = g.org_id
  where g.user_id = p_user and (p_org is null or g.org_id = p_org)
    and g.ended_at is null
    and coalesce(s.enabled, true)
    and (coalesce(cardinality(s.allowed_domains), 0) = 0 or g.email_domain = any(s.allowed_domains))
    and (coalesce(s.allow_with_sso, false)
      or not exists (select 1 from public.org_identity_providers p where p.org_id = g.org_id and p.state = 'active' and p.enforced))
    and not exists (select 1 from public.memberships m where m.org_id = g.org_id and m.user_id = g.user_id)
$$;

-- The stay a transaction may ask about: of `p_user` in an organisation's own transaction, and of nobody but the guest
-- themselves in a guest's.
create function guest_stay(p_user uuid default null) returns table (org_id uuid, user_id uuid, guest_id uuid, email_domain text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select s.org_id, s.user_id, s.guest_id, s.email_domain
  from (select nullif(current_setting('app.org_id', true), '')::uuid as org_id, nullif(current_setting('app.guest_org_id', true), '')::uuid as guest_org_id) c
  cross join lateral public.guest_stays_of(
    coalesce(c.org_id, c.guest_org_id),
    case when c.org_id is null then nullif(current_setting('app.guest_user_id', true), '')::uuid else p_user end) s
  where coalesce(c.org_id, c.guest_org_id) is not null
$$;

-- The organisations the signed-in person is a guest of now (`Db.withUser`).
create function guest_orgs() returns table (org_id uuid, guest_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select s.org_id, s.guest_id from public.guest_stays_of(null, nullif(current_setting('app.user_id', true), '')::uuid) s
$$;

-- The live documents a guest may see now, each with the highest role a grant gives on it. Not for the service to call,
-- like `guest_stays_of`.
create function guest_documents_of(p_org uuid, p_user uuid)
  returns table (org_id uuid, document_id uuid, project_id uuid, spec_id uuid, kind text, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct on (d.id) d.org_id, d.id, d.project_id, d.spec_id, d.kind, gr.role, g.guest_id, g.email_domain, gr.ends_at
  from public.guest_stays_of(p_org, p_user) g
  join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.guest_id and gr.ended_at is null and gr.ends_at > now()
  join public.spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
  -- two index reads a grant, not one join with `or`: that one reads every document of the project for every grant
  cross join lateral (
    select x.* from public.spec_documents x where x.org_id = gr.org_id and x.id = gr.document_id
    union all
    select x.* from public.spec_documents x where x.org_id = gr.org_id and x.spec_id = gr.spec_id) d
  left join public.specs s on s.org_id = d.org_id and s.id = d.spec_id
  where d.project_id = gr.project_id and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
  order by d.id, case gr.role when 'approver' then 3 when 'commenter' then 2 else 1 end desc, gr.ends_at desc
$$;

-- Those of the guest a transaction may ask about (`guest_stay`).
create function guest_documents(p_user uuid default null)
  returns table (document_id uuid, project_id uuid, spec_id uuid, kind text, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select d.document_id, d.project_id, d.spec_id, d.kind, d.role, d.guest_id, d.email_domain, d.ends_at
  from (select g.org_id, g.user_id from public.guest_stay(p_user) g) s cross join lateral public.guest_documents_of(s.org_id, s.user_id) d
$$;

-- Those of the signed-in person in every organisation (`Db.withUser`): which of their notifications they still see.
create function guest_own_documents() returns table (org_id uuid, document_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select d.org_id, d.document_id from public.guest_documents_of(null, nullif(current_setting('app.user_id', true), '')::uuid) d
$$;

-- The people a guest sees the names of: themselves, who invited them, and who wrote or approved in what they may see.
create function guest_people() returns table (user_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  with docs as materialized (select document_id, spec_id, kind from public.guest_documents()),
    stay as materialized (select org_id, user_id, guest_id from public.guest_stay())
  select s.user_id from stay s
  union select g.invited_by from stay s join public.org_guests g on g.id = s.guest_id
  union select gr.created_by from stay s join public.org_guest_grants gr on gr.org_id = s.org_id and gr.guest_id = s.guest_id
  union select x.person from docs d join public.spec_comment_threads t on t.document_id = d.document_id
    cross join lateral (values (t.created_by), (t.resolved_by), (t.rated_by)) x (person)
  union select c.author_user_id from docs d join public.spec_comment_threads t on t.document_id = d.document_id join public.spec_comments c on c.thread_id = t.id
  union select a.user_id from docs d join public.spec_phase_approvals a on a.spec_id = d.spec_id and a.phase = d.kind
$$;

revoke execute on function guest_stays_of(uuid, uuid), guest_stay(uuid), guest_orgs(), guest_documents_of(uuid, uuid), guest_documents(uuid), guest_own_documents(), guest_people() from public;
grant execute on function guest_stay(uuid), guest_orgs(), guest_documents(uuid), guest_own_documents(), guest_people() to nexgile_app;

-- A guest reads their own stay and grants, their organisation's name, and the documents with what belongs to them.
create policy guest_self on org_guests for select using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy guest_read on org_guests for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and id in (select g.guest_id from guest_stay() g));
create policy guest_read on org_guest_grants for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and ended_at is null and guest_id in (select g.guest_id from guest_stay() g));
create policy guest_read on organizations for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and id in (select g.org_id from guest_stay() g));
create policy guest_read on users for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and id in (select p.user_id from guest_people() p));
create policy guest_read on spec_documents for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and id in (select d.document_id from guest_documents() d));
create policy guest_read on specs for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and id in (select d.spec_id from guest_documents() d));
create policy guest_read on spec_comment_threads for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and document_id in (select d.document_id from guest_documents() d));
create policy guest_read on spec_comments for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and thread_id in (select t.id from spec_comment_threads t));
create policy guest_read on spec_comment_reads for select
  using (user_id = nullif(current_setting('app.guest_user_id', true), '')::uuid and thread_id in (select t.id from spec_comment_threads t));
create policy guest_read on spec_attachments for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and document_id in (select d.document_id from guest_documents() d));
create policy guest_read on spec_phase_approvals for select
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and (spec_id, phase) in (select d.spec_id, d.kind from guest_documents() d));

-- Whoever becomes a member, by an invitation, a sign-in through the organisation's identity provider or any later way, is
-- no guest any more from that moment: what they wrote and approved stays theirs.
create function memberships_end_guest() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.org_guest_grants gr set ended_at = now()
    where gr.org_id = new.org_id and gr.ended_at is null
      and gr.guest_id in (select g.id from public.org_guests g where g.org_id = new.org_id and g.user_id = new.user_id and g.ended_at is null);
  update public.org_guests g set ended_at = now(), end_reason = 'member' where g.org_id = new.org_id and g.user_id = new.user_id and g.ended_at is null;
  return null;
end
$$;
revoke all on function memberships_end_guest() from public;
create trigger memberships_end_guest after insert on memberships for each row execute function memberships_end_guest();

-- The names of an organisation's guests, for its members (their comments, their approvals, the list of guests).
create policy org_guests_read on users for select
  using (exists (select 1 from org_guests g where g.user_id = users.id and g.org_id = nullif(current_setting('app.org_id', true), '')::uuid));

-- Plans limit the number of guests, apart from the members (docs/cloud/usage-and-quotas.md).
update plans set limits = limits || '{"guests.max": 100}'::jsonb where id = 'default' and not limits ? 'guests.max';
