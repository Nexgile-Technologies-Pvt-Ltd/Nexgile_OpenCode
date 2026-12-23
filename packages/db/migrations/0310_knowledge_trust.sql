-- SRC-16: how much a source and a file count when two of them differ (apps/platform-api/src/knowledge/trust), and the words of a
-- file that the agent does not get (apps/platform-api/src/knowledge/left-out).
--
-- knowledge_sources.trust: the level of a source, which its files have. approved: published by the few people responsible;
--   working: working material, which many people can edit; conversation: messages, notes of a call.
--
-- knowledge_files.trust_set, trust_set_by, trust_set_at: the level a person gave one file, who and when; null: the file has its
--   source's level, and working without a source. trust_set_version: the version of the file they looked at; null once the text
--   of that version was changed (a note, a corrected page). approved holds only while it is the file's current version.
--
-- knowledge_chunks.left_out: the words that the passage's text has a placeholder for, because they speak to an AI or because
--   nobody who opens the file sees them: [{ "n": 1, "why": "speaks_to_ai" | "unseen", "words": "..." }]. People see them on the
--   page with the file's text, the agent does not.
--
-- Expand only: new columns.
alter table knowledge_sources add column trust text not null default 'working' check (trust in ('approved', 'working', 'conversation'));

alter table knowledge_files add column trust_set text check (trust_set in ('approved', 'working', 'conversation'));
alter table knowledge_files add column trust_set_version integer check (trust_set_version >= 1);
alter table knowledge_files add column trust_set_by uuid;
alter table knowledge_files add column trust_set_at timestamptz;
alter table knowledge_files add constraint knowledge_files_trust_set_by_fkey foreign key (trust_set_by) references users (id) on delete set null not valid;
alter table knowledge_files validate constraint knowledge_files_trust_set_by_fkey;

alter table knowledge_chunks add column left_out jsonb check (jsonb_typeof(left_out) = 'array');
