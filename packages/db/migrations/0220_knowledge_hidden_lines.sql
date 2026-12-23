-- DRD-9: which lines of a page of a knowledge file were hidden because they look like a secret
-- (apps/platform-api/src/knowledge/hidden-lines.ts): a list of { rules, line, to }, never a value; null for none. The notes of
-- a file with scanned pages are put together from its pages, so each page keeps its own. A file without scanned pages has
-- them in its reading report alone. Expand only.
alter table knowledge_pages add column hidden_lines jsonb;
