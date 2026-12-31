-- SOU-3 (#2253): a changed value is changed everywhere (apps/platform-api/src/specs/value-changes, docs/specs/value-changes.md).
--
-- value_change_looks: the text that a document had before somebody changed it, until the change was looked at (seconds later). at_once: a
-- suggestion was accepted, or something else that is no typing: nobody waits for more letters. suggestion_ids: those that were accepted
-- meanwhile, whose own rows say so a moment later.
--
-- value_changes: a value, a name or a rule that is another one now, or gone. was, now: as they are written. facts: the two values as they were
-- read, or the number and the words of the rule. change_key: what was and what is, however they are written. origins: the sentences in which it
-- changed. how and decided_by, suggestion_id, file_id, second: who decided it, and the place in the meeting. state: `open` (people decide about
-- its places), `changing` and `going_back` (a job writes), `changed`, `back`, `flagged`, `over` (nothing else says the old value, or it was
-- changed back). meaning: whether an agent said yet which places mean the same. more: places that are not kept, for there are too many.
-- item_id: the work item that was made for the code.
--
-- value_change_places: every place that has the old one: a page or its title, a test case, test data, a work item, a term, a comment, a drawing,
-- a line of code, a released version. object_id: what it is, but for a page. mark: the words beside it, by which it is found again. now_text:
-- what it would say. fit: how sure it is that the value is meant at all. means: whether it is the same thing here, and why. stays: finished
-- work, an approved or signed page and a released version are never changed. wanted: what a person asked for, until the job did it. parts: a
-- line as it was, for going back.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project; people are set to null.
-- Expand only.
create table value_change_looks (
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  markdown text not null check (octet_length(markdown) <= 2097152),
  revision bigint not null,
  changed_by uuid references users (id) on delete set null,
  at_once boolean not null,
  suggestion_ids uuid[] not null default '{}',
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  primary key (org_id, document_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index value_change_looks_project_idx on value_change_looks (org_id, project_id);
create index value_change_looks_changed_by_idx on value_change_looks (changed_by) where changed_by is not null;
alter table value_change_looks enable row level security;
alter table value_change_looks force row level security;
create policy org_isolation on value_change_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on value_change_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on value_change_looks as permissive for select to nexgile_backup using (true);
create policy area_limit on value_change_looks as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[])
  or document_id in (select public.area_documents()));

create table value_changes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('value', 'name', 'rule')),
  was text not null check (char_length(was) between 1 and 400),
  now text check (char_length(now) between 1 and 400),
  change_key text not null check (char_length(change_key) between 1 and 900),
  facts jsonb not null check (jsonb_typeof(facts) = 'object'),
  document_id uuid not null,
  origins jsonb not null check (jsonb_typeof(origins) = 'array'),
  how text not null check (how in ('typed', 'suggestion', 'meeting', 'flag')),
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz not null,
  suggestion_id uuid,
  file_id uuid,
  second integer check (second >= 0),
  state text not null check (state in ('open', 'changing', 'going_back', 'changed', 'back', 'flagged', 'over')),
  meaning text not null check (meaning in ('waiting', 'asked', 'said', 'silent')),
  meaning_error text check (char_length(meaning_error) <= 200),
  tries integer not null default 0 check (tries >= 0),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  code_looked boolean not null default false,
  more integer not null default 0 check (more >= 0),
  error text check (char_length(error) <= 200),
  item_id uuid,
  put_by uuid references users (id) on delete set null,
  put_at timestamptz,
  back_by uuid references users (id) on delete set null,
  back_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'rule') = (now is null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index value_changes_project_idx on value_changes (org_id, project_id, created_at desc);
create index value_changes_document_idx on value_changes (org_id, document_id, created_at desc);
create unique index value_changes_open_idx on value_changes (org_id, project_id, md5(change_key)) where state in ('open', 'changing', 'going_back');
create unique index value_changes_agent_job_idx on value_changes (agent_job_id) where agent_job_id is not null;
create index value_changes_decided_by_idx on value_changes (decided_by) where decided_by is not null;
create index value_changes_put_by_idx on value_changes (put_by) where put_by is not null;
create index value_changes_back_by_idx on value_changes (back_by) where back_by is not null;
alter table value_changes enable row level security;
alter table value_changes force row level security;
create policy org_isolation on value_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on value_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on value_changes as permissive for select to nexgile_backup using (true);
create policy area_limit on value_changes as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[])
  or document_id in (select public.area_documents()));

create table value_change_places (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  change_id uuid not null,
  place integer not null check (place >= 1),
  found_on text not null check (found_on in ('page', 'title', 'test', 'data', 'item', 'term', 'comment', 'drawing', 'code', 'release')),
  document_id uuid,
  spec_id uuid,
  object_id uuid,
  page_kind text check (page_kind ~ '^[a-z][a-z_]{0,39}$'),
  name text not null check (char_length(name) <= 400),
  field text check (char_length(field) <= 60),
  ref text check (char_length(ref) between 1 and 200),
  heading text check (char_length(heading) <= 300),
  path text check (char_length(path) <= 1024),
  line integer check (line >= 1),
  sentence text not null check (char_length(sentence) <= 1200),
  at integer not null check (at >= 0),
  written text not null check (char_length(written) between 1 and 1200),
  mark jsonb not null check (jsonb_typeof(mark) = 'object'),
  now_text text check (char_length(now_text) <= 1200),
  is_grammar boolean not null default false,
  fit text not null check (fit in ('same', 'bare', 'near', 'like')),
  means text not null check (means in ('waiting', 'same', 'other', 'unsure')),
  why text check (char_length(why) <= 300),
  judged_by text check (judged_by in ('agent', 'person')),
  stays text check (stays in ('finished', 'approved', 'signed', 'released')),
  state text not null check (state in ('open', 'changed', 'suggested', 'flagged', 'left', 'kept')),
  wanted text check (wanted in ('change', 'flag')),
  reason text check (reason in ('changed_meanwhile', 'gone', 'in_the_way', 'approved', 'finished', 'no_right', 'refused', 'declined')),
  parts jsonb,
  suggestion_id uuid,
  flag_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, change_id, place),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, change_id) references value_changes (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index value_change_places_project_idx on value_change_places (org_id, project_id);
create index value_change_places_document_idx on value_change_places (org_id, document_id) where document_id is not null;
create index value_change_places_flag_idx on value_change_places (org_id, flag_id) where flag_id is not null;
alter table value_change_places enable row level security;
alter table value_change_places force row level security;
create policy org_isolation on value_change_places
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on value_change_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on value_change_places as permissive for select to nexgile_backup using (true);
create policy area_limit on value_change_places as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[])
  or document_id in (select public.area_documents())
  or (found_on = 'test' and object_id in (select public.area_cases()))
  or (found_on = 'item' and object_id in (select public.area_items())));
