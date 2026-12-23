-- TRC-9 (#936): text that rests on a file which not everybody may read, or which has a confidentiality label
-- (docs/specs/restricted-sources.md, apps/platform-api/src/specs/restricted/).
--
-- knowledge_labels.asks: before an agent's text that rests on a file with this label is shown to a project, the person is asked, and
-- the document says that it rests on one. False for a label such as "Public".
--
-- spec_held_texts: what an agent, a job or a program wanted to write, waiting for the person it works for.
--   person_id: who is asked, and the only one who sees it.
--   origin: `chat` (an answer of Ask the agent), `automation` (one of an automation's run), `job` (a draft or an improvement),
--   `program` (a program connected over MCP).
--   chat_id, message_id, job_id: where it came from (no foreign keys: a chat may be deleted, and what waits goes with its person).
--   caller: of a program, the key of its connection; client: what is needed to make its call later as the same program.
--   tool, content: the call as the agent made it, or the job's answer with what its kind needs. Customer content, taken away when
--   the person decided.
--   file_ids: the files that asked. result: what the tool answered when the call was made (`{code, text}`).
--
-- program_given_files: which files with limited readers or a label a program got words of, for 24 hours. A chat notes it on its
-- answers (`given_files`), a job on itself.
--
-- document_restricted_sources: the files a document rests on by a text that a person let through. suggestion_id: it counts while
-- that suggestion waits or was accepted. closed, label_id: what the file was then, for when it is gone.
-- document_mark_removals: an Admin took the mark away, and why. A source that is added later brings it back.
--
-- spec_agent_chats.left_out_files: the files that the agent of a chat does not get any more, because its person said so.
-- The setting `app.left_out` names them for a transaction, and `hidden_knowledge_files()` (0257) hides them as it hides the files of a
-- list for named people: from every query and every search.
--
-- Expand only: new tables, columns with a constant default; the functions keep what they take and give.
alter table knowledge_labels add column asks boolean not null default true;
alter table spec_agent_chats add column left_out_files uuid[] not null default '{}';
alter table spec_agent_chats add column left_out_at timestamptz;
alter table agent_jobs add column given_files uuid[] not null default '{}';
alter table agent_jobs add column left_out_files uuid[] not null default '{}';

create table spec_held_texts (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  person_id uuid not null references users (id) on delete cascade,
  origin text not null check (origin in ('chat', 'automation', 'job', 'program')),
  chat_id uuid,
  message_id uuid,
  job_id uuid,
  caller text check (char_length(caller) between 1 and 200),
  client jsonb check (jsonb_typeof(client) = 'object' and octet_length(client::text) <= 4096),
  tool text check (tool ~ '^[a-z][a-z0-9_]{0,63}$'),
  document_id uuid,
  content jsonb check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 4194304),
  file_ids uuid[] not null check (cardinality(file_ids) between 1 and 1000),
  state text not null default 'waiting' check (state in ('waiting', 'sending', 'sent', 'left_out', 'canceled', 'failed', 'expired')),
  result jsonb check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 16384),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  check ((origin = 'job') = (job_id is not null)),
  check ((origin in ('chat', 'automation')) = (message_id is not null)),
  check ((origin = 'program') = (caller is not null)),
  check ((origin = 'job') = (tool is null))
);
create index spec_held_texts_person on spec_held_texts (org_id, person_id, project_id, created_at);
create index spec_held_texts_message on spec_held_texts (org_id, message_id) where message_id is not null;
create unique index spec_held_texts_job on spec_held_texts (org_id, job_id) where job_id is not null;
create index spec_held_texts_project on spec_held_texts (org_id, project_id);
create index spec_held_texts_person_id on spec_held_texts (person_id);
create index spec_held_texts_open on spec_held_texts (expires_at) where state in ('waiting', 'sending');
alter table spec_held_texts enable row level security;
alter table spec_held_texts force row level security;
create policy org_isolation on spec_held_texts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_held_texts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_held_texts as permissive for select to nexgile_backup using (true);
-- Nobody but the person it waits for, whatever else a query asks: a transaction that names another person sees nothing of it.
create policy own_only on spec_held_texts as restrictive for all to nexgile_app
  using (coalesce(current_setting('app.user_id', true), '') = '' or person_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (coalesce(current_setting('app.user_id', true), '') = '' or person_id = nullif(current_setting('app.user_id', true), '')::uuid);
-- people with a role on a part of a project, and guests of one: their own
create policy area_limit on spec_held_texts as restrictive for select to nexgile_app using ((select public.area_open()) or person_id = (select public.area_viewer()));

create table program_given_files (
  org_id uuid not null references organizations (id) on delete cascade,
  caller text not null check (char_length(caller) between 1 and 200),
  file_id uuid not null,
  user_id uuid not null references users (id) on delete cascade,
  given_at timestamptz not null default now(),
  primary key (org_id, caller, file_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index program_given_files_file on program_given_files (org_id, file_id);
create index program_given_files_user on program_given_files (user_id);
create index program_given_files_at on program_given_files (given_at);
alter table program_given_files enable row level security;
alter table program_given_files force row level security;
create policy org_isolation on program_given_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on program_given_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on program_given_files as permissive for select to nexgile_backup using (true);
create policy area_limit on program_given_files as restrictive for select to nexgile_app using ((select public.area_open()) or user_id = (select public.area_viewer()));

create table document_restricted_sources (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  document_id uuid not null,
  file_id uuid,
  suggestion_id uuid,
  label_id uuid,
  closed boolean not null,
  added_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete cascade,
  foreign key (org_id, label_id) references knowledge_labels (org_id, id) on delete set null (label_id)
);
create unique index document_restricted_sources_once on document_restricted_sources (org_id, document_id, file_id, suggestion_id) nulls not distinct;
create index document_restricted_sources_suggestion on document_restricted_sources (org_id, suggestion_id) where suggestion_id is not null;
create index document_restricted_sources_label on document_restricted_sources (org_id, label_id) where label_id is not null;
alter table document_restricted_sources enable row level security;
alter table document_restricted_sources force row level security;
create policy org_isolation on document_restricted_sources
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on document_restricted_sources as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on document_restricted_sources as permissive for select to nexgile_backup using (true);
create policy area_limit on document_restricted_sources as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.spec_documents parent where parent.org_id = document_restricted_sources.org_id and parent.id = document_restricted_sources.document_id));

create table document_mark_removals (
  org_id uuid not null references organizations (id) on delete cascade,
  document_id uuid not null,
  removed_by uuid references users (id) on delete set null,
  reason text not null check (char_length(reason) between 1 and 1000),
  removed_at timestamptz not null default now(),
  primary key (org_id, document_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index document_mark_removals_by on document_mark_removals (removed_by) where removed_by is not null;
alter table document_mark_removals enable row level security;
alter table document_mark_removals force row level security;
create policy org_isolation on document_mark_removals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on document_mark_removals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on document_mark_removals as permissive for select to nexgile_backup using (true);
create policy area_limit on document_mark_removals as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.spec_documents parent where parent.org_id = document_mark_removals.org_id and parent.id = document_mark_removals.document_id));

-- The files that this transaction leaves out, with what is attached to them, however deep.
create function left_out_files() returns uuid[]
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive gone (id) as (
    select unnest(string_to_array(nullif(current_setting('app.left_out', true), ''), ',')::uuid[])
    union
    select a.id from gone g join public.knowledge_files a on a.org_id = public.limited_list_org() and a.attached_to = g.id
  )
  select coalesce(array_agg(id), '{}') from gone
$$;
revoke all on function left_out_files() from public;
grant execute on function left_out_files() to nexgile_app;

-- As 0293 made it, with them.
create or replace function hidden_knowledge_files() returns uuid[] language sql stable set search_path = pg_catalog, public as $$
  select public.hidden_knowledge_files_of(public.limited_list_viewer()) || public.area_hidden_files_of(public.area_viewer()) || public.left_out_files()
$$;

-- As 0333 made it, with them: what is quoted from a file that is left out is left out as well.
create or replace function kept_file(p_file uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.knowledge_files f
    where f.org_id = nullif(current_setting('app.org_id', true), '')::uuid and f.id = p_file
      and (public.labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, public.kept_labels())
        or (f.attached_to is not null and f.id = any (public.attached_in_labels(public.kept_labels())))
        or f.id = any (public.left_out_files())))
