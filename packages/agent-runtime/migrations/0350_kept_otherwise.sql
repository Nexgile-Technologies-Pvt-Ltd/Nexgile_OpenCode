-- 0347_kept_otherwise: a business system says "done", and something else stands there than what was sent: it has cut a text, rounded an amount, or moved a day by its clock (#2215).
-- The attempt says which fields these are, and a list says of each action what its system keeps otherwise, so that it is known before the next one. docs/agents/kept-otherwise.md

-- Which fields, how, and what stands there now: with signs in place of hidden values, and gone with the values of the run.
alter table action_attempts add column otherwise jsonb;

-- What the system behind a connection does with a field of an action. Names and counts only: no value of anybody stands here.
create table kept_otherwise (
  area_id text not null references areas (id),
  id text not null,
  package text not null,
  action text not null,
  connection text not null,
  field text not null,
  how text not null check (how in ('cut', 'letters', 'rounded', 'larger', 'smaller', 'day', 'day_month', 'time', 'zeros', 'digits', 'empty', 'other')),
  -- After how many letters a text ends there, how many times as large a number is, by how many days or minutes it is another one. The last one counts.
  by integer,
  times integer not null default 1 check (times > 0),
  first_at timestamptz not null,
  last_at timestamptz not null,
  last_run text not null,
  last_attempt text not null,
  -- Since then the system takes more: a longer text stands there whole. Or a person has said that it is put right.
  over_at timestamptz,
  over_by text,
  primary key (area_id, id),
  check (over_by is null or over_at is not null)
);
create unique index kept_otherwise_of_idx on kept_otherwise (area_id, package, action, connection, field, how);

grant select, insert on kept_otherwise to nexgile_agents;
grant update (by, times, last_at, last_run, last_attempt, over_at, over_by) on kept_otherwise to nexgile_agents;

alter table kept_otherwise enable row level security;
alter table kept_otherwise force row level security;
create policy one_area on kept_otherwise
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- As in 0267, and what stands there now.
create or replace function empty_run_values(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  update runs set input = 'null', input_digest = null, input_size = null, subject = null, search_subject = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error)
    where area_id = p_area and id = any (p_runs);
  -- the input stays part of what makes two calls the same: after this, the same key is refused and never done again
  update action_attempts set input = '{}', input_canonical = '', input_digest = '', input_size = null, key_fields = '[]', output = null, output_digest = null, output_size = null,
    error = without_words(error), proof = without_words(proof), contradiction = without_words(contradiction), note = '{}', notes = '[]', otherwise = null
    where area_id = p_area and run_id = any (p_runs);
  update observations set input = '{}', digest = '', documents = null, deleted_at = coalesce(deleted_at, now()) where area_id = p_area and run_id = any (p_runs);
  update trigger_events set key = 'deleted ' || id, body = 'null', body_digest = null, body_size = null, error = without_words(error) where area_id = p_area and run_id = any (p_runs);
  delete from run_tags where area_id = p_area and run_id = any (p_runs);
  -- the rows stay until the program has deleted the bytes. Without the key, nobody can read these any more
  update files set state = 'gone', name = '[deleted]', type = '', digest = null, data_key = null, key_id = null, finding = null where area_id = p_area and run_id = any (p_runs);
end
$$;
