-- LST (#2305): the main branch of a repository gets another name at its Git host. What was kept with the earlier name follows it: the branches of reviews and of
-- what starts at a push, and where a weakness was found (apps/platform-api/src/modules/git/main-branch.ts).
--
-- repositories.earlier_branch, earlier_branch_until: the default branch that the repository had before this one, and when it got this one; null while it never had
--     another. A host tells that the branch of the earlier name was deleted, and without them that looks as if all of its code were gone.
--
-- Expand only: two columns that may be null.
alter table repositories
  add column earlier_branch text check (char_length(earlier_branch) between 1 and 255),
  add column earlier_branch_until timestamptz;
