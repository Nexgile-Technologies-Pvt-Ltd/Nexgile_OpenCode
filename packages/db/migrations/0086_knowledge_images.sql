-- KB-1 (#729): images as knowledge files. PNG, JPEG, GIF and WebP join the `knowledge` object class's types (a list in
-- code, apps/platform-api/src/knowledge/limits.ts; `knowledge_versions.content_type` has no list to change). An image
-- is not converted: its searchable text is its name and the description its uploader typed, kept here. Notes and
-- other files may carry one too; null when nobody typed one.
-- Additive (a nullable column with no default rewrites no row), so the code before this release keeps working.
alter table knowledge_files add column description text check (length(description) between 1 and 2000);
