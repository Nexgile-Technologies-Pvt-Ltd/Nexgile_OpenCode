-- 0175_what_a_judge_points_at: the call of a tool, the message or the sentence that decided a judgement, and the line of the record where it stands
-- (EVA-1, part of #2186): `{"call": 2, "event": 14, "run": "..."}`. Numbers and the id of a run, and no word of the case. Null: the judge named no
-- place, or it was judged before this column was there.
alter table quality_scores add column points_at jsonb;
