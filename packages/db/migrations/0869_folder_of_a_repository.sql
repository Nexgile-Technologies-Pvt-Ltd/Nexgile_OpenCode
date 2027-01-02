-- LST (#2305): a repository that gets another name or another place at its Git host keeps its folder in the workspaces that have it. A runner checks a repository out
-- below its name, so until now a new name was a second clone beside the first, and the work in the first could not be pushed any more.
--
-- workspace_repositories.folder_name: the name that the repository had when it was renamed for the first time since this workspace has it, which is the name of its
--     folder; null while it was not renamed: the folder has the repository's own name.
--
-- Expand only: one column that may be null.
alter table workspace_repositories add column folder_name text check (char_length(folder_name) between 1 and 512);
