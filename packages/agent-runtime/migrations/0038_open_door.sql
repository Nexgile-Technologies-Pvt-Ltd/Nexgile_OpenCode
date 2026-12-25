-- 0038_open_door: agents that were built with another kit act through the gateway (ADK-7, #1421). docs/agents/open-door.md says what
-- they get and what they do not get.

-- A key for such an agent can do nothing else: it names the agent of a package, and the workflow whose cases the agent works on.
alter table access_keys drop constraint access_keys_role_check;
alter table access_keys add constraint access_keys_role_check check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator', 'worker', 'agent'));
alter table access_keys add column agent jsonb;  -- { "package": "refund-clerk", "agent": "refund-clerk", "workflow": "refunds-by-clerk" }
alter table access_keys add constraint access_keys_agent_check check ((role = 'agent') = (agent is not null));

-- A run that such an agent works on. The Runtime does not run its steps: it checks, counts and records each call that comes in.
alter table runs add column door_agent text;     -- the id of the agent in the package. Null: a run of the Runtime itself
alter table runs add column door_case boolean;   -- the agent said which case its calls belong to. False: each call was a case of its own
alter table runs add constraint runs_door_check check ((door_agent is null) = (door_case is null));
