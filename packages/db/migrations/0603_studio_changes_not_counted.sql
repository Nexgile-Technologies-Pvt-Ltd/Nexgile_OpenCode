-- migrate: no-transaction
-- EVA-7 (#2192): finds the changes that Studio tries by itself and whose cost is not in the sum of the month yet (0601_studio_findings.sql).
drop index concurrently if exists studio_improvements_not_counted;
create index concurrently studio_improvements_not_counted on studio_improvements (org_id, watch_id) where not is_counted;
