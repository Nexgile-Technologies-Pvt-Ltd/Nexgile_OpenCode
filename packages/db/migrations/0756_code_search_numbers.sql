-- SCN-5 (#2360): searches for slow places, unused code, missing tests and barriers (apps/platform-api/src/security/search, docs/cloud/code-searches.md).
--
-- security_findings.amount: how much of it there is, for what can be counted: { value, unit, of }, such as 214 questions for one page, or 180 lines of code that
-- nobody uses. Null: nothing was counted.
-- security_takes.area: of a take-in that is not about security, which of the other searches it was. Null: about security, and every one of before.
-- security_repairs.measured: the numbers of a repair before and after it, as the thread's runner read them out of what a program said. A list, the newest last.
-- security_repair_findings.n: which number the finding has in the text that the thread got ("Finding 2 of 3"), by which a measurement names it. Null: a repair of
-- before.
-- cowork_threads.measured: of a thread whose repair is proved by numbers, those that its runner has sent so far. Null: nobody asked for any.
-- Expand only: new columns that may be null or have a default.
alter table security_findings add column amount jsonb check (jsonb_typeof(amount) = 'object');
alter table security_takes add column area text check (area ~ '^[a-z][a-z0-9_]{0,39}$');
alter table security_repairs add column measured jsonb not null default '[]' check (jsonb_typeof(measured) = 'array');
alter table security_repair_findings add column n integer check (n between 1 and 100);
alter table cowork_threads add column measured jsonb check (jsonb_typeof(measured) = 'array' and octet_length(measured::text) <= 65536);
