-- SCP-3 (#1050): change requests of a project (apps/platform-api/src/specs/change-requests/, docs/specs/change-requests.md).
--
-- change_requests: one row per request, CR-<number> in its project: what somebody wants changed after the scope was
-- agreed, its effect, its cost and the decision. `state`: `draft`, `in_review` (sent for decision), `decided`, `done`
-- (an accepted one whose change is made). `places` are the places of the documents it changes, named by a person;
-- `suggestion_ids` the suggestions it would accept; `release_id` the frozen version it is measured against, whose name
-- is kept. `policy` is the rule it is decided by, as the project had it when it was sent, or the one outside person
-- who decides (`outside_user_id`, with the name and mail domain they had then). `effect` is what the change touches,
-- worked out when it was sent: keys, titles and states, never a document's text.
--
-- change_request_decisions: what each person said, in which step, with their reason.
--
-- After the decision a request does not change, whatever code asks for it: the trigger refuses it. Two things go on:
-- an accepted request becomes `done`, and a deleted account, release or request it was copied from is set to null. A
-- decided request is deleted with its project only.
--
-- spec_phase_reopens.change_request_id, urgent_fix_id: the request or the urgent fix (IMP-5) a phase was reopened for.
--
-- The project's settings (whether a reopen after a frozen version needs an accepted request, and which approval
-- template decides) are `spec_projects.settings.changeRequests`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Rows go with their project. Expand only.
create table change_requests (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  number integer not null check (number >= 1),
  state text not null default 'draft' check (state in ('draft', 'in_review', 'decided', 'done')),
  title text not null check (char_length(title) between 1 and 200),
  asked_by text check (char_length(asked_by) between 1 and 200),
  why text check (char_length(why) between 1 and 4000),
  what text check (char_length(what) between 1 and 8000),
  places jsonb not null default '[]'::jsonb check (jsonb_typeof(places) = 'array' and octet_length(places::text) <= 131072),
  suggestion_ids uuid[] not null default '{}' check (cardinality(suggestion_ids) <= 200),
  release_id uuid,
  release_name text check (char_length(release_name) between 1 and 100),
  effort_days numeric(8, 2) check (effort_days >= 0),
  cost numeric(14, 2) check (cost >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  new_date date,
  date_stays boolean not null default false,
  risk text check (char_length(risk) between 1 and 4000),
  policy jsonb check (policy is null or (jsonb_typeof(policy) = 'object' and octet_length(policy::text) <= 65536)),
  outside_user_id uuid references users(id) on delete set null,
  outside_name text check (char_length(outside_name) between 1 and 200),
  outside_domain text check (char_length(outside_domain) between 1 and 255),
  effect jsonb check (effect is null or (jsonb_typeof(effect) = 'object' and octet_length(effect::text) <= 1048576)),
  sent_by uuid references users(id) on delete set null,
  sent_at timestamptz,
  decision text check (decision in ('accepted', 'refused', 'postponed')),
  decided_at timestamptz,
  done_by uuid references users(id) on delete set null,
  done_at timestamptz,
  copied_from uuid,
  version integer not null default 1 check (version >= 1),
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, project_id, number),
  check ((cost is null) = (currency is null)),
  check (new_date is null or not date_stays),
  check ((state = 'draft') = (sent_at is null) and (state = 'draft') = (policy is null) and (state = 'draft') = (effect is null)),
  check ((state in ('decided', 'done')) = (decision is not null) and (decision is null) = (decided_at is null)),
  check ((state = 'done') = (done_at is not null) and (state <> 'done' or decision = 'accepted')),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, release_id) references spec_releases (org_id, id) on delete set null (release_id),
  foreign key (org_id, copied_from) references change_requests (org_id, id) on delete set null (copied_from)
);
create index change_requests_state_idx on change_requests (org_id, project_id, state, number desc);
create index change_requests_release_idx on change_requests (org_id, release_id) where release_id is not null;
create index change_requests_copied_from_idx on change_requests (org_id, copied_from) where copied_from is not null;
create index change_requests_outside_idx on change_requests (org_id, outside_user_id) where outside_user_id is not null;
create index change_requests_outside_user_idx on change_requests (outside_user_id) where outside_user_id is not null;
create index change_requests_sent_by_idx on change_requests (sent_by) where sent_by is not null;
create index change_requests_done_by_idx on change_requests (done_by) where done_by is not null;
create index change_requests_created_by_idx on change_requests (created_by) where created_by is not null;

