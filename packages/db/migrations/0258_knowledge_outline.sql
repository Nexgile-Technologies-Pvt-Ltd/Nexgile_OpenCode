-- TRC-8 (#935): a map of each long document (apps/platform-api/src/knowledge/outline, docs/specs/knowledge.md).
--
-- A run of parts of a file (`knowledge_chunks.ordinal`, `part_to` left out) is only the same while the file is not read anew, also
-- for the same version (hidden values, text that was recognised later). `reading` says of which time it is: the id of the first part.
--
-- knowledge_chapters: what an agent wrote of each chapter of a long file, one sentence each, once.
--
-- knowledge_reads: which parts of a file the agent read for an answer of a chat or for a job, while it works. When it ends, what
-- it read and what not is said with the answer (`spec_agent_chat_messages.knowledge_read`) or with the job's suggestions, and the rows go.
--
-- oauth_tokens: the token of an agent job names its job, as the one of a chat turn names its turn (0087).
--
-- knowledge_file_matches: where a search by words (0249) matches in some files, the first `p_per_file` places of each, with how many
-- there are in all. It answers places, never a text.
--
-- Expand only.
create table knowledge_chapters (
  org_id uuid not null,
  file_id uuid not null,
  reading bigint not null,
  part_from integer not null check (part_from >= 0),
  part_to integer not null check (part_to > part_from),
  about text not null check (char_length(about) between 1 and 300),
  job_id uuid references agent_jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (file_id, reading, part_from, part_to),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index knowledge_chapters_org_idx on knowledge_chapters (org_id, file_id);
create index knowledge_chapters_job_idx on knowledge_chapters (job_id) where job_id is not null;

create table knowledge_reads (
  org_id uuid not null,
  -- the answer or the job
  reader_id uuid not null,
  message_id uuid references spec_agent_chat_messages(id) on delete cascade,
  job_id uuid references agent_jobs(id) on delete cascade,
  file_id uuid not null,
  reading bigint not null,
  parts int4multirange not null,
  read_at timestamptz not null default now(),
  primary key (reader_id, file_id, reading),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  check (num_nonnulls(message_id, job_id) = 1 and reader_id = coalesce(message_id, job_id))
);
create index knowledge_reads_file_idx on knowledge_reads (org_id, file_id);
create index knowledge_reads_message_idx on knowledge_reads (message_id) where message_id is not null;
create index knowledge_reads_job_idx on knowledge_reads (job_id) where job_id is not null;

alter table knowledge_chapters enable row level security;
alter table knowledge_chapters force row level security;
create policy org_isolation on knowledge_chapters
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_chapters as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_chapters as permissive for select to nexgile_backup using (true);

alter table knowledge_reads enable row level security;
alter table knowledge_reads force row level security;
create policy org_isolation on knowledge_reads
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_reads as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_reads as permissive for select to nexgile_backup using (true);

alter table spec_agent_chat_messages add column knowledge_read jsonb;

alter table oauth_tokens
  add column agent_job_org_id uuid,
  add column agent_job_id uuid,
  add constraint oauth_tokens_agent_job_check check ((agent_job_org_id is null) = (agent_job_id is null));

create function knowledge_file_matches(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_files uuid[],
  p_per_file integer
) returns table (id bigint, file_id uuid, ordinal integer, matches integer)
language sql volatile security definer set search_path = pg_catalog, public as $$
  with matched as (
    select distinct on (m.file_id, m.ordinal) m.id, m.file_id, m.ordinal
    from (
      select w.id, w.file_id, w.ordinal
      from public.knowledge_search_passages(null, p_english, p_configs is not null, p_org_files, p_project_id, null, true, p_files) w
      where p_english is not null
      union all
      select w.id, w.file_id, w.ordinal
      from unnest(p_configs, p_queries) as l(config, query)
      cross join lateral public.knowledge_search_passages(l.config, l.query, false, p_org_files, p_project_id, null, true, p_files) w
    ) m
    order by m.file_id, m.ordinal
  )
  select n.id, n.file_id, n.ordinal, n.matches
  from (
    select m.*, row_number() over (partition by m.file_id order by m.ordinal) as place, (count(*) over (partition by m.file_id))::integer as matches from matched m
  ) n
  where n.place <= p_per_file
  order by n.file_id, n.ordinal
$$;
revoke all on function knowledge_file_matches(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer) from public;
grant execute on function knowledge_file_matches(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer) to nexgile_app;
