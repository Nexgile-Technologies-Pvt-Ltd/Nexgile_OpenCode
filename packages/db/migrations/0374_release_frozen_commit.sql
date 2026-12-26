-- #1325: a frozen release that names a branch keeps the commit that the branch had then (apps/platform-api/src/specs/releases/frozen-commits.ts;
-- docs/specs/releases.md, "Ask about the code of a release").
--
-- spec_release_repositories.frozen_commit: with `ref_type` = 'branch', the commit of the branch when the release was frozen. Empty for a tag or
-- a commit, for a planned release, for one frozen before this column, and when the Git host did not answer.
alter table spec_release_repositories add column frozen_commit text check (frozen_commit is null or (ref_type = 'branch' and frozen_commit ~ '^[0-9a-f]{40,64}$'));