create table change_request_decisions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  request_id uuid not null,
  step_id text not null check (char_length(step_id) between 1 and 64),
  -- The step as it was called; null for a rule without steps.
  step_name text check (char_length(step_name) between 1 and 60),
  decision text not null check (decision in ('accepted', 'refused', 'postponed')),
  reason text not null check (char_length(reason) between 1 and 2000),
  user_id uuid references users(id) on delete set null,
  -- An outside person's mail domain, and the name they decided with.
  guest_domain text check (char_length(guest_domain) between 1 and 255),
  signed_name text check (char_length(signed_name) between 1 and 200),
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  created_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, request_id) references change_requests (org_id, id) on delete cascade
);
create index change_request_decisions_request_idx on change_request_decisions (org_id, request_id, created_at, id);
create index change_request_decisions_project_idx on change_request_decisions (org_id, project_id);
create index change_request_decisions_user_idx on change_request_decisions (user_id) where user_id is not null;

do $$
declare t text;
begin
  foreach t in array array['change_requests', 'change_request_decisions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;

-- A decided request keeps its words, its effect and its decision. The foreign keys that set null run as the tables'
-- owner; they and the step to `done` change only the columns named here, and a person or a reference only to null.
create function change_requests_keep() returns trigger language plpgsql set search_path = pg_catalog, public as $$
declare
  may_change constant text[] := array['state', 'done_by', 'done_at', 'updated_at', 'version', 'created_by', 'sent_by', 'outside_user_id', 'release_id', 'copied_from'];
begin
  if old.decision is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    -- a deleted project takes its requests: its row is gone already when they go
    if exists (select 1 from public.spec_projects p where p.org_id = old.org_id and p.id = old.project_id) then
      raise exception 'a decided change request is not deleted' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if to_jsonb(new) - may_change is distinct from to_jsonb(old) - may_change
    or (new.state <> old.state and not (old.state = 'decided' and new.state = 'done'))
    or (old.state = 'done' and (new.done_at is distinct from old.done_at or (new.done_by is distinct from old.done_by and new.done_by is not null)))
    or (new.created_by is distinct from old.created_by and new.created_by is not null)
    or (new.sent_by is distinct from old.sent_by and new.sent_by is not null)
    or (new.outside_user_id is distinct from old.outside_user_id and new.outside_user_id is not null)
    or (new.release_id is distinct from old.release_id and new.release_id is not null)
    or (new.copied_from is distinct from old.copied_from and new.copied_from is not null) then
    raise exception 'a decided change request does not change' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function change_requests_keep() from public;
create trigger change_requests_keep before update or delete on change_requests for each row execute function change_requests_keep();

create function change_request_decisions_keep() returns trigger language plpgsql set search_path = pg_catalog, public as $$
declare decided text;
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.change_requests r where r.org_id = new.org_id and r.id = new.request_id and r.decision is not null) then
      raise exception 'a decided change request takes no other decision' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    select r.decision into decided from public.change_requests r where r.org_id = old.org_id and r.id = old.request_id;
    -- without its request (deleted with the project) there is nothing left to keep
    if decided is not null and exists (select 1 from public.spec_projects p where p.org_id = old.org_id and p.id = old.project_id) then
      raise exception 'the decisions of a decided change request are not deleted' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if to_jsonb(new) - 'user_id' is distinct from to_jsonb(old) - 'user_id' or (new.user_id is distinct from old.user_id and new.user_id is not null) then
    raise exception 'a decision on a change request does not change' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function change_request_decisions_keep() from public;
create trigger change_request_decisions_keep before insert or update or delete on change_request_decisions for each row execute function change_request_decisions_keep();

-- What a phase was reopened for. Added not valid and then validated, so that writers wait for the catalogue change only.
alter table spec_phase_reopens add column change_request_id uuid;
alter table spec_phase_reopens add column urgent_fix_id uuid;
alter table spec_phase_reopens add constraint spec_phase_reopens_change_request_fkey
  foreign key (org_id, change_request_id) references change_requests (org_id, id) on delete set null (change_request_id) not valid;
alter table spec_phase_reopens validate constraint spec_phase_reopens_change_request_fkey;
alter table spec_phase_reopens add constraint spec_phase_reopens_urgent_fix_fkey
  foreign key (org_id, urgent_fix_id) references urgent_fixes (org_id, id) on delete set null (urgent_fix_id) not valid;
alter table spec_phase_reopens validate constraint spec_phase_reopens_urgent_fix_fkey;
create index spec_phase_reopens_change_request_idx on spec_phase_reopens (org_id, change_request_id) where change_request_id is not null;
create index spec_phase_reopens_urgent_fix_idx on spec_phase_reopens (org_id, urgent_fix_id) where urgent_fix_id is not null;
