-- END-2 (#2212): a change that was tried after real work is taken over into another branch of the project, and comes in with it
-- (apps/platform-api/src/studio/improve, docs/agents/improve.md).
--
-- studio_improve_decisions: branch_id: the branch in which it became `version`; null: in the project itself. It points to no table, as the sources of
--   studio_promotions: what somebody decided stays when the branch goes. arrived_version, arrived_at: the version of the project that has it since that branch
--   was brought in, and when; null until then.
-- studio_finding_events: one more word of the history, `arrived`.
--
-- Expand only: columns without a value, and a list of words that is longer.
alter table studio_improve_decisions add column branch_id uuid;
alter table studio_improve_decisions add column arrived_version integer check (arrived_version >= 1);
alter table studio_improve_decisions add column arrived_at timestamptz;
alter table studio_improve_decisions add constraint studio_improve_decisions_branch_check
  check ((arrived_version is null) = (arrived_at is null) and (arrived_version is null or branch_id is not null) and (branch_id is null or decision = 'taken')) not valid;
alter table studio_improve_decisions validate constraint studio_improve_decisions_branch_check;

alter table studio_finding_events drop constraint studio_finding_events_what_check;
alter table studio_finding_events add constraint studio_finding_events_what_check
  check (what in ('opened', 'severity', 'back', 'joined', 'state', 'proposal', 'nothing_helped', 'needs', 'taken', 'refused', 'given', 'note', 'arrived')) not valid;
alter table studio_finding_events validate constraint studio_finding_events_what_check;
