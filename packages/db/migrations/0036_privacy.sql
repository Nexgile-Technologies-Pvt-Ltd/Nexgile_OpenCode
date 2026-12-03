-- OPS-07: deletion requests, and the foreign keys that let the deletion job remove an organisation, a workspace or a
-- person from every table (apps/platform-api/src/privacy, docs/privacy/data-inventory.md).
--
-- `deletion_requests` holds one row per request to delete an organisation, a workspace or a person. After the
-- `privacy.deletion` job finished, the row is the tombstone: ids, times and each step's result (counts), never a name
-- or an email. It has no `org_id` column and no foreign key to the subject, so it outlives the organisation; it is in
-- GLOBAL_TABLES.md. Row-level security still applies: inside `withOrg(X)` the requests about X and its workspaces are
-- visible (`org_requests`, on `subject_org_id`), and inside `withUser(P)` only P's own request (`user_requests`). The
-- request role may insert and update rows it can see, never delete one; the job reads and writes every row through
-- `Db.system('privacy.deletion')`.
--
-- At most one open request per subject (`deletion_requests_open_subject_key`): a second DELETE finds the first.

create table deletion_requests (
  id uuid primary key,
  subject_type text not null check (subject_type in ('user', 'org', 'workspace')),
  subject_id uuid not null,
  -- The organisation of an organisation or workspace request (the organisation itself for 'org'); null for a person.
  subject_org_id uuid,
  -- Who asked: a person's id, or null when the platform did (the 90-day workspace rule). No foreign key: the person may
  -- be deleted first.
  requested_by uuid,
  -- api: the person through the API; retention: the 90-day workspace rule; operator: `bun run admin delete`;
  -- account: an organisation deleted with its only member's account.
  source text not null check (source in ('api', 'retention', 'operator', 'account')),
  requested_at timestamptz not null,
  hard_delete_after timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'running', 'done', 'cancelled', 'failed')),
  -- What the request found when it was made: { "workspaces": [{ "orgId", "workspaceId", "volumeRef" }] } (ids only), so
  -- the volumes and snapshots are found even after PLT-07's own volume deletion cleared `workspaces.volume_ref`.
  targets jsonb not null default '{}'::jsonb check (jsonb_typeof(targets) = 'object' and pg_column_size(targets) <= 65536),
  -- One entry per step: { "<step>": { "status": "done" | "failed", "at", "attempts", "result": { counts }, "error"? } }.
  steps jsonb not null default '{}'::jsonb check (jsonb_typeof(steps) = 'object' and pg_column_size(steps) <= 65536),
  started_at timestamptz,
  -- The job that works on the request holds it until then (a crashed worker's request is taken again after it).
  lease_until timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  -- When the 25-day ticket was raised for a request still not done (OPS-04), so it is raised once.
  overdue_at timestamptz,
  check ((subject_type = 'user') = (subject_org_id is null)),
  check (subject_type <> 'org' or subject_org_id = subject_id),
  check (hard_delete_after >= requested_at),
  check ((status = 'done') = (completed_at is not null)),
  check ((status = 'cancelled') = (cancelled_at is not null))
);
create unique index deletion_requests_open_subject_key on deletion_requests (subject_type, subject_id) where status in ('scheduled', 'running');
create index deletion_requests_due_idx on deletion_requests (hard_delete_after) where status in ('scheduled', 'running');
create index deletion_requests_subject_org_idx on deletion_requests (subject_org_id, requested_at);
alter table deletion_requests enable row level security;
alter table deletion_requests force row level security;
create policy org_requests on deletion_requests
  using (subject_org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (subject_org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_requests on deletion_requests
  using (subject_type = 'user' and subject_id = nullif(current_setting('app.user_id', true), '')::uuid
         and nullif(current_setting('app.org_id', true), '') is null)
  with check (subject_type = 'user' and subject_id = nullif(current_setting('app.user_id', true), '')::uuid
              and nullif(current_setting('app.org_id', true), '') is null);
revoke delete, truncate on deletion_requests from nexgile_app;

-- Step 6 of the deletion job deletes the `organizations` row (or the `workspaces` or `users` row) and PostgreSQL removes
-- the rest. Every table with an `org_id` reaches `organizations` through foreign keys that cascade
-- (privacy-schema.integration.ts walks the schema). Columns that only name a person (`created_by`, `invited_by`,
-- authors) become null when the person goes; rows that are the person's own go with them. `workspaces.owner_user_id`
-- keeps no rule: the deletion job hands a deleted person's workspaces to an owner of the organisation first.
--
-- Constraints are replaced as NOT VALID and validated after, so no table is scanned while its lock blocks writes.

alter table activity_events
  drop constraint activity_events_org_id_fkey,
  add constraint activity_events_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table api_tokens
  drop constraint api_tokens_org_id_fkey,
  add constraint api_tokens_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint api_tokens_created_by_fkey,
  add constraint api_tokens_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid,
  drop constraint api_tokens_user_id_fkey,
  add constraint api_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table audit_events
  drop constraint audit_events_org_id_fkey,
  add constraint audit_events_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table billing_customers
  drop constraint billing_customers_org_id_fkey,
  add constraint billing_customers_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table billing_subscriptions
  drop constraint billing_subscriptions_org_id_fkey,
  add constraint billing_subscriptions_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table billing_usage_reports
  drop constraint billing_usage_reports_org_id_fkey,
  add constraint billing_usage_reports_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table email_outbox
  drop constraint email_outbox_org_id_fkey,
  add constraint email_outbox_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint email_outbox_user_id_fkey,
  add constraint email_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table file_transfers
  drop constraint file_transfers_org_id_fkey,
  add constraint file_transfers_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint file_transfers_requested_by_fkey,
  add constraint file_transfers_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES users(id) on delete cascade not valid,
  drop constraint file_transfers_workspace_id_fkey,
  add constraint file_transfers_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) on delete cascade not valid;
alter table git_install_attempts
  drop constraint git_install_attempts_org_id_fkey,
  add constraint git_install_attempts_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint git_install_attempts_user_id_fkey,
  add constraint git_install_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table git_installations
  drop constraint git_installations_org_id_fkey,
  add constraint git_installations_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint git_installations_installed_by_fkey,
  add constraint git_installations_installed_by_fkey FOREIGN KEY (installed_by) REFERENCES users(id) on delete set null not valid;
alter table git_token_credentials
  drop constraint git_token_credentials_installation_id_fkey,
  add constraint git_token_credentials_installation_id_fkey FOREIGN KEY (installation_id) REFERENCES git_installations(id) on delete cascade not valid,
  drop constraint git_token_credentials_org_id_fkey,
  add constraint git_token_credentials_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table invitations
  drop constraint invitations_org_id_fkey,
  add constraint invitations_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint invitations_accepted_by_fkey,
  add constraint invitations_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES users(id) on delete set null not valid,
  drop constraint invitations_invited_by_fkey,
  add constraint invitations_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES users(id) on delete cascade not valid;
alter table jobs
  drop constraint jobs_org_id_fkey,
  add constraint jobs_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table memberships
  drop constraint memberships_org_id_fkey,
  add constraint memberships_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint memberships_invited_by_fkey,
  add constraint memberships_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES users(id) on delete set null not valid,
  drop constraint memberships_user_id_fkey,
  add constraint memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table notification_preferences
  drop constraint notification_preferences_org_id_fkey,
  add constraint notification_preferences_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint notification_preferences_user_id_fkey,
  add constraint notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table notifications
  drop constraint notifications_org_id_fkey,
  add constraint notifications_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint notifications_user_id_fkey,
  add constraint notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table objects
  drop constraint objects_org_id_fkey,
  add constraint objects_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint objects_created_by_fkey,
  add constraint objects_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid,
  drop constraint objects_owner_user_id_fkey,
  add constraint objects_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) on delete cascade not valid;
