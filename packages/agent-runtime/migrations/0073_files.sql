-- 0073_files: files that begin a run, and later those that a run makes (FIL-1, #2022).
--
-- The bytes lie in the object store under `<area>/files/<id>/`, in parts, encrypted with a key of the file. That key is here, itself encrypted
-- with a key of the Runtime. A file belongs to nobody but its giver until a run begins with it, and to the case of this run from then on.

create table files (
  area_id text not null references areas (id),
  id text not null check (id ~ '^file-[0-9a-f-]{36}$'),
  -- coming: parts of it are here. waiting: all of it is, and nobody has looked at it. gone: only its bytes are left, and they go next
  state text not null check (state in ('coming', 'waiting', 'ready', 'refused', 'gone')),
  name text not null check (length(name) between 1 and 200),
  type text not null,                              -- by a look into the file, once it is ready
  size bigint not null check (size > 0),
  received bigint not null default 0 check (received between 0 and size),
  digest text check (digest ~ '^[0-9a-f]{64}$'),   -- as its sender says it, and once it is ready as it is
  has_password boolean not null default false,
  parts jsonb not null default '[]',               -- [[digest of what lies there, bytes], …] in their order
  data_key bytea,
  key_id text,
  given_as text not null check (given_as in ('person', 'api', 'event')),
  given_by text not null,                          -- the id of the person, of the access key, or of the start that an event came to
  why text,                                        -- of a refused one
  finding text,                                    -- what the program for viruses calls it
  looked_by text,                                  -- that program; null: nobody looked for viruses
  looked_at timestamptz,
  busy_until timestamptz,                          -- a program looks at it, and nobody else does until then
  added_at timestamptz not null,
  until timestamptz,                               -- it goes then when no run has begun with it
  run_id text,
  case_id text,
  field text,                                      -- of the input: "invoice", "papers.2"
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((data_key is null) = (key_id is null)),
  check ((run_id is null) = (case_id is null)),
  check (state = 'gone' or (run_id is null) = (until is not null)),
  check (run_id is null or state in ('ready', 'gone')),
  check ((state = 'refused') = (why is not null) or state = 'gone')
);
create index files_run_idx on files (area_id, run_id) where run_id is not null;
create index files_until_idx on files (area_id, until) where until is not null;
create index files_given_idx on files (area_id, given_by) where run_id is null;
create index files_gone_idx on files (area_id, id) where state = 'gone';

grant select, insert, update, delete on files to nexgile_agents;
alter table files enable row level security;
alter table files force row level security;
create policy one_area on files
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- As in 0071, and the files with which the runs began.
create or replace function empty_run_values(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  update runs set input = 'null', input_digest = null, input_size = null, subject = null, search_subject = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error)
    where area_id = p_area and id = any (p_runs);
  -- the input stays part of what makes two calls the same: after this, the same key is refused and never done again
  update action_attempts set input = '{}', input_canonical = '', input_digest = '', input_size = null, key_fields = '[]', output = null, output_digest = null, output_size = null,
    error = without_words(error), proof = without_words(proof), contradiction = without_words(contradiction), note = '{}', notes = '[]'
    where area_id = p_area and run_id = any (p_runs);
  update observations set input = '{}', digest = '', deleted_at = coalesce(deleted_at, now()) where area_id = p_area and run_id = any (p_runs);
  update trigger_events set key = 'deleted ' || id, body = 'null', body_digest = null, body_size = null, error = without_words(error) where area_id = p_area and run_id = any (p_runs);
  delete from run_tags where area_id = p_area and run_id = any (p_runs);
  -- the rows stay until the program has deleted the bytes. Without the key, nobody can read these any more
  update files set state = 'gone', name = '[deleted]', type = '', digest = null, data_key = null, key_id = null, finding = null where area_id = p_area and run_id = any (p_runs);
end
$$;
