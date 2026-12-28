-- RVW-4 (#1902): one press takes the change that a finding offers, and settles the finding
-- (apps/platform-api/src/specs/finding-offers.ts, docs/specs/comments.md#take-the-offered-change).
--
-- spec_comment_threads.settled_by: the suggestion whose acceptance resolved the thread (`spec_suggestions.answers_thread_id`
-- names the thread the other way round: also of one that waits, or was rejected). Null: the thread is open, or somebody
-- resolved it. No foreign key, as `not_a_problem` has none: a suggestion goes only with its document, which can be another one
-- than the thread's; a reader who finds none shows none.
-- spec_suggestions.undo: what it takes to undo an accepted suggestion that settled a thread: for each place that it changed,
-- what stands there now, what stood there, and where that is. It is emptied when the suggestion is taken back.
-- users.accepts_at_once: the person's press on an offer also accepts the suggestion where they may. It gives no right.
--
-- Expand only: two nullable columns and one with a constant default, metadata only. The release before this one neither reads
-- nor writes them: a thread it opens again keeps `settled_by`, which is read of a resolved thread only and written anew with each resolve.
alter table spec_comment_threads add column settled_by uuid;
alter table spec_suggestions add column undo jsonb;
alter table users add column accepts_at_once boolean not null default false;
