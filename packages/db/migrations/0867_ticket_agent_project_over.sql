-- #2548: ticket_agent_runs.ended_as `system_off` and `archived`: the agent stopped because the system of the ticket's project was switched off (RPL-9), or because
-- the project was archived (apps/platform-api/src/automations/ticket-starts/with-project.ts). Expand only: the older values stay.
alter table ticket_agent_runs drop constraint if exists ticket_agent_runs_ended_as_check;
alter table ticket_agent_runs add constraint ticket_agent_runs_ended_as_check check (ended_as in ('taken_away', 'closed', 'gone', 'told_to', 'system_off', 'archived')) not valid;
alter table ticket_agent_runs validate constraint ticket_agent_runs_ended_as_check;
