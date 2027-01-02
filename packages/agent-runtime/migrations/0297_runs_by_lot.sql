-- 0297_runs_by_lot: a file of runs can have only some of them, drawn by lot for an audit. `lot` has `count` and `word`, and once somebody has drawn `of` (out of
-- so many) and `digest` (of all of them). A version from before, which would put every run into such a file, is refused.
-- docs/agents/console.md#a-sample-by-lot

alter table run_files add column lot jsonb;
alter table run_files add constraint run_files_lot_is_drawn check (lot is null or rows is null or lot ? 'digest') not valid;
