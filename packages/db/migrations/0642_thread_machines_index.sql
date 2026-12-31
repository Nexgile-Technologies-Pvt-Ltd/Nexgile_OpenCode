-- migrate: no-transaction
-- MCH-1 (#2326): the machines of a workspace's threads, and the check of a workspace that is deleted (0621).
drop index concurrently if exists workspaces_thread_of_idx;
create index concurrently workspaces_thread_of_idx on workspaces (thread_of) where thread_of is not null;
