-- SRC-12: a document system without any list of its pages (Notion). What is below a page is only known by asking for the
-- page itself, so a listing goes from page to page (apps/platform-api/src/knowledge/connectors/source-nodes.ts).
--
-- knowledge_source_nodes.asked_in: the last listing (`listing`) that asked for what is below the node; another one than
--     `listing`: it is still to be asked. Null: never, or the source's lists tell it.
--   made_at: since when it is there, where the source says it: the order of the rows of a table.
--
-- Expand only: two new columns that are null, without a rewrite.
alter table knowledge_source_nodes add column asked_in uuid;
alter table knowledge_source_nodes add column made_at timestamptz;
