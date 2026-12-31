-- BLD-4: a person says for one file how much is read on its pages that are pictures, also for one that came with an answer.
grant update (reading) on question_files to nexgile_agents;

-- when a person has asked for everything on a page: whoever has lost the answer to the wish sees by it that it was heard
alter table page_pieces add column asked_at timestamptz;
