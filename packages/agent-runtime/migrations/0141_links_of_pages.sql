-- Which pages a page leads to, for the readings in which its site says only that it is the one of before (KBS-6, #1999). docs/agents/knowledge-bases.md
alter table knowledge_source_pages add column links bigint[]; -- `place` of each of them. Null: not all of them are known, so the next reading asks for the whole page
