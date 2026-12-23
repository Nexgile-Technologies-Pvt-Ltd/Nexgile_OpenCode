-- REG-3: whether a knowledge file is a draft, valid or replaced (apps/platform-api/src/knowledge/states).
--
-- knowledge_files.document_state: what counts: what a person said (state_set), else what the source says (state_source).
--   state_set, state_set_version, state_set_by, state_set_at: what a person said, of which version of the file, who and
--     when. A new version changes none of it. unknown: the file is in none of the states, although its words say so.
--   state_words, state_word, state_source: the source's own words for the state of the original (an approval state, a
--     page's status, its labels), the one that decides, and what it means by the connection's map.
--   state_found, state_found_words, state_found_place: what the file seems to say of itself, with the words. A proposal
--     only: it counts once a person confirms it.
--   state_read: the version of the rules (states/find.ts) by which the current text was read; 0: not yet. The job
--     knowledge.states takes those files, so the files from before are read after this migration without another step.
-- A file that another one replaces (superseded_by, 0209) is replaced whatever stands here.
--
-- knowledge_connections.state_map: what the words of a connection's documents mean, where an Admin said so:
--   { "<word in small letters>": { "word": "<as written>", "meaning": "draft" | "valid" | "replaced" | "none" } }. The words
--   nobody mapped have a meaning in the code (states/words.ts).
--
-- knowledge_source_nodes.state_words: the words a document system's list has for the state of a page (Confluence Data
--   Center's labels), until the page's file gets them.
--
-- Expand only: new columns.
alter table knowledge_files add column document_state text not null default 'unknown' check (document_state in ('unknown', 'draft', 'valid', 'replaced'));
alter table knowledge_files add column state_set text check (state_set in ('unknown', 'draft', 'valid', 'replaced'));
alter table knowledge_files add column state_set_version integer check (state_set_version >= 1);
alter table knowledge_files add column state_set_by uuid;
alter table knowledge_files add column state_set_at timestamptz;
alter table knowledge_files add column state_words text[] check (cardinality(state_words) <= 50);
alter table knowledge_files add column state_word text check (length(state_word) <= 100);
alter table knowledge_files add column state_source text check (state_source in ('draft', 'valid', 'replaced'));
alter table knowledge_files add column state_found text check (state_found in ('draft', 'replaced'));
alter table knowledge_files add column state_found_words text check (length(state_found_words) <= 200);
alter table knowledge_files add column state_found_place text check (state_found_place in ('header', 'first_page', 'name', 'properties'));
alter table knowledge_files add column state_read integer not null default 0;
alter table knowledge_files add constraint knowledge_files_state_set_by_fkey foreign key (state_set_by) references users (id) on delete set null not valid;
alter table knowledge_files validate constraint knowledge_files_state_set_by_fkey;

alter table knowledge_connections add column state_map jsonb not null default '{}'::jsonb check (jsonb_typeof(state_map) = 'object');

alter table knowledge_source_nodes add column state_words text[] check (cardinality(state_words) <= 50);
