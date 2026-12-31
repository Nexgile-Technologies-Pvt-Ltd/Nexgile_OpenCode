-- DOR-3 (#2308): how deep a thread from outside is (docs/cloud/threads-from-other-tools.md). Another AI tool starts one (level 1); the agent
-- of that thread may be connected to the same tools and start one more (level 2), and that one starts none (COWORK_THREAD_LIMITS.levels).
--
-- cowork_threads.level: 1 for a thread that came from outside, one more than the thread that started it otherwise.
-- cowork_threads.started_in: that thread. No foreign key: it can be in another organisation of the person, and the row stays when it goes.
-- cowork_threads.without_price: its AI model has no price, so what it cost is not known, and its budget does not stop it.
--
-- Expand only: a program of before writes none of them. Its threads are of the first level, and their costs count as known.
alter table cowork_threads add column level smallint not null default 1 check (level between 1 and 10);
alter table cowork_threads add column started_in uuid;
alter table cowork_threads add column without_price boolean not null default false;
