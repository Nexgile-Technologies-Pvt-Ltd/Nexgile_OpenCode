-- DPH-3 (#2238): the cases that every requirement goes through (docs/specs/templates.md, "The cases"). The 13 of the product are
-- data of the code (`packages/spec-model/src/requirement-cases.ts`); here stands what people made of them, and how each
-- requirement stands with each of them.
--
-- requirement_case_lists: the list of a project, or of the organisation (`project_id` null), which every project without a list
-- of its own follows. One row at most for each. `entries` is the whole list in its order: `{id, on, name, question, example,
-- notNeeded}`, where a case of the product carries only the words that were changed. Null: there was a list, and it was given
-- up; the one above holds again. `deleted` keeps the own cases that were deleted, the newest first, so that one can be taken
-- back with its id, and with it everything that was said about it.
--
-- requirement_case_states: how a requirement stands with a case, once somebody or an agent said so. No row: nobody looked yet.
-- It stands beside the text as requirement_scope does (migration 0284) and follows the requirement in the same way (`anchor`,
-- `anchor_text`, `anchor_gone_at`); `criteria` are the ones that answer it, `[{anchor, text, gone}]`, which follow the text too.
-- `gone_sha`: all the words of a requirement when it left the page, by which it is known again on another page of the project.
-- `case_id` is no reference: what was said about a case that was deleted since stays, and is there again when the case is.
-- `text_sha`: the words of the requirement that an agent looked at, so that it does not look twice at the same ones.
--
-- Expand only: two new tables.

create table requirement_case_lists (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  entries jsonb check (jsonb_typeof(entries) = 'array' and jsonb_array_length(entries) between 1 and 60),
  deleted jsonb not null default '[]'::jsonb check (jsonb_typeof(deleted) = 'array' and jsonb_array_length(deleted) <= 100),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index requirement_case_lists_org_key on requirement_case_lists (org_id) where project_id is null;
create unique index requirement_case_lists_project_key on requirement_case_lists (org_id, project_id) where project_id is not null;
create index requirement_case_lists_updated_by_idx on requirement_case_lists (updated_by) where updated_by is not null;
alter table requirement_case_lists enable row level security;
alter table requirement_case_lists force row level security;
create policy org_isolation on requirement_case_lists
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_case_lists as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_case_lists as permissive for select to nexgile_backup using (true);
-- A guest reads the list that the pages they were given go through, no other project's.
create policy guest_limit on requirement_case_lists as restrictive for select to nexgile_app
  using ((select public.guest_open()) or project_id is null or project_id in (select public.guest_own_projects())
    or project_id in (select d.project_id from public.spec_documents d where d.id in (select public.area_documents())));

create table requirement_case_states (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  document_id uuid not null,
  anchor text not null check (char_length(anchor) between 1 and 200),
  anchor_text text not null default '' check (char_length(anchor_text) <= 1000),
  anchor_gone_at timestamptz,
  gone_sha text check (gone_sha ~ '^[0-9a-f]{64}$'),
  case_id text not null check (char_length(case_id) between 1 and 60),
  state text not null check (state in ('answered', 'question', 'not_needed', 'missing')),
  criteria jsonb not null default '[]'::jsonb check (jsonb_typeof(criteria) = 'array' and jsonb_array_length(criteria) <= 50),
  reason text not null default '' check (char_length(reason) <= 1000),
  thread_id uuid,
  source text not null check (source in ('agent', 'person')),
  text_sha text check (text_sha ~ '^[0-9a-f]{64}$'),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (state = 'answered' or criteria = '[]'::jsonb),
  check (gone_sha is null or anchor_gone_at is not null),
  check (state <> 'not_needed' or reason <> ''),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete set null (thread_id)
);
create index requirement_case_states_document_idx on requirement_case_states (org_id, document_id);
create index requirement_case_states_project_idx on requirement_case_states (org_id, project_id);
create index requirement_case_states_gone_idx on requirement_case_states (org_id, project_id, gone_sha) where gone_sha is not null;
create index requirement_case_states_thread_idx on requirement_case_states (org_id, thread_id) where thread_id is not null;
create index requirement_case_states_decided_by_idx on requirement_case_states (decided_by) where decided_by is not null;
alter table requirement_case_states enable row level security;
alter table requirement_case_states force row level security;
create policy org_isolation on requirement_case_states
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_case_states as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_case_states as permissive for select to nexgile_backup using (true);
create policy area_limit on requirement_case_states as restrictive for select to nexgile_app
  using ((select public.area_open()) or document_id in (select public.area_documents()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
