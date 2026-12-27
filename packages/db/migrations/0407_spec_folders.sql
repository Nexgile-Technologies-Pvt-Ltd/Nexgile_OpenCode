-- DOC-7: the specification of a project in folders (apps/platform-api/src/specs/folders, docs/specs/spec-folders.md,
-- docs/adr/0035-specification-in-folders.md).
--
-- spec_folders: folders of a project, in folders (`parent_id`), at most five levels and 300 a project; the API keeps to both and
-- refuses a circle. `position` is a fractional key (packages/spec-model/src/order-key.ts) that a folder shares with the specs and
-- documents beside it. One name per parent, in any case.
--
-- spec_folder_items: the specs, and the product, steering and system design documents, that are in a folder. Without a row one is in
-- no folder. A spec in the bin keeps its row, so that it comes back where it was. The API moves what is in a folder up
-- before it deletes the folder.
--
-- People: created_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled and
-- forced, the org_isolation, platform_roles and backup_read policies, keys starting with org_id. area_limit: somebody
-- with a role on a part of the project sees the rows of what is theirs, and the folders on the way to it (`area_folders`). A guest
-- with a role on the project sees them as its specs. Everything goes with the project. Expand only: new tables and one function.
create table spec_folders (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  parent_id uuid,
  position text collate "C" not null check (char_length(position) <= 64 and position ~ '^[0-9a-z]*[1-9a-z]$'),
  name text not null check (char_length(name) between 1 and 120),
  description text check (char_length(description) between 1 and 1000),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, project_id, id),
  check (parent_id is null or parent_id <> id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_id, parent_id) references spec_folders (org_id, project_id, id)
);
create unique index spec_folders_name on spec_folders (org_id, project_id, parent_id, lower(name)) nulls not distinct;
create index spec_folders_parent on spec_folders (org_id, parent_id) where parent_id is not null;
create index spec_folders_created_by on spec_folders (created_by) where created_by is not null;

create table spec_folder_items (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  folder_id uuid not null,
  spec_id uuid,
  document_id uuid,
  position text collate "C" not null check (char_length(position) <= 64 and position ~ '^[0-9a-z]*[1-9a-z]$'),
  primary key (org_id, id),
  unique (org_id, spec_id),
  unique (org_id, document_id),
  check (num_nonnulls(spec_id, document_id) = 1),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_id, folder_id) references spec_folders (org_id, project_id, id),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_folder_items_folder on spec_folder_items (org_id, project_id, folder_id);

-- The folders that hold something the person with a part of a project sees, and those above them.
create function area_folders() returns setof uuid language sql stable security definer set search_path = pg_catalog, public cost 1 rows 20 as $$
  with recursive up as (
    select f.id, f.parent_id from public.spec_folder_items i
    join public.spec_folders f on f.org_id = i.org_id and f.id = i.folder_id
    where i.org_id = public.limited_list_org() and (i.spec_id in (select public.area_specs()) or i.document_id in (select public.area_documents()))
    union
    select f.id, f.parent_id from up join public.spec_folders f on f.org_id = public.limited_list_org() and f.id = up.parent_id
  )
  select up.id from up
$$;
revoke all on function area_folders() from public;
grant execute on function area_folders() to nexgile_app;

do $$
declare
  t text;
begin
  foreach t in array array['spec_folders', 'spec_folder_items'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or %s)', t,
      case t when 'spec_folders' then 'id in (select public.area_folders())' else 'spec_id in (select public.area_specs()) or document_id in (select public.area_documents())' end);
  end loop;
end $$;
