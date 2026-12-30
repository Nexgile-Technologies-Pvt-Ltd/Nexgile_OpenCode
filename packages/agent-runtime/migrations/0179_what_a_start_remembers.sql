-- 0179_what_a_start_remembers: some systems do not say when something came, such as a row of a workbook (ACT-1, #2135). What a look has seen is
-- kept for the next one, which tells what was not there before. Short marks and no contents: nobody can read a row from them.

alter table app_starts add column remembered jsonb;
