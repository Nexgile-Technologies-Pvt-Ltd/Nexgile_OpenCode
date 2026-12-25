-- 0013_attempt_note: what whoever goes on with an attempt has to know beside its input (GTW-1, #1378): who asked, for whom, what
-- allowed it and which version the record must have. Written with the claim and never changed.
alter table action_attempts add column note jsonb not null default '{}';
-- "did this request leave already?", before every action
create index action_attempts_request_idx on action_attempts (area_id, run_id, request_key);
-- the index above answers every question that this one did
drop index action_attempts_run_idx;
-- "did a check of the content note something in this run?", before every action
create index run_events_content_idx on run_events (area_id, run_id) where type = 'content.checked';

-- As in 0009, and the note goes too: it holds a digest of the input.
create or replace function empty_run_values(p_area text, p_runs text[]) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  update runs set input = 'null', input_digest = null, input_size = null,
    output = case when output is null and output_digest is null then null else 'null'::jsonb end, output_digest = null, output_size = null,
    error = without_words(error)
    where area_id = p_area and id = any (p_runs);
  -- the input stays part of what makes two calls the same: after this, the same key is refused and never done again
  update action_attempts set input = '{}', input_canonical = '', input_digest = '', input_size = null, key_fields = '[]', output = null, output_digest = null, output_size = null,
    error = without_words(error), proof = without_words(proof), contradiction = without_words(contradiction), note = '{}'
    where area_id = p_area and run_id = any (p_runs);
  update observations set input = '{}', deleted_at = coalesce(deleted_at, now()) where area_id = p_area and run_id = any (p_runs);
  update trigger_events set key = 'deleted ' || id, body = 'null', body_digest = null, body_size = null, error = without_words(error) where area_id = p_area and run_id = any (p_runs);
end
$$;
