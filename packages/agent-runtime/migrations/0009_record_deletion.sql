-- 0009_record_deletion: how long records stay, and the deletion of the personal data of a case (RTM-8, #1374).
--
-- The program may not delete an event of a run. These two functions work with the rights of the owner of the tables, so
-- they check by themselves what may go: a whole run after the time that the area says, once a signed list names its last
-- event; and the values of a case, but none of its events. What stays of a deleted run is a shell: when it was, on which
-- release, how it ended, and the keys of its actions, so that no action is done a second time.

alter table runs
  add column record_deleted_by int check (record_deleted_by >= 1), -- the event of the area that says so
  -- what still has to go from the object store and the engine: the values of the run, or its record too
  add column cleanup_due text check (cleanup_due in ('values', 'record'));
create index runs_ended_idx on runs (area_id, ended_at) where ended_at is not null and record_deleted_by is null;
create index runs_deleted_idx on runs (area_id, record_deleted_by) where record_deleted_by is not null;
create index runs_cleanup_idx on runs (area_id, id) where cleanup_due is not null;
create index cases_deleted_idx on cases (area_id, key_until) where data_key_destroyed_at is not null and key <> 'deleted ' || id;

-- As in 0002_ledger, and: the values of an attempt that ended may be emptied. Its key never changes.
create or replace function check_attempt_way() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.state <> 'claimed' or new.sends <> 0 then
      raise exception 'an attempt begins as claimed, not as %', new.state using errcode = '23514';
    end if;
    return new;
  end if;
  if new.state <> old.state and not (
    (old.state = 'claimed' and new.state in ('sent', 'failed'))
    or (old.state = 'sent' and new.state in ('done', 'failed', 'unknown'))
    or (old.state = 'unknown' and new.state in ('done', 'failed'))
  ) then
    raise exception 'an attempt cannot go from % to %', old.state, new.state using errcode = '23514';
  end if;
  if (new.area_id, new.id, new.action, new.key) is distinct from (old.area_id, old.id, old.action, old.key)
    or (new.input_canonical <> old.input_canonical and not (new.input_canonical = '' and new.input = '{}' and new.state = old.state and old.state in ('done', 'failed'))) then
    raise exception 'the key and the input of an attempt cannot be changed' using errcode = '23514';
  end if;
  return new;
end
$$;

-- The area of the transaction. These functions never work over all areas.
create function area_of_transaction() returns text language plpgsql stable as $$
declare
  a text := current_setting('agent_runtime.area_id', true);
begin
  if a is null or a in ('', '*') then
    raise exception 'this needs the transaction of one area' using errcode = '42501';
  end if;
  return a;
end
$$;

-- The words of an error, or of a person who looked, can quote what came in. The code, and who it was, stay.
create function without_words(p_said jsonb) returns jsonb language sql immutable as $$
  select case when jsonb_typeof(p_said) = 'object'
    then (select coalesce(jsonb_object_agg(key, case when key in ('message', 'saw') then '"[deleted]"'::jsonb else value end), '{}') from jsonb_each(p_said))
    else p_said end
$$;

-- Empties the values of runs: what came in, what went out, what was asked and said. Only for the two functions below.
create function empty_run_values(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  update runs set input = 'null', input_digest = null, input_size = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error)
    where area_id = p_area and id = any (p_runs);
  -- the input stays part of what makes two calls the same: after this, the same key is refused and never done again
  update action_attempts set input = '{}', input_canonical = '', input_digest = '', input_size = null, key_fields = '[]', output = null, output_digest = null, output_size = null,
    error = without_words(error), proof = without_words(proof), contradiction = without_words(contradiction)
    where area_id = p_area and run_id = any (p_runs);
  update observations set input = '{}', deleted_at = coalesce(deleted_at, now()) where area_id = p_area and run_id = any (p_runs);
  update trigger_events set key = 'deleted ' || id, body = 'null', body_digest = null, body_size = null, error = without_words(error) where area_id = p_area and run_id = any (p_runs);
end
$$;

-- Deletes the records of whole runs: their events, steps, approvals, questions and what was read.
create function delete_run_records(p_runs text[]) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a text := area_of_transaction();
  days int;
begin
  select (settings ->> 'recordDays')::int into days from areas where id = a;
  if days is null then
    raise exception 'this area keeps its records' using errcode = '42501';
  end if;
  perform 1 from runs where area_id = a and id = any (p_runs) for update;
  if (select count(*) from runs where area_id = a and id = any (p_runs) and record_deleted_by is null and listed_count >= event_count
      -- by the clock of the database: a program with a wrong clock deletes nothing
      and ended_at < now() - make_interval(days => days)) <> cardinality(p_runs) then
    raise exception 'a record goes only after its time, and once it is on a signed list' using errcode = '42501';
  end if;
  if exists (select 1 from action_attempts where area_id = a and run_id = any (p_runs) and ended_at is null) then
    raise exception 'an action of the run has no end yet' using errcode = '42501';
  end if;

  delete from notices n where n.area_id = a and (
    (n.about = 'approval' and n.about_id in (select id from approvals where area_id = a and run_id = any (p_runs)))
    or (n.about = 'question' and n.about_id in (select id from questions where area_id = a and run_id = any (p_runs))));
  delete from question_files f using questions q where f.area_id = a and q.area_id = a and q.id = f.question_id and q.run_id = any (p_runs);
  delete from decisions d where d.area_id = a and (
    d.approval_id in (select id from approvals where area_id = a and run_id = any (p_runs))
    or d.question_id in (select id from questions where area_id = a and run_id = any (p_runs)));
  delete from questions where area_id = a and run_id = any (p_runs);
  delete from approvals where area_id = a and run_id = any (p_runs);
  perform empty_run_values(a, p_runs);
  delete from observations where area_id = a and run_id = any (p_runs);
  delete from run_steps where area_id = a and run_id = any (p_runs);
  delete from run_events where area_id = a and run_id = any (p_runs);
  update runs set cleanup_due = 'record' where area_id = a and id = any (p_runs);

  -- The data of a case goes with its last run. Its key stays as long as it holds back a second start of the same work.
  -- First the lock, and then the look: a new run of the case is either seen here, or comes after it.
  perform 1 from cases where area_id = a and id in (select case_id from runs where area_id = a and id = any (p_runs)) order by id for update;
  update cases c set data_key = null, data_key_destroyed_at = coalesce(data_key_destroyed_at, now())
    where c.area_id = a and c.id in (select case_id from runs where area_id = a and id = any (p_runs))
      and not exists (select 1 from runs r where r.area_id = a and r.case_id = c.id and r.id <> all (p_runs) and r.record_deleted_by is null);
  delete from hidden_values h using cases c
    where h.area_id = a and c.area_id = a and c.id = h.case_id and c.data_key_destroyed_at is not null and c.id in (select case_id from runs where area_id = a and id = any (p_runs));
end
$$;

-- Deletes the personal data of a case: its key, and every value of its runs. The events stay, without what is personal in
-- them. Its runs, or null when one of them is still open.
create function forget_case(p_case text) returns text[] language plpgsql security definer set search_path = public, pg_temp as $$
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
  perform empty_run_values(a, found_runs);
  update run_steps set input = case when input is null and input_digest is null then null else 'null'::jsonb end, input_digest = null, input_size = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error) where area_id = a and run_id = any (found_runs);
  delete from question_files f using questions q where f.area_id = a and q.area_id = a and q.id = f.question_id and q.run_id = any (found_runs);
  update decisions set reason = case when reason is null then null else '[deleted]' end, own_reason = case when own_reason is null then null else '[deleted]' end, wanted = null, saw = ''
    where area_id = a and (approval_id in (select id from approvals where area_id = a and run_id = any (found_runs)) or question_id in (select id from questions where area_id = a and run_id = any (found_runs)));
  update approvals set request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end
    where area_id = a and run_id = any (found_runs);
  update questions set request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end,
    answer = case when answer is null and answer_digest is null then null else 'null'::jsonb end, answer_digest = null, answer_size = null
    where area_id = a and run_id = any (found_runs);
  update runs set cleanup_due = coalesce(cleanup_due, 'values') where area_id = a and id = any (found_runs);
  return found_runs;
end
$$;

revoke all on function empty_run_values(text, text[]), without_words(jsonb), delete_run_records(text[]), forget_case(text) from public;
grant execute on function delete_run_records(text[]), forget_case(text) to nexgile_agents;
