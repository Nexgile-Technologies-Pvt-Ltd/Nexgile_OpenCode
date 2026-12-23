-- migrate: no-transaction
-- RUL-7: the checks of rules that a decided or deleted suggestion was proposed for. Built concurrently so that writes go
-- on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs
-- again from the top.
drop index concurrently if exists rule_checks_proposal_idx;
create index concurrently rule_checks_proposal_idx on rule_checks (org_id, proposal_id) where proposal_id is not null;
