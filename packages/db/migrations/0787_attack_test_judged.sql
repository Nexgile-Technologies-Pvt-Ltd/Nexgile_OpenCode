-- SCN-6 (#2361): a run of an attack test that broke off more than once knows of each request whether anybody looked at its answer, not only of the newest one.
-- is_judged: the answer was looked at, or none came; written together with the hole that it shows. False in a run that is over says nothing. Expand only: the
-- release before leaves it false.
alter table attack_test_requests add column is_judged boolean not null default false;
