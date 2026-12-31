-- 0224_files_that_do_not_fit: a file of JSON that does not fit its shape is not written, and people see what came (BLD-5, #2204). Its row belongs to a run
-- and is `refused`. A list without entries, written as one line for each, is a file without a byte.
alter table files drop constraint files_check4;
alter table files add constraint files_of_run_check check (run_id is null or state in ('ready', 'gone') or state = 'refused' and why = 'does_not_fit' and version is null) not valid;
alter table files validate constraint files_of_run_check;
alter table files drop constraint files_size_check;
alter table files add constraint files_size_check check (size > 0 or size = 0 and step is not null) not valid;
alter table files validate constraint files_size_check;
