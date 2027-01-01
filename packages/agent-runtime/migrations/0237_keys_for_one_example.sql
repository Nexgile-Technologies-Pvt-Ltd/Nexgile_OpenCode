-- 0237_keys_for_one_example: a key that does one thing with one agent or workflow, made beside the example that needs it (TLK-3, #2178). docs/agents/ready-code.md
alter table access_keys drop constraint access_keys_role_check;
alter table access_keys add constraint access_keys_role_check check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator', 'worker', 'agent', 'caller', 'costs', 'memory', 'guard', 'program'));
-- {"package", "kind": "workflow" | "agent", "name", "may": ["start", "files", …]}
alter table access_keys add column program jsonb;
alter table access_keys add constraint access_keys_program_check check ((role = 'program') = (program is not null));
