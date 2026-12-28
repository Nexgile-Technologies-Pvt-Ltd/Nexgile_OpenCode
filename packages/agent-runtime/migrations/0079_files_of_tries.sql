-- 0077_files_of_tries: files in the tries of a draft and in the tests of a package (FIL-1, #2022).

-- Null: the bytes are the file. Else somebody made the file up and said only what stands in it: `text`, or `nothing` when nobody can read it, as a
-- photo. Its name says what kind of file it is, and the bytes are that text.
alter table files add column told text check (told in ('text', 'nothing'));
alter table question_files add column told text check (told in ('text', 'nothing'));

-- The case of the try from whose steps this try went on. What those steps gave can name files of that case.
alter table cases add column from_try text;
