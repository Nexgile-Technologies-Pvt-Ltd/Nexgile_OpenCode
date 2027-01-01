-- 0275_deleted_areas: an area that nobody needs any more is deleted with everything in it, by a command with the login of the owner (#2215). Its name stays, so that no other area gets it:
-- copies of its record and systems outside know it by this name. docs/agents/close-an-area.md
alter table areas add column deleted_at timestamptz;
alter table areas add column deleted_by text;
alter table areas add constraint areas_deleted_check check ((deleted_at is null) = (deleted_by is null) and (deleted_at is null or closed_at is not null));
