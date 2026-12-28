-- migrate: no-transaction
-- OLD (#1950): the grades of a rule of a sample, when the rule goes with its project. The two indexes that begin with the same columns
-- hold only the answers that count now.
drop index concurrently if exists rule_sample_grades_rule_idx;
create index concurrently rule_sample_grades_rule_idx on rule_sample_grades (org_id, sample_rule_id);
