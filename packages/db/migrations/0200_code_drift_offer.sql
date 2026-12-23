-- RPO-13 (#987): the offer to keep a project's documents in step with its code
-- (apps/platform-api/src/automations/code-drift-offer.ts).
--
-- `spec_projects.code_drift_offer_hidden_at` is when a person pressed **Not now** on the offer: for the project, not for
-- one person, so it is not in a browser. The offer stays away for 60 days from then. Who pressed it is in the project's
-- activity.
--
-- `spec_workflow_runs.ended_message_id` is the answer of the agent's chat in which the run reached its last step, which
-- shows the offer; null while the run goes on, and for a run that ended before this release. No foreign key: the chat
-- is one person's and may be deleted, and an id that is gone shows the offer nowhere.
--
-- Expand only: new columns without a default, which nothing before this release reads.
alter table spec_projects add column code_drift_offer_hidden_at timestamptz;
alter table spec_workflow_runs add column ended_message_id uuid;
