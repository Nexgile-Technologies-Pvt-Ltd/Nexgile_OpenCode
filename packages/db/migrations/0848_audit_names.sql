-- END-5 (#2215): the audit log says what an entry is about (docs/cloud/audit-log.md, "What an entry is about"; apps/platform-api/src/audit/named.ts).
--
-- The log holds ids and never a name: nobody can change or delete what stands in it, and a name may have to be forgotten. Names are read from the things
-- themselves when somebody looks. What is deleted has none to read, so nobody could say any more which skill it was that somebody deleted, and after a rename nobody
-- could say what the thing was called before.
--
-- audit_names: a name that a thing of Studio had until `until`. `is_gone`: it was deleted then. Otherwise it was given another name then, in the transaction that
-- wrote the entry of the log, so both have the same time. A trigger writes them, whoever deletes or renames. The retention of the log takes them
-- with the entries of that time.
--
-- Who sees a name is who saw the thing: `project_id` is the project that it belongs to, and `unit_id` the unit, and both are looked up as the reader sees them. What
-- belongs to a project goes with the project. Of a project that is deleted for good the name stays only when everybody could open it, as with its
-- releases (studio_releases.was_private). When a whole organisation goes, nothing is written.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, an index that starts with
-- org_id. Expand only: the release before this one leaves the table alone, and the triggers write for it too.
create table audit_names (
  org_id uuid not null references organizations(id) on delete cascade,
  -- The thing: the target of an entry, or an id in its details.
  id uuid not null,
  until timestamptz not null,
  name text not null check (char_length(name) between 1 and 500),
  is_gone boolean not null,
  project_id uuid references studio_projects(id) on delete cascade,
  -- No reference: whoever looks after all units still sees it when the unit is closed, and nobody else does.
  unit_id uuid,
  primary key (org_id, id, until)
);
create index audit_names_until_idx on audit_names (until);
create index audit_names_project_idx on audit_names (org_id, project_id) where project_id is not null;

alter table audit_names enable row level security;
alter table audit_names force row level security;
create policy org_isolation on audit_names using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on audit_names as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on audit_names as permissive for select to nexgile_backup using (true);
create policy guest_limit on audit_names as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on audit_names as restrictive for select to nexgile_app
  using (project_id is null or (select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));
create policy unit_access on audit_names as restrictive for select to nexgile_app
  using (unit_id is null or (select public.org_units_open()) or exists (select 1 from org_units u where u.org_id = audit_names.org_id and u.id = audit_names.unit_id));
-- The triggers write, and nobody who is served by the app can say what something was called.
revoke insert, update, delete on audit_names from nexgile_app;

-- The argument is the column of the name, or `title` for what has its title in its versions: the newest one that is open to projects says it, or else the newest. What the table has of
-- `project_id` and `unit_id` says who sees it.
create function audit_name_keep() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  was jsonb := to_jsonb(old);
  called text := was ->> tg_argv[0];
  project uuid := (was ->> 'project_id')::uuid;
  -- A unit is seen by whoever sees it
  unit uuid := case when tg_table_name = 'org_units' then old.id else (was ->> 'unit_id')::uuid end;
begin
  if tg_op = 'UPDATE' and called is not distinct from to_jsonb(new) ->> tg_argv[0] then return new; end if;
  if tg_table_name = 'studio_store_entries' then
    -- It is there without the project that it came from
    project := null;
    select v.title into called from public.studio_store_versions v where v.org_id = old.org_id and v.entry_id = old.id order by (v.state = 'approved') desc, v.number desc limit 1;
  elsif tg_table_name = 'studio_given_projects' then
    select v.title into called from public.studio_given_versions v where v.org_id = old.org_id and v.given_id = old.id order by v.number desc limit 1;
  elsif tg_table_name = 'studio_texts' then
    select v.title into called from public.studio_text_versions v where v.org_id = old.org_id and v.text_id = old.id order by (v.state = 'open') desc, v.version desc limit 1;
  elsif tg_table_name = 'studio_decision_tables' then
    select v.title into called from public.studio_decision_table_versions v where v.org_id = old.org_id and v.table_id = old.id order by (v.state = 'open') desc, v.version desc limit 1;
  elsif tg_table_name = 'studio_judges' then
    select v.title into called from public.studio_judge_versions v where v.org_id = old.org_id and v.judge_id = old.id order by (v.state = 'open') desc, v.version desc limit 1;
  end if;
  -- Without a version that says its title it has the short name of the files only
  called := coalesce(called, was ->> 'name');
  if called is not null and called <> ''
    and exists (select 1 from public.organizations o where o.id = old.org_id and o.deleted_at is null)
    and (project is null or exists (select 1 from public.studio_projects p where p.org_id = old.org_id and p.id = project)) then
    insert into public.audit_names (org_id, id, until, name, is_gone, project_id, unit_id)
    values (old.org_id, old.id, now(), left(called, 500), tg_op = 'DELETE', project, unit)
    on conflict (org_id, id, until) do update set is_gone = audit_names.is_gone or excluded.is_gone;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
revoke all on function audit_name_keep() from public;

-- A project, and a branch of one, which is called "Title (branch)". While the project is there, its old names belong to it. The name of a project that is
-- deleted for good stays when everybody could open it, and the name of a branch with its project.
create function audit_project_name_keep() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  called text := case when old.branch_of is null then old.title else old.title || ' (' || old.branch_name || ')' end;
  belongs uuid;
begin
  if tg_op = 'UPDATE' then
    if old.title = new.title and old.branch_name is not distinct from new.branch_name then return new; end if;
    belongs := old.id;
  elsif old.branch_of is not null then
    select p.id into belongs from public.studio_projects p where p.org_id = old.org_id and p.id = old.branch_of;
    if belongs is null then return old; end if;
  elsif old.access <> 'everyone' or old.unit_id is not null then
    return old;
  end if;
  if exists (select 1 from public.organizations o where o.id = old.org_id and o.deleted_at is null) then
    insert into public.audit_names (org_id, id, until, name, is_gone, project_id)
    values (old.org_id, old.id, now(), left(called, 500), tg_op = 'DELETE', belongs)
    on conflict (org_id, id, until) do nothing;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
revoke all on function audit_project_name_keep() from public;

create trigger audit_name_keep before delete or update of name on org_groups for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete or update of name on org_units for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete or update of name on studio_runtimes for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete on studio_texts for each row execute function audit_name_keep('title');
create trigger audit_name_keep before delete on studio_decision_tables for each row execute function audit_name_keep('title');
create trigger audit_name_keep before delete on studio_judges for each row execute function audit_name_keep('title');
create trigger audit_name_keep before delete or update of name on studio_ways for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete or update of title on studio_mail_designs for each row execute function audit_name_keep('title');
create trigger audit_name_keep before delete or update of name on studio_finding_chats for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete or update of title on studio_test_sets for each row execute function audit_name_keep('title');
create trigger audit_name_keep before delete or update of name on studio_registry_fields for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete or update of name on studio_registry_folders for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete or update of name on studio_registry_outside for each row execute function audit_name_keep('name');
create trigger audit_name_keep before delete on studio_store_entries for each row execute function audit_name_keep('title');
create trigger audit_name_keep before delete on studio_given_projects for each row execute function audit_name_keep('title');
create trigger audit_name_keep before delete or update of title, branch_name on studio_projects for each row execute function audit_project_name_keep();
