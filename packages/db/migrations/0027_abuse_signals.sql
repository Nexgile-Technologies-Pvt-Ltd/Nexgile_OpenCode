-- OPS-13 step 6: what the abuse detector found (apps/platform-api/src/modules/abuse/detector.ts, docs/runbooks/abuse.md).
--
-- One row per signal: the workspace, the rule (`compute`, `mining`, `scanning`, `mail`, `egress_denials`), what the
-- detector did (`ticket`: on-call reviews it; `stop`: the runner was asked to stop; `suspend`: the runner was stopped and
-- the workspace suspended) and the evidence in `details`: host names, ports, counts and times, never command text or
-- file content. The detector writes the row in the organisation's transaction, together with the stop or the
-- suspension, as the system task `abuse.detect`; operators read every organisation's rows with
-- `bun run admin abuse list` (system task `abuse.list`). Kept 1 year with the security logs (OPS-07): the detector job
-- deletes older rows.

create table abuse_signals (
  id uuid primary key,
  org_id uuid not null,
  workspace_id uuid not null,
  rule text not null check (rule in ('compute', 'mining', 'scanning', 'mail', 'egress_denials')),
  action text not null check (action in ('ticket', 'stop', 'suspend')),
  details jsonb not null check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 8192),
  created_at timestamptz not null default now()
);
create index abuse_signals_org_id_created_at_idx on abuse_signals (org_id, created_at desc, id desc);
-- The detector's dedupe (the last signal of a rule for a workspace) and the operators' list across organisations.
create index abuse_signals_workspace_id_rule_created_at_idx on abuse_signals (workspace_id, rule, created_at desc);
create index abuse_signals_created_at_idx on abuse_signals (created_at desc, id desc);
alter table abuse_signals enable row level security;
alter table abuse_signals force row level security;
create policy org_isolation on abuse_signals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
