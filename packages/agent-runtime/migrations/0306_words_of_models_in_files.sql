-- 0306_words_of_models_in_files: what a file that the Runtime has written says about itself, when words of a model stand in it (#2215). docs/agents/written-by-ai.md
-- Left empty: it says nothing, as every file that an older version of the program has written.
alter table files
  add column ai_words text,
  -- the number in its mark, the same for each version of one name in a case. A column of its own, because under row-level security no index serves a value inside of JSON
  add column ai_mark text,
  -- no look at the rows that are there: they have nothing in it, and nobody has to wait for that
  add constraint files_ai_words_check check (ai_words in ('all', 'part')) not valid;
