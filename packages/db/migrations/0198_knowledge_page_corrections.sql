-- DRD-5: what a person made of the text of a scanned page (apps/platform-api/src/knowledge/page-corrections.ts).
--
-- corrected_text: the page's text in place of read_text, which stays beside it; '' for a page with nothing worth keeping.
-- corrected_by, corrected_at: who wrote it and when. revision: counts the corrections of the page, so that of two people
-- who correct it at once the second is told.
--
-- A file that is converted again keeps them; a new version has pages of its own, without them. Expand only.
alter table knowledge_pages
  add column corrected_text text,
  add column corrected_by uuid references users (id) on delete set null,
  add column corrected_at timestamptz,
  add column revision integer not null default 0;
alter table knowledge_pages
  add constraint knowledge_pages_corrected_check check ((corrected_text is null) = (corrected_at is null) and char_length(corrected_text) <= 100000) not valid;
alter table knowledge_pages validate constraint knowledge_pages_corrected_check;
