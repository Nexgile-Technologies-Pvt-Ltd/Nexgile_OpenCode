-- EDT-3: a spec document takes an HTML prototype (up to 5 MB) and an MP4 or WebM video (up to 100 MB) besides its
-- images. platform-api checks each type's own limit before it writes a row (`attachmentMaxBytes`: 10 MB for every
-- other file, as before); the row's check only bounds the size, so it widens from 10 MB to 100 MB (104,857,600 bytes).
-- Expand only: a release before EDT-3 writes at most 10 MB and keeps working. Every row has 10 MB at most, so the
-- new check holds for them; the table is the attachments' metadata (one short row per file), so checking it is quick
-- under the file's 5 s lock_timeout.
alter table spec_attachments drop constraint spec_attachments_size_bytes_check;
alter table spec_attachments add constraint spec_attachments_size_bytes_check check (size_bytes between 1 and 104857600);
