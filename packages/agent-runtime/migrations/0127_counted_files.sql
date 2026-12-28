-- 0127_counted_files: how much is in a file that the Runtime has written, such as 1 sheet and 14 rows, so that a list says it before somebody opens the
-- file (FIL-4, #2025). `[{"what": "pages", "count": 2}]`. The pages of a Word file are counted when it is printed or looked at for the first time.
alter table files add column holds jsonb;
-- Whoever looks at a Word file sees the PDF that was made of it
create index files_made_from on files (area_id, made_from) where made_from is not null;
