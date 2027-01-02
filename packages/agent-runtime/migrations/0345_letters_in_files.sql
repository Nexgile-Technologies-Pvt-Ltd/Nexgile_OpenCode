-- 0345_letters_in_files: "please see the attached letter", and nobody looked into it (#2215). What a program finds in letters can stand in an attached file,
-- and whoever reads it gets there. docs/agents/letters-in-files.md
alter table danger_reports add column in_file text;  -- the file in which the letter stands, of `files` or `question_files`. Null: the mail or the form itself says it
alter table person_asks add column in_file text;     -- the same
alter table promises add column in_file text;        -- the same, of a day that a letter sets
