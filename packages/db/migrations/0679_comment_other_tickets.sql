-- WLK-2 (#2284): the other place of a comment may be the words of a copied ticket, or of a file that a person attached to their chat (docs/specs/comments.md#flags).
--
-- The program has both since SOU-2, and this check knew neither: a flag that an agent set because of a ticket was on the card of the page and never became a
-- comment. The job `specs.flags.raise` makes those that wait, as often as it tries.
--
-- Expand only: two more words.

alter table spec_comment_threads drop constraint spec_comment_threads_other_check;
alter table spec_comment_threads add constraint spec_comment_threads_other_check
  check (other is null or (jsonb_typeof(other) = 'object' and other->>'type' in ('document', 'file', 'code', 'ticket', 'attachment') and pg_column_size(other) <= 65536)) not valid;
alter table spec_comment_threads validate constraint spec_comment_threads_other_check;
