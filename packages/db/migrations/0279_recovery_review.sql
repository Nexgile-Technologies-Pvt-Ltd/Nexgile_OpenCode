-- RPO-7.3 (#981): the page of a long recovery run (apps/platform-api/src/specs/recovery, docs/specs/recovery-runs.md).
--
-- recovery_documents.document_id: the document of the project that a person made of the proposal, so that the page says
-- how many of an area's documents still wait. No foreign key: a document that was deleted again was looked at all the same.
--
-- recovery_runs.ready_told_at: until when the areas that became ready are in a notification: at most one an hour.
-- budget_told_usd: the budget of which somebody was told that most of it is spent: once for each budget.
-- day_told: somebody was told that the run goes on the next day by itself: once for each run.
--
-- Expand only.
alter table recovery_documents add column document_id uuid;
alter table recovery_runs add column ready_told_at timestamptz;
alter table recovery_runs add column budget_told_usd numeric(12, 6) check (budget_told_usd > 0);
alter table recovery_runs add column day_told boolean not null default false;

-- what was created of an area before the column was there
update recovery_documents d set document_id = (p -> 'applied' -> 'created' ->> 'id')::uuid
from spec_agent_chat_messages m, jsonb_array_elements(m.proposals) p
where m.org_id = d.org_id and m.id = d.message_id and p ->> 'id' = d.proposal_id and p -> 'applied' -> 'created' ->> 'id' is not null;
