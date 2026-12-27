-- migrate: no-transaction
-- Several colleagues may have the same step at once (0411): one open handover of a step for each address, no longer one for each step.
-- The new index comes before the old one goes, so at no moment can one address have a step twice.
drop index concurrently if exists setup_handovers_open_email_key;
create unique index concurrently setup_handovers_open_email_key on setup_handovers (org_id, step, email) where revoked_at is null;
drop index concurrently if exists setup_handovers_open_key;
