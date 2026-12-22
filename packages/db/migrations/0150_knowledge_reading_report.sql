-- DRD-1: what reading a file found that its text alone does not say (no text, little text), so that nobody trusts text
-- that is not there (apps/platform-api/src/knowledge/reading-report.ts).
--
-- reading_report: a list of notes, each with a code, a count and at most 20 places; never the file's text, except the
-- name of a sheet. Empty for a file without notes and for one read before this release. converter_version: the version
-- of the converter that read the version, null for one read before this release and for one that is not converted (an
-- image, a note written in the editor); a file read by an older converter can be read again.
--
-- Expand only: a constant default, so no table is rewritten; the release before this one writes and reads the rows
-- without these columns.
alter table knowledge_versions add column reading_report jsonb not null default '[]' check (jsonb_typeof(reading_report) = 'array');
alter table knowledge_versions add column converter_version integer check (converter_version >= 1);
alter table spec_agent_chat_attachments add column reading_report jsonb not null default '[]' check (jsonb_typeof(reading_report) = 'array');