alter table org_domains
  drop constraint org_domains_org_id_fkey,
  add constraint org_domains_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint org_domains_created_by_fkey,
  add constraint org_domains_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table org_identity_providers
  drop constraint org_identity_providers_org_id_fkey,
  add constraint org_identity_providers_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint org_identity_providers_created_by_fkey,
  add constraint org_identity_providers_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table org_keys
  drop constraint org_keys_org_id_fkey,
  add constraint org_keys_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table org_plans
  drop constraint org_plans_org_id_fkey,
  add constraint org_plans_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table org_slugs
  drop constraint org_slugs_org_id_fkey,
  add constraint org_slugs_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table organizations
  drop constraint organizations_created_by_fkey,
  add constraint organizations_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table quota_notices
  drop constraint quota_notices_org_id_fkey,
  add constraint quota_notices_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table repositories
  drop constraint repositories_installation_id_fkey,
  add constraint repositories_installation_id_fkey FOREIGN KEY (installation_id) REFERENCES git_installations(id) on delete cascade not valid,
  drop constraint repositories_org_id_fkey,
  add constraint repositories_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table runner_credentials
  drop constraint runner_credentials_org_id_runner_instance_id_fkey,
  add constraint runner_credentials_org_id_runner_instance_id_fkey FOREIGN KEY (org_id, runner_instance_id) REFERENCES runner_instances(org_id, id) on delete cascade not valid;
