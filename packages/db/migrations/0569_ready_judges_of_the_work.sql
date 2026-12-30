-- EVA-1 (#2186): more judges come with the program: for tools, searches, leaks, orders from outside and whole conversations, and seven that are
-- a program (docs/agents/judges.md). `ready` holds the name of one of them. The names stand in the program (`READY_JUDGES`), which looks at
-- every name before it writes one, so the database looks only at the form of a name and needs no change for the next judge.
--
-- Expand only: the two checks take what they took, and more. They are looked at after they are there, so no table is locked for a scan.
alter table studio_judge_answers drop constraint studio_judge_answers_ready_check;
alter table studio_judge_answers add constraint studio_judge_answers_ready_check check (ready ~ '^[a-z][a-z0-9-]{0,62}$') not valid;
alter table studio_judge_measurements drop constraint studio_judge_measurements_ready_check;
alter table studio_judge_measurements add constraint studio_judge_measurements_ready_check check (ready ~ '^[a-z][a-z0-9-]{0,62}$') not valid;
alter table studio_judge_answers validate constraint studio_judge_answers_ready_check;
alter table studio_judge_measurements validate constraint studio_judge_measurements_ready_check;

-- What a version of a judge of the organisation looks at, for the library: the answer, calls, searches, the conversation. Null: a version from
-- before this column. Its file says it then, and the program reads it there.
alter table studio_judge_versions add column looks_at text[] check (cardinality(looks_at) <= 20);
