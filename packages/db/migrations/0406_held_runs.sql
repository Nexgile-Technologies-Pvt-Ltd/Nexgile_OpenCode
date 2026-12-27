-- A cloud run that finds no room starts later, by itself (apps/platform-api/src/handoff/stories.ts): until now it was refused, and
-- several stories handed over at once were refused together.
--
-- work_item_runs.held_by: which limit of the organisation keeps the run from starting. While it is set the run stays `queued`
-- and has no dispatch job; it takes no place and nothing of the day's budget. It empties when there is room, and released_at says
-- when that was. A run that waits for other work (waits_for) is held at the earliest when that is done.
-- work_item_runs.request_id: the same for runs that were asked for at once, so that a person's hourly rate counts the request
-- and not each story. Null: asked for alone.
--
-- Expand only.

alter table work_item_runs add column held_by text check (held_by in ('active_runs', 'daily_budget'));
alter table work_item_runs add column request_id uuid;
-- the runs that start when there is room, oldest first
create index work_item_runs_held_idx on work_item_runs (org_id, created_at, id) where status = 'queued' and held_by is not null;
