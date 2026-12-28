-- RVW-6 (#1904): a person asks the agent whether a comment is right, and the answer stands in the thread
-- (apps/platform-api/src/specs/comment-checks, docs/specs/comments.md#ask-the-agent).
--
-- spec_comment_threads.asked_by, asked_at, asked_job: who asked last, when, and the agent job that looks at it. They are emptied when the
-- answer is written. asked_job has no foreign key, as `settled_by` has none: a job is deleted after a year, and a thread whose job is gone
-- says nothing of it.
-- asked_problem: why the job, which ended well, left no answer in this thread ('no_answer', 'not_for_all', 'secret', 'personal_data', 'full').
-- offer_by: the comment of the thread that offers its change (`offer`): the agent's answer; null: the first one. No foreign key, as
-- `not_a_problem` has none: a comment is never removed without its thread.
--
-- spec_comments.verdict: 'right', 'not_right' or 'cannot_tell' makes the comment the agent's answer to "is this comment right?".
-- read_places: the places that the answer rests on, each in the form of `spec_comment_threads.other`; checked for the reader at each read.
-- might_know: with 'cannot_tell', the person who might know.
--
-- Expand only: eight nullable columns, metadata only. The checks allow every row there is, so they are added `not valid` and validated
-- afterwards, a scan that lets reads and writes go on. The release before this one neither reads nor writes the columns.
alter table spec_comment_threads add column asked_by uuid references users(id) on delete set null;
alter table spec_comment_threads add column asked_at timestamptz;
alter table spec_comment_threads add column asked_job uuid;
alter table spec_comment_threads add column asked_problem text;
alter table spec_comment_threads add column offer_by uuid;
alter table spec_comments add column verdict text;
alter table spec_comments add column read_places jsonb;
alter table spec_comments add column might_know uuid references users(id) on delete set null;
alter table spec_comment_threads
  add constraint spec_comment_threads_asked_check check ((asked_at is null) = (asked_job is null) and (asked_problem is null or (asked_at is not null and asked_problem in ('no_answer', 'not_for_all', 'secret', 'personal_data', 'full')))) not valid;
alter table spec_comments
  add constraint spec_comments_verdict_check check ((verdict is null or verdict in ('right', 'not_right', 'cannot_tell'))
    and (verdict is null) = (read_places is null) and (might_know is null or verdict = 'cannot_tell')
    and (read_places is null or (jsonb_typeof(read_places) = 'array' and jsonb_array_length(read_places) <= 6 and pg_column_size(read_places) <= 65536))) not valid;
alter table spec_comment_threads validate constraint spec_comment_threads_asked_check;
alter table spec_comments validate constraint spec_comments_verdict_check;
