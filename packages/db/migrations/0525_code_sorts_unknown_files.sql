-- QAL-2 (#1955): an old system says which files it did not read, because nothing here knows their kind (docs/specs/old-systems.md). Until now it
-- named only what was read, so a program in a language that is not read was missing and nobody saw it.
--
-- code_sort_repositories.unknown_files: a list of { ending, files }: the ending with its dot, empty for a name without one, null for all the endings
-- that are not named. At most nine entries. It is empty until the repository is read the next time.
--
-- Expand only: a new column.

alter table code_sort_repositories add column unknown_files jsonb not null default '[]' check (jsonb_typeof(unknown_files) = 'array');
