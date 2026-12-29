-- FIN-3 (#2089): whoever changes what holds in a business unit, such as a larger budget, can say why (docs/agents/units.md#rules-from-above).
--
-- org_unit_rules.reason: at most 200 characters, as the person wrote it; null when nobody said anything, and for every set written before.
--
-- Expand only: a new column.

alter table org_unit_rules add column reason text check (char_length(reason) between 1 and 200);
