-- 0121_known_questions: questions whose answer is known, and how well a knowledge base finds them (KBS-5, #1998). docs/agents/knowledge-bases.md

-- What people ask, with the parts of the documents that somebody has marked as the right or the wrong one for it.
create table knowledge_questions (
  area_id text not null,
  base_id text not null,
  id uuid not null,
  question text not null,
  same_as text not null,                           -- a digest of its words: the same question is in a base once
  state text not null check (state in ('known', 'draft')), -- draft: a model has written it, and no person has said yet that it is good
  come_from text not null check (come_from in ('search', 'hand', 'file', 'model')),
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  changed_at timestamptz not null,                 -- of its words or its marks: a measurement from before that is not compared with one after it
  draft_answer text,                               -- what a model has made up to search with (HyDE), kept so that each measurement does not pay for it again
  draft_ms int,
  primary key (area_id, id),
  unique (area_id, base_id, same_as),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);
create index knowledge_questions_list_idx on knowledge_questions (area_id, base_id, state, id);

-- A part is named by its document and its text, because its number is another one as soon as somebody changes the document or the length of the parts.
create table knowledge_marks (
  area_id text not null,
  question_id uuid not null,
  number int not null check (number > 0),
  base_id text not null,
  name text not null,                              -- of the document
  title text not null,                             -- as it was then: the document can be gone
  place text not null,
  passage text,                                    -- the text that was marked. Null: any part of the document
  is_right boolean not null,
  primary key (area_id, question_id, number),
  foreign key (area_id, question_id) references knowledge_questions (area_id, id) on delete cascade
);
create index knowledge_marks_document_idx on knowledge_marks (area_id, base_id, name);

-- Questions that a model drafts out of the documents. One wish of a base at a time, and the last one stays, so that people see what came of it.
create table knowledge_drafting (
  area_id text not null,
  base_id text not null,
  id uuid not null,
  wanted int not null check (wanted > 0),
  looked int not null default 0,                   -- parts that were shown to the model, or that could not be
  written int not null default 0,
  why text,                                        -- it ended early: no_model, no_price, no_money, away, kept, no_text, stopped
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  ended_at timestamptz,
  held_by text,
  held_until timestamptz,
  primary key (area_id, base_id),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);

-- One run over all known questions, in one version of the base and for several settings side by side.
create table knowledge_measurements (
  area_id text not null,
  base_id text not null,
  number int not null check (number > 0),
  id uuid not null,                                -- the email that tells the owner that it got worse
  version int not null,
  ways jsonb not null,                             -- [{"tries": null, "settings": {…}}]: the first one is how the base is searched
  why text not null check (why in ('asked', 'changed')),
  state text not null check (state in ('open', 'done', 'stopped', 'failed')),
  questions int not null,                          -- how many there were at its beginning
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  ended_at timestamptz,
  before int,                                      -- the measurement with which it was compared
  lost int not null default 0,                     -- questions that found their right part among the first five then, and not now
  won int not null default 0,
  tries int not null default 0,
  again int not null default 0,                    -- so often it was asked once more what was asked while something was missing
  held_by text,
  held_until timestamptz,
  primary key (area_id, base_id, number),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);
create unique index knowledge_measurements_open_idx on knowledge_measurements (area_id, base_id) where state = 'open';
create unique index knowledge_measurements_id_idx on knowledge_measurements (area_id, id);

-- What one question found in one way. No text and no name of a document: these are looked up when somebody reads it, with their own rights.
create table knowledge_measured (
  area_id text not null,
  base_id text not null,
  number int not null,
  way int not null check (way >= 0),
  question_id uuid not null,
  place int check (place > 0),                     -- of the first right part, among those that an agent gets
  wrong_place int check (wrong_place > 0),
  why text check (why in ('gone', 'text_gone', 'not_marked')), -- it does not count: no right part of it is in this version, or nobody has marked one
  lacks text,                                      -- something was missing, such as the model for the meaning, so it is not compared with others
  ms int not null check (ms >= 0),
  found jsonb not null,                            -- the first five: [{"d": "<document>", "n": 3, "s": 0.91, "is": "right"}]
  primary key (area_id, base_id, number, way, question_id),
  foreign key (area_id, base_id, number) references knowledge_measurements (area_id, base_id, number) on delete cascade,
  foreign key (area_id, question_id) references knowledge_questions (area_id, id) on delete cascade
);
create index knowledge_measured_question_idx on knowledge_measured (area_id, question_id);

-- The settings that are measured beside those of the base: [{"by": "words"}]. Null: the words alone and the meaning alone
alter table knowledge_bases add column compared jsonb;

grant select, insert, update, delete on knowledge_questions, knowledge_marks, knowledge_drafting, knowledge_measurements, knowledge_measured to nexgile_agents;

alter table knowledge_questions enable row level security;
alter table knowledge_questions force row level security;
create policy one_area on knowledge_questions
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_marks enable row level security;
alter table knowledge_marks force row level security;
create policy one_area on knowledge_marks
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_drafting enable row level security;
alter table knowledge_drafting force row level security;
create policy one_area on knowledge_drafting
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_measurements enable row level security;
alter table knowledge_measurements force row level security;
create policy one_area on knowledge_measurements
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_measured enable row level security;
alter table knowledge_measured force row level security;
create policy one_area on knowledge_measured
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
