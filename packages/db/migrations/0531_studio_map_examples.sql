-- DAT-6 (#2008): one more thing in a project's business map (0463, docs/agents/questions.md).
--
-- `example`: a question whose answer was right, with its query. Somebody approves it, and later questions like it get the query as a pattern.
--
-- Expand only: wider checks.

alter table studio_map_entries drop constraint studio_map_entries_kind_check;
alter table studio_map_entries add constraint studio_map_entries_kind_check check (kind in ('object', 'link', 'number', 'example', 'read', 'rule', 'action')) not valid;
alter table studio_map_entries validate constraint studio_map_entries_kind_check;

alter table studio_map_decisions drop constraint studio_map_decisions_kind_check;
alter table studio_map_decisions add constraint studio_map_decisions_kind_check check (kind in ('object', 'link', 'number', 'example', 'read', 'rule', 'action')) not valid;
alter table studio_map_decisions validate constraint studio_map_decisions_kind_check;
