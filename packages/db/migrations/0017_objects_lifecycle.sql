-- PLT-17 M3: what the lifecycle jobs of apps/platform-api/src/modules/storage need on `objects`.
--
-- `verifying_since`: when `complete` made the object `verifying`. storage.sweep makes a row `rejected` with
-- `verify_timeout` when its storage.verify job has not decided after 2 hours (a job that went `dead`).
-- `reject_reason` gains `infected`: a registered ObjectScanner found the upload infected (none is registered at launch).
-- The sweep finds pending and expired objects through objects_expires_at_idx, and rejected, deleting and
-- long-verifying rows through the partial index of 0018 (built concurrently: the table already exists).

alter table objects add column verifying_since timestamptz;
alter table objects drop constraint objects_reject_reason_check;
alter table objects add constraint objects_reject_reason_check
  check (reject_reason in ('size_mismatch', 'type_mismatch', 'checksum_mismatch', 'missing', 'verify_timeout', 'infected'));
