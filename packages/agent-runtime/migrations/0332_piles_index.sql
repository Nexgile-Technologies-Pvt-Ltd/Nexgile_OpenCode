-- migrate: no-transaction
-- 0332_piles_index: the files in which several papers lie one behind the other, so that an action finds them without the whole record of its case.
drop index concurrently if exists run_events_piles_idx;
create index concurrently run_events_piles_idx on run_events (area_id, run_id) where type = 'file.read' and details -> 'holds' @> '[{"what":"documents"}]'::jsonb;
