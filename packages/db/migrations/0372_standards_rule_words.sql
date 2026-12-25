-- DSI-2 (#1111): a rule of a standards file is its words, and its number may change: one that is taken out of a numbered list
-- gives every rule behind it another number, and each keeps its level, owner and exceptions
-- (apps/platform-api/src/standards/rules.ts, `matchRules`). A number that is used again belongs to another rule, so a
-- retired rule must not hold it: 0371's index takes the place of this constraint.
alter table design_standard_rules drop constraint design_standard_rules_standard_id_number_key;
