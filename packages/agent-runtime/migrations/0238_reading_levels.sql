-- BLD-4: how much is read on the pages of a file that are pictures: only its words, everything on the page, or everything where the words are not sure.
-- Null: nobody has said it for this field or this knowledge base, and the setting of the area counts.
alter table files add column reading text check (reading in ('text', 'everything', 'itself'));
alter table question_files add column reading text check (reading in ('text', 'everything', 'itself'));
alter table knowledge_bases add column reading text check (reading in ('text', 'everything', 'itself'));
-- the documents of which more was read since (`search_documents.reading` below 0) are read again, and none of those that only an older program has read
alter table knowledge_rebuilds add column pages boolean not null default false;
-- a person has asked for everything on this page, whatever the field, the base or the area says
alter table page_pieces add column wanted boolean not null default false;
-- nobody can read this document of a base before whoever finds everything on its pages has done so, and that one is away or has no money left for the day.
-- It waits in a change of its own, and a newer text of the same document does not wait for it
alter table knowledge_items add column behind boolean not null default false;
