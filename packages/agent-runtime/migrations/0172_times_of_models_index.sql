-- migrate: no-transaction
-- 0171_times_of_models_index: the calls of the last days, for the page of the models (SEE-1, #2194). With everything that it needs, so that nobody
-- reads the rows of a million calls.
drop index concurrently if exists model_calls_at_idx;
create index concurrently model_calls_at_idx on model_calls (area_id, at) include (role, connection, model, failure, ms, first_word_ms, writing_ms, words, thinking, cached);
