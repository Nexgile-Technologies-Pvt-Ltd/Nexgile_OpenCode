-- SOU-2 (#2252): a difference between the sources of a page, raised at its sentence by the agent that wrote the page
-- (apps/platform-api/src/specs/flags, docs/specs/comments.md#flags). It is a comment thread with a kind; its question and its answers are a row of
-- spec_review_questions (0462).
--
-- flag: `{says, wrote}`: what the other place says, and what was written for now and why. raised_from: the flag it was made from,
-- `<answer>:<proposal>:<number>`, so that it is made once however often it is tried. flag_mark: a SHA-256 of its kind, the words of its
-- sentence and the words of the other place: a flag that somebody closed is not raised again for the same ones. flag_place: a
-- SHA-256 of the other place alone: the flags on other pages that rest on the same words. kept: a person decided that the text stays.
-- Expand only: nullable columns, and one with a default.
alter table spec_comment_threads
  add column flag jsonb check (flag is null or jsonb_typeof(flag) = 'object'),
  add column raised_from text check (char_length(raised_from) <= 100),
  add column flag_mark text check (char_length(flag_mark) <= 64),
  add column flag_place text check (char_length(flag_place) <= 64),
  add column kept boolean not null default false;
