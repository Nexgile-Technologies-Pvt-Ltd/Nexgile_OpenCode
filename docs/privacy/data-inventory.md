# Data inventory

What Nexgile Cloud holds, where, why, for how long, and how it is deleted and exported (OPS-07 step 1). One table per
store of [backups.md](../cloud/backups.md#data-stores). The privacy policy (OPS-14) and the answers to "what do you hold
about me" ([privacy-requests.md](../runbooks/privacy-requests.md)) are written from this page.

The PostgreSQL table is checked against the migrations: `scripts/__tests__/data-inventory.test.ts` fails, naming the
table and column, when a migration creates a table or adds a column that no row below lists, or when a row names one
that no migration has (`bun scripts/data-inventory.ts` prints the same list). A pull request that adds a migration adds
its rows here.

**Status: Proposed.** The legal bases are Proposed wording that counsel reviews in OPS-14; the retention periods are
Proposed until Aryan confirms them in a comment on #383.

## How to read the tables

**Category**

- `personal`: about an identifiable person (email, name, IP address, a user id joined to what they did).
- `customer-content`: what an organisation or person put into the product (documents, code, files, prompts).
- `credential`: something that grants access (tokens, keys, secrets); stored hashed or encrypted.
- `operational`: what the service needs to run, about no one in particular.

A row with two categories names which columns are which.

**Legal basis** (Proposed, GDPR wording where it applies)

- `contract`: needed to provide the service the person or organisation signed up for (Art. 6(1)(b)).
- `instructions`: the organisation's content, processed on its instructions as its processor (Art. 28).
- `legitimate interests`: security, abuse prevention, reliability and billing of the service (Art. 6(1)(f)).
- `legal obligation`: records a law requires us to keep, such as invoices (Art. 6(1)(c)).
- `consent`: only where the person opted in (the waitlist, error reports from the desktop app).

**Deleted** (the deletion job, `apps/platform-api/src/privacy/deletion-job.ts`)

- `org`: with the organisation, 7 days after its owner deleted it and within 30 days of the request: the deletion job's
  `rows` step deletes the `organizations` row and every row with its `org_id` follows (`ON DELETE CASCADE`, migration
  0036); `apps/platform-api/test/privacy-schema.integration.ts` walks every foreign key to keep it so.
- `person`: with the person's account, 7 days after `DELETE /api/v1/me`: rows that are theirs alone are deleted (by
  cascade from `users`), and author columns in an organisation's rows are set to null (the content stays with the
  organisation and shows "Deleted user").
- `workspace`: with the workspace, by its deletion request (due when its volume's retention ends, at once for the
  90-day rule).
- `job`: by the named retention job, before any of the above.

**Exported** (the export job, `apps/platform-api/src/privacy/export-job.ts`)

- `org export`: in the organisation's export archive (owners and admins): its named files (`org.json`, `members.json`,
  `invitations.json`, `workspaces/<id>/workspace.json`, `audit-log.jsonl`) or `tables/<table>.jsonl`.
- `personal export`: in the person's own export, from every organisation they belong to.
- `pending (<issue>)`: exported once that issue adds its part to the archive (`registerExportPart`); until then the
  archive's `manifest.json` says "not available yet".
- `no`: never exported (credentials, hashes, encrypted values and internal state).

`EXPORTED_COLUMNS` in `apps/platform-api/src/privacy/export-tables.ts` lists every column each archive carries, and
`apps/platform-api/src/privacy/__tests__/export.test.ts` fails when it and this column disagree.

## PostgreSQL

Retention not named in a row is "as long as the organisation, person or workspace exists". Backups keep every row for
35 days more (OPS-06), so a deletion reaches the backups when they expire.

