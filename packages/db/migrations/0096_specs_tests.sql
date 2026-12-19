-- TST-1: test cases of a spec project (apps/platform-api/src/testing, docs/specs/tests.md). A test case says how a
-- requirement is checked: a title, a description and preconditions (Markdown), ordered steps each with an action and an
-- expected result, a status, a default assignee, labels from the project's work item catalogue, links to work items
-- and to acceptance criteria, attachments (SPC-17's `spec_attachments`, target `test_case`), a history and a
-- discussion. TST-3 adds runs and their executions, TST-5 bugs (`test_comments.target_type` and `test_counters.kind`
-- grow with them).
--
-- test_cases: `TC-<number>` per project, numbered in the order they are made (test_counters). title 1 to 300
-- characters (WORK_ITEM_LIMITS.titleChars), description and preconditions at most 20,000 each, steps a JSON array of
-- 1 to 50 `{ action, expected }` (each text at most 4,000 characters: the handler checks them, the column bounds the
-- whole array). status: draft (new cases), active (what runs pick), deprecated (kept with its history, never in a new
-- run). `version` is what a change names (409 `version_conflict` otherwise). `source` and `source_ref` as work items:
-- person, agent, automation, mcp or api, and the MCP client's name for `mcp`. `deleted_at`: deleted by an admin; the
-- case leaves every list and every new run, its number is never used again, and TST-3's executions keep their copy.
--
-- test_counters: the next number of each project and kind (`case`; TST-5 adds `bug`), taken with an upsert that
-- returns the previous value in the insert's transaction, so concurrent inserts never share a number.
--
-- test_case_labels: the case's labels (work_item_labels of its project). test_case_work_items: work items the case
-- checks. test_case_criteria: acceptance criteria the case checks, `<spec>:<criterion id>` as work items name them
-- (the criterion's id at most 32 characters, as `requirementIds`); a criterion counts its Active cases on the
-- requirements page.
--
-- test_case_events: the history of a case (one row per field a change touched, like work_item_events).
-- test_comments: the discussion of a case (`target_type` test_case; TST-5 adds bug), with mentions of project members.
--
-- People: created_by, default_assignee_id, actor_user_id and author_user_id become null when the person is deleted
-- (OPS-07 keeps the cases with the organisation). Tenant convention: org_id, row-level security enabled and forced,
-- the org_isolation, platform_roles and backup_read policies, indexes starting with org_id. Everything goes with its
-- organisation and project.

create table test_counters (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  kind text not null check (kind in ('case')),
  next_number integer not null default 1 check (next_number >= 1),
  primary key (org_id, project_id, kind),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table test_counters enable row level security;
alter table test_counters force row level security;
create policy org_isolation on test_counters
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_counters as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_counters as permissive for select to nexgile_backup using (true);

create table test_cases (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  number integer not null check (number >= 1),
  title text not null check (char_length(title) between 1 and 300),
  description text not null default '' check (char_length(description) <= 20000),
  preconditions text not null default '' check (char_length(preconditions) <= 20000),
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 50 and octet_length(steps::text) <= 1048576),
  status text not null default 'draft' check (status in ('draft', 'active', 'deprecated')),
  default_assignee_id uuid references users(id) on delete set null,
  version integer not null default 1 check (version >= 1),
  source text not null default 'person' check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  source_ref text check (char_length(source_ref) between 1 and 300),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (org_id, id),
  unique (org_id, project_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- The list (live cases by number) and its status filter.
create index test_cases_project_idx on test_cases (org_id, project_id, number) where deleted_at is null;
create index test_cases_project_status_idx on test_cases (org_id, project_id, status, number) where deleted_at is null;
-- A person's cases (the assignee filter, and what goes when they leave).
create index test_cases_assignee_idx on test_cases (org_id, default_assignee_id) where default_assignee_id is not null;
alter table test_cases enable row level security;
alter table test_cases force row level security;
create policy org_isolation on test_cases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_cases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_cases as permissive for select to nexgile_backup using (true);

create table test_case_labels (
  org_id uuid not null,
  case_id uuid not null,
  label_id uuid not null,
  primary key (org_id, case_id, label_id),
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade,
  foreign key (org_id, label_id) references work_item_labels (org_id, id) on delete cascade
);
create index test_case_labels_label_idx on test_case_labels (org_id, label_id);
alter table test_case_labels enable row level security;
alter table test_case_labels force row level security;
create policy org_isolation on test_case_labels
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_labels as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_labels as permissive for select to nexgile_backup using (true);

create table test_case_work_items (
  org_id uuid not null,
  case_id uuid not null,
  work_item_id uuid not null,
  primary key (org_id, case_id, work_item_id),
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade,
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete cascade
);
-- The cases of a work item (the list's work item filter).
create index test_case_work_items_item_idx on test_case_work_items (org_id, work_item_id);
alter table test_case_work_items enable row level security;
alter table test_case_work_items force row level security;
create policy org_isolation on test_case_work_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_work_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_work_items as permissive for select to nexgile_backup using (true);

create table test_case_criteria (
  org_id uuid not null,
  case_id uuid not null,
  spec_id uuid not null,
  criterion_id text not null check (criterion_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$'),
  primary key (org_id, case_id, spec_id, criterion_id),
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
-- A spec's criteria and the cases that check them (the counts on the requirements page, the criterion filter).
create index test_case_criteria_spec_idx on test_case_criteria (org_id, spec_id, criterion_id);
alter table test_case_criteria enable row level security;
alter table test_case_criteria force row level security;
create policy org_isolation on test_case_criteria
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_criteria as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_criteria as permissive for select to nexgile_backup using (true);

create table test_case_events (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  case_id uuid not null,
  actor_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'system')),
  source_ref text check (char_length(source_ref) between 1 and 300),
  field text not null check (field ~ '^[a-z][a-zA-Z_]{0,39}$'),
  old jsonb check (old is null or pg_column_size(old) <= 4096),
  new jsonb check (new is null or pg_column_size(new) <= 4096),
  at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade
);
create index test_case_events_case_idx on test_case_events (org_id, case_id, at, id);
alter table test_case_events enable row level security;
alter table test_case_events force row level security;
create policy org_isolation on test_case_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_events as permissive for select to nexgile_backup using (true);

create table test_comments (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  target_type text not null check (target_type in ('test_case')),
  target_id uuid not null,
  author_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  source_ref text check (char_length(source_ref) between 1 and 300),
  body text not null check (char_length(body) between 1 and 4000),
  mentions uuid[] not null default '{}' check (cardinality(mentions) <= 10),
  created_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index test_comments_target_idx on test_comments (org_id, target_type, target_id, created_at, id);
create index test_comments_author_idx on test_comments (org_id, author_user_id) where author_user_id is not null;
alter table test_comments enable row level security;
alter table test_comments force row level security;
create policy org_isolation on test_comments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_comments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_comments as permissive for select to nexgile_backup using (true);

-- SPC-17's attachments take a test case as their target (no document, like a work item's).
alter table spec_attachments drop constraint spec_attachments_target_type_check;
alter table spec_attachments add constraint spec_attachments_target_type_check check (target_type in ('document', 'comment', 'work_item', 'test_case'));
alter table spec_attachments drop constraint spec_attachments_check;
alter table spec_attachments add constraint spec_attachments_check check ((target_type in ('work_item', 'test_case')) = (document_id is null));

-- SPC-14's search finds test cases by key and title (one chunk each, like a work item: `anchor` `{ key }`).
alter table spec_search_chunks drop constraint spec_search_chunks_object_type_check;
alter table spec_search_chunks add constraint spec_search_chunks_object_type_check check (object_type in ('document', 'comment', 'work_item', 'test_case'));
alter table spec_search_chunks drop constraint spec_search_chunks_check;
alter table spec_search_chunks add constraint spec_search_chunks_check check ((object_type in ('work_item', 'test_case')) = (document_id is null));

-- A deleted case leaves the search in the deleting transaction (0075's function, with test cases added).
create or replace function spec_search_forget() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_table_name = 'specs' then
    delete from public.spec_search_chunks where org_id = old.org_id and spec_id = old.id;
  elsif tg_table_name = 'spec_documents' then
    delete from public.spec_search_chunks where org_id = old.org_id and document_id = old.id;
  elsif tg_table_name = 'spec_comments' then
    delete from public.spec_search_chunks where org_id = old.org_id and object_type = 'comment' and object_id = old.id;
  elsif tg_table_name = 'work_items' then
    delete from public.spec_search_chunks where org_id = old.org_id and object_type = 'work_item' and object_id = old.id;
  elsif tg_table_name = 'test_cases' then
    delete from public.spec_search_chunks where org_id = old.org_id and object_type = 'test_case' and object_id = old.id;
  end if;
  return null;
end
$$;
revoke all on function spec_search_forget() from public;
create trigger test_cases_search_forget after update of deleted_at on test_cases
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function spec_search_forget();

-- 0076's search with test cases: a case whose key is the query (`TC-2`) goes first, like a work item's, and its title
-- (the chunk's first line after the key) counts as a title hit. Everything else is 0076's function unchanged.
create or replace function spec_search(
  p_query tsquery,
  p_projects uuid[],
  p_types text[],
  p_spec_ids uuid[],
  p_kinds text[],
  p_statuses text[],
  p_assignee uuid,
  p_resolved boolean,
  p_key text,
  p_slug_specs uuid[],
  p_limit integer,
  p_offset integer
) returns table (
  id bigint,
  object_type text,
  object_id uuid,
  project_id uuid,
  document_id uuid,
  spec_id uuid,
  heading_path text,
  anchor jsonb,
  snippet text,
  updated_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public as $$
  with org as materialized (
    select nullif(current_setting('app.org_id', true), '')::uuid as id
  ),
  q as materialized (
    select regexp_replace(p_query::text, '(''(?:[^''\\]|''''|\\.)*'')', '\1:A', 'g')::tsquery as heading
  ),
  matched as (
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv
    from public.spec_search_chunks c
    where c.tsv @@ p_query and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
    union all
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv
    from public.spec_search_chunks c
    where p_slug_specs is not null and c.org_id = (select org.id from org) and c.spec_id = any(p_slug_specs)
      and c.object_type = 'document' and c.chunk_index = 0 and c.project_id = any(p_projects) and not (c.tsv @@ p_query)
    union all
    -- a test case's key (`TC-2`) is the same in every project, and its words are too short to rank: found by the anchor
    select c.id, c.object_type, c.object_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv
    from public.spec_search_chunks c
    where p_key is not null and c.org_id = (select org.id from org) and c.object_type = 'test_case'
      and c.anchor ->> 'key' = p_key and c.project_id = any(p_projects) and not (c.tsv @@ p_query)
  ),
  hits as (
    select m.id,
      coalesce(p_key is not null and m.object_type in ('work_item', 'test_case') and m.anchor ->> 'key' = p_key, false) as key_hit,
      coalesce(m.spec_id = any(p_slug_specs), false) as slug_hit,
      (m.tsv @@ (select q.heading from q)
        or (m.object_type in ('work_item', 'test_case') and to_tsvector('english', split_part(m.text, E'\n', 1)) @@ p_query)) as title_hit,
      ts_rank_cd(m.tsv, p_query) as score
    from matched m
    where (p_types is null or m.object_type = any(p_types))
      and (p_spec_ids is null or m.spec_id = any(p_spec_ids))
      and (p_resolved is null or (m.object_type = 'comment' and (m.anchor ->> 'resolved')::boolean = p_resolved))
      and (p_kinds is null or exists (
        select 1 from public.spec_documents d
        where d.org_id = (select org.id from org) and d.id = m.document_id and d.kind = any(p_kinds)))
      and ((p_statuses is null and p_assignee is null) or (m.object_type = 'work_item' and exists (
        select 1 from public.work_items w
        where w.org_id = (select org.id from org) and w.id = m.object_id
          and (p_statuses is null or w.status = any(p_statuses))
          and (p_assignee is null or w.assignee_user_id = p_assignee))))
  ),
  page as (
    select * from hits
    order by key_hit desc, slug_hit desc, title_hit desc, score desc, id
    limit p_limit offset p_offset
  )
  select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.heading_path, c.anchor,
    ts_headline('english', c.text, p_query,
      'MaxFragments=2, MaxWords=24, MinWords=8, ShortWord=2, FragmentDelimiter=" … ", StartSel="' || chr(57344)
        || '", StopSel="' || chr(57345) || '"') as snippet,
    c.updated_at
  from page p
  join public.spec_search_chunks c on c.id = p.id and c.org_id = (select org.id from org)
  order by p.key_hit desc, p.slug_hit desc, p.title_hit desc, p.score desc, p.id
$$;
revoke all on function spec_search(tsquery, uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], integer, integer) from public;
grant execute on function spec_search(tsquery, uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], integer, integer) to nexgile_app;
