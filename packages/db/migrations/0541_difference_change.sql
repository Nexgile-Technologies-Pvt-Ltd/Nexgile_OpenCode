-- QAL-2 (#1955): who changed the code that a difference is about (apps/platform-api/src/drift/differences/who-changed.ts,
-- docs/specs/drift-checks.md#who-changed-the-code). A pull request says who wrote it; a commit that was pushed without one said nothing, so
-- nobody read whose change it was, nor with which words.
--
-- drift_difference_places, only of a side that is code: change_commit is the commit that gave the lines the words of now, change_author who
-- wrote it (the name in the commit), change_words the first line of what they said about it, change_at when. change_for: the MD5 of the words
-- (says) that this was looked up for. When the lines have other words since, it is looked up again, and until then nobody reads it. All
-- others null with change_for set: the host did not say.
--
-- Expand only: nullable columns, metadata only. The release before this one neither reads nor writes them.
alter table drift_difference_places
  add column change_for text check (change_for ~ '^[0-9a-f]{32}$'),
  add column change_commit text check (change_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  add column change_author text check (char_length(change_author) between 1 and 200),
  add column change_words text check (char_length(change_words) between 1 and 300),
  add column change_at timestamptz;
