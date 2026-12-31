-- migrate: no-transaction
-- EVA-7 (#2192): finds the looks that Studio has begun by itself and whose cost is not in the sum of the month yet (0601_studio_findings.sql).
drop index concurrently if exists studio_wrong_looks_not_counted;
create index concurrently studio_wrong_looks_not_counted on studio_wrong_looks (org_id, watch_id) where not is_counted;