<!-- postgres:start -->
| Table | Columns | What it holds | Category | Basis | Retention | Deleted | Exported |
|---|---|---|---|---|---|---|---|
| `users` | `id`, `primary_email`, `display_name` | A person's account: email address and display name | personal | contract | until the account is deleted | person | personal export, org export (members.json, of its members) |
| `users` | `email_verified`, `created_at`, `last_sign_in_at` | Whether the email address is verified, and sign-in times | personal | contract | until the account is deleted | person | personal export |
| `users` | `disabled_at`, `deleted_at`, `suspended_at`, `suspended_reason`, `suspended_by` | Whether the account is disabled, deleted or suspended, why and by which operator | personal | legitimate interests | with the account | person | no |
| `user_identities` | `id`, `user_id`, `provider`, `subject`, `email`, `created_at` | The sign-in identities linked to an account (identity provider, its subject id, the email it gave) | personal | contract | with the account | person | personal export |
| `user_sessions` | `id`, `user_id`, `created_at`, `last_seen_at`, `idle_expires_at`, `absolute_expires_at`, `revoked_at`, `revoked_reason`, `current_org_id`, `authenticated_at` | Signed-in sessions and when they were used | personal | contract | 30 days after they end (`identity.cleanup`) | person | personal export |
| `user_sessions` | `created_ip`, `user_agent` | The IP address and browser a session started from | personal | legitimate interests | 30 days after the session ends | person | personal export |
| `user_sessions` | `token_hash`, `csrf_token_hash` | Hashes of the session cookie and CSRF token | credential | contract | 30 days after the session ends | person | no |
| `legal_acceptances` | `user_id`, `document`, `version`, `accepted_at` | Which versions of the terms, acceptable use policy and privacy notice a person accepted, and when (OPS-14) | personal | contract (and legal obligation: the record of what was agreed) | with the account | person | personal export |
| `user_sessions` | `identity_provider_id` | The organisation's identity provider a session signed in through (PLT-18; null for the default provider) | operational | contract | as the session | person | personal export |
| `sign_in_attempts` | `id`, `state_hash`, `browser_binding_hash`, `nonce`, `code_verifier`, `return_to`, `created_at`, `expires_at`, `consumed_at` | A sign-in in progress (OIDC state, nonce, PKCE verifier, the page to return to) | credential | contract | 1 day (`identity.cleanup`), 7 days after use at most (`privacy.retention`) | job | no |
| `sign_in_attempts` | `identity_provider_id`, `provider_org_id`, `purpose`, `test_user_id`, `provider_config_version` | Which organisation's identity provider an attempt is for, and whether an owner (`test_user_id`) is testing it (PLT-18) | operational, `test_user_id` personal | contract | as the attempt | job | no |
| `sso_saml_assertions` | `provider_id`, `assertion_id`, `expires_at` | SAML single sign-on's replay cache: the ids of assertions already accepted (made up by the identity provider; no name or email) | operational | legitimate interests | until the assertion expires (`sso.cleanup`, hourly) | job | no |
| `organizations` | `id`, `slug`, `name`, `created_at`, `created_by`, `settings` | An organisation: its slug, name, creator and settings | customer-content, `created_by` personal | contract | until the organisation is deleted | org (`created_by`: person) | org export |
| `organizations` | `deleted_at`, `suspended_at`, `suspended_reason`, `suspended_by` | When it was deleted (the 7-day restore window) or suspended, why and by which operator | operational | legitimate interests | with the organisation | org | no |
| `org_domains` | `id`, `org_id`, `domain`, `state`, `verified_at`, `last_checked_at`, `missing_since`, `missing_checks`, `lapsed_since`, `created_by`, `created_at` | Email domains an organisation proved it owns for single sign-on (PLT-18): the domain, the daily DNS checks, who added it | operational, `created_by` personal | contract | until an owner removes it | org (its `onOrgDeleted` hook at once), person (`created_by` set to null) | org export |
| `org_domains` | `token_hash`, `token_enc` | The domain's verification token (SHA-256, and encrypted with the organisation's key) | credential | contract | until an owner removes it | org (its `onOrgDeleted` hook at once) | no |
| `org_identity_providers` | `id`, `org_id`, `kind`, `display_name`, `state`, `oidc_issuer`, `oidc_client_id`, `saml_idp_entity_id`, `saml_sso_url`, `saml_certificates`, `attribute_map`, `jit_enabled`, `default_role`, `enforced`, `session_max_hours`, `config_version`, `tested_at`, `created_by`, `created_at`, `updated_at` | An organisation's own identity providers for single sign-on (PLT-18) and their settings, and who added each | operational, `created_by` personal | contract | until an owner removes it | org, person (`created_by` set to null) | org export (without the secret) |
| `org_identity_providers` | `oidc_client_secret_enc` | The provider's OIDC client secret, encrypted with the organisation's key | credential | contract | until an owner removes it | org (crypto-shredded) | no |
| `org_identity_providers` | `last_test`, `last_test_expires_at` | The attributes the provider sent for an owner's test sign-in (name, email, groups) | personal | contract | 10 minutes (`sso.cleanup`) | job, org | no |
| `org_identity_providers` | `saml_certificate_warnings` | Which expiry warnings of a SAML provider's signing certificates were sent (PLT-18) | operational | contract | until an owner removes the provider | org | no |
| `sso_break_glass_uses` | `org_id`, `provider_id`, `principal_key`, `user_id`, `used_at` | Each session or personal API token through which an owner reached the organisation without its enforced identity provider (PLT-18), recorded once; the audit log keeps the event itself | personal | legitimate interests | until an owner removes the provider | org, person | no |
| `oauth_clients` | `id`, `client_uri`, `software_id`, `software_version`, `redirect_uris`, `allowed_resources`, `metadata_expires_at`, `created_at`, `last_used_at`, `disabled_at` | OAuth clients (HND-06): the desktop app, apps that registered themselves and apps known by a client ID metadata document | operational | legitimate interests | a registered or metadata-document client: 24 hours without a grant, or 90 days without a live one (`oauth.cleanup`) | job | no |
| `oauth_clients` | `kind`, `client_name` | The app's kind and name, which the consent page and Connected apps show, and each grant carries into its person's export | operational | legitimate interests | as the client | job | personal export |
| `oauth_clients` | `registered_ip` | The address a client registered itself from (abuse reports; never shown) | personal | legitimate interests | as the client | job | no |
| `oauth_requests` | `id`, `client_id`, `user_id`, `redirect_uri`, `scopes`, `resources`, `state`, `created_at`, `expires_at`, `decided_at`, `decision` | An OAuth authorization request between authorize and the person's decision (10 minutes) | personal | contract | 1 day after it expires (`oauth.cleanup`) | job, person (deletion step `oauth.person`) | no |
| `oauth_requests` | `code_challenge` | The client's PKCE challenge | credential | contract | as the request | job, person (deletion step `oauth.person`) | no |
| `oauth_grants` | `id`, `user_id`, `client_id`, `scopes`, `resources`, `created_at`, `last_used_at`, `revoked_at`, `revoked_reason` | What a person allowed an app (Connected apps) | personal | contract | 30 days after it is revoked (`oauth.cleanup`) | person (deletion step `oauth.person` revokes the grants, then deletes them) | personal export |
| `oauth_grants` | `last_client_info` | The app's `User-Agent` as last seen at a code exchange or refresh (at most 200 characters), which Connected apps shows | operational | contract | as the grant | person (deletion step `oauth.person`) | personal export |
| `oauth_codes` | `code_hash`, `request_id`, `grant_id`, `scopes`, `created_at`, `expires_at`, `used_at`, `family_id` | SHA-256 hashes of OAuth authorization codes (60 seconds, single use) | credential | contract | 1 day after it expires (`oauth.cleanup`) | job, person (deletion step `oauth.person`) | no |
| `oauth_tokens` | `token_hash`, `grant_id`, `kind`, `resource`, `scopes`, `family_id`, `created_at`, `expires_at`, `absolute_expires_at`, `rotated_at`, `revoked_at` | SHA-256 hashes of OAuth access and refresh tokens | credential | contract | 30 days after it is revoked or expires (`oauth.cleanup`) | job, person (deletion step `oauth.person`) | no |
| `org_slugs` | `slug`, `org_id`, `released_at` | Slugs an organisation used, reserved for 30 days after a rename | operational | legitimate interests | 30 days after release (`org_slugs.cleanup`) | org | no |
| `memberships` | `org_id`, `user_id`, `role`, `created_at`, `invited_by` | Who belongs to an organisation, with which role, and who invited them | personal | contract | while they are a member | org, person (`invited_by` set to null) | org export, personal export |
| `invitations` | `id`, `org_id`, `email`, `role`, `invited_by`, `created_at`, `expires_at`, `accepted_at`, `accepted_by`, `revoked_at` | Invitations to an organisation: the invited email address, role and inviter | personal | contract | 7 days after they expire, are revoked or accepted (`privacy.retention`) | job, org, person (sent by them: deleted) | org export |
| `invitations` | `token_hash` | Hash of the invitation link's token | credential | contract | as the invitation | job, org | no |
| `notification_preferences` | `user_id`, `org_id`, `type`, `channel`, `enabled`, `updated_at` | Which notifications a person wants, per organisation and channel | personal | contract | while they are a member | org, person | personal export |
| `notifications` | `id`, `org_id`, `user_id`, `type`, `payload`, `resource_type`, `resource_id`, `dedupe_key`, `created_at`, `read_at`, `archived_at` | In-app notifications: what happened, about which resource, read or archived | personal | contract | 90 days (`notifications.retention`) | job, org, person | personal export |
| `notifications` | `actor_id`, `actor_name` | Who caused the notification, and their display name then | personal | contract | 90 days | job, org, person (set to null) | personal export |
| `email_outbox` | `id`, `org_id`, `user_id`, `to_address`, `template`, `data`, `data_encrypted`, `notification_ids`, `dedupe_key`, `digest`, `sent_with` | Emails to send: the address, template and its data (an invitation's link encrypted with the organisation's key) | personal | contract | 30 days after sent, failed or cancelled (`notifications.retention`) | job, org, person | no |
| `email_outbox` | `status`, `send_after`, `attempts`, `provider_message_id`, `last_error`, `created_at`, `sent_at`, `locked_until` | Delivery state of each email | operational | legitimate interests | as the row | job, org, person | no |
| `email_suppressions` | `address_hash`, `reason`, `created_at` | SHA-256 of addresses that bounced, complained or unsubscribed from everything, so nothing is sent to them | personal | legitimate interests | until the address asks to be removed | on request (runbook) | no |
| `api_tokens` | `id`, `org_id`, `kind`, `user_id`, `name`, `display_prefix`, `scopes`, `service_role`, `created_by`, `created_at`, `expires_at`, `expiry_notified_at`, `revoked_at`, `revoked_by`, `revoked_reason` | Personal and service API tokens: name, scopes, owner, creator, when they end | operational, the user ids personal | contract | 30 days after they expire or are revoked (`api_tokens.cleanup`) | job, org, person (theirs deleted; service tokens they made revoked, `created_by` set to null) | org export (no hash) |
| `api_tokens` | `token_hash` | SHA-256 of the token | credential | contract | as the token | job, org, person | no |
| `api_tokens` | `last_used_at`, `last_used_ip` | When and from which IP address a token was last used | personal | legitimate interests | as the token | job, org, person | org export |
| `idempotency_keys` | `principal_key`, `key`, `route_id`, `request_hash`, `state`, `attempt_id`, `attempt_started_at`, `response_status`, `response_body`, `created_at`, `expires_at`, `org_scope` | The first answer of a create request sent with an `Idempotency-Key`, replayed to a retry | operational (the answer may hold customer content) | contract | 24 hours (`idempotency.cleanup`) | job | no |
| `rate_limit_windows` | `key`, `window_start`, `hits` | Request counts per caller and window | operational | legitimate interests | until the window ends (`rate_limit.cleanup`) | job | no |
| `audit_events` | `id`, `org_id`, `occurred_at`, `action`, `target_type`, `target_id`, `outcome`, `details` | An organisation's audit log: who did what to which resource (never a name, email or secret in `details`) | operational | legitimate interests | 400 days (`audit.retention`, `PLATFORM_AUDIT_RETENTION_DAYS`; the issue proposes 1 year), or until the organisation is deleted | job, org | org export |
| `audit_events` | `actor_type`, `actor_id`, `request_id`, `ip`, `user_agent` | Who acted, from which IP address and browser | personal | legitimate interests | as the row | job, org | org export |
| `audit_events` | `seq`, `hash` | Each row's place and hash in the chain that makes the log tamper-evident | operational | legitimate interests | as the row | job, org | org export |
| `audit_events` | `chain_id`, `prev_hash`, `sealed_at` | The rest of the chain (the chain is the organisation's id; the previous hash is the row before's `hash`) | operational | legitimate interests | as the row | job, org | no |
| `audit_chain_heads` | `chain_id`, `seq`, `hash`, `updated_at` | The newest sealed row of each chain | operational | legitimate interests | with the chain | org (`eraseOrgAudit`) | no |
| `audit_anchors` | `chain_id`, `seq`, `hash`, `reason`, `anchored_at` | Daily and retention anchors of each chain | operational | legitimate interests | with the chain | org (`eraseOrgAudit`) | no |
| `audit_export_locks` | `org_id`, `export_id`, `format`, `started_at`, `heartbeat_at` | The one audit export an organisation may run at a time | operational | contract | while the export runs | org | no |
| `activity_events` | `id`, `org_id`, `occurred_at`, `actor_type`, `actor_id`, `verb`, `object_type`, `object_id`, `workspace_id`, `visibility`, `summary` | The organisation's activity feed (who did what, a short summary) | personal | contract | 90 days (`audit.retention`, `PLATFORM_ACTIVITY_RETENTION_DAYS`) | job, org | org export |
| `jobs` | `id`, `org_id`, `kind`, `payload`, `status`, `run_at`, `attempts`, `max_attempts`, `locked_by`, `locked_until`, `last_error`, `dedupe_key`, `created_at`, `finished_at` | Background jobs and their payloads (ids, never secrets) | operational | legitimate interests | 7 days after they finish (`retention.sweep`) | job, org | no |
| `schema_migrations` | `id`, `name`, `sha256`, `applied_at`, `duration_ms` | Which migrations ran | operational | legitimate interests | always | never | no |
| `deletion_requests` | `id`, `subject_type`, `subject_id`, `subject_org_id`, `requested_by`, `source`, `requested_at`, `hard_delete_after`, `status`, `targets`, `steps`, `started_at`, `lease_until`, `completed_at`, `cancelled_at`, `overdue_at` | Deletion requests and, once done, their tombstone: ids, times and step results, never a name or email | operational | legal obligation (proof the deletion happened) | always (the tombstone) | never | no |
| `data_exports` | `id`, `kind`, `org_id`, `owner_user_id`, `requested_by`, `status`, `object_id`, `file_name`, `size_bytes`, `counts`, `error`, `created_at`, `started_at`, `finished_at`, `expires_at` | Data export requests (OPS-07): ids, status, times, counts and a short failure reason, never a name or email; the archive itself is an `objects` row | operational, `requested_by` and `owner_user_id` personal | contract | 30 days (`privacy.retention`; the archive 7) | org, person (`requested_by` set to null) | no |
| `org_keys` | `org_id`, `version`, `kek_id`, `wrapped`, `iv`, `tag`, `created_at`, `retired_at` | Each organisation's data keys, wrapped by the master key | credential | contract | with the organisation | org (crypto-shredded first, deletion step `secrets`) | no |
| `workspace_keys` | `org_id`, `workspace_id`, `version`, `wrapped`, `iv`, `tag`, `key_version`, `created_at`, `retired_at` | Each workspace's protector keys, wrapped by the organisation's key | credential | contract | with the workspace | workspace, org | no |
| `signing_keys` | `kid`, `alg`, `public_jwk`, `private_wrapped`, `iv`, `tag`, `kek_id`, `created_at`, `active_from`, `retire_after` | The platform's token signing keys | credential | legitimate interests | a day after they retire (`keys.rotate_signing`) | job | no |
| `secrets` | `id`, `org_id`, `scope`, `workspace_id`, `name`, `kind`, `share_with_workspaces`, `value_hint`, `created_by`, `created_at`, `updated_at`, `last_used_at`, `expires_at` | Organisation and workspace secrets: name, kind, a hint, who made it | operational, `created_by` personal | contract | until deleted | org, workspace, person (`created_by` set to null) | org export (names only) |
| `secrets` | `ciphertext`, `iv`, `tag`, `key_version` | The secret's value, encrypted with the organisation's key | credential | contract | until deleted | org, workspace (crypto-shredded) | no |
| `git_installations` | `id`, `org_id`, `provider`, `external_id`, `account_login`, `account_type`, `repository_selection`, `permissions`, `suspended_at`, `installed_by`, `sync_requested_at`, `created_at`, `updated_at`, `removed_at` | Git connections (the GitHub App installation or GitLab connection), the account they belong to and who installed them | customer-content, `installed_by` personal | contract | until removed | org (the GitHub App is uninstalled in deletion step `github`), person (`installed_by` set to null) | org export |
| `git_token_credentials` | `installation_id`, `org_id`, `base_url`, `host`, `username`, `label`, `scopes`, `can_push`, `target_id`, `token_expires_at`, `state`, `validated_at`, `last_error`, `rotated_at`, `created_at` | A GitLab or generic Git connection: host, user name, label, scopes and state | customer-content | contract | until removed | org | org export (no token) |
| `git_token_credentials` | `token_encrypted`, `webhook_secret_hash`, `webhook_signing_key_encrypted` | The access token and webhook secrets, encrypted with the organisation's key or hashed | credential | contract | until removed | org (crypto-shredded) | no |
| `org_ai_connections` | `id`, `org_id`, `slug`, `name`, `provider_type`, `preset_id`, `base_url`, `models`, `default_model`, `workspace_scope`, `version`, `created_by`, `updated_by`, `created_at`, `updated_at` | The organisation's shared AI connections for its cloud workspaces (WEB-17): name, provider, address, models, scope, who made and changed them | customer-content, `created_by` and `updated_by` personal | contract | until deleted | org, person (`created_by` and `updated_by` set to null) | org export (no key) |
| `org_ai_connections` | `key_ciphertext`, `key_last4` | The connection's API key, encrypted with the organisation's key, and its last four characters | credential | contract | until deleted | org (crypto-shredded) | no |
| `org_ai_connection_workspaces` | `org_id`, `connection_id`, `workspace_id` | The workspaces a shared AI connection is limited to | customer-content | contract | with the connection or the workspace | org, workspace | org export |
| `org_ai_policies` | `org_id`, `allowed_models`, `allowed_mcp_servers`, `default_permission_mode`, `allow_workspace_connections`, `default_connection_slug`, `version`, `updated_by`, `updated_at` | The organisation's AI policies for its cloud workspaces (WEB-17): allowed models and MCP servers, the starting permission mode | customer-content, `updated_by` personal | contract | until changed | org, person (`updated_by` set to null) | org export |
| `org_ai_settings` | `org_id`, `version`, `updated_at` | A counter of changes to the organisation's AI settings, which runners compare to refetch them | operational | contract | with the organisation | org | no |
| `git_install_attempts` | `state_hash`, `org_id`, `user_id`, `created_at`, `expires_at`, `consumed_at` | A GitHub App installation in progress | operational, `user_id` personal | contract | 7 days after it ends (`privacy.retention`) | job, org, person | no |
| `repositories` | `id`, `org_id`, `installation_id`, `provider`, `external_id`, `full_name`, `default_branch`, `private`, `archived`, `html_url`, `clone_url`, `pushed_at`, `synced_at`, `removed_at`, `can_push` | The repositories a Git connection reaches (names and URLs, never code) | customer-content | contract | with the connection | org | org export |
| `webhook_deliveries` | `provider`, `delivery_id`, `event`, `action`, `installation_external_id`, `received_at`, `status`, `attempts`, `last_error` | Webhook deliveries from GitHub and GitLab, for replay checks | operational | legitimate interests | 14 days (`github.deliveries.cleanup`) | job | no |
| `webhook_deliveries` | `payload` | The delivery's body (repository events, may name people) | customer-content | instructions | 7 days (`privacy.retention`) | job | no |
| `workspaces` | `id`, `org_id`, `name`, `owner_user_id`, `kind`, `spec_project_id`, `resource_class`, `idle_stop_minutes`, `time_zone`, `created_at`, `last_active_at` | A workspace: its name, owner, size and when it was last used | customer-content, `owner_user_id` personal | contract | until deleted, or 90 days unused (`privacy.retention`, warned at 60 and 83 days) | workspace, org, person (theirs deleted; project agent workspaces move to another owner) | org export |
| `workspaces` | `next_wake_at`, `desired_state`, `desired_reason`, `state`, `state_reason`, `state_changed_at`, `provider`, `provider_ref`, `volume_ref`, `image`, `restart_count`, `provider_errors`, `retry_at`, `deleted_at`, `suspended_at`, `suspended_reason`, `suspended_by` | Its runner state and where its runner and volume are | operational | legitimate interests | as the workspace | workspace, org | no |
| `workspace_access` | `workspace_id`, `org_id`, `user_id`, `role`, `added_by`, `created_at` | Who may use a workspace, and who added them | personal | contract | as the workspace | workspace, org, person | org export |
| `workspace_repositories` | `workspace_id`, `org_id`, `repository_id`, `position` | The repositories a workspace checks out | customer-content | contract | as the workspace | workspace, org | org export |
| `workspace_repositories` | `index_commit`, `index_pending_commit`, `index_pending_pushes`, `index_status`, `index_updated_at` | The code index of each repository (SAG-07): the commit it answers from, the commit pushed while the workspace was stopped and how many pushes, the runner's last status (state, counts, an error code and a fixed sentence; never a path or code) | operational | legitimate interests | as the workspace | workspace, org | no |
| `workspace_events` | `id`, `org_id`, `workspace_id`, `at`, `from_state`, `to_state`, `reason`, `actor_type`, `actor_id` | A workspace's state changes and who caused them | operational, `actor_id` personal | legitimate interests | as the workspace | workspace, org | org export |
| `runner_instances` | `id`, `org_id`, `workspace_id`, `provider_ref`, `resource_class`, `image`, `created_at`, `started_at`, `ready_at`, `last_heartbeat_at`, `stopped_at`, `stop_reason`, `exit_code` | Each runner a workspace ran | operational | legitimate interests | as the workspace | workspace, org | no |
| `runner_credentials` | `id`, `org_id`, `workspace_id`, `runner_instance_id`, `kind`, `token_hash`, `expires_at`, `used_at`, `revoked_at`, `created_at` | Runner bootstrap and session token hashes | credential | contract | 1 day after they end (`runner.control_cleanup`) | job, workspace, org | no |
| `runner_heartbeats` | `runner_instance_id`, `org_id`, `workspace_id`, `at`, `state`, `busy`, `busy_reasons`, `idle_since`, `active_clients`, `busy_sessions`, `last_activity_at`, `uptime_seconds`, `next_wake_at`, `disk_full`, `disk_warning_at`, `credential_key_id`, `version` | A runner's last heartbeat | operational | legitimate interests | with its instance | workspace, org | no |
| `runner_events` | `id`, `org_id`, `workspace_id`, `runner_instance_id`, `type`, `at`, `received_at`, `payload` | Events a runner reported (a thread needs you, finished, failed): titles and ids, never prompts | customer-content | instructions | 30 days (`runner.control_cleanup`) | job, workspace, org | org export |
| `runner_events` | `user_id` | The person the event is about | personal | contract | 30 days | job, workspace, org, person (set to null) | org export |
| `runner_deliveries` | `org_id`, `runner_instance_id`, `kind`, `version`, `delivered_at` | Which settings versions a runner received | operational | legitimate interests | 30 days (`runner.control_cleanup`) | job, workspace, org | no |
| `runner_watches` | `org_id`, `workspace_id`, `kind`, `repo`, `number`, `event` | Repository events that wake a stopped workspace | customer-content | instructions | as the workspace | workspace, org | no |
| `runner_capacity` | `id`, `running`, `recounted_at` | How many runners run in total | operational | legitimate interests | always | never | no |
| `gateway_connections` | `id`, `org_id`, `workspace_id`, `user_id`, `session_id`, `instance_id`, `opened_at`, `last_seen_at`, `closed_at`, `close_code` | Browser and app connections to a workspace | personal | legitimate interests | 30 days after they close (`gateway.connections.cleanup`) | job, workspace, org, person | no |
| `file_transfers` | `id`, `org_id`, `workspace_id`, `direction`, `object_id`, `requested_by`, `file_name`, `size_bytes`, `sha256`, `state`, `workspace_path`, `upload_object_id`, `upload_id`, `created_at`, `finished_at`, `expires_at` | Large-file uploads and downloads between a browser and a workspace (file name and path) | customer-content, `requested_by` personal | instructions | 30 days (`file_transfers.sweep`) | job, workspace, org, person | no |
| `source_sign_ins` | `state_hash`, `org_id`, `workspace_id`, `user_id`, `flow_id`, `source_slug`, `created_at`, `expires_at`, `consumed_at` | A source sign-in from a workspace in progress | operational, `user_id` personal | contract | a day after it expires (`source_sign_ins.sweep`) | job, workspace, org, person | no |
| `objects` | `id`, `org_id`, `owner_user_id`, `class`, `bucket`, `key`, `workspace_id`, `owner_ref`, `file_name`, `content_type`, `size_bytes`, `sha256`, `version_id`, `etag`, `state`, `reject_reason`, `created_by`, `created_at`, `ready_at`, `expires_at`, `verifying_since` | The index of stored files (the bodies are in the buckets below): name, type, size, owner | customer-content, `owner_user_id` and `created_by` personal | instructions | per class (exports 7 days) | org, workspace, person (personal ones deleted, `created_by` set to null) | org export |
| `storage_usage` | `org_id`, `bytes`, `updated_at` | Bytes an organisation stores | operational | contract | with the organisation | org | org export |
| `plans` | `id`, `name`, `limits`, `features`, `created_at`, `archived_at` | The plans and their limits | operational | contract | always | never | no |
| `org_plans` | `org_id`, `plan_id`, `overrides`, `period_anchor_day`, `assigned_by`, `assigned_at` | An organisation's plan, and who assigned it | operational | contract | with the organisation | org | org export |
| `usage_events` | `id`, `org_id`, `meter`, `quantity`, `occurred_at`, `workspace_id`, `dimensions`, `rollup_keys`, `source`, `idempotency_key`, `recorded_at` | Metered usage (runner time, members, storage) | operational | contract | 400 days (`usage.retention`) | job, org | org export |
| `usage_events` | `user_id` | The person the usage is about | personal | contract | 400 days | job, org, person (set to null) | org export |
| `usage_daily` | `org_id`, `day`, `meter`, `dimension_key`, `slot`, `quantity`, `updated_at` | Daily usage totals | operational | contract | 25 months (`usage.retention`) | job, org | org export |
| `quota_notices` | `org_id`, `period_start`, `limit_key`, `threshold`, `sent_at`, `grace_notice_at`, `stop_after` | Quota warnings sent | operational | contract | 13 months (`usage.retention`) | job, org | no |
| `billing_customers` | `org_id`, `provider`, `customer_ref`, `billing_email`, `created_at`, `updated_at` | The payment provider's customer reference and the billing email | personal | contract | with the organisation | org (the subscription is cancelled at soft delete) | org export |
| `billing_subscriptions` | `id`, `org_id`, `provider`, `subscription_ref`, `customer_ref`, `price_ref`, `plan_id`, `status`, `current_period_start`, `current_period_end`, `cancel_at_period_end`, `past_due_since`, `grace_reminded_at`, `downgraded_at`, `last_event_at`, `created_at`, `updated_at` | Subscriptions: plan, status, period dates | operational | contract | with the organisation (invoices stay with the payment provider, legal obligation) | org | org export |
| `billing_usage_reports` | `org_id`, `meter`, `day`, `subscription_ref`, `quantity`, `reported_at` | Usage reported to the payment provider | operational | contract | with the organisation | org | org export |
| `billing_webhook_events` | `provider`, `event_id`, `type`, `occurred_at`, `event`, `resolved_org_id`, `received_at`, `processed_at`, `status`, `error` | Payment provider events, normalised (never the raw body) | operational | legitimate interests | 90 days (`billing.cleanup`) | job | no |
| `abuse_signals` | `id`, `org_id`, `workspace_id`, `rule`, `action`, `details`, `created_at` | What the abuse detector found and did | operational | legitimate interests | 1 year (`abuse.detect`) | job, org | no |
| `feature_flags` | `key`, `rules`, `updated_at`, `updated_by` | Feature flags and the operator who last changed one | operational, `updated_by` personal (an operator) | legitimate interests | always | never | no |
| `feature_flag_changes` | `id`, `key`, `before`, `after`, `changed_by`, `reason`, `changed_at` | Each flag change, by which operator and why | operational, `changed_by` personal (an operator) | legitimate interests | 1 year (`flags.changes_cleanup`) | job | no |
| `beta_allowlist` | `id`, `kind`, `value`, `note`, `added_by`, `added_at` | Who may sign up during the beta (an email address, a domain or an organisation) | personal (an email address) | legitimate interests | until the beta ends or on request | on request (runbook) | no |
| `waitlist` | `id`, `email`, `name`, `company`, `use_case`, `created_at`, `invited_at` | People who asked to be told when they can sign up | personal | consent | 12 months (`privacy.retention`), or at once on request | job, on request (runbook) | no |
| `platform_settings` | `key`, `value`, `updated_at`, `updated_by` | Platform-wide settings (the runner image), and the operator or job that set one | operational | legitimate interests | always | never | no |
| `spec_projects` | `id`, `org_id`, `key`, `name`, `description`, `visibility`, `next_item_number`, `created_by`, `archived_at`, `created_at`, `updated_at` | Specs projects | customer-content, `created_by` personal | instructions | until deleted (archived ones 30 days, `specs.purge`) | job, org, person (`created_by` set to null) | pending (SPC-13) |
| `spec_project_members` | `org_id`, `project_id`, `user_id`, `role`, `added_by`, `created_at`, `updated_at` | Who belongs to a project | personal | contract | while they are a member | org, person | pending (SPC-13) |
| `spec_project_repositories` | `id`, `org_id`, `project_id`, `git_repository_id`, `specs_root`, `steering_root`, `workspace_id`, `created_by`, `created_at`, `updated_at` | The repositories a project's specs live in | customer-content, `created_by` personal | instructions | as the project | org, person (`created_by` set to null) | pending (SPC-13) |
| `specs` | `id`, `org_id`, `project_id`, `slug`, `title`, `type`, `workflow`, `repository_id`, `created_by`, `deleted_at`, `created_at`, `updated_at` | Specs: title, type, workflow | customer-content, `created_by` personal | instructions | until deleted (then 30 days, `specs.purge`) | job, org, person (`created_by` set to null) | pending (SPC-13) |
| `spec_documents` | `id`, `org_id`, `project_id`, `spec_id`, `kind`, `name`, `title`, `markdown`, `markdown_sha256`, `size_bytes`, `revision`, `lock`, `authors_since_version`, `sources_since_version`, `authors_upto_update_id`, `deleted_at`, `created_at`, `updated_at` | Spec documents and their text; who changed them since their last version (SPC-06) | customer-content, `authors_since_version` personal | instructions | as the spec | job, org, person (removed from `authors_since_version`) | pending (SPC-13) |
| `spec_document_versions` | `id`, `org_id`, `document_id`, `project_id`, `kind`, `name`, `state`, `markdown`, `markdown_sha256`, `created_by`, `source`, `revision`, `size_bytes`, `authors`, `sources`, `named_by`, `named_at`, `restored_from_version_id`, `created_at` | Saved versions of a document, who changed it in each and who named them (SPC-06) | customer-content, `created_by`, `authors` and `named_by` personal | instructions | as the document; unnamed automatic versions are thinned after 30 days (one an hour) and 90 days (one a day), and their editing state is dropped after 30 days (`specs.versions.prune`, [versions](../specs/versions.md)) | job, org, person (`created_by` and `named_by` set to null, removed from `authors`) | pending (SPC-13) |
| `spec_document_updates` | `id`, `org_id`, `document_id`, `update`, `actor_user_id`, `source`, `source_ref`, `created_at` | Co-editing updates not yet compacted into a snapshot | customer-content, `actor_user_id` personal | instructions | until compacted | org, person (`actor_user_id` set to null) | no (the document is) |
| `spec_document_snapshots` | `id`, `org_id`, `document_id`, `upto_update_id`, `state`, `created_at` | Compacted co-editing state | customer-content | instructions | until the next snapshot | org | no (the document is) |
| `spec_doc_clients` | `org_id`, `document_id`, `client_id`, `user_id`, `first_seen_at` | Which person each co-editing client id belongs to | personal | contract | as the document | org, person | no |
| `spec_collab_tickets` | `ticket_hash`, `org_id`, `document_id`, `user_id`, `session_id`, `access`, `expires_at`, `used_at`, `created_at` | Short-lived tickets to open a co-editing socket | credential | contract | 1 day (`specs.collab.tickets_cleanup`) | job, org, person | no |
| `spec_suggestions` | `id`, `org_id`, `project_id`, `document_id`, `author_user_id`, `source`, `source_ref`, `source_key`, `kind`, `anchor`, `before_text`, `after_text`, `after_sha256`, `truncated`, `note`, `decision_note`, `status`, `marks_seen_at`, `decided_by`, `decided_at`, `created_at`, `updated_at` | Tracked suggestions on a document: who or what proposed what, and who decided | customer-content, `author_user_id` and `decided_by` personal | instructions | as the document | job, org, person (`author_user_id` and `decided_by` set to null) | pending (SPC-13) |
| `spec_activity` | `id`, `org_id`, `project_id`, `actor_user_id`, `source`, `source_ref`, `chain_depth`, `verb`, `object_type`, `object_id`, `spec_id`, `data`, `at`, `event_type`, `document_id` | A project's activity (who did what to which spec) | customer-content, `actor_user_id` personal | instructions | as the project | job, org, person (`actor_user_id` set to null) | pending (SPC-13) |
| `spec_projects` | `agent_workspace_id` | The project's agent workspace (SAG-01) | operational | contract | as the project | job, org | no |
| `spec_projects` | `settings` | The project's settings: the pull request switches (SPC-12) | operational | contract | as the project | job, org | no |
| `spec_project_repositories` | `pr_rescanned_at`, `pr_backfilled_at` | When the repository's pull requests were last re-scanned and backfilled (SPC-12) | operational | contract | as the project | org | no |
| `spec_github_deliveries` | `delivery_id`, `org_id`, `repository_id`, `event`, `action`, `received_at` | GitHub deliveries the pull request sync applied, so none is applied twice (SPC-12) | operational | legitimate interests | 7 days (`specs.pr_sync.deliveries_cleanup`) | job, org | no |
| `agent_jobs` | `id`, `org_id`, `project_id`, `spec_id`, `document_id`, `kind`, `target`, `source`, `automation_id`, `status`, `base_versions`, `workspace_id`, `runner_session_id`, `model`, `input_tokens`, `output_tokens`, `cost_usd`, `max_cost_usd`, `suggestion_count`, `skipped_count`, `error_code`, `error_detail`, `created_at`, `started_at`, `finished_at` | Specs agent jobs (SAG-01): which document, what kind, status, tokens, cost and error code; never document or reply text | operational | legitimate interests | 1 year (`specs.agent_job.retention`) | job, org | no |
| `agent_jobs` | `requested_by` | The person who asked for the job | personal | contract | 1 year | job, org, person (set to null) | no |
| `agent_jobs` | `instruction`, `selection` | The person's instruction and selected passage for a refine | customer-content | instructions | until the job is final (set to null then) | job, org | no |
| `spec_comment_threads` | `id`, `project_id`, `document_id` | A comment thread and the document it is on | customer-content | instructions | as the document | job, org | pending (SPC-13); personal export (comments.json, with each of the person's comments) |
| `spec_comment_threads` | `org_id`, `anchor`, `status`, `orphaned_at`, `resolved_at`, `created_at`, `updated_at` | Where a thread points (relative positions and the quoted text) and whether it is open | customer-content | instructions | as the document | job, org | pending (SPC-13) |
| `spec_comment_threads` | `created_by`, `resolved_by` | Who started a thread and who resolved it | personal | instructions | as the document | job, org, person (set to null) | pending (SPC-13) |
| `spec_comments` | `id`, `org_id`, `thread_id`, `author_user_id`, `source`, `source_ref`, `body`, `mentions`, `edited_at`, `deleted_at`, `created_at` | Comments: who (or which agent, for whom) wrote what in a thread, and whom it mentions; a deleted comment keeps its author and time with no text | customer-content, `author_user_id` and `mentions` personal | instructions | as the document | job, org, person (`author_user_id` set to null) | pending (SPC-13); personal export (comments.json, the person's own comments) |
| `spec_comments` | `seq` | The order a thread's comments arrived in | operational | instructions | as the comment | job, org | no |
| `spec_comment_reads` | `org_id`, `thread_id`, `user_id`, `last_read_at` | When each person last opened a thread (its unread dot) | personal | contract | as the thread | job, org, person | personal export (comment-reads.json) |
| `specs` | `approval_policy` | Who may approve a spec's phases and how many approvals each needs (SPC-07) | customer-content, the ids in `approvers` personal | instructions | as the spec | job, org, person (taken out of `approvers` when they leave the organisation) | pending (SPC-13) |
| `spec_phase_approvals` | `id`, `org_id`, `project_id`, `spec_id`, `phase`, `source`, `version_id`, `revision`, `created_at`, `withdrawn_at`, `withdraw_reason` | Approvals of a spec's phases: the version of the document approved, and whether the approval was withdrawn and why | customer-content | instructions | as the spec (an approval is never deleted, only withdrawn) | job, org | pending (SPC-13) |
| `spec_phase_approvals` | `user_id`, `withdrawn_by`, `note` | Who approved (or the person an API token or MCP client acted for), their note, and who withdrew it | personal, `note` customer-content | instructions | as the spec | job, org, person (`user_id` and `withdrawn_by` set to null) | pending (SPC-13) |
| `spec_review_requests` | `id`, `org_id`, `project_id`, `spec_id`, `phase`, `created_at`, `closed_at` | Requests for review of a phase, open until it is approved or reopened | customer-content | instructions | as the spec | job, org | no |
| `spec_review_requests` | `requested_by`, `requested_of` | Who asked whom to review | personal | instructions | as the spec | job, org, person (`requested_by` set to null; taken out of `requested_of` when they leave the organisation, a request of only them deleted) | no |
| `spec_phase_reopens` | `id`, `org_id`, `project_id`, `spec_id`, `phase`, `source`, `cause`, `phases`, `created_at` | Reopens of a spec's phases: which phases lost their approval, by a person or by an accepted suggestion | customer-content | instructions | as the spec | job, org | pending (SPC-13) |
| `spec_phase_reopens` | `reopened_by`, `reason` | Who reopened a phase and the reason they gave | personal, `reason` customer-content | instructions | as the spec | job, org, person (`reopened_by` set to null) | pending (SPC-13) |
| `spec_sync_states` | `org_id`, `document_id`, `repository_id`, `path`, `base_markdown`, `base_blob_sha`, `base_commit_sha`, `updated_at` | Per document and connected repository, the text last known to be the same on both sides, and where it was seen (SPC-13: the base of an import's merge) | customer-content | instructions | as the document and the connection | job, org | no |
| `spec_exports` | `id`, `org_id`, `project_id`, `repository_id`, `spec_ids`, `include_project_documents`, `overwrite_repository_changes`, `title`, `base_branch`, `branch`, `pr_number`, `pr_url`, `commit_sha`, `parent_sha`, `reused_branch`, `status`, `step`, `files`, `findings`, `error`, `error_details`, `created_at`, `updated_at`, `finished_at` | Exports of specs to a repository (SPC-13): which specs, the branch, commit and pull request, the files' paths and blob shas, the grammar findings and the error code; never the files' text | customer-content | instructions | as the project | job, org | no |
| `spec_exports` | `created_by` | Who started the export | personal | instructions | as the project | job, org, person (set to null) | no |
| `spec_imports` | `id`, `org_id`, `project_id`, `repository_id`, `ref`, `commit_sha`, `status`, `plan`, `applied`, `error`, `error_details`, `created_at`, `updated_at` | Imports of specs from a repository (SPC-13): the branch or commit, each file's result and what was applied, and a failed apply's error; while an import is previewed or failed its plan holds the text of each conflicting region (both sides), which applying or discarding it removes | customer-content | instructions | as the project | job, org | no |
| `spec_imports` | `created_by` | Who previewed the import | personal | instructions | as the project | job, org, person (set to null) | no |
| `spec_project_phases` | `id`, `org_id`, `project_id`, `name`, `position`, `start_date`, `target_date`, `created_at`, `updated_at` | The phases of a project that work items are planned in (SPC-10, managed by SPC-11) | customer-content | instructions | as the project | job, org | no |
| `spec_project_phases` | `created_by` | Who made the phase | personal | instructions | as the project | job, org, person (set to null) | no |
| `work_items` | `id`, `org_id`, `project_id`, `spec_id`, `number`, `status`, `priority`, `type`, `parent_id`, `phase_id`, `start_date`, `due_date`, `requirement_ids`, `blocked_source`, `canceled_from`, `task_ref`, `order_key`, `detached_at`, `pending_link`, `created_at`, `updated_at`, `version` | Work items of a project (SPC-10): key, status, planning fields and the task line they come from | customer-content | instructions | as the project (or its spec) | job, org | no |
| `work_items` | `title`, `purpose`, `acceptance`, `out_of_scope`, `blocked_reason` | What an item is about, its description and why it is blocked (`blocked_reason` is the only text a notification carries, to the assignee and the creator) | customer-content | instructions | as the project (or its spec) | job, org | no |
| `work_items` | `assignee_user_id`, `blocked_by`, `created_by` | Who an item is assigned to, who set Blocked and who made it (a person removed from the organisation stays assigned, shown as a former member) | personal | instructions | as the project (or its spec) | job, org, person (set to null) | no |
| `work_item_dependencies` | `org_id`, `project_id`, `item_id`, `waits_for_id`, `origin`, `created_at` | Which items wait for which | customer-content | instructions | as the items | job, org | no |
| `work_item_dependencies` | `created_by` | Who added a dependency on the item | personal | instructions | as the items | job, org, person (set to null) | no |
| `work_item_labels` | `id`, `org_id`, `project_id`, `name`, `colour`, `created_at` | The labels of a project | customer-content | instructions | as the project | job, org | no |
| `work_item_labels` | `created_by` | Who made the label | personal | instructions | as the project | job, org, person (set to null) | no |
| `work_item_label_links` | `org_id`, `item_id`, `label_id` | Which items carry which labels | customer-content | instructions | as the item | job, org | no |
| `work_item_links` | `id`, `org_id`, `project_id`, `item_id`, `kind`, `ref`, `origin`, `created_at`, `unlinked_at` | Pull requests and cloud threads linked to an item (repository, number, address; for a pull request SPC-12 keeps its title, state, checks, review, head branch, author login and GitHub's times) | customer-content, the pull request author's login in `ref` personal | instructions | as the item | job, org | no |
| `work_item_links` | `created_by`, `unlinked_by` | Who linked or unlinked it | personal | instructions | as the item | job, org, person (set to null) | no |
| `work_item_events` | `id`, `org_id`, `project_id`, `item_id`, `source`, `field`, `old`, `new`, `at` | The history of an item: the field a change touched and its old and new values (description sections without their text) | customer-content | instructions | as the item | job, org | no |
| `work_item_events` | `source_ref` | The pull request (`<owner>/<repo>#<number>`) that made a change of source `github` (SPC-12) | customer-content | instructions | as the item | job, org | no |
| `work_item_events` | `actor_user_id` | Who made each change (or the person an agent or MCP client acted for) | personal | instructions | as the item | job, org, person (set to null) | no |
| `work_item_comments` | `id`, `org_id`, `project_id`, `item_id`, `source`, `created_at`, `updated_at` | The discussion of an item | customer-content | instructions | as the item | job, org | no |
| `work_item_comments` | `author_user_id`, `body` | Who wrote each comment and what it says (refused when it looks like a credential) | personal, `body` customer-content | instructions | as the item | job, org, person (`author_user_id` set to null) | no |
<!-- postgres:end -->

## Object storage (PLT-17)

| Store and data | Category | Basis | Retention | Deleted | Exported |
|---|---|---|---|---|---|
| Bucket `objects`: knowledge files, attachments, skill bundles (classes as they land) | customer-content | instructions | until deleted; earlier versions 30 days (bucket versioning, OPS-06) | org, workspace, person (deletion step `objects`, PLT-17's deletion hooks; earlier versions too) | org export |
| Bucket `exports`, class `export`: organisation exports | customer-content, personal | contract | 7 days (`storage.sweep`), 8-day lifecycle rule as a backstop | job, org | the export itself |
| Bucket `exports`, class `personal_export`: a person's export | personal | contract | 7 days, as above | job, person | the export itself |
| Bucket `exports`, classes `workspace_upload` and `workspace_download`: large-file transfers (WEB-14) | customer-content | instructions | 1 day | job, workspace, org | no |
| Buckets `web-static` and `web-frames`: the built web app | operational | legitimate interests | per release | never | no |

## Workspace volumes and snapshots (PLT-07, OPS-11, OPS-06)

| Store and data | Category | Basis | Retention | Deleted | Exported |
|---|---|---|---|---|---|
| Volume `/data/config` (RUN-01, RUN-11, RUN-12): `credentials.enc` with provider keys, OAuth tokens, test accounts and saved sign-ins; connection settings; `cloud-*.json`, `cloud-events-outbox.jsonl`, `cloud-usage-marks.json` | credential (`credentials.enc`), operational (the rest) | contract | with the volume | workspace (deletion step `runners`), the 90-day rule, org, person (their workspaces) | no |
| Volume `/data/config/browser/` (RUN-06, RUN-18): browser profiles, recordings and traces | personal, customer-content | instructions | profiles Proposed deleted after 30 days unused (RUN-06); all with the volume | as above | no |
| Volume `/data/home/.bash_history` (RUN-07), `/data/workspace` checkouts and artifact posters (RUN-15), sessions and threads | customer-content | instructions | with the volume | as above | only through `sessions:export` (OPS-07 M2) |
| Volume `/data/workspace/.index/` and `/data/config/code-index/` (SAG-07): a checkout of each repository's default branch and its search index (words, symbols and passages of the code) | customer-content | instructions | with the volume | as above | no |
| Volume snapshots (OPS-06): copies of the volume | as the volume | as the volume | last 3 stop snapshots, last 4 running ones, 7 daily copies in the backup region | every snapshot of the volume, in every region (deletion step `runners`) | no |

## Secrets manager and key management (PLT-09, OPS-02)

| Store and data | Category | Basis | Retention | Deleted | Exported |
|---|---|---|---|---|---|
| The master key that wraps every organisation's data keys | credential | contract | always | never (an organisation's data keys are deleted, which makes its encrypted values unreadable) | no |
| The GitHub App private key and webhook secret, the OIDC client secret, the email and payment provider keys | credential | contract | until rotated | on rotation | no |

## Telemetry (OPS-04)

No personal data beyond ids: logs carry user, organisation, workspace and request ids, never emails, names, prompts,
file contents, repository paths or tokens; metric labels never carry a user or organisation id
([observability.md](../cloud/observability.md)).

| Store and data | Category | Basis | Retention | Deleted | Exported |
|---|---|---|---|---|---|
| Application logs | operational (ids are personal) | legitimate interests | 30 days | by the log store's retention | no |
| Security and admin logs (sign-ins, suspensions, operator actions) | personal | legitimate interests | 1 year | separate log bucket with a lifecycle rule | no |
| Traces | operational | legitimate interests | 14 days | by the trace store's retention | no |
| Metrics | operational | legitimate interests | 13 months | by the metric store's retention | no |
| Server error events (error tracker, scrubbed: no request bodies, query strings or local variables; user as id only) | operational | legitimate interests | 90 days | by the error tracker's project setting | no |
| Web app error reports (error tracker; only after the person turns them on in Account settings → Data and privacy, OPS-07 step 7; scrubbed as on desktop, the account as an id only) | operational | consent | 90 days | by the error tracker's project setting | no |

## Backups (OPS-06)

| Store and data | Category | Basis | Retention | Deleted | Exported |
|---|---|---|---|---|---|
| PostgreSQL point-in-time recovery and daily dumps, copies in the backup region | all of the PostgreSQL table | as the rows | 35 days | when they expire: a deletion reaches the backups 35 days after it ran | no |

## Third parties

Who else processes this data, for what and where: [subprocessors.md](subprocessors.md).
