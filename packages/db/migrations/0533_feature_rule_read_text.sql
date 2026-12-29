-- QAL-2 (#1955): what a rule said when its lines of code were named (docs/specs/rule-evidence.md). A meeting decides "21 days", the rule says it at
-- once, and the code does 14 until somebody builds it. Until now only the key of the earlier words was kept with the lines, so a page could say
-- that the words changed and not what the code still does.
--
-- feature_rules.read_text: the words of the rule for which lines of code were named last, once the rule has other words than these. Null: its words
-- never changed after its code was read, or its code was never read. It stays when lines are named for the new words too: then nobody reads it.
--
-- Expand only: a new column.

alter table feature_rules add column read_text text check (char_length(read_text) <= 4000);
