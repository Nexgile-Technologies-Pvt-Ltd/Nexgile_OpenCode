-- migrate: no-transaction
-- GRD-2 (#2180): the few days on which somebody worked on what people asked about their own data. The report for a time and the list of open requests read these alone.
drop index concurrently if exists studio_proof_days_requests;
create index concurrently studio_proof_days_requests on studio_proof_days (org_id, day) where requests is not null;
