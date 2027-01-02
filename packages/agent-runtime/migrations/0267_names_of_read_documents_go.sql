-- 0267_names_of_read_documents_go: when the values of a run are deleted, the names of the documents that it has read go too (#2215). A document can be called like a person. What
-- was read stood encrypted in the record already, and is gone with the key of the case; here the names were still readable. Everything else in this function is as in 0073.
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
  update observations set input = '{}', digest = '', documents = null, deleted_at = coalesce(deleted_at, now()) where area_id = p_area and run_id = any (p_runs);
  update trigger_events set key = 'deleted ' || id, body = 'null', body_digest = null, body_size = null, error = without_words(error) where area_id = p_area and run_id = any (p_runs);
  delete from run_tags where area_id = p_area and run_id = any (p_runs);
  -- the rows stay until the program has deleted the bytes. Without the key, nobody can read these any more
  update files set state = 'gone', name = '[deleted]', type = '', digest = null, data_key = null, key_id = null, finding = null where area_id = p_area and run_id = any (p_runs);
end
$$;

-- of those whose values were deleted before this
select set_config('agent_runtime.area_id', '*', true);
update observations o set documents = null from runs r where o.documents is not null and r.area_id = o.area_id and r.id = o.run_id and r.values_deleted_at is not null;
