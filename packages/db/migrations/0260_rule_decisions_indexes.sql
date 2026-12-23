-- migrate: no-transaction
-- RUL-4: the points about a rule, newest first (what a list of rules and a later run ask for), and the rows that a deleted
-- bug or suggestion leaves (their foreign keys' `set null`). Built concurrently so that writes go on during the build, and
-- dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists open_points_rule_idx;
create index concurrently open_points_rule_idx on open_points (org_id, rule_id, number desc) where rule_id is not null;
drop index concurrently if exists open_points_bug_idx;
create index concurrently open_points_bug_idx on open_points (org_id, bug_id) where bug_id is not null;
drop index concurrently if exists open_points_wording_suggestion_idx;
create index concurrently open_points_wording_suggestion_idx on open_points (org_id, wording_suggestion_id) where wording_suggestion_id is not null;
