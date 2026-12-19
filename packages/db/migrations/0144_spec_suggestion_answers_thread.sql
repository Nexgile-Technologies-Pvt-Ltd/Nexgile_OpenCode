-- SYNC-4 (#744): a suggestion may answer a comment thread of its own document, such as a drift comment the Detect code
-- drift automation left on a design (the Fix design from drift skill writes one suggestion for each). When a person
-- accepts it, the server resolves that thread in the same transaction, with a note in the thread that names the
-- suggestion; a rejected or withdrawn suggestion leaves the thread as it is. `answers_thread_id` is the thread, null
-- for every other suggestion; a thread deleted for good leaves its suggestions without one
-- (`set null (answers_thread_id)`), and the thread's document going removes both rows anyway.
--
-- Expand only: one nullable column that nothing before this release reads or writes, its foreign key added `not valid`
-- and validated afterwards (every row is null), and a partial index that holds only the suggestions that answer a
-- thread (none yet, so it builds at once under the file's 5 s lock_timeout). The table already has its row-level
-- security and the `platform_roles` policy.
alter table spec_suggestions add column answers_thread_id uuid;
alter table spec_suggestions
  add constraint spec_suggestions_answers_thread_fk foreign key (org_id, answers_thread_id) references spec_comment_threads (org_id, id) on delete set null (answers_thread_id) not valid;
alter table spec_suggestions validate constraint spec_suggestions_answers_thread_fk;
-- A thread's suggestions, for the foreign key's `set null` when a thread goes.
create index spec_suggestions_answers_thread on spec_suggestions (org_id, answers_thread_id) where answers_thread_id is not null;
