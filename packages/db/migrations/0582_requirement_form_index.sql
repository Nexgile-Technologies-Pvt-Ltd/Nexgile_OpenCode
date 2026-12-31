-- migrate: no-transaction
-- DPH-1 (#2236): the criteria of a requirement (`feature_rules.requirement_id`, 0581), for whoever takes a requirement away. Built while people
-- go on writing; a build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists feature_rules_requirement_idx;
create index concurrently feature_rules_requirement_idx on feature_rules (org_id, requirement_id) where requirement_id is not null;
