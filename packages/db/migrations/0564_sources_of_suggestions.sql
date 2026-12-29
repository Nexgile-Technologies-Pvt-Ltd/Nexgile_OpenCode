-- QAL (#1865): what a suggestion or a comment says of where it came from fits (docs/specs/design-docs.md).
--
-- source_ref of a suggestion that follows moved files (BRN-3) holds up to 20 paths, each with its old and its new place: about 12 usual ones passed
-- 2 KB. Then the check refused the row, and with it the whole check of the document's links: none of them got a new status. 20 of the longest paths
-- have 170 KB. The other three hold names of up to 200 characters (an automation, a program, a token), three bytes each in Japanese.
--
-- Only wider: the release before this one writes at most what the old checks let through.
alter table spec_suggestions drop constraint spec_suggestions_source_ref_check;
alter table spec_suggestions add constraint spec_suggestions_source_ref_check check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 262144)) not valid;
alter table spec_comments drop constraint spec_comments_source_ref_check;
alter table spec_comments add constraint spec_comments_source_ref_check check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 8192)) not valid;
alter table open_points drop constraint open_points_source_ref_check;
alter table open_points add constraint open_points_source_ref_check check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 8192)) not valid;
alter table requirement_sources drop constraint requirement_sources_source_ref_check;
alter table requirement_sources add constraint requirement_sources_source_ref_check check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 8192)) not valid;
alter table spec_suggestions validate constraint spec_suggestions_source_ref_check;
alter table spec_comments validate constraint spec_comments_source_ref_check;
alter table open_points validate constraint open_points_source_ref_check;
alter table requirement_sources validate constraint requirement_sources_source_ref_check;
