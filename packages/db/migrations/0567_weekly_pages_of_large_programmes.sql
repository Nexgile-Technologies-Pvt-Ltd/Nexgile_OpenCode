-- SGN-4.2 (#1865): the weekly page of a large programme fits (docs/specs/programmes.md).
--
-- The page that is written from the numbers has a line of about 200 characters for each project, and one for each release that is planned. With about
-- 90 of the 100 projects a programme takes it passed 20,000 characters: then it was not written at all. With 100 projects, 200 releases and the
-- longest names it has about 110,000.
--
-- Only wider: the release before this one writes at most what the old check let through.
alter table programme_weeks drop constraint programme_weeks_markdown_check;
alter table programme_weeks add constraint programme_weeks_markdown_check check (char_length(markdown) between 1 and 150000) not valid;
alter table programme_weeks validate constraint programme_weeks_markdown_check;