alter table runner_deliveries
  drop constraint runner_deliveries_org_id_runner_instance_id_fkey,
  add constraint runner_deliveries_org_id_runner_instance_id_fkey FOREIGN KEY (org_id, runner_instance_id) REFERENCES runner_instances(org_id, id) on delete cascade not valid;
alter table runner_events
  drop constraint runner_events_org_id_runner_instance_id_fkey,
  add constraint runner_events_org_id_runner_instance_id_fkey FOREIGN KEY (org_id, runner_instance_id) REFERENCES runner_instances(org_id, id) on delete cascade not valid;
alter table runner_heartbeats
  drop constraint runner_heartbeats_org_id_runner_instance_id_fkey,
  add constraint runner_heartbeats_org_id_runner_instance_id_fkey FOREIGN KEY (org_id, runner_instance_id) REFERENCES runner_instances(org_id, id) on delete cascade not valid;
alter table runner_instances
  drop constraint runner_instances_workspace_id_fkey,
  add constraint runner_instances_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) on delete cascade not valid;
alter table secrets
  drop constraint secrets_org_id_fkey,
  add constraint secrets_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint secrets_created_by_fkey,
  add constraint secrets_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table source_sign_ins
  drop constraint source_sign_ins_org_id_fkey,
  add constraint source_sign_ins_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint source_sign_ins_user_id_fkey,
  add constraint source_sign_ins_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid,
  drop constraint source_sign_ins_workspace_id_fkey,
  add constraint source_sign_ins_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) on delete cascade not valid;
alter table spec_activity
  drop constraint spec_activity_actor_user_id_fkey,
  add constraint spec_activity_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id) on delete set null not valid;
alter table spec_collab_tickets
  drop constraint spec_collab_tickets_user_id_fkey,
  add constraint spec_collab_tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table spec_doc_clients
  drop constraint spec_doc_clients_user_id_fkey,
  add constraint spec_doc_clients_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table spec_document_updates
  drop constraint spec_document_updates_actor_user_id_fkey,
  add constraint spec_document_updates_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id) on delete set null not valid;
alter table spec_document_versions
  drop constraint spec_document_versions_created_by_fkey,
  add constraint spec_document_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table spec_project_members
  drop constraint spec_project_members_added_by_fkey,
  add constraint spec_project_members_added_by_fkey FOREIGN KEY (added_by) REFERENCES users(id) on delete set null not valid,
  drop constraint spec_project_members_user_id_fkey,
  add constraint spec_project_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table spec_project_repositories
  drop constraint spec_project_repositories_org_id_git_repository_id_fkey,
  add constraint spec_project_repositories_org_id_git_repository_id_fkey FOREIGN KEY (org_id, git_repository_id) REFERENCES repositories(org_id, id) on delete cascade not valid,
  drop constraint spec_project_repositories_created_by_fkey,
  add constraint spec_project_repositories_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table spec_projects
  drop constraint spec_projects_org_id_fkey,
  add constraint spec_projects_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid,
  drop constraint spec_projects_created_by_fkey,
  add constraint spec_projects_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table specs
  drop constraint specs_created_by_fkey,
  add constraint specs_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) on delete set null not valid;
alter table storage_usage
  drop constraint storage_usage_org_id_fkey,
  add constraint storage_usage_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table usage_daily
  drop constraint usage_daily_org_id_fkey,
  add constraint usage_daily_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table usage_events
  drop constraint usage_events_org_id_fkey,
  add constraint usage_events_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table user_identities
  drop constraint user_identities_user_id_fkey,
  add constraint user_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table user_sessions
  drop constraint user_sessions_user_id_fkey,
  add constraint user_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid;
alter table workspace_access
  drop constraint workspace_access_user_id_fkey,
  add constraint workspace_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) on delete cascade not valid,
  drop constraint workspace_access_workspace_id_fkey,
  add constraint workspace_access_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) on delete cascade not valid;
alter table workspace_keys
  drop constraint workspace_keys_org_id_fkey,
  add constraint workspace_keys_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;
