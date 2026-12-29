-- QAL (#1865): an organisation with many workspaces can be deleted (docs/runbooks/privacy-requests.md).
--
-- deletion_requests.targets holds the volume of every workspace that the organisation has when somebody deletes it. 64 KB were enough for about 420
-- workspaces: with more, the check refused the row, and "Delete organisation" ended in an error each time. 64 MB hold a hundred thousand of them,
-- also when each volume has the longest name that workspaces.volume_ref takes.
--
-- Only wider: the release before this one writes at most what the old check let through, and reads whatever is there.
alter table deletion_requests drop constraint deletion_requests_targets_check;
alter table deletion_requests add constraint deletion_requests_targets_check
  check (jsonb_typeof(targets) = 'object' and pg_column_size(targets) <= 67108864) not valid;
alter table deletion_requests validate constraint deletion_requests_targets_check;
