-- SGN-11 (#1085): a signature with a meaning, confirmed by signing in again
-- (apps/platform-api/src/specs/signatures, docs/specs/signatures.md).
--
-- user_sessions.proved_at: when the person proved who they are for this session, by our clock, as far as the way they signed in
-- says so; null when it does not (an identity provider that leaves out when it last asked). sign_in_method: that way. Null in a
-- session from before this migration, with which nobody signs: a signature always asks for a new sign-in.
--
-- approval_signing_requests: what somebody is about to sign (input: the approval as they chose it), from before they sign in
-- again until they sign. Rows go a day after they ended (specs.purge).
--
-- approval_signatures: the signature of an approval. printed_name, signed_for, meaning, signed_local, time_zone: as they are
-- printed on the page and in every file, whatever people are called later. version_id, text_sha256, contracts: the texts that
-- were signed. session_id: the sign-in it was given with, which gives no second one. seal: an HMAC of all of this, which shows a
-- row that somebody changed in the database; seal_key names its key.
--
-- Nobody changes or deletes a signature: the roles of the application may not, and the trigger refuses it to everybody else. Two
-- things happen to one: user_id becomes null with the account of the person, whose printed name stays, and a deleted
-- organisation takes its signatures with it. A spec or a project with a signature is not purged (specs/jobs.ts).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- area_limit (SGN-7) by the spec. Expand only: two nullable columns, two new tables.
alter table user_sessions add column proved_at timestamptz;
alter table user_sessions add column sign_in_method text;
alter table user_sessions add constraint user_sessions_sign_in_method_check check (sign_in_method in ('account', 'email_code', 'single_sign_on')) not valid;
alter table user_sessions validate constraint user_sessions_sign_in_method_check;

create table approval_signing_requests (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  phase text not null check (phase in ('requirements', 'bugfix', 'design', 'tasks')),
  user_id uuid not null references users (id) on delete cascade,
  as_guest boolean not null,
  meaning text not null check (char_length(meaning) between 1 and 80),
  input jsonb not null check (jsonb_typeof(input) = 'object'),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  return_to text not null check (char_length(return_to) between 1 and 2048),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  closed_at timestamptz,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index approval_signing_requests_spec_idx on approval_signing_requests (org_id, spec_id);
create index approval_signing_requests_project_idx on approval_signing_requests (org_id, project_id);
create index approval_signing_requests_user_idx on approval_signing_requests (user_id);
create index approval_signing_requests_expires_idx on approval_signing_requests (expires_at);

create table approval_signatures (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  phase text not null check (phase in ('requirements', 'bugfix', 'design', 'tasks')),
  approval_id uuid not null unique references spec_phase_approvals (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  printed_name text not null check (char_length(printed_name) between 1 and 200),
  guest_domain text check (char_length(guest_domain) between 1 and 255),
  signed_for text check (char_length(signed_for) between 1 and 200),
  meaning text not null check (char_length(meaning) between 1 and 80),
  signed_at timestamptz not null,
  signed_local text not null check (signed_local ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$'),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  method text not null check (method in ('account', 'email_code', 'single_sign_on')),
  proved_at timestamptz not null,
  session_id uuid not null unique,
  document_id uuid not null,
  version_id uuid not null references spec_document_versions (id) on delete cascade,
  revision bigint not null check (revision >= 1),
  text_sha256 text not null check (text_sha256 ~ '^[0-9a-f]{64}$'),
  contracts jsonb not null check (jsonb_typeof(contracts) = 'array'),
  seal bytea not null check (octet_length(seal) = 32),
  seal_key text not null check (seal_key ~ '^[0-9a-f]{16}$'),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index approval_signatures_spec_idx on approval_signatures (org_id, spec_id, signed_at);
create index approval_signatures_project_idx on approval_signatures (org_id, project_id);
create index approval_signatures_version_idx on approval_signatures (version_id);
create index approval_signatures_user_idx on approval_signatures (user_id) where user_id is not null;

do $$
declare t text;
begin
  foreach t in array array['approval_signing_requests', 'approval_signatures'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or spec_id in (select public.area_specs()))', t);
  end loop;
end $$;

-- The foreign keys that follow a deleted account or organisation run as the table's owner, not as these roles.
revoke update, delete, truncate on approval_signatures from nexgile_app, nexgile_system;

create function approval_signatures_keep() returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'DELETE' then
    -- a deleted organisation takes everything of it: its row is gone already when these go
    if exists (select 1 from public.organizations o where o.id = old.org_id) then
      raise exception 'a signature is not deleted' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if new.user_id is not null or to_jsonb(new) - 'user_id' is distinct from to_jsonb(old) - 'user_id' then
    raise exception 'a signature does not change' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function approval_signatures_keep() from public;
create trigger approval_signatures_keep before update or delete on approval_signatures for each row execute function approval_signatures_keep();
