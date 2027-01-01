-- CMP-2 (#2434): two more things in a project's business map (0700, docs/agents/package-format.md).
--
-- `thing`: one and the same in several sources, such as the customer of the CRM and of the ERP, with the rule that makes one key of their two.
-- `word`: what people of the company say, and which thing or number of the map they mean by it.
--
-- Both are descriptions. No row of a source stands in them. Expand only: wider checks.

alter table studio_map_entries drop constraint studio_map_entries_kind_check;
alter table studio_map_entries add constraint studio_map_entries_kind_check check (kind in ('object', 'link', 'thing', 'word', 'number', 'example', 'read', 'rule', 'action', 'variant')) not valid;
alter table studio_map_entries validate constraint studio_map_entries_kind_check;

alter table studio_map_decisions drop constraint studio_map_decisions_kind_check;
alter table studio_map_decisions add constraint studio_map_decisions_kind_check check (kind in ('object', 'link', 'thing', 'word', 'number', 'example', 'read', 'rule', 'action', 'variant')) not valid;
alter table studio_map_decisions validate constraint studio_map_decisions_kind_check;
