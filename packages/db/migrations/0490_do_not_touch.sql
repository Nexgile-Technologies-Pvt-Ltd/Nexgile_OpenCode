-- MAP-5 (#1939): "Do not touch" follows its code, and comes from a difference (docs/specs/oddities.md#do-not-touch,
-- apps/platform-api/src/specs/open-points/oddity-follow.ts).
--
-- open_point_code.gone_at: since when a push to the default branch left nothing of these lines, or of this file; null while they
-- are there. Path, lines and commit are those of the last push that was followed from now on, no longer of the day somebody named them.
-- open_point_events: a push changed the lines (code_changed), or took them away (code_gone).
-- drift_differences.open_point_id: the oddity that somebody made of a difference with the answer "not a difference, it must stay".
--
-- Expand only: nullable columns, metadata only. The release before this one neither reads nor writes them. The index of the
-- foreign key is in the next migration.
alter table open_point_code add column gone_at timestamptz;
alter table drift_differences add column open_point_id uuid;
alter table drift_differences add constraint drift_differences_open_point_fkey foreign key (org_id, open_point_id) references open_points (org_id, id) on delete set null (open_point_id) not valid;
alter table drift_differences validate constraint drift_differences_open_point_fkey;

alter table open_point_events drop constraint open_point_events_event_check;
alter table open_point_events add constraint open_point_events_event_check
  check (event in ('created', 'accepted', 'edited', 'assigned', 'due', 'linked', 'unlinked', 'comment', 'decided', 'confirmed', 'wrong', 'dismissed', 'reopened', 'keep', 'fix', 'unknown', 'bug', 'wording', 'test', 'side', 'code_changed', 'code_gone')) not valid;
alter table open_point_events validate constraint open_point_events_event_check;
