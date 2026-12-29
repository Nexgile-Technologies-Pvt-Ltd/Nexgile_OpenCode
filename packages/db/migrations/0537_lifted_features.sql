-- QAL (#1865): a deleted feature can be brought back for 30 days (docs/specs/features.md#renaming-and-deleting), and its sub-features with it.
-- They move up to where it was when it is deleted. lifted_from: the feature that each one moved up from last, so that it finds them
-- again; null for every other document. No foreign key: a feature that was purged meanwhile is looked for by nobody.
--
-- Expand only: a new column without a default. The release before this one does not write it, so what moved up under it stays there.
alter table spec_documents add column lifted_from uuid;