alter table workspace_repositories
  drop constraint workspace_repositories_repository_id_fkey,
  add constraint workspace_repositories_repository_id_fkey FOREIGN KEY (repository_id) REFERENCES repositories(id) on delete cascade not valid,
  drop constraint workspace_repositories_workspace_id_fkey,
  add constraint workspace_repositories_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) on delete cascade not valid;
alter table workspaces
  drop constraint workspaces_org_id_fkey,
  add constraint workspaces_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) on delete cascade not valid;

-- Tables that had an `org_id` but no foreign key (written every few seconds, so they had none): the same rule.
alter table gateway_connections add constraint gateway_connections_org_id_fkey foreign key (org_id) references organizations(id) on delete cascade not valid;
alter table runner_watches add constraint runner_watches_org_id_fkey foreign key (org_id) references organizations(id) on delete cascade not valid;
alter table workspace_events add constraint workspace_events_org_id_fkey foreign key (org_id) references organizations(id) on delete cascade not valid;
alter table abuse_signals add constraint abuse_signals_org_id_fkey foreign key (org_id) references organizations(id) on delete cascade not valid;

-- A service token, an organisation secret and a verified domain stay with the organisation when the person who made
-- them is deleted.
alter table api_tokens alter column created_by drop not null;
alter table secrets alter column created_by drop not null;
alter table org_domains alter column created_by drop not null;

alter table activity_events validate constraint activity_events_org_id_fkey;
alter table api_tokens validate constraint api_tokens_org_id_fkey;
alter table api_tokens validate constraint api_tokens_created_by_fkey;
alter table api_tokens validate constraint api_tokens_user_id_fkey;
alter table audit_events validate constraint audit_events_org_id_fkey;
alter table billing_customers validate constraint billing_customers_org_id_fkey;
alter table billing_subscriptions validate constraint billing_subscriptions_org_id_fkey;
alter table billing_usage_reports validate constraint billing_usage_reports_org_id_fkey;
alter table email_outbox validate constraint email_outbox_org_id_fkey;
alter table email_outbox validate constraint email_outbox_user_id_fkey;
alter table file_transfers validate constraint file_transfers_org_id_fkey;
alter table file_transfers validate constraint file_transfers_requested_by_fkey;
alter table file_transfers validate constraint file_transfers_workspace_id_fkey;
alter table git_install_attempts validate constraint git_install_attempts_org_id_fkey;
alter table git_install_attempts validate constraint git_install_attempts_user_id_fkey;
alter table git_installations validate constraint git_installations_org_id_fkey;
alter table git_installations validate constraint git_installations_installed_by_fkey;
alter table git_token_credentials validate constraint git_token_credentials_installation_id_fkey;
alter table git_token_credentials validate constraint git_token_credentials_org_id_fkey;
alter table invitations validate constraint invitations_org_id_fkey;
alter table invitations validate constraint invitations_accepted_by_fkey;
alter table invitations validate constraint invitations_invited_by_fkey;
alter table jobs validate constraint jobs_org_id_fkey;
alter table memberships validate constraint memberships_org_id_fkey;
alter table memberships validate constraint memberships_invited_by_fkey;
alter table memberships validate constraint memberships_user_id_fkey;
alter table notification_preferences validate constraint notification_preferences_org_id_fkey;
alter table notification_preferences validate constraint notification_preferences_user_id_fkey;
alter table notifications validate constraint notifications_org_id_fkey;
alter table notifications validate constraint notifications_user_id_fkey;
alter table objects validate constraint objects_org_id_fkey;
alter table objects validate constraint objects_created_by_fkey;
alter table objects validate constraint objects_owner_user_id_fkey;
alter table org_domains validate constraint org_domains_org_id_fkey;
alter table org_domains validate constraint org_domains_created_by_fkey;
alter table org_identity_providers validate constraint org_identity_providers_org_id_fkey;
alter table org_identity_providers validate constraint org_identity_providers_created_by_fkey;
alter table org_keys validate constraint org_keys_org_id_fkey;
alter table org_plans validate constraint org_plans_org_id_fkey;
alter table org_slugs validate constraint org_slugs_org_id_fkey;
alter table organizations validate constraint organizations_created_by_fkey;
alter table quota_notices validate constraint quota_notices_org_id_fkey;
alter table repositories validate constraint repositories_installation_id_fkey;
alter table repositories validate constraint repositories_org_id_fkey;
alter table runner_credentials validate constraint runner_credentials_org_id_runner_instance_id_fkey;
alter table runner_deliveries validate constraint runner_deliveries_org_id_runner_instance_id_fkey;
alter table runner_events validate constraint runner_events_org_id_runner_instance_id_fkey;
alter table runner_heartbeats validate constraint runner_heartbeats_org_id_runner_instance_id_fkey;
alter table runner_instances validate constraint runner_instances_workspace_id_fkey;
alter table secrets validate constraint secrets_org_id_fkey;
alter table secrets validate constraint secrets_created_by_fkey;
alter table source_sign_ins validate constraint source_sign_ins_org_id_fkey;
alter table source_sign_ins validate constraint source_sign_ins_user_id_fkey;
alter table source_sign_ins validate constraint source_sign_ins_workspace_id_fkey;
alter table spec_activity validate constraint spec_activity_actor_user_id_fkey;
alter table spec_collab_tickets validate constraint spec_collab_tickets_user_id_fkey;
alter table spec_doc_clients validate constraint spec_doc_clients_user_id_fkey;
alter table spec_document_updates validate constraint spec_document_updates_actor_user_id_fkey;
alter table spec_document_versions validate constraint spec_document_versions_created_by_fkey;
alter table spec_project_members validate constraint spec_project_members_added_by_fkey;
alter table spec_project_members validate constraint spec_project_members_user_id_fkey;
alter table spec_project_repositories validate constraint spec_project_repositories_org_id_git_repository_id_fkey;
alter table spec_project_repositories validate constraint spec_project_repositories_created_by_fkey;
alter table spec_projects validate constraint spec_projects_org_id_fkey;
alter table spec_projects validate constraint spec_projects_created_by_fkey;
alter table specs validate constraint specs_created_by_fkey;
alter table storage_usage validate constraint storage_usage_org_id_fkey;
alter table usage_daily validate constraint usage_daily_org_id_fkey;
alter table usage_events validate constraint usage_events_org_id_fkey;
alter table user_identities validate constraint user_identities_user_id_fkey;
alter table user_sessions validate constraint user_sessions_user_id_fkey;
alter table workspace_access validate constraint workspace_access_user_id_fkey;
alter table workspace_access validate constraint workspace_access_workspace_id_fkey;
alter table workspace_keys validate constraint workspace_keys_org_id_fkey;
alter table workspace_repositories validate constraint workspace_repositories_repository_id_fkey;
alter table workspace_repositories validate constraint workspace_repositories_workspace_id_fkey;
alter table workspaces validate constraint workspaces_org_id_fkey;
alter table gateway_connections validate constraint gateway_connections_org_id_fkey;
alter table runner_watches validate constraint runner_watches_org_id_fkey;
alter table workspace_events validate constraint workspace_events_org_id_fkey;
alter table abuse_signals validate constraint abuse_signals_org_id_fkey;

