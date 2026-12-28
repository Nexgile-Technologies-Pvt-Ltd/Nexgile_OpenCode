-- SHL-5 (#1875): how many acceptance criteria a frozen release had, and how many of them had a passed test at that moment
-- (apps/platform-api/src/specs/results/release-criteria.ts, docs/specs/measurements.md, "Results"). Both are worked out from what the
-- release holds, which never changes, by the first person who asks or by a job; until then they are null.
-- Expand only: the release before this one leaves the columns alone.
alter table spec_releases
  add column criteria_count integer check (criteria_count >= 0),
  add column criteria_passed integer check (criteria_passed >= 0),
  add constraint spec_releases_criteria_check check ((criteria_count is null) = (criteria_passed is null) and (criteria_passed is null or criteria_passed <= criteria_count));
