-- 0048_documents_of_a_read: on which pages an action rests (KDL-5, #1400).
--
-- Numbers and versions of pages, and no title and no text: so nothing of it is about a person.

alter table observations add column documents jsonb;      -- [{"page", "version", "holdsFor"}, ...]: what the answer was made of; null for a read of something else
alter table observations add column decided_in text;       -- the step whose answer was held to what these pages say; null: nobody has done that
