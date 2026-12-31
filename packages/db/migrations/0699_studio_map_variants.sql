-- STP-2 (#2170): one more thing in a project's business map (0531, docs/agents/map-review.md).
--
-- `variant`: what is different in a decision table for some regions, customers or plans. Somebody approves each variant alone, and it stands in the
-- file of its rule. Its name is that of the rule and its own, with a point between them: `refund.austria`.
--
-- Expand only: wider checks.

alter table studio_map_entries drop constraint studio_map_entries_kind_check;
alter table studio_map_entries add constraint studio_map_entries_kind_check check (kind in ('object', 'link', 'number', 'example', 'read', 'rule', 'action', 'variant')) not valid;
alter table studio_map_entries validate constraint studio_map_entries_kind_check;
alter table studio_map_entries drop constraint studio_map_entries_entry_id_check;
alter table studio_map_entries add constraint studio_map_entries_entry_id_check check (length(entry_id) between 1 and 129) not valid;
alter table studio_map_entries validate constraint studio_map_entries_entry_id_check;

alter table studio_map_decisions drop constraint studio_map_decisions_kind_check;
alter table studio_map_decisions add constraint studio_map_decisions_kind_check check (kind in ('object', 'link', 'number', 'example', 'read', 'rule', 'action', 'variant')) not valid;
alter table studio_map_decisions validate constraint studio_map_decisions_kind_check;
alter table studio_map_decisions drop constraint studio_map_decisions_entry_id_check;
alter table studio_map_decisions add constraint studio_map_decisions_entry_id_check check (length(entry_id) between 1 and 129) not valid;
alter table studio_map_decisions validate constraint studio_map_decisions_entry_id_check;
