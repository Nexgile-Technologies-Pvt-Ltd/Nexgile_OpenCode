-- SRC-9 (#912): when the access of a connection ended, and what the files that follow its source are then.
--
-- knowledge_connections.access_ended_at: since when the document system lets the connection in no more: its credential ran
-- out, or was refused. Null while it is let in, and while nobody can say (the source does not answer). For seven days from
-- then the files whose readers are those of the source stay readable for whom they were; then they close
-- (docs/specs/knowledge.md). A good check empties it.
-- expand-contract: a nullable column without a default; the release before leaves it alone.
alter table knowledge_connections add column access_ended_at timestamptz;