$$;

-- Of these people, those whom the source of a file lets read it, by the rules of `knowledge_list_people` (0315).
create function knowledge_list_readers_among(p_list_id uuid, p_people uuid[]) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive org (id) as (select nullif(current_setting('app.org_id', true), '')::uuid),
  inside (layer, id) as (
    select l.layer, l.principal_id from org join public.knowledge_list_readers l on l.org_id = org.id and l.list_id = p_list_id
    union
    select i.layer, g.member_id from org, inside i join public.knowledge_principal_members g on g.group_id = i.id where g.org_id = org.id
  ),
  named as (
    select i.layer, p.kind, p.address, p.sign_in, p.user_id from org, inside i join public.knowledge_principals p on p.id = i.id where p.org_id = org.id
  ),
  member as (
    select u.id, case when u.email_verified then u.primary_email end as address
    from org join public.memberships ms on ms.org_id = org.id and ms.user_id = any (p_people)
      join public.users u on u.id = ms.user_id and u.deleted_at is null and u.disabled_at is null
  ),
  reader as (
    select m.id, n.layer from member m join named n on n.address = m.address
    union
    select m.id, n.layer from member m join named n on n.sign_in = m.address
    union
    select m.id, n.layer from member m join named n on n.user_id = m.id
    union
    select m.id, n.layer from member m cross join named n where n.kind = 'everyone'
  )
  select r.id from reader r group by r.id having count(*) = (select l.layers from org join public.knowledge_reader_lists l on l.org_id = org.id and l.id = p_list_id)
