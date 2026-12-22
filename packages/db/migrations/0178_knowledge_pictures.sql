-- DRD-8: what a person confirmed about the pictures in knowledge files (apps/platform-api/src/knowledge/pictures).
--
-- knowledge_versions.pictures: the pictures of the version whose content is not in its text, in their order: [{ key,
-- number, place, viewable }]; the key is a hash of the picture's bytes. Empty for a version an older converter read.
--
-- knowledge_picture_descriptions: at most one description of a picture in a file. `proposed`: the agent wrote it and
-- nobody confirmed it, so no search finds it and no agent reads it. `confirmed`: it stands in the file's text at the
-- picture's place. A picture is known by its key, so that a confirmed description also holds for the next version with
-- the same picture and after the file is converted again. by_agent: the agent described it and a person confirmed or
-- corrected that; false for one a person wrote. in_text: the stored text has it already.
--
-- Whether an organisation's agent may look at pictures is in organizations.settings (`specs.describePictures`).
--
-- Expand only: a constant default, so no table is rewritten.
alter table knowledge_versions add column pictures jsonb not null default '[]' check (jsonb_typeof(pictures) = 'array');

create table knowledge_picture_descriptions (
  org_id uuid not null references organizations (id) on delete cascade,
  file_id uuid not null,
  picture_key text not null check (picture_key ~ '^[0-9a-f]{32}$'),
  state text not null check (state in ('proposed', 'confirmed')),
  by_agent boolean not null,
  description text not null check (char_length(description) between 1 and 2000),
  in_text boolean not null default false,
  -- The agent job that proposed it.
  job_id uuid references agent_jobs (id) on delete set null,
  -- Who confirmed, corrected or wrote it.
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (org_id, file_id, picture_key),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  check (state = 'confirmed' or (by_agent and not in_text))
);
create index knowledge_picture_descriptions_job on knowledge_picture_descriptions (job_id) where job_id is not null;
alter table knowledge_picture_descriptions enable row level security;
alter table knowledge_picture_descriptions force row level security;
create policy org_isolation on knowledge_picture_descriptions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_picture_descriptions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_picture_descriptions as permissive for select to nexgile_backup using (true);
