-- migrate: no-transaction
-- SOU-4 (#2254): the criteria of a decision of a meeting go with it, and the answer of a question is looked for by the question.
-- Built concurrently so that writes go on, and dropped concurrently first, because a failed build leaves an invalid index and the
-- file runs again from the top.
drop index concurrently if exists spec_meeting_points_decision_idx;
create index concurrently spec_meeting_points_decision_idx on spec_meeting_points (org_id, decision_id) where decision_id is not null;
drop index concurrently if exists spec_meeting_points_question_idx;
create index concurrently spec_meeting_points_question_idx on spec_meeting_points (org_id, question_id) where question_id is not null;
