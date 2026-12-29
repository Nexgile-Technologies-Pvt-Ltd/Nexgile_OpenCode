-- QAL (#1865): the rules of the organisation's standards files are read again. A long numbered list was cut behind the number of an entry where the index
-- ends a piece, and the rule of that number was in no list and in no check, without a word. What is read now puts such an entry together again
-- (`joinLongParagraphs` in apps/platform-api/src/knowledge/chunker.ts), so the files themselves stay as they are.
--
-- A file without `read_at` is read in the next round (`changedStandardsFiles` in apps/platform-api/src/standards/rules.ts). Its rules stay until then, and
-- the owner, the level and the exceptions of a rule stay with its words.
update design_standards set read_at = null;
