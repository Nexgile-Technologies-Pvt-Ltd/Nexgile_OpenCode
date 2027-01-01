-- migrate: no-transaction
-- EAS-6: the indexes of what 0692 added to tables that were there. One answer of an expert who has no account for each rule of a sample
-- and each rule of a document, and the ways from a file and from an account that is deleted. Built concurrently so that writes go on
-- during the build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists rule_sample_grades_expert_idx;
create unique index concurrently rule_sample_grades_expert_idx on rule_sample_grades (org_id, sample_rule_id, expert_key) where replaced_at is null and expert_key is not null;
drop index concurrently if exists rule_sample_grades_file_idx;
create index concurrently rule_sample_grades_file_idx on rule_sample_grades (org_id, file_id) where file_id is not null;
drop index concurrently if exists rule_checks_expert_key_idx;
create unique index concurrently rule_checks_expert_key_idx on rule_checks (org_id, rule_id, expert_key) where expert_key is not null;
drop index concurrently if exists rule_checks_brought_by_idx;
create index concurrently rule_checks_brought_by_idx on rule_checks (brought_by) where brought_by is not null;
