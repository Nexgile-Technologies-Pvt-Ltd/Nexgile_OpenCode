-- ACR-10 (#2511): one more thing in a project's business map (0778, docs/agents/package-format.md).
--
-- `match`: two lists whose records have no number in common, and by which fields the same ones are found in both. It is a description: no row of a source and no pair stands in it. Expand only: wider
-- checks.

alter table studio_map_entries drop constraint studio_map_entries_kind_check;
alter table studio_map_entries add constraint studio_map_entries_kind_check check (kind in ('object', 'link', 'thing', 'word', 'match', 'number', 'example', 'read', 'rule', 'action', 'variant')) not valid;
alter table studio_map_entries validate constraint studio_map_entries_kind_check;

alter table studio_map_decisions drop constraint studio_map_decisions_kind_check;
alter table studio_map_decisions add constraint studio_map_decisions_kind_check check (kind in ('object', 'link', 'thing', 'word', 'match', 'number', 'example', 'read', 'rule', 'action', 'variant')) not valid;
alter table studio_map_decisions validate constraint studio_map_decisions_kind_check;
