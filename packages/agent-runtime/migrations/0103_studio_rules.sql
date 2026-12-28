-- 0103_studio_rules: what the units of the organisation in Studio say about the agents here (ORG-3, #2055), as Studio said it last. It goes with
-- the connection: a Runtime that is paired anew begins without any. docs/agents/units.md says what holds.
alter table studio_link add column rules_digest text check (rules_digest ~ '^[0-9a-f]{64}$');
alter table studio_link add column rules jsonb;
