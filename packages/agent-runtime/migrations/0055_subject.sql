-- 0055_subject: what a run is about that another run has started (CNS-3, #1529). It stands in the case of that one, so a run for each of 1,000
-- invoices had the same name in every list. `subject` is the key that its own workflow gives a case: `INV-7`. Null: it says nothing of its own.
-- `search_subject` is the same in small letters, as `cases.search_key`. The program writes it, because a generated column would write every row
-- of the table anew.

alter table runs add column subject text, add column search_subject text collate "C";

-- As in 0035, and what the run is about.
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
end
$$;
