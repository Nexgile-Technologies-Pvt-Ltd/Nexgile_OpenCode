-- What a project of a tracker wants of a new ticket besides its title and its text (apps/platform-api/src/trackers/new-fields.ts,
-- docs/specs/jira.md, "Fields that your project wants"): a mandatory field of the customer's own, a component, an area.
--
-- plan_ticket_runs.fields: what the person said who asked for the tickets of a spec, by the type of ticket and the field; the
-- job gives it to each ticket. tracker_sync.ticket_fields: what was said last for the project, which is offered again.
-- tracker_sync.ticket_wants: by the type of ticket, the fields without which the tracker refused one, although its own
-- description of the project does not call them mandatory (a rule of a workflow).
--
-- Expand only: new columns with a default.
alter table plan_ticket_runs
  add column fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object' and octet_length(fields::text) <= 1048576);
alter table tracker_sync
  add column ticket_fields jsonb not null default '{}'::jsonb check (jsonb_typeof(ticket_fields) = 'object' and octet_length(ticket_fields::text) <= 65536),
  add column ticket_wants jsonb not null default '{}'::jsonb check (jsonb_typeof(ticket_wants) = 'object' and octet_length(ticket_wants::text) <= 65536);
