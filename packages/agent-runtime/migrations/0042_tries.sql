-- 0042_tries: somebody tries a draft from Studio (STU-10, #1411). It runs in an area for tests, and reaches only what is for tests.

-- As the settings of the program say it. The gateway asks before each call of a try.
alter table connections add column for_tests boolean not null default false;
-- The files of a draft. Nobody signed them, so no start takes them: only the tries that brought them.
alter table releases add column is_draft boolean not null default false;
-- Each try is a case of its own, and what it starts belongs to it: the keys and the limits of its actions count for it alone.
alter table cases add column is_try boolean not null default false;
