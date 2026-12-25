-- The routes that a repository's code was searched for (IMP-4, docs/specs/api-callers.md#a-change-that-breaks-somebody).
-- "No known caller is touched" stood under a route that came into the comparison after the search: somebody named the
-- contract's file in the repository, and the route that only this file has was never looked for.
--
-- `asked`: `method path` of each, as the calls name them; null for a search before this column, which nobody can tell.
-- With the repository's row, as a repository that could not be read keeps what an earlier search found in it.
alter table spec_api_look_repositories add column asked text[];
alter table spec_api_look_repositories add constraint spec_api_look_repositories_asked_check check (cardinality(asked) <= 5000) not valid;
alter table spec_api_look_repositories validate constraint spec_api_look_repositories_asked_check;
