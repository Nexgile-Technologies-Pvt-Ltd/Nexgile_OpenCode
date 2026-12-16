-- migrate: no-transaction
-- PLT-04, ADR 0014: a person has at most one personal space that is not deleted. The service takes a lock per person
-- before it looks for the space and makes it, so two requests at once make one; this index holds the rule whatever
-- the code does, and finds a person's space. A deleted space (it is deleted with its account) is not counted, so
-- restoring one is refused by the service while the person has another.
-- Built concurrently on the existing table; dropped first, because a failed build leaves an invalid index and the
-- file runs again from the top. 0083 adds the column with every row false, so the build cannot fail.
drop index concurrently if exists organizations_personal_owner_idx;
create unique index concurrently organizations_personal_owner_idx on organizations (created_by) where personal and deleted_at is null;
