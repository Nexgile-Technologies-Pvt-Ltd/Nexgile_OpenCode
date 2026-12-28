-- DAT-4 (#2006): two more things in a project's business map (0358, docs/agents/questions.md).
--
-- `number`: a number that means one thing for the whole company, such as turnover, is an entry of its own, with its own approval.
-- `access`: a table out of which agents answer questions says which rows each role sees, so nobody decides about it together with others.
--
-- Expand only: wider checks.

alter table studio_map_entries drop constraint studio_map_entries_kind_check;
alter table studio_map_entries add constraint studio_map_entries_kind_check check (kind in ('object', 'link', 'number', 'read', 'rule', 'action')) not valid;
alter table studio_map_entries validate constraint studio_map_entries_kind_check;

alter table studio_map_entries drop constraint studio_map_entries_alone_check;
alter table studio_map_entries add constraint studio_map_entries_alone_check check (alone in ('action', 'money', 'access', 'guess')) not valid;
alter table studio_map_entries validate constraint studio_map_entries_alone_check;

alter table studio_map_decisions drop constraint studio_map_decisions_kind_check;
alter table studio_map_decisions add constraint studio_map_decisions_kind_check check (kind in ('object', 'link', 'number', 'read', 'rule', 'action')) not valid;
alter table studio_map_decisions validate constraint studio_map_decisions_kind_check;
