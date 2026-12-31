-- BLD-8 (#2207): the branches of a project and those of its repository (apps/platform-api/src/studio/git/, docs/agents/branches.md). Each branch of a project has a row of
-- its own in studio_git_links, as each project had before, and each follows the branch of its name.
--
-- start: what the job does first with a branch of the repository. `begin`: the repository has no commit yet, and gets one; `make`: it is made there, from the commit that holds the version from which the branch was made;
-- `take`: somebody made it there, and this branch began for it; `delete`: it goes there too. Null when that is done, and for every project of before.
-- start_commit: of `make`, the commit at which the job makes it, kept before it does so, which finds it again after it was stopped; of `take`, the commit that the
-- branch has in common with the main one.
--
-- outside: of the main branch alone, what the repository has beside the project's own branches: { at, more, seen }, `seen` by the names of the branches, each with the
-- commit at which it was looked at, whether it has the project's folder, and why it did not come in by itself. Names of branches are words of people.
--
-- Expand only: columns without a value. The code of the release before makes no branches, and leaves these alone.
alter table studio_git_links add column start text;
alter table studio_git_links add column start_commit text;
alter table studio_git_links add column outside jsonb;
alter table studio_git_links add constraint studio_git_links_start_check check (start in ('begin', 'make', 'take', 'delete')) not valid;
alter table studio_git_links validate constraint studio_git_links_start_check;
alter table studio_git_links add constraint studio_git_links_start_commit_check check (start_commit ~ '^[0-9a-f]{40,64}$') not valid;
alter table studio_git_links validate constraint studio_git_links_start_commit_check;
alter table studio_git_links add constraint studio_git_links_outside_check check (jsonb_typeof(outside) = 'object') not valid;
alter table studio_git_links validate constraint studio_git_links_outside_check;
