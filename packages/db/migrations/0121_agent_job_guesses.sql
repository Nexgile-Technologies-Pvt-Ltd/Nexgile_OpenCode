-- GRN-6.2: the guesses of a Draft or Refine agent job.
--
-- agent_jobs.guess_count: how many comment threads the job left on passages of its document where the agent had to
-- guess (a number, a rule or a name nothing it read gave it), each saying what it assumed. The threads themselves are
-- SPC-05's (spec_comment_threads, source `agent` with the job's id); the job keeps only their number, at most 10
-- (`SPEC_AGENT_GUESSES_MAX`), shown beside its suggestions ("Draft: Done, 3 suggestions, 2 guesses").
--
-- Additive: one column with a default, so existing rows and the code before GRN-6.2 keep working.
alter table agent_jobs
  add column guess_count integer not null default 0 check (guess_count between 0 and 10);
