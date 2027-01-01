-- CLI-2 (#2371): a thread from outside that begins with changes which its person had not pushed (docs/cloud/api-threads.md).
--
-- cowork_threads.changes_base: the commit that the changes were made on, which the repository has at its host.
-- cowork_threads.changes_patch: the changes, as `git diff --binary` writes them. They are kept as the task is: until the thread's runner has them, or the
-- thread ended before it started. Null: nothing came along, and every thread of before.
-- Expand only: new columns that may be null.
alter table cowork_threads add column changes_base text check (changes_base ~ '^([0-9a-f]{40}|[0-9a-f]{64})$');
alter table cowork_threads add column changes_patch bytea check (octet_length(changes_patch) between 1 and 5242880);