-- The audit log (PLT-10) keeps rows for 90 days whatever happens, except an organisation's own rows when that
-- organisation is erased: the deletion job sets `app.erase_org_id` to the organisation's id in the transaction that
-- deletes its row (`set_config(…, true)`, so it ends with the transaction). Only roles that may delete audit rows at
-- all (`nexgile_system`, the owner) reach this; `nexgile_app` has no DELETE grant.
create or replace function audit_events_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.org_id is not null and old.org_id::text = nullif(current_setting('app.erase_org_id', true), '') then
      return old;
    end if;
    if old.occurred_at > now() - interval '90 days' then
      raise exception 'audit_events_guard: rows younger than 90 days cannot be deleted' using errcode = 'insufficient_privilege';
    end if;
    return old;
  end if;
  if old.seq is not null then
    raise exception 'audit_events_guard: a sealed audit row cannot change' using errcode = 'insufficient_privilege';
  end if;
  if new.id is distinct from old.id or new.org_id is distinct from old.org_id or new.occurred_at is distinct from old.occurred_at
    or new.actor_type is distinct from old.actor_type or new.actor_id is distinct from old.actor_id or new.action is distinct from old.action
    or new.target_type is distinct from old.target_type or new.target_id is distinct from old.target_id or new.outcome is distinct from old.outcome
    or new.request_id is distinct from old.request_id or new.ip is distinct from old.ip or new.user_agent is distinct from old.user_agent
    or new.details is distinct from old.details or new.chain_id is distinct from old.chain_id then
    raise exception 'audit_events_guard: only seq, prev_hash, hash and sealed_at may be set, once' using errcode = 'insufficient_privilege';
  end if;
  if new.seq is null or new.prev_hash is null or new.hash is null or new.sealed_at is null then
    raise exception 'audit_events_guard: sealing sets seq, prev_hash, hash and sealed_at together' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
