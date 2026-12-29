-- 0168_read_again: what the parts of a document were made with, so that a knowledge base can have its older ones read once more (part of #1979).
-- docs/agents/knowledge-bases.md
--
-- The Runtime learns to read files better, and a document keeps the parts that were made when it came. Making them again costs time, and with some
-- models money, so a person says when. Then it goes as with another length of the parts: beside the ones that answer, and all at once.

-- `READING` of store/search.ts of the program that has read it. 1: from before anybody counted
alter table search_documents add column reading int not null default 1;
-- read_again: the settings stay as they are, and only what an older reading has made is made again
alter table knowledge_rebuilds add column what text not null default 'settings' check (what in ('settings', 'read_again'));
-- So many had to be read again when it began. Null: all of them are, for other settings
alter table knowledge_rebuilds add column documents int check (documents >= 0);
-- read_again: the documents of the version before, of which some have other parts now
alter table knowledge_versions drop constraint knowledge_versions_what_check;
alter table knowledge_versions add constraint knowledge_versions_what_check check (what in ('change', 'back', 'refused', 'settings', 'read_again'));
