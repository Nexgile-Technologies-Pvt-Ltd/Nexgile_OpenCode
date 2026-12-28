-- RVW-2 (#1900): a person says of a finding that it is not a problem, and why; and when an agent last reviewed a document
-- (apps/platform-api/src/specs/comments.ts, docs/specs/comments.md#not-a-problem).
--
-- spec_comment_threads.not_a_problem: the comment of the thread that holds the reason; the thread was resolved with it. Null:
-- the thread is open, or was resolved without saying so. No foreign key: a comment is never removed without its thread
-- (deleting it empties its text), and a thread goes with all of its comments.
-- not_a_problem_of: a SHA-256 of the words of the paragraph as they were then. The finding is not reported again
-- while they are the same; the words themselves are not kept a second time.
--
-- spec_documents.reviewed_at: when the last review of the document by an agent ended (an answer that ran Review
-- requirements or Review design to its end). Null: never.
--
-- Expand only: three nullable columns, metadata only. The release before this one neither reads nor writes them: a thread it
-- opens again keeps its reason, which is read of a resolved thread only, and is written anew with each resolve.
alter table spec_comment_threads add column not_a_problem uuid;
alter table spec_comment_threads add column not_a_problem_of text;
alter table spec_documents add column reviewed_at timestamptz;
alter table spec_comment_threads
  add constraint spec_comment_threads_not_a_problem_of_check check (not_a_problem_of is null or not_a_problem_of ~ '^[0-9a-f]{64}$') not valid;
alter table spec_comment_threads validate constraint spec_comment_threads_not_a_problem_of_check;
