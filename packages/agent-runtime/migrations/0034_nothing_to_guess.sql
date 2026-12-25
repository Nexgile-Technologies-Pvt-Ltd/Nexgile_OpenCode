-- 0035_nothing_to_guess: what stays of a forgotten case, or of a deleted record, cannot be read and not be guessed either (RTM-8, #1446).
--
-- A digest of a value says nothing, but whoever has it can try values until one fits: all telephone numbers take a second. So every digest
-- that is made of a value of the case goes with the value. One has to stay, the key of an action: with it, the action is not done a second time.
-- The program makes it once more with a key of the Runtime that is not in this database (`forgotten:<name of the key>:<digest>`).
--
-- A program from before this migration does not find such a key. It would do the action of a forgotten case again when somebody asks for it.

-- As in 0009, and the key of an attempt changes once, after its values are gone.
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
  if (new.area_id, new.id, new.action) is distinct from (old.area_id, old.id, old.action)
    or (new.key <> old.key and not (new.input_canonical = '' and old.key ~ '^[0-9a-f]{64}$' and new.key ~ '^forgotten:[^:]+:[0-9a-f]{64}$' and new.state = old.state and old.state in ('done', 'failed')))
    or (new.input_canonical <> old.input_canonical and not (new.input_canonical = '' and new.input = '{}' and new.state = old.state and old.state in ('done', 'failed'))) then
    raise exception 'the key and the input of an attempt cannot be changed' using errcode = '23514';
  end if;
  return new;
end
$$;

-- As in 0009, and of the details only who said it and at which step: the others can quote what came in too.
create or replace function without_words(p_said jsonb) returns jsonb language sql immutable as $$
  select case when jsonb_typeof(p_said) = 'object'
    then (select coalesce(jsonb_object_agg(key, case
        when key in ('message', 'saw') then '"[deleted]"'::jsonb
        when key = 'details' then case when jsonb_typeof(value) = 'object'
          then (select coalesce(jsonb_object_agg(d.key, d.value), '{}') from jsonb_each(value) d where d.key in ('by', 'step') and jsonb_typeof(d.value) = 'string')
          else 'null'::jsonb end
        else value end), '{}') from jsonb_each(p_said))
    else p_said end
$$;

-- As in 0029, and the digest of what was read.
create or replace function empty_run_values(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  update runs set input = 'null', input_digest = null, input_size = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error)
    where area_id = p_area and id = any (p_runs);
  -- the input stays part of what makes two calls the same: after this, the same key is refused and never done again
  update action_attempts set input = '{}', input_canonical = '', input_digest = '', input_size = null, key_fields = '[]', output = null, output_digest = null, output_size = null,
    error = without_words(error), proof = without_words(proof), contradiction = without_words(contradiction), note = '{}', notes = '[]'
    where area_id = p_area and run_id = any (p_runs);
  update observations set input = '{}', digest = '', deleted_at = coalesce(deleted_at, now()) where area_id = p_area and run_id = any (p_runs);
  update trigger_events set key = 'deleted ' || id, body = 'null', body_digest = null, body_size = null, error = without_words(error) where area_id = p_area and run_id = any (p_runs);
end
$$;

-- As in 0009, and the digests of what a person approved and saw.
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
  perform empty_run_values(a, found_runs);
  update run_steps set input = case when input is null and input_digest is null then null else 'null'::jsonb end, input_digest = null, input_size = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error) where area_id = a and run_id = any (found_runs);
  delete from question_files f using questions q where f.area_id = a and q.area_id = a and q.id = f.question_id and q.run_id = any (found_runs);
  update decisions set reason = case when reason is null then null else '[deleted]' end, own_reason = case when own_reason is null then null else '[deleted]' end, wanted = null, saw = '', seen_digest = ''
    where area_id = a and (approval_id in (select id from approvals where area_id = a and run_id = any (found_runs)) or question_id in (select id from questions where area_id = a and run_id = any (found_runs)));
  update approvals set digest = 'deleted ' || id, request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end
    where area_id = a and run_id = any (found_runs);
  update questions set request = '{}', request_digest = null, request_size = null, title = '[deleted]', ended_reason = case when ended_reason is null then null else '[deleted]' end,
    answer = case when answer is null and answer_digest is null then null else 'null'::jsonb end, answer_digest = null, answer_size = null
    where area_id = a and run_id = any (found_runs);
  update runs set cleanup_due = coalesce(cleanup_due, 'values') where area_id = a and id = any (found_runs);
  return found_runs;
end
$$;
