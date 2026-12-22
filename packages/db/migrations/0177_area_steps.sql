-- RPL-4 (#1040): the next steps of a product's areas that a person dismissed on the project's home
-- (apps/platform-api/src/specs/area-steps.ts). Get started's run of a product that is partly built and partly new
-- names its areas and what happens with each (`state -> 'areas'`), and the home shows one next step for each until it
-- is done or dismissed. `dismissed` lists the dismissed ones, each `{ "name", "answer", "at" }`: it is kept beside the
-- state because the agent's chat replaces the state whole, and a step comes back when the area gets another answer.
-- Never a document's text; who dismissed it is in the project's activity.
--
-- Expand only: a new column with a constant default, which nothing before this release reads.
alter table spec_workflow_runs add column dismissed jsonb not null default '[]'::jsonb;
alter table spec_workflow_runs add constraint spec_workflow_runs_dismissed_check
  check (jsonb_typeof(dismissed) = 'array' and octet_length(dismissed::text) <= 16384) not valid;
alter table spec_workflow_runs validate constraint spec_workflow_runs_dismissed_check;
