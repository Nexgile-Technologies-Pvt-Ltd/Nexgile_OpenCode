-- DSI-4: one list of terms per project (apps/platform-api/src/specs/terms.ts, docs/specs/terms.md): which word the team
-- uses for a thing, so that documents, the agent's drafts and the code say the same.
--
-- spec_terms: one row per word, language and list: a project's (project_id set) or the organisation's (project_id null,
-- the base of every project's; a project's own row of the same word and language replaces it there). term_key is the
-- word as two are compared (`termKey` of `@nexgile/spec-model/terms`: lower case, single spaces). allowed, avoid and
-- exceptions are short lists of words (their number and length are checked by the API); meaning is customer content.
-- state `proposed` is a suggestion nobody decided yet: the checks, the prompts and the export read `agreed` rows only.
-- source says whether a person or the agent wrote it first. revision counts the changes, so that two people who edit a
-- term at once do not overwrite each other.
--
-- People: owner_user_id (whom to ask), created_by and updated_by become null when the person is deleted. Tenant
-- convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with its organisation and project. Expand only.
create table spec_terms (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  term text not null check (length(term) between 1 and 100),
  term_key text not null check (length(term_key) between 1 and 200),
  language text not null check (language in ('en', 'de', 'fr')),
  meaning text not null default '' check (length(meaning) <= 1000),
  allowed text[] not null default '{}' check (cardinality(allowed) <= 20),
  avoid text[] not null default '{}' check (cardinality(avoid) <= 20),
  exceptions text[] not null default '{}' check (cardinality(exceptions) <= 20),
  code_name text check (length(code_name) between 1 and 200),
  state text not null check (state in ('proposed', 'agreed')),
  source text not null check (source in ('person', 'agent')),
  owner_user_id uuid references users(id) on delete set null,
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- One row of a word and language in each list.
create unique index spec_terms_project_key_idx on spec_terms (org_id, project_id, language, term_key) where project_id is not null;
create unique index spec_terms_org_key_idx on spec_terms (org_id, language, term_key) where project_id is null;
alter table spec_terms enable row level security;
alter table spec_terms force row level security;
create policy org_isolation on spec_terms
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_terms as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_terms as permissive for select to nexgile_backup using (true);
