-- migrate: no-transaction
-- 0112_repeats_index: which runs repeat this one (FLW-10, #2071)
drop index concurrently if exists runs_repeats_idx;
create index concurrently runs_repeats_idx on runs (area_id, repeats_run_id) where repeats_run_id is not null;
