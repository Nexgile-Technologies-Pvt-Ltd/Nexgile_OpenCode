-- 0086_conversation_summaries: a long conversation fits into a model, and what was said goes after the days of the area (#1987).
--
-- The older messages of a long conversation stand in a summary. Each one goes on from the one before, and the person can correct it: then the next
-- one goes on from theirs. Those before stay for as long as the area says, so that everybody can see what was changed.

create table conversation_summaries (
  area_id text not null,
  conversation_id text not null,
  number int not null check (number > 0),          -- 1, 2, 3 … in the whole conversation
  is_for_all boolean not null,                     -- for answers that others read too: nothing stands in it that is for this person alone
  based_on int,                                    -- the one that it goes on from, or that it corrects
  up_to int not null check (up_to > 0),            -- the last message of the person that is in it
  waiting jsonb not null default '[]',             -- messages before that one that are in none yet, because their answer waits for a person
  messages int not null check (messages > 0),      -- how many messages of the person are in it
  made_by text not null check (made_by in ('agent', 'person')),
  is_corrected boolean not null,                   -- a person has corrected it, or one that it goes on from
  run_id text not null,                            -- the run for whose answer it was made; of a person's: that of the one that it corrects
  body bytea not null,                             -- encrypted with the key of the case
  rests jsonb not null default '[]',               -- what was read for the answers in it, as in `runs.output_rests`
  made_at timestamptz not null,
  oldest_at timestamptz not null,                  -- when the oldest message was written of which something stands in it
  primary key (area_id, conversation_id, number),
  foreign key (area_id, conversation_id) references conversations (area_id, id) on delete cascade
);
create unique index conversation_summaries_run_idx on conversation_summaries (area_id, run_id) where made_by = 'agent';
create index conversation_summaries_oldest_idx on conversation_summaries (area_id, oldest_at);

grant select, insert, delete on conversation_summaries to nexgile_agents;
-- what is too old goes out of the newest one
grant update (body, oldest_at) on conversation_summaries to nexgile_agents;

alter table conversation_summaries enable row level security;
alter table conversation_summaries force row level security;
create policy one_area on conversation_summaries
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- What `forget_case` empties of its runs, for whoever forgets some of them.
create function forget_run_rows(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  perform empty_run_values(p_area, p_runs);
  update run_steps set input = case when input is null and input_digest is null then null else 'null'::jsonb end, input_digest = null, input_size = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error) where area_id = p_area and run_id = any (p_runs);
  delete from question_files f using questions q where f.area_id = p_area and q.area_id = p_area and q.id = f.question_id and q.run_id = any (p_runs);
  update decisions set reason = case when reason is null then null else '[deleted]' end, own_reason = case when own_reason is null then null else '[deleted]' end, wanted = null, saw = '', seen_digest = ''
    where area_id = p_area and (approval_id in (select id from approvals where area_id = p_area and run_id = any (p_runs)) or question_id in (select id from questions where area_id = p_area and run_id = any (p_runs)));
  update approvals set digest = 'deleted ' || id, request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end
    where area_id = p_area and run_id = any (p_runs);
  update questions set request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end,
    answer = case when answer is null and answer_digest is null then null else 'null'::jsonb end, answer_digest = null, answer_size = null
    where area_id = p_area and run_id = any (p_runs);
  update runs set cleanup_due = coalesce(cleanup_due, 'values') where area_id = p_area and id = any (p_runs);
end
$$;

-- As in 0035.
create or replace function forget_case(p_case text) returns text[] language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
  found_runs text[];
begin
  -- the runs before their case, as everywhere; a new run of the case waits here, and then finds that the case is gone
  perform 1 from runs where area_id = a and case_id = p_case order by id for update;
  perform 1 from cases where area_id = a and id = p_case for update;
  select coalesce(array_agg(id order by id), '{}') into found_runs from runs where area_id = a and case_id = p_case;
  if exists (select 1 from runs where area_id = a and case_id = p_case and ended_at is null)
    or exists (select 1 from action_attempts where area_id = a and run_id = any (found_runs) and ended_at is null) then
    return null;
  end if;
  update cases set data_key = null, data_key_destroyed_at = coalesce(data_key_destroyed_at, now()), key = 'deleted ' || id where area_id = a and id = p_case;
  delete from hidden_values where area_id = a and case_id = p_case;
  perform forget_run_rows(a, found_runs);
  return found_runs;
end
$$;

-- Some runs of a case that goes on. The key of the case stays, so the personal fields of their events go themselves. In the place of each stands
-- the digest that it had (`private-part.ts`): the chain of the run holds as before, and nobody can read or guess what stood there.
-- False: one of them is not over.
create function forget_runs(p_runs text[]) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
begin
  perform 1 from runs where area_id = a and id = any (p_runs) order by id for update;
  if exists (select 1 from runs where area_id = a and id = any (p_runs) and ended_at is null)
    or exists (select 1 from action_attempts where area_id = a and run_id = any (p_runs) and ended_at is null) then
    return false;
  end if;
  perform forget_run_rows(a, p_runs);
  update run_events set private = '\x02'::bytea || sha256(private) where area_id = a and run_id = any (p_runs) and private is not null and get_byte(private, 0) <> 2;
  return true;
end
$$;

revoke all on function forget_run_rows(text, text[]), forget_runs(text[]) from public;
grant execute on function forget_runs(text[]) to nexgile_agents;
