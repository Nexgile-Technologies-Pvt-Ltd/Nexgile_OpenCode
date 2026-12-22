-- DSI-6: personal data in knowledge files (apps/platform-api/src/knowledge/personal-data). A file with personal data the
-- organisation's policy asks about waits (`held`) until a person decides, and nobody reads or finds it until then.
--
-- knowledge_versions.personal_data: null while nobody looked at the version; `clear` (none found), `held` (waits for a
-- decision), `hide` (decided: the ingest job hides the values), `hidden` (hidden, and only that file is stored), `kept`
-- (a person kept them with a reason), `listed` (found in a file that was stored before, or in a note written in the
-- editor), `refused` (by the policy) or `unread` (stored before, and could not be read when it was looked at).
-- personal_data_found: the findings, kinds with their counts and the columns they are in, never a value.
-- personal_data_decision: what a person chose ({ hide, leaveOut, kept, reason, failure }); the reason is checked to hold
-- no personal data itself. personal_data_by and personal_data_at: who decided, or null for the policy, and when the
-- state was set (a held file is deleted 7 days after). personal_data_ask: whether a person is there to ask; false for a
-- synchronised source, whose files the policy decides about alone.
--
-- knowledge_versions.sent_sha256: the hash of the bytes a synchronised source sent, once values were hidden in the stored
-- file (whose own hash is sha256), so that its next run finds the original unchanged.
--
-- knowledge_versions.object_id: null once the bytes were deleted because the policy refused the file; its row stays, so
-- that people see which file was refused and why.
--
-- The organisation's policy is in organizations.settings (`specs.personalData`).
--
-- Expand only: constant defaults, so no table is rewritten, and taking the not null off object_id needs no scan.
alter table knowledge_files drop constraint knowledge_files_status_check;
alter table knowledge_files add constraint knowledge_files_status_check
  check (status in ('uploading', 'processing', 'held', 'ready', 'refused', 'failed', 'deleted')) not valid;
alter table knowledge_files validate constraint knowledge_files_status_check;
alter table knowledge_versions alter column object_id drop not null;
alter table knowledge_versions add column personal_data text
  check (personal_data in ('clear', 'held', 'hide', 'hidden', 'kept', 'listed', 'refused', 'unread'));
alter table knowledge_versions add column personal_data_found jsonb not null default '[]' check (jsonb_typeof(personal_data_found) = 'array');
alter table knowledge_versions add column personal_data_decision jsonb check (jsonb_typeof(personal_data_decision) = 'object');
alter table knowledge_versions add column personal_data_by uuid references users(id) on delete set null;
alter table knowledge_versions add column personal_data_at timestamptz;
alter table knowledge_versions add column personal_data_ask boolean not null default true;
alter table knowledge_versions add column sent_sha256 text check (sent_sha256 ~ '^[0-9a-f]{64}$');

-- knowledge_search (0072) and knowledge_search_languages (0160), their words unchanged but for `held`: while a new
-- version waits for a decision, the text of the version before it stays found, as it does while a new version is uploaded
-- and read.
create or replace function knowledge_search(
  p_query tsquery,
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql stable security definer set search_path = pg_catalog, public as $$
  with ranked as (
    select c.file_id, c.version, c.heading_path, c.text, ts_rank_cd(c.tsv, p_query) as score,
      row_number() over (partition by c.file_id order by ts_rank_cd(c.tsv, p_query) desc, c.ordinal) as n
    from public.knowledge_chunks c
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and c.tsv @@ p_query
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
  )
  select r.file_id, f.name, r.version, f.project_id, r.heading_path, r.text, r.score
  from ranked r
  join public.knowledge_files f on f.id = r.file_id and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing', 'held')
  order by (r.file_id = any(p_prefer)) desc, r.score desc, r.file_id, r.n
  limit p_limit
$$;

create or replace function knowledge_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql stable security definer set search_path = pg_catalog, public as $$
  with languages as materialized (
    select l.config, l.query, l.n from unnest(p_configs, p_queries) with ordinality as l(config, query, n)
  ),
  matched as (
    select c.id, c.file_id, c.ordinal, ts_rank_cd(c.tsv, p_english) as score
    from public.knowledge_chunks c
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and c.tsv @@ p_english
      and (p_configs is null or c.search_words is null)
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
    union all
    select c.id, c.file_id, c.ordinal, ts_rank_cd(c.search_words, l.query) as score
    from languages l
    join public.knowledge_chunks c on c.search_words @@ l.query
    where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and l.config = any(c.search_configs)
      and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
      and (cardinality(c.search_configs) = 1 or not exists (
        select 1 from languages b where b.n < l.n and b.config = any(c.search_configs) and c.search_words @@ b.query))
  ),
  ranked as (
    select m.*, row_number() over (partition by m.file_id order by m.score desc, m.ordinal) as n from matched m
  ),
  -- the texts are read for the hits alone: a common word matches tens of thousands of passages
  page as (
    select r.*, f.name, f.project_id, coalesce(r.file_id = any(p_prefer), false) as preferred
    from ranked r
    join public.knowledge_files f on f.id = r.file_id and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
    where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing', 'held')
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
$$;
