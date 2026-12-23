-- SRC-6.3 (#909): when the permissions of a copied file were read at its source, so that they are read again in time
-- (apps/platform-api/src/knowledge/readers/reading.ts, daily.ts and fresh.ts).
--
-- knowledge_files.access_checked_at: as of when the readers of the file hold: the moment its permissions were read, or the
-- older one at which the people of a group in them were. Null: they were never read, or the source's rule asks for none.
-- knowledge_principals.read_at: when the address of a person was read; members_read_at (0256) is a group's.
-- knowledge_sources.readers_next_at: when the source's permissions are read next; null: never, its rule asks for none.
--
-- Expand only: three nullable columns.
alter table knowledge_files add column access_checked_at timestamptz;
alter table knowledge_principals add column read_at timestamptz;
alter table knowledge_sources add column readers_next_at timestamptz;

update knowledge_sources set readers_next_at = now() where kind <> 'api' and coalesce(readers_rule, 'source') = 'source' and state not in ('disconnected', 'removing');
