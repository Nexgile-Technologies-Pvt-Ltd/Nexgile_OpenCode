-- BLD-9 (#2208): test sets, their cases and the marked cases of a step go from one branch of a project to another each with where it began
-- (apps/platform-api/src/studio/promotions/along.ts, docs/agents/bring-into.md). A time alone does not say it: a case that is older than the last
-- time that two branches met can still be new to one of them, because it came by way of a third branch, or because only the other direction was taken.
--
-- made_in: the branch in which somebody added it. Null: in this one. decided_in, marked_in: the same for what somebody decided about the case, or which
-- class somebody marked. With the time beside it, Studio knows whether the other branch has seen it. No foreign key: a branch that is gone was still the one.
-- first_id: the number of the set or the case where it began, as each copy has a number of its own. Null: this is the first one.
--
-- Expand only: a null in every row of before. A copy that an older version made counts as begun in its own branch.
alter table studio_test_sets add column first_id uuid, add column made_in uuid;
alter table studio_test_cases add column made_in uuid, add column decided_in uuid;
alter table studio_class_cases add column first_id uuid, add column made_in uuid, add column marked_in uuid;