$$;
revoke all on function knowledge_list_readers_among(uuid, uuid[]) from public;

-- Which of these files not everybody of `p_people` may read, or have a label that people are asked about, whoever asks: a file
-- without a row is neither. `label_id`: the strictest such label, by the organisation's order, of the file or of what it is
-- attached to. `readers`: who of `p_people` may read it; null: everybody.
create function restricted_files(p_files uuid[], p_project uuid, p_people uuid[]) returns table (file_id uuid, label_id uuid, readers uuid[])
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive org (id) as (select public.limited_list_org()),
  file as materialized (
    select f.id, f.access_state, f.readers_id, f.attached_to, f.label_id, f.source_label_ids, f.inner_label_ids,
      f.project_id is null and p_project is not null and exists (
        select 1 from public.knowledge_sources s
        where s.org_id = f.org_id and s.shared
          and s.id = coalesce(f.source_id, (select m.source_id from public.knowledge_files m where m.org_id = f.org_id and m.id = f.attached_to))
          and not exists (select 1 from public.knowledge_source_projects g where g.org_id = f.org_id and g.source_id = s.id and g.project_id = p_project)) as elsewhere
    from org join public.knowledge_files f on f.org_id = org.id and f.id = any (p_files)
  ),
  up (file, label_id, source_label_ids, inner_label_ids, attached_to, depth) as (
    select id, label_id, source_label_ids, inner_label_ids, attached_to, 0 from file
    union all
    select up.file, o.label_id, o.source_label_ids, o.inner_label_ids, o.attached_to, up.depth + 1
    from org, up join public.knowledge_files o on o.id = up.attached_to where o.org_id = org.id and up.depth < 10
  ),
  strictest as (
    select distinct on (up.file) up.file, l.id
    from org, up cross join lateral unnest(up.source_label_ids || up.inner_label_ids || up.label_id) n(id) join public.knowledge_labels l on l.id = n.id
    where l.org_id = org.id and l.asks
    order by up.file, l.position nulls first, lower(l.name), l.id
  ),
  nobody (ids) as materialized (select public.hidden_knowledge_files_of('00000000-0000-0000-0000-000000000000'::uuid)),
  closed as materialized (
    select file.*, file.id = any (nobody.ids) or coalesce(file.attached_to = any (nobody.ids), false) as is_limited from file, nobody
    where file.access_state <> 'open' or file.elsewhere or file.id = any (nobody.ids) or file.attached_to = any (nobody.ids)
  ),
  list as materialized (
    select l.id, array(select public.knowledge_list_readers_among(l.id, p_people)) as people
    from (select distinct readers_id as id from closed where access_state = 'mirrored' and not elsewhere) l
  ),
  person as materialized (
    select p.id, public.hidden_knowledge_files_of(p.id) as hidden from unnest(p_people) p(id) where exists (select 1 from closed where is_limited)
  ),
  read_by as (
    select c.id, case
      when c.elsewhere or c.access_state not in ('open', 'mirrored') then '{}'::uuid[]
      when c.is_limited then array(
        select p.id from person p where c.id <> all (p.hidden) and (c.attached_to is null or c.attached_to <> all (p.hidden))
          and (c.access_state = 'open' or p.id = any (select unnest(l.people) from list l where l.id = c.readers_id)))
      else coalesce((select l.people from list l where l.id = c.readers_id), '{}')
    end as people
    from closed c
  )
  select file.id, s.id, r.people
  from file left join strictest s on s.file = file.id
    left join read_by r on r.id = file.id and cardinality(r.people) < cardinality(p_people)
  where s.id is not null or r.id is not null
$$;
revoke all on function restricted_files(uuid[], uuid, uuid[]) from public;
grant execute on function restricted_files(uuid[], uuid, uuid[]) to nexgile_app;

-- Which of these files still have a row, whoever asks. A note that people write in the editor may be named by its document.
create function knowledge_files_there(p_files uuid[]) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select f.id from public.knowledge_files f where f.org_id = public.limited_list_org() and (f.id = any (p_files) or f.document_id = any (p_files))
$$;
revoke all on function knowledge_files_there(uuid[]) from public;
grant execute on function knowledge_files_there(uuid[]) to nexgile_app;
