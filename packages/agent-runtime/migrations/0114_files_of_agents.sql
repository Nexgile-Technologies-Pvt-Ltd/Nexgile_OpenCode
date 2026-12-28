-- 0114_files_of_agents: what a program of an agent has drawn or written becomes a file of its case, and what the program has said is an answer
-- on which the work can rest (SBX-3, #2074).

alter table files drop constraint files_given_as_check;
alter table files add constraint files_given_as_check check (given_as in ('person', 'api', 'event', 'connection', 'agent')) not valid;
alter table files validate constraint files_given_as_check;
-- The step and the program that made it. Null: somebody gave it.
alter table files add column step text;
alter table files add column request_key text;
-- The file that has taken its place: the same step has written one with the same name once more
alter table files add column newer text;
alter table files add constraint files_made_check check ((step is null) = (request_key is null));

alter table observations drop constraint observations_tool_kind_check;
alter table observations add constraint observations_tool_kind_check check (tool_kind in ('read', 'action', 'code')) not valid;
alter table observations validate constraint observations_tool_kind_check;
