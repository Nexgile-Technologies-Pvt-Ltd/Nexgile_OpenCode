# Database

The control plane keeps its data in PostgreSQL 16. `packages/db` (`@nexgile/db`) holds the schema, the migrations,
the data access layer, the job queue, the shared rate-limit store, the audit writer and the test harness. Only
`apps/platform-api` uses it. Runners and clients never connect to the database.

Queries go through Bun's built-in `SQL` client. LISTEN uses one connection per process from the `postgres` package
(3.4.7, Unlicense), chosen when Bun's `SQL` had no LISTEN (it has one from Bun 1.4.0). A switch to `sql.listen` would
change `packages/db/src/listen.ts` alone: the `Db` interface stays the same.

## Local database

```bash
docker run --name nexgile-pg -e POSTGRES_USER=nexgile -e POSTGRES_PASSWORD=nexgile-dev -e POSTGRES_DB=nexgile \
  -p 127.0.0.1:5442:5432 -d pgvector/pgvector:1.0.0-pg16-trixie
docker exec nexgile-pg pg_isready -U nexgile          # accepting connections
DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile bun run db:migrate
docker exec nexgile-pg psql -U nexgile -d nexgile -c '\dt'
```

`bun run cloud:dev` (OPS-01, [local-stack.md](local-stack.md)) starts the same server from `infra/compose.yaml` on the
same port and runs `bun run db:migrate` for you. Port 5442 keeps clear of a PostgreSQL you may already run on 5432.

The image is the official `postgres:16-trixie` with the extension pgvector. A PostgreSQL 16 without it works too, only
without [search by meaning](#search-by-meaning).

**Another major version of PostgreSQL** needs work on the search first. From 18 on, PostgreSQL finds the stem of some words in another way: of 63 of the 8,282 German words that stand in the
web app, such as "aktuelle" and "überwachungssystem", and of 2 of the 5,120 English ones ("added", "adding"); of none of some 7,000 words each in French, Spanish, Italian and Portuguese
(compared on 2 January 2027, 16 with 18). The passages keep their words as the version of before has cut them. So after the change a question would not find such a word in an older passage,
until each passage is read again: the job `search.languages` does that for those whose `search_configs` is null, and a dump that is restored writes the generated `tsv` anew, which
`pg_upgrade` does not. One line of `search-languages.integration.ts` expects what 16 does.

In `development` and `test`, `db:migrate` creates the database when it is missing and lets `nexgile_app` log in
with the local password `nexgile-dev`. With a superuser `DATABASE_URL` (the container's `nexgile` user), the service
then runs every tenant query as `nexgile_app`. A superuser bypasses even forced row-level security, so isolation bugs
would otherwise stay hidden on a developer machine. Migrations and `Db.system()` use the URL as given.

## Roles

| Role | Attributes | Used by | URL |
|---|---|---|---|
| `nexgile_app` | no `BYPASSRLS`; `SELECT, INSERT, UPDATE, DELETE` on tenant tables, only `SELECT, INSERT` on `audit_events` | request handlers, `withOrg`, `withUser` | `DATABASE_URL` |
| `nexgile_system` | no `BYPASSRLS`; sees every row through the `platform_roles` policy | `Db.system(task)` only | `DATABASE_SYSTEM_URL` |
| `nexgile_migrator` | no `BYPASSRLS`; owns the schema, sees every row through the `platform_roles` policy | `migrate.ts` only (OPS-03's migration task) | `DATABASE_MIGRATOR_URL`, given to the task as `DATABASE_URL` |
| `nexgile_backup` | no `BYPASSRLS`; `SELECT` only, sees every row through the `backup_read` policy, `default_transaction_read_only` | OPS-06's daily dump only ([backups.md](backups.md)) | `DATABASE_BACKUP_URL` of the dump job |

`0001_base.sql` creates each role only when it is missing, and sets no password. Roles belong to the whole server and
the test harness migrates many databases on one server. In staging and production the roles and their passwords are
created before the first migration with `infra/db/bootstrap-roles.sql` (OPS-02), so these blocks do nothing.

Staging's server on Fly.io has two more logins since 2026-12-18, `nexgile_dev_app` and `nexgile_dev_system`, for
developers' machines: each acts as `nexgile_app` or `nexgile_system` and is nothing else
([fly.md](fly.md#the-databases-public-address)). They are made by hand there, not by a migration or by
`bootstrap-roles.sql`, and exist nowhere else.

No role has `BYPASSRLS` (D7 in [ADR 0007](../adr/0007-database.md)). Managed PostgreSQL services
restrict it, each in its own way, and Nexgile runs on AWS, GCP, Azure and Oracle Cloud. Instead, every table with
row-level security has a permissive `platform_roles` policy for `nexgile_migrator` and `nexgile_system`
([0049_platform_roles_policy.sql](../../packages/db/migrations/0049_platform_roles_policy.sql)), so both see and write
every row. The migrator needs it because `force row level security` applies to the table owner too: without it, a
backfill in a migration would see no rows and silently change nothing. In development and test, `0001_base.sql` still
creates both roles with `BYPASSRLS` when they are missing (an applied migration never changes); 0049 takes it away
when the migrating user is a superuser, so a developer's server follows the same rules. A role that is a member of `nexgile_system` (with `INHERIT`) gets the policy too.

OPS-06's dump role `nexgile_backup` reads in the same way, and only reads
([0081_backup_role.sql](../../packages/db/migrations/0081_backup_role.sql)): every table with row-level security has a
permissive `backup_read` policy `FOR SELECT` to it, it holds `SELECT` on every table and sequence and no other grant,
and `infra/db/bootstrap-roles.sql` makes every transaction it starts read-only. `pg_dump --enable-row-security` then
dumps every row, and a table it could not see in full makes the dump fail rather than come out short.

`0001_base.sql` runs `alter default privileges in schema public grant select, insert, update, delete on tables to
nexgile_app, nexgile_system`. Every table that a later migration creates with the same migrating role gets those
grants. `audit_events` then loses `UPDATE` and `DELETE` for `nexgile_app`.

In `staging` and `production`, platform-api refuses to start when `DATABASE_URL`'s role is a superuser, has
`BYPASSRLS` or owns a table: `database role must not be a superuser, have BYPASSRLS or own tables (…)`. Both URLs
must carry `sslmode=require` or `sslmode=verify-full`. Bun's client reads `sslmode` from the URL. The settings are in
[platform-api.md](platform-api.md#configuration).

## Row-level security

Every table holding customer data has `org_id uuid not null references organizations(id)`, an index that starts with
`org_id`, and:

```sql
alter table <t> enable row level security;
alter table <t> force row level security;
create policy org_isolation on <t>
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on <t> as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on <t> as permissive for select to nexgile_backup using (true);
```

Every migration that enables row-level security on a table adds the `platform_roles` and `backup_read` policies in the
same file, exactly as above. `migrate.ts verify` reports a table with row-level security that lacks either, a policy
of either name with any other shape, any other policy that names one of the three roles, and a table
`nexgile_backup` cannot read or may write.

`withOrg(orgId, fn)` begins a transaction and sets `app.org_id` (and `app.user_id`, and `statement_timeout`) with
`set_config(…, true)`, so the settings end with the transaction and never leak to the next user of the connection.
The statement that sets them goes out together with the first question of `fn`, without a way to the server and back of its own.
PostgreSQL answers the statements of a connection one after the other, so that question already runs with the settings. If setting them
fails, the transaction is broken for whatever follows, and the caller gets the first error.
Inside `withOrg(B)` a row of organisation A cannot be read, updated or deleted (it is not visible), and an insert or an
update with A's `org_id` fails with `new row violates row-level security policy` (SQLSTATE `42501`). Without
`app.org_id` (`withUser`), no tenant row is visible.

The base tables:

- `organizations`: the policy is on `id`, so `withOrg(X)` sees only X's row and can create only X. PLT-04 adds a
  read-only policy (`org_member_read`) for the organisations a person is a member of, so `withUser` lists them.
- `memberships`, `invitations` and `org_slugs` (PLT-04) follow the tenant convention. `memberships` also has a
  read-only `member_self` policy on `user_id = app.user_id`, so `withUser` reads a person's own memberships, and
  `users` has a read-only `org_members_read` policy for the members of `app.org_id`, so a member list shows names
  inside `withOrg`. `memberships.studio_approver` and `memberships.auditor` say that an administrator lets the member approve in
  Studio or read the audit log whatever their role ([extra rights](organisations-and-roles.md#extra-rights)). Finding an invitation by its token,
  before the person is a member, is the system task `invitations.lookup`. `org_slugs` holds every slug in use and those given up by a rename (reserved for 30 days, kept for a year so that old links lead on; the read-only
  policy `own_orgs_read` shows a person those of the organisations they are a member or a guest of):
  its primary key keeps a slug unique across organisations whatever row-level security shows. See
  [organisations-and-roles.md](organisations-and-roles.md).
- `join_requests`: somebody with an address at a confirmed domain asks to be let in
  ([organisations-and-roles.md](organisations-and-roles.md#asking-to-be-let-in)), on the tenant convention. The person is no
  member: `me.company.*` reads and writes their own row in a `withOrg` transaction of the organisation of their domain.
- `role_requests`: a viewer asks for the role Editor
  ([organisations-and-roles.md](organisations-and-roles.md#asking-for-the-role-editor)), on the tenant convention. A row goes with
  the membership.
- `org_directory_people`, `org_directory_groups` and `org_directory_members`: who works at the company, as its directory says
  ([directory.md](directory.md)), on the tenant convention. An entry is not an account: `user_id` points at one once it is known.
- `setup_handovers`: one step of an organisation's setup handed over to one colleague ([setup.md](setup.md)), on the tenant
  convention. The colleague is no member, so what was handed to them is read with the function `my_setup_handovers()` in a
  `withUser` transaction; finding one by the token of its link is the system task `invitations.lookup`.
- `audit_events` and `jobs`: `org_id` may be null for platform rows. Their `with check` also accepts
  `org_id is null` when `app.org_id` is unset, so a platform row can be inserted only outside `withOrg`. `using` never
  matches null, so no `nexgile_app` query ever reads a platform row. Platform rows are read through `Db.system()`. One
  exception (OPS-07): `jobs`' `user_own_export_job` lets a person's `withUser` read their own `privacy.export` job
  (no organisation, `payload.user_id` theirs), so `POST /api/v1/me/export` makes it in the transaction of its request.
- `objects` (PLT-17): `org_id` is null only for a `personal_export`, the one class that belongs to a person (check
  constraints refuse it the other way round). Such a row is visible only through `withUser` for its `owner_user_id`
  (the `user_own` policy, which needs `app.org_id` unset), never inside an organisation's scope. `storage_usage`
  follows the tenant convention. See [object-storage.md](object-storage.md).
- `data_exports` (OPS-07): `org_id` is null only for a person's own export (`kind 'personal'`, check constraints), visible
  only through `withUser` for its `owner_user_id` (`user_own`), as its `personal_export` object is.
- `users`, `user_identities` and `user_sessions` (PLT-03) hold people, not organisations: RLS is enabled and forced
  with a `user_isolation` policy on `app.user_id` (`id` for `users`, `user_id` for the others), so `withUser(A)` sees
  only A's rows and none of B's sessions. What happens before the person is known (the sign-in callback, the session
  cookie of every request) runs through `Db.system('identity.lookup')`. `sign_in_attempts` and `email_sign_in_codes`
  (the codes of the sign-in by email, ADR 0013) have no grant for `nexgile_app` at all. See [sign-in.md](sign-in.md).
- `org_keys`, `secrets` and `workspace_keys` (PLT-09) follow the tenant convention: an organisation's data keys
  (wrapped with the master key), its secret values and its workspaces' runner protector keys, all encrypted
  ([secrets-and-keys.md](secrets-and-keys.md)). `signing_keys` is global (the platform's signing keys); the request role
  has no grant on it, and only `Db.system('keys.signing')` reaches it.
- `git_installations`, `repositories` and `git_install_attempts` (PLT-05) follow the tenant convention. An installation
  belongs to one organisation at a time: the partial unique index on `(provider, external_id) where removed_at is
  null` holds across organisations whatever row-level security shows (a second attach gets `23505`), and the attach
  check reads only the other row's `org_id` through `Db.system('git.installation.attach')`. `git_install_attempts`
  also has a `user_attempts` policy on `user_id = app.user_id`, because the install callback knows the person before the
  organisation and reads the attempt through `withUser`. `webhook_deliveries` is global: a delivery arrives before its
  organisation is known, so only `Db.system('webhook.route')` reaches it ([github-app.md](github-app.md)).
- `git_token_credentials` (PLT-06) follows the tenant convention: the encrypted token of a GitLab, Azure DevOps, Bitbucket or
  generic Git connection, one row per `git_installations` row of provider `gitlab`, `azure_devops`, `bitbucket` or `generic`, deleted
  with the connection ([git-hosts.md](git-hosts.md)). `repositories.can_push` (null for GitHub) is a generic server's push right per
  repository.
- `workspaces`, `workspace_repositories`, `workspace_access`, `runner_instances` and `workspace_events` (PLT-07)
  follow the tenant convention. `runner_instances_active_key` (unique on `workspace_id` where `stopped_at is null`)
  keeps one active runner per workspace whatever two reconcilers do. The reconciler finds due workspaces of every
  organisation through `Db.system('runner.reconcile')` and then works on each in its own `withOrg`.
  `platform_settings` is global (settings of the whole platform such as `runner_image`); the request role has no grant,
  and only `Db.system('runner.reconcile')` (reads) and `Db.system('settings.write')` reach it.
- `runner_credentials`, `runner_heartbeats`, `runner_events` and `runner_watches` (PLT-15, migration
  `0013_runner_control.sql`) follow the tenant convention. They reference `runner_instances (org_id, id)` but not
  `workspaces`: the reconciler holds the workspace row `FOR UPDATE` while the bootstrap credential is committed in a
  transaction of its own, and a foreign key's lock on the workspace would wait for it. A runner token arrives before
  its organisation is known, so its hash is looked up through `Db.system('runner.auth')`; everything else a runner
  route does runs in `withOrg` of the organisation that credential names
  ([runner-control-channel.md](runner-control-channel.md)). `runner_deliveries` (migration
  `0014_runner_deliveries.sql`) records the secrets versions each runner instance was handed, so `secret.delivered`
  is written once per instance and version. `runner_watches` holds the pull requests and GitHub events each
  workspace's runner watches (replaced by heartbeats, kept while the workspace is stopped, read by the GitHub wakes in
  `withOrg` of the event's organisation). The daily `runner.control_cleanup` job deletes events and delivery records
  older than 30 days, credentials that expired or were revoked more than a day ago and the watches of deleted
  workspaces, through `Db.system('retention.sweep')`.
- `gateway_connections` (PLT-08, migration `0015_gateway.sql`) holds one row per runner gateway connection: ids of
  the organisation, workspace, person and session, the gateway instance, and the open, last-seen and close times and
  close code (no address, no content). Besides `org_isolation` it has a `user_own` policy (`user_id = app.user_id`),
  so the per-person connection limit and the safety-net session check count a person's rows across organisations
  through `Db.withUser`. Rows are touched every 30 s; an open row not touched for 90 s counts as closed (its instance
  died). The daily `gateway.connections.cleanup` job deletes rows closed more than 30 days ago and closes stale open
  rows with 1006, through `Db.system('retention.sweep')` ([runner-gateway.md](runner-gateway.md#connection-registry)).
- `abuse_signals` (OPS-13, migration `0027_abuse_signals.sql`) follows the tenant convention: one row per abuse
  finding (rule, action, and details holding ids, hosts, ports and counts, never command text). The `abuse.detect` job
  finds workspaces and their activity through `Db.system('abuse.detect')`, acts and writes each row in `withOrg` of the
  workspace's organisation, and deletes rows older than a year; `bun run admin abuse list` reads them through
  `Db.system('abuse.list')` ([abuse.md](../runbooks/abuse.md#the-abuse-detector)).
- `org_domains` (PLT-18, migration `0032_sso_domains.sql`) follows the tenant convention: an organisation's email
  domains for single sign-on, each with the SHA-256 of its verification token and the token encrypted with the
  organisation's data key. The partial unique index on `domain where state = 'verified'` holds across organisations
  whatever row-level security shows, so one organisation at most has a domain verified (a second verify gets `23505`,
  answered 409 `domain_taken`). The daily `sso.domains.recheck` lists verified domains through
  `Db.system('sso.domains')` and checks each in `withOrg` ([single-sign-on.md](single-sign-on.md)).
- `org_identity_providers` (PLT-18, migration `0033_sso_providers.sql`) follows the tenant convention: an
  organisation's own identity providers, the OIDC client secret only encrypted with the organisation's data key. The
  partial unique index on `org_id where state = 'active'` keeps one active provider per organisation. The same
  migration adds `user_sessions.identity_provider_id` (the provider a session signed in through; its index is built
  concurrently by `0034_sso_sessions_index.sql`) and, on `sign_in_attempts`, the provider, its organisation
  (`provider_org_id`: the global table holds no `org_id`, which would make it a tenant table) and the purpose of an
  attempt. Before a person is known, sign-in routing
  reads ids through `Db.system('sso.routing')`; disabling a provider revokes its sessions through
  `Db.system('sso.sessions')`.
- `0035_sso_saml.sql` (PLT-18) adds the SAML columns of `org_identity_providers` (a check requires the entity id, SSO
  URL and certificates of every SAML provider) and `saml_certificate_warnings`, which the daily
  `sso.certificates.check` reads through `Db.system('sso.certificates')`. It creates the global table
  `sso_saml_assertions`, the SAML replay cache every instance shares: no grant for `nexgile_app`; the ACS inserts an
  assertion id through `Db.system('sso.saml_replay')` with `on conflict do nothing`, and the hourly `sso.cleanup`
  deletes rows past `expires_at` through `Db.system('sso.cleanup')`.
- `0376_sso_group_roles.sql` (#1147) adds `org_identity_providers.group_roles`, which group of the provider has which role here, and
  `memberships.role_group`, the group that gave a member the role they have ([single-sign-on.md](single-sign-on.md#roles-from-groups)).
- `sso_break_glass_uses` (PLT-18, migration `0037_sso_break_glass.sql`) follows the tenant convention: one row per
  session (`session:<id>`) or personal API token (`token:<id>`) through which an owner reached an organisation whose
  identity provider is enforced without signing in through it. The request that inserts the row (`on conflict do
  nothing` decides two at once, in the request's own `withOrg` transaction) writes `sso.break_glass_used` and tells the
  other owners; later requests of that session find the row. The rows go with their provider, their organisation and
  the owner's account (`on delete cascade`)
  ([single-sign-on.md](single-sign-on.md#enforcement)).
- `0039_oauth.sql` (HND-06) creates the OAuth authorization server's five global tables, which belong to a person or
  to no one, never to an organisation ([oauth.md](oauth.md)): `oauth_clients` (no grant for `nexgile_app` but a read of
  the columns the consent page and Connected apps show; written through `Db.system('oauth.clients')`, which also seeds
  back the first-party client `nexgile-desktop-cloud` the migration inserts), `oauth_requests` (row-level security
  `user_isolation`: a signed-in person sees their own requests and unclaimed ones and writes only their own; inserted
  through `Db.system('oauth.clients')`), `oauth_grants` (row-level security on `user_id`, one live grant per person and
  client), `oauth_codes` (the request role may only insert) and `oauth_tokens` (no grant; `Db.system('oauth.verify')`).
  Codes and tokens are stored as SHA-256 hashes only. Every row of a person goes with their account.
- `spec_suggestions` (SPC-04, migrations `0040_specs_suggestions.sql` and `0042_specs_suggestion_ids.sql`) follows the
  tenant convention with the key `(org_id, id)`: a suggestion's id is the one its marks carry inside one document, so it
  is unique within its organisation only, and registering an id another organisation uses makes the caller's own
  suggestion instead of telling them the id is taken there (OPS-12's finding). Rows go with their document and project.
  `0144_spec_suggestion_answers_thread.sql` (SYNC-4) adds `answers_thread_id`: the comment thread of the same document
  that the suggestion answers (a drift comment the Fix design from drift skill fixes), resolved with a note when a
  person accepts it; a thread deleted for good sets it to null. A partial index holds the suggestions that answer a
  thread; it is built concurrently in `0147_wireframe_and_answers_thread_indexes.sql`. Expand only.
- `agent_jobs` (SAG-01, migration `0044_agent_jobs.sql`) follows the tenant convention with the key `(org_id, id)`:
  one row per specs agent job, holding ids, counts, usage and error codes. The person's instruction and selected passage
  are kept only until the job is final (a check refuses a final row that still has them). One job at a time per
  document is a partial unique index. Rows go with their organisation and project (`on delete cascade`); a deleted spec
  or document sets its id to null, and a deleted person sets `requested_by` to null (OPS-07). The same migration adds
  `spec_projects.agent_workspace_id`, a pointer to the project's PLT-07 agent workspace.
- `0045_specs_project_doc_names.sql` (SPC-08) adds the partial unique index `spec_documents_project_doc_name` on
  `spec_documents (project_id, name)` for product and steering documents: their names share one folder of a
  repository whatever their kind, and a deleted document keeps its name for its 30 days so a restore never clashes.
- `spec_comment_threads`, `spec_comments` and `spec_comment_reads` (SPC-05, migration `0046_specs_comments.sql`)
  follow the tenant convention with the key `(org_id, id)` for threads. Comments are stored outside the co-edited
  document: a thread points at a range (Yjs relative positions and the quoted text) or the whole document. Rows go with
  their document and project; an author or resolver who deletes their account is set to null, and their read markers
  go with it ([the API](../../apps/platform-api/README.md#comments)).
- `0047_code_index.sql` (SAG-07) adds the code index columns to `workspace_repositories` (`index_commit`,
  `index_pending_commit`, `index_pending_pushes`, `index_status`, `index_updated_at`): nullable, or a constant default,
  so the migration takes no long lock. Commits are checked to be 40 or 64 lower-case hex, the status to be a JSON object
  of at most 4 KB. The row's `org_id` and policy cover them; they go with the workspace
  ([code-index.md](code-index.md)).
- `0048_specs_approvals.sql` (SPC-07) adds `specs.approval_policy` (a JSON object: who may approve and how many
  approvals a phase needs) and three tables that follow the tenant convention: `spec_phase_approvals` (one row per
  approval, bound to the `approval` version of the document it approved; never deleted, only withdrawn, and one open
  approval per person and phase is a partial unique index), `spec_review_requests` and `spec_phase_reopens` (with the
  reason a person gave). `specs.workflow` stays a `SpecWorkflowState`. Rows go with their spec and project; a person
  who deletes their account is set to null ([approvals.md](../specs/approvals.md)).
- `0050_specs_work_items.sql` (SPC-10) adds work items and seven tables around them, all on the tenant convention
  with composite foreign keys: `work_items` (the record: key number, title, status, priority, type, assignee, parent,
  phase, dates, the three description sections, requirement ids, blocked reason, `task_ref` to its task line,
  `pending_link`, `detached_at` and `version` for optimistic concurrency), `work_item_dependencies` (waits for; no
  self link, cycles refused by the service), `work_item_labels` and `work_item_label_links`, `spec_project_phases`,
  `work_item_links` (pull requests and cloud threads; a pull request is linked to an item at most once at a time, a
  partial unique index), `work_item_events` (the history, one row per field changed) and `work_item_comments`. The
  key's number comes from `spec_projects.next_item_number` in the item's transaction, so parallel creates never share
  one and a committed number is never used again. Rows go with their project and spec; a person who deletes their
  account is set to null ([work-items.md](../specs/work-items.md)).
- `0051_specs_versions.sql` (SPC-06) adds to `spec_document_versions` the document's revision, the Markdown's size,
  the people and kinds of server change since the previous version (`authors`, `sources`), who named a version and
  when, and the version a restore copied (`restored_from_version_id`, `on delete set null`); `spec_documents` keeps the
  people and sources since its last version (`authors_since_version`, `sources_since_version`) and the last stored
  update read into them, so compaction can delete updates without losing who made them. A deleted person is removed
  from both lists (OPS-07). `0052_specs_versions_indexes.sql` builds, concurrently, the project timeline index
  `(org_id, project_id, created_at desc, id desc)`, a partial index of the unnamed `auto` versions retention may prune,
  and one of the versions restores copied. The hourly `specs.versions.prune` crosses organisations through
  `Db.system('retention.sweep')` ([../specs/versions.md](../specs/versions.md)).
- `0053_specs_pr_sync.sql` (SPC-12) adds `spec_projects.settings` (a JSON object; `prSync` holds the pull request
  switches, readers fill missing keys with their defaults), `spec_project_repositories.pr_rescanned_at` and
  `pr_backfilled_at`, `work_item_events.source_ref` (the pull request behind a change of source `github`), and
  `spec_github_deliveries` on the tenant convention (the deliveries the pull request sync
  applied, keyed by GitHub's delivery id; rows older than 7 days are deleted daily through
  `Db.system('retention.sweep')`). A linked pull request's title, state, checks, review, head branch, author and times
  stay in `work_item_links.ref`. `0054_specs_pr_sync_indexes.sql` builds, concurrently, the index of a pull request's
  links by repository and number and the partial index of open or unread pull request links by repository and head
  branch.
- `0055_specs_repo_sync.sql` (SPC-13) adds, on the tenant convention, `spec_sync_states` (per document and connected
  repository, the text last known to be the same on both sides, with its blob and commit: the base of an import's
  merge), `spec_exports` (an export's specs, branch, commit, pull request, step, the files' paths and blob shas, grammar
  findings and error code, never the files' text; a partial unique index lets one export run per project and
  repository, and the job resumes from `step`) and `spec_imports` (an import's ref, per-file plan and the paths applied).
  Rows go with their project and connection; a person who deletes their account is set to null. The hourly
  `specs.repo_sync.sweep` finds exports left running through `Db.system('retention.sweep')`
  ([../specs/repository.md](../specs/repository.md)).
- `0056_specs_repo_import.sql` (SPC-13) allows the approval source `import` in `spec_phase_approvals` (a phase that
  the repository's `workflow.json` approved, recorded as the importing person) and adds `spec_imports.error_details`
  (the details of a failed apply's error: paths and codes, never text). While an import is previewed or failed, its
  `plan` holds the text of each conflicting region; applying or discarding it keeps only the paths and results.
- `0057_specs_saved_views.sql` (SPC-11) adds `spec_saved_views` on the tenant convention: a person's saved view of a
  project's work items (`project_id`) or of "My work" (`project_id` null, never shared), with its kind (table, board,
  roadmap), its query (the filters, sort and columns of `WorkItemQuery`, parsed with that schema before every use, so a
  stored query never becomes SQL), its layout, whether it is shared, and its position. Rows go with their project; a
  person who leaves the organisation loses their personal views in the same transaction and keeps their shared ones
  (owned by "Former member"); a person who deletes their account is set to null.
  `0058_specs_work_items_view_indexes.sql` builds, concurrently, the indexes of the views' filters and sorts on
  `work_items`: priority, phase, due date, last change (newest first) and the board's manual order (`order_key collate
  "C"`), each per project and ending with the item's number ([../specs/work-item-views.md](../specs/work-item-views.md)).
- `0059_work_item_runs.sql` (HND-02) adds, on the tenant convention with the key `(org_id, id)`, `work_item_runs`: one
  row per cloud run of a work item (workspace, repository, base branch, who asked or the automation run, budget, mode,
  status, the thread's id, state, branch and pull request address, what it spent, an error code and a masked message of
  at most 2,000 characters; never brief, task or reply text). The partial unique index `work_item_runs_one_active` keeps
  one run that is not final per item (409 `run_active`). Rows go with their item, project, workspace and organisation;
  the person who asked is set to null when the person is deleted.
- `0061_agent_job_checks.sql` (SAG-08) adds to `agent_jobs` the commit a check read (`base_commit`) and its report
  (`result`, at most 256 KB, cleared 90 days after the job ended except its counts), and, on the tenant convention with
  the key `(org_id, id)`, `work_item_status_proposals`: one row per work item an agent check found done or partly done
  (the item's version when the check started, the verdict, at most 500 characters of masked evidence, the commit, the
  state and who decided). Rows go with their job, item and organisation; the person who decided is set to null when
  the person is deleted.
- `0062_work_item_runs_tasks.sql` (HND-02) lets a cloud run have no work item: SAG-04's `startCloudTask` runs a task
  given as a prompt on one of the project's repositories. `task_title` (its first line, the thread's title) stays;
  `task_prompt` is kept only until the thread has it (set to null once the run is running or final). Checks: a run has
  an item or a title, never both, and only a task's run has a prompt. `enabled_source_slugs` holds the only sources the
  thread's session may use (an automation's restrictions; null: the session's default). Expand only.
- `0064_subprocessor_list.sql` (OPS-14) adds two global tables for the email list of subprocessor changes:
  `subprocessor_subscribers` (an address, when it signed up, when its confirmation was sent and when it was confirmed;
  an address not confirmed in 7 days is deleted) and `subprocessor_notices` (one row per new subprocessor announced:
  who, what for, from which date, who sent it and to how many). Neither has a grant for `nexgile_app`: only
  `Db.system('legal.subprocessor_list')` reaches them ([../legal/publishing.md](../legal/publishing.md)).
- `0065_drift_checks.sql` (SAG-06) adds to `spec_projects` the project's drift settings (`drift_checks` off or
  `linked_prs`, `drift_conclusion_on_difference` neutral or failure, `drift_comment`, `drift_fork_prs`, and
  `drift_settings_updated_by`, the person drift jobs are attributed to, set to null when the person is deleted), and, on
  the tenant convention with the key `(org_id, id)`, `drift_checks`: one row per pull request head commit checked
  (unique by repository, number and commit: the GitHub check run's id, the agent job, status, conclusion, a reason
  code, whether the repository was private, counts, who it is attributed to and the delivery id; never pull request
  text, file paths or evidence). Rows go with their project, repository and organisation; the job is set to null when
  the job is deleted. `reported_at` marks when GitHub first showed the completed state (the audit row and metrics are
  written once). Expand only.
- `0066_specs_attachments.sql` (SPC-17) adds `spec_attachments` on the tenant convention: one row per image or file
  attached to a spec document, a comment or a work item (`target_type`, `target_id`, and `document_id` for a document
  or a comment), with the person's file name (1 to 200 characters, no control character), type, size, SHA-256, the
  `spec_attachment` object that holds the bytes (`object_id`, set to null when the object goes), its state
  (`uploading`, `ready`, `refused` with a reason code and, for a secret, the rule's id), an image's width and height,
  who uploaded it and when it was deleted. Rows go with their project and document; comment and work item rows follow
  their target through the daily `specs.attachments.sweep` ([apps/platform-api/README.md](../../apps/platform-api/README.md#attachments)); the
  uploader is set to null when the person is deleted. `0091_spec_attachment_videos.sql` (EDT-3) widens the size check
  from 10 MB to 100 MB, for a document's videos (the service checks each type's own limit). Expand only.
  `0142_spec_attachment_wireframes.sql` (UX-1) adds `wireframe_id` and `wireframe_version` to it: the wireframe (the id
  of its first version's attachment) and the version number (1 to 20) of an HTML prototype the chat agent wrote, both
  set or neither, unique per wireframe and number (the unique index is built concurrently in
  `0147_wireframe_and_answers_thread_indexes.sql`). Expand only.
- `0067_feedback.sql` (SAG-05) adds seven tables on the tenant convention with the key `(org_id, id)` where they have an
  id: `feedback_items` (a project's `FB-<n>` items: title, body, source, who sent it as JSON, flat metadata, status,
  theme and the item it duplicates; never the sender's IP address), `feedback_themes` (`THM-<n>`: title, description,
  status), `feedback_counters` (the next FB and THM number of each project, taken with an upsert in the insert's
  transaction), `feedback_links` (an item or theme to a spec or work item, without a foreign key to the target),
  `feedback_forms` (a project's public form: its link token, on or off, anonymous or not, the intro text),
  `feedback_attachments` (PLT-17 objects of class `feedback_attachment` of an item) and `theme_proposals` (what a
  `group_feedback` agent job proposed for each item, open until a person decides). Everything goes with its project and
  organisation; a person's ids become null when the person is deleted. Expand only.
- `0068_feedback_attachments_state.sql` (SAG-05 M2) adds to `feedback_attachments` what the inspection decides:
  `status` (`uploading` until `feedback.attachments.inspect` has read the bytes, `ready`, or `refused` with
  `refuse_reason` and, for a credential, the rule's id in `refuse_rule`), an image's `width` and `height`, `ready_at`,
  and `token_id` (the PLT-14 token of an upload through the API, without a foreign key). Expand only.
- `0069_feedback_attachments_indexes.sql` (SAG-05 M2, no transaction) builds concurrently the indexes from an object
  to its attachment, by uploader, and of rows that are not ready (the daily `feedback.attachments.sweep`).
- `0070_specs_design_docs.sql` (SPC-09) adds to `spec_documents` three columns only a project's system design
  documents use (a check keeps them null for every other kind): `design_scope` (overview, service or module),
  `export_path` (the repository file SPC-13 writes, 1 to 400 characters) and `repository_id` (the connected repository
  it belongs to, set to null when the connection is removed). On the tenant convention with the key `(org_id, id)`,
  `spec_document_links` holds the links of each document's text (kind, the link as written, the repository path or
  document it points at, a line anchor, and the status of the last check against the default branch), rebuilt after
  each new revision, and `spec_document_link_checks` the last check per document (repository, commit, times, a failed
  try's error code and GitHub status; never paths or file text). Rows go with their document; a link's target document
  is set to null when that document goes. `0071_specs_design_docs_indexes.sql` builds, concurrently, the unique index
  of a system design document's export path per repository ([../specs/design-documents.md](../specs/design-documents.md)).
- `0073_agent_chats.sql` (SAG-09) adds two tables on the tenant convention with the key `(org_id, id)`:
  `spec_agent_chats` (a person's Ask the agent chat in a project: its title, the document it was started on, and when
  Delete chat was pressed) and `spec_agent_chat_messages` (the person's questions and the agent's answers: text, status
  and error code, the citations and proposals of an answer, its cost and the cost it reserved while streaming). A
  partial unique index keeps one streaming answer per chat. Chats go with their project, organisation and person; the
  daily `agent_chat.purge` removes deleted and unused ones. It also adds the first-party OAuth client
  `nexgile-specs-agent` that the internal agent tokens are issued to. Expand only.
- `0074_automations.sql` (SAG-04) adds three tables on the tenant convention: `automations` (a spec project's cloud
  automations: name, on or off, the trigger, the action and the restrictions as JSON checked by the handler, the
  restrictions the run-as person agreed to, the run-as person and when they agreed, the member asked to press Take
  over, why it is paused, refusals in a row and the next scheduled time; a webhook's secret headers are references to
  PLT-09 secrets, never values), `automation_runs` (one row per run, also a skipped one: ids and short codes of what
  fired it, what it was allowed, its status and result, kept 90 days) and `automation_debounce` (a document-edited
  trigger's quiet period, per automation and document). It adds `automations_paused_at` and `automations_paused_by`
  to `organizations` (Pause all automations). Everything goes with its project and organisation; a person's ids
  become null when the person is deleted, after the deletion step `automations.run_as` has paused the automations
  they ran. Expand only.
- `0075_specs_search.sql` (SPC-14) adds `spec_search_chunks` on the tenant convention: the search index of Specs, one
  row per chunk of a document (cut under its headings, with the heading path and where it starts), per comment and per
  work item, with its text, a sha256 of it, and a stored `tsvector` (heading path weighted A, the text in `english` B
  and in `simple` C) under a GIN index. Rows go with their project, spec and document through foreign keys; the
  trigger function `spec_search_forget` removes the rows of a spec, document or comment in the transaction that
  deletes it (soft deletes too) and of a work item deleted. The table starts empty: `specs:search:reindex`
  ([../specs/search.md](../specs/search.md)) fills it once on deploy. Expand only.
- `0076_specs_search_query.sql` (SPC-14) adds the function `spec_search`: the query of the search in Specs, run so the
  GIN index serves `@@` (under row-level security it cannot, as for SAG-02's `knowledge_search` of 0072). It is
  `security definer` with a fixed search path, reads only rows whose `org_id` is the calling transaction's
  `app.org_id`, and only the chunks of the projects its caller names (the ones the person can view, decided before
  it runs); it ranks them and makes the page's snippets with `ts_headline`. Only `nexgile_app` may call it. It also
  sets the storage of `spec_search_chunks.tsv` to `main` and of `text` to `external`, so the copy every matched row is
  ranked on stays in the row (rows written before keep their layout until rewritten). Expand only.
- `0079_org_ai_connection_errors.sql` (WEB-17) adds to `org_ai_connections` the last error a workspace reported for
  the connection (`last_error_code`, a code and never the provider's text; `last_error_at`; `last_error_workspace_id`,
  null once that workspace is deleted) and `errors_from_version`, the organisation's AI settings version from which a
  runner's report counts (a new key or provider settings clear the last error). Expand only.
- `0085_specs_external_links.sql` (WI-7) lets a work item, a feedback item and a theme link an `https` address outside
  Nexgile: `work_item_links.kind` takes `external` (ref `{ url, title }`), and `feedback_links.to_kind` takes
  `external` with no `to_id` and new columns `url` (`https://…`, 9 to 2,048 characters) and `title` (1 to 200), a check
  keeping them null on the other kinds. The routes bound the count (20 each) under the row lock of the item or theme.
  Expand only (`to_id` loses `not null`).
- `0088_feedback_quotes.sql` (FB-1) adds `feedback_quotes` on the tenant convention with the key `(org_id, id)`: words
  of a feedback item quoted in a theme (the exact text, 1 to 1,000 characters, and its start and end in the item's
  body in UTF-16 code units), one per theme, item and place, with who quoted it and when. A quote goes with its item,
  theme, project and organisation; the person is set to null when they are deleted. Expand only.
- `0089_specs_document_mentions.sql` (DOC-4) adds `spec_document_mentions` on the tenant convention with the key
  `(org_id, id)`: the work items, knowledge files, feedback items and themes a document's text mentions through the
  web app's address of the item (kind, key or file id, the link as written), one row per item, rebuilt with the
  document's links after each new revision. Rows go with their document. Expand only.
- `0090_spec_templates.sql` (DOC-5) adds `spec_templates` on the tenant convention: the document templates a spec
  project edits (`project_id` set) and the organisation's templates that new projects copy (`project_id` null), one row
  per type (unique per project and per organisation), with the Markdown (at most 256 KB), its sha256 and who last
  changed it (null once that person is deleted). A type without a row is the code's built-in text. Everything goes
  with its project and organisation. Expand only.
- `0092_work_item_context_links.sql` (WI-3) adds `work_item_context_links`: a work item's Context links to a document
  (optionally one heading: its slug and its text when linked), a feedback item or a theme of its project, one column
  each with a foreign key `(org_id, id)` that deletes the link with its target, a generated `target_id`, and one row per
  item, target and heading. Knowledge files stay in `knowledge_links`. RLS forced with `org_isolation`,
  `platform_roles` and `backup_read`; the routes bound the count (50 with the item's knowledge links) under the row
  lock of the item and the knowledge links' advisory lock. Expand only.
- `0094_spec_document_shares.sql` (EDT-7) adds `spec_document_shares` on the tenant convention with the key
  `(org_id, document_id, user_id)`: one document shared with one member of the organisation as `viewer` or
  `commenter`, and who shared it. Rows go with their document, their project and the person's account; `shared_by` is
  set to null when that person is deleted. Expand only.
- `0095_automation_agent_prompt.sql` (AUTO-1.1) lets `automations.action` be `agent_prompt` (instructions and a
  setting per tool of the project agent) and adds to `spec_agent_chats` the automation whose run started the chat
  (`automation_id`, set to null when it is deleted), the run (`automation_run_id`, set to null when it is deleted) and
  the answer of that run's turn (`automation_message_id`, no foreign key; it stays, so that turn never acts as the
  person's), with a partial index on each of the first two. Expand only.
- `0096_specs_tests.sql` (TST-1) adds seven tables on the tenant convention for the Tests module
  ([docs/specs/tests.md](../specs/tests.md)): `test_cases` (a project's `TC-<n>` cases: title, Markdown description
  and preconditions, 1 to 50 steps of an action and an expected result as JSON, status `draft`, `active` or
  `deprecated`, a default assignee, `version` for 409 `version_conflict`, source, soft-deleted with `deleted_at`),
  `test_counters` (the next TC number of each project, taken with an upsert in the insert's transaction),
  `test_case_labels` (the project's `work_item_labels`), `test_case_work_items`, `test_case_criteria` (a spec and a
  criterion id), `test_case_events` (the history, one row per field changed; Markdown and steps by their length or
  count) and `test_comments` (the discussion, target type `test_case`). It lets `spec_attachments` and
  `spec_search_chunks` hold the target and object type `test_case`, and `spec_search` find a case by its key
  (`TC-2`). Everything goes with its project and organisation; a person's ids become null when the person is deleted.
  Expand only.
- `0097_spec_agent_chat_changes_indexes.sql` (EDT-1, `-- migrate: no-transaction`) builds two partial indexes
  concurrently, on `(org_id, source_ref->>'agentChatId', document_id)` of `spec_suggestions` and on
  `(org_id, source_ref->>'agentChatId')` of `spec_comments`, both `where source = 'agent'`: an Ask the agent chat's
  suggestions and comments across documents (its Agent changes box). Expand only.
- `0099_work_item_statuses.sql` (WI-4) adds `spec_work_item_statuses`: a spec project's own work item statuses, each
  with its category (one of the seven built-in statuses), a name of 1 to 40 characters unique per project ignoring
  case, its place (0 to 99) and at most one default (category Backlog or Ready). It adds `work_items.status_id` and
  `canceled_from_status_id`, each with a composite foreign key `(org_id, project_id, …)` that sets the column null when
  the status is deleted, and the trigger `work_items_status_id` (function with a fixed `search_path`, revoked from
  public) that keeps `status_id` a status of the item's project and category, or the category's first when none is
  given. A project without rows keeps the built-in statuses and `status_id` null. Everything goes with its project.
  RLS forced with `org_isolation`, `platform_roles` and `backup_read`. Expand only.
- `0100_agent_chat_message_references.sql` (AGT-4.1) adds `refs` (jsonb, null for none) to `spec_agent_chat_messages`:
  the items a question pointed the agent at (at most 30: a document, a heading or a passage of one, a work item, a
  feedback item, a theme, a knowledge file, a member of the project), each with what its chip showed when the question
  was sent, and the passages the person added (64 KB at most). A check keeps it an array of 1 to 30 entries.
  Expand only.
- `0101_agent_chat_turn_writes.sql` (AGT-2.3) adds `turn_writes` to `spec_agent_chat_messages`: what an Ask the
  agent answer wrote through the Specs tools, as `{suggestions, comments, documents: {<id>: n}}` (counts and document
  ids only, at most 32,000 characters), reserved under the answer's row lock before each write so that one answer
  keeps to its limits. Null for questions and older answers. Expand only.
- `0102_specs_design_registry.sql` (DOC-3) adds `spec_design_categories` and `spec_design_components` on the tenant
  convention with the key `(org_id, id)`. A category is a project's own scope of system design documents: a name
  (1 to 60 characters, unique in the project in any case) and a starting text (at most 20,000 characters); it goes
  with its project, and its author is set to null when they are deleted. The registry holds each ```component and
  ```model block of a live document that parses (kind, name, its lower-case key, place, line, what it says as
  `jsonb`), rebuilt with the document's links after each new revision; rows go with their document, and a name held
  twice is kept twice (a warning). `spec_documents.design_scope` also takes `decision` and `category`, and the new
  `design_category_id` names the category of a `category` document (a check keeps it null for the other scopes; it is
  set to null when the category is deleted). `spec_document_mentions.target_kind` also takes `component`. Expand only.
- `0103_specs_design_registry_indexes.sql` (DOC-3, outside a transaction) builds the index of
  `spec_documents.design_category_id` concurrently, for the foreign key and the categories' document counts.
- `0105_knowledge_documents.sql` (KB-3) lets `spec_documents.kind` be `knowledge` (a note's text as a project-level
  document), adds `knowledge_files.document_id` (that document, null for an uploaded file and for a note not opened
  since KB-3; a foreign key `(org_id, document_id)` that sets it to null when the document goes, at most one note per
  document, notes only) and `spec_projects.kind` (`project`, or `org_knowledge` for the one project per organisation
  that holds the organisation's own notes and that no list shows). The two checks it replaces only widen, and
  `spec_project_created_with_owner()` (0012) now asks an owner of a `project` only. Expand only.
- `0106_knowledge_documents_indexes.sql` (KB-3, no transaction) builds two unique indexes concurrently: one
  `org_knowledge` project per organisation (`spec_projects (org_id) where kind = 'org_knowledge'`) and one note per
  document (`knowledge_files (org_id, document_id) where document_id is not null`). Expand only.
- `0107_automation_pending_calls.sql` (AUTO-1.2) lets `automation_runs.status` be `waiting` (an `agent_prompt` run
  whose answer ended with tool calls kept for a person) and adds `automation_pending_calls` on the tenant convention:
  one row per call of a Confirm tool (the run, its chat and the answer that asked, the tool, its arguments and the
  agent's reason, its status, the tool's answer once approved or the person's note once rejected, who decided and when,
  and when it expires, 7 days on). Rows go with their run; `decided_by` is set to null when that person is deleted.
  Expand only.
- `0110_specs_test_runs.sql` (TST-3) adds three tables on the tenant convention for test runs
  ([docs/specs/tests.md](../specs/tests.md#test-runs)): `test_runs` (a project's runs: a name of 1 to 200 characters,
  an environment of at most 200, status `draft`, `in_progress` or `completed` with checks tying `started_at` and
  `completed_at` to it, an owner, `version` for 409 `version_conflict`, soft-deleted with `deleted_at`),
  `test_executions` (one per case of a run, unique run and case: a copy of the case's number, version, title,
  preconditions and steps taken when it is made, a tester, a result of six with a check that only `untested` has no
  `finished_at`, a comment of at most 10,000 characters, start and finish times, who recorded it and how) and
  `test_execution_events` (an execution's history, one row per field a change touched; a comment by its length). It
  lets `spec_attachments` hold the target `test_execution` (evidence, no document). Everything goes with its project
  and organisation; a person's ids become null when the person is deleted. Expand only.
- `0112_agent_chat_attachments.sql` (AGT-4.2) adds `spec_agent_chat_attachments`: a file a person attached to a
  question of their Ask the agent chat (25 MB at most; its bytes are a PLT-17 object of the class
  `agent_chat_attachment`), with its name, type, size, SHA-256, status (`uploading`, `processing`, `ready`, `refused`,
  `failed`), a short reason, the text it was converted to (2,000,000 characters at most; only when `ready`) and an
  image's pixels. It goes with its chat, its question and its owner (cascades); `object_id` is set null when the
  object's row goes. RLS forced with `org_isolation`, `platform_roles` and `backup_read`. It also adds `attachments`
  (jsonb, null for none) to `spec_agent_chat_messages`: the chips of the files a question sent (1 to 20, 64,000
  characters at most). Expand only.
- `0113_specs_version_agent_chats.sql` (AGT-2.4) adds `spec_documents.agent_chats_since_version` and
  `spec_document_versions.agent_chats` (`uuid[]`, empty by default): the Ask the agent chats whose suggestions a
  version took in, collected with the version's `sources` from the updates of source `agent`
  ([versions](../specs/versions.md#what-a-version-is)). The API names only the reader's own chats. Expand only.
- `0114_automation_recommended.sql` (AUTO-2.1) adds `automations.recommended_id` and `recommended_version`: the
  Recommended entry an automation was added from (`detect-code-drift`) and the entry's version its action came from
  (an update raises it), both set or both null, with checks on the id's form and a positive version. Expand only.
- `0115_agent_job_sources.sql` (GRN-6.1) adds `agent_jobs.sources`: the sources the person picked for a draft or
  refine (an array of 1 to 20 of AGT-4's references, as `spec_agent_chat_messages.refs` holds them: ids, what each was
  called then, and a passage's text until the job is final). A check refuses a final row whose sources still hold a
  passage's text or the start of it. Expand only.
- `0116_specs_features.sql` (DOC-1.1) lets `spec_documents.kind` be `feature` (the check added `not valid`, then
  validated) and adds `spec_feature_links`: the feature documents a spec changes, keyed `(org_id, spec_id,
  document_id)`, with the project and who linked it and when. Composite foreign keys take a link away with its spec,
  its feature document or its project; `created_by` is set to null when the person is deleted. A feature's name is
  unique among the project's features by 0012's index. RLS forced with `org_isolation`, `platform_roles` and
  `backup_read`. Expand only.
- `0117_agent_chat_skills.sql` (AGT-3.1) adds `spec_agent_chat_messages.skill_ids` (`uuid[]`, empty by default, 20
  at most by a check): on a question, the skill the person chose for it; on an answer, that skill once the turn gave it
  to the agent, then each skill the agent read with `read_skill`, in the order they were first used (SSK-1's skills,
  `spec_documents` of kind `skill`; ids only, the API names them as the reader may see them). Expand only.
- `0119_specs_feature_updates.sql` (DOC-1.2) adds `specs.finished_at` (when the spec was last found finished: every
  phase approved, every work item Done or Canceled and one Done at least; null while it is not) and
  `specs.finish_count` (`not null default 0`: the times it was, so a spec reopened and finished again gets a new
  number), and on `spec_feature_links` what the latest finish did to the feature: `update_finish`, `update_state`
  (`queued`, `started` or `not_updated`), `update_reason` (only when `not_updated`), `update_job_id` (only when
  `started`; no foreign key, so the link still says the feature was updated after the job row is gone) and
  `update_at`. Two checks, added `not valid` and then validated, keep these consistent. The `features.finish`
  subscriber of the spec's activity sets them; the `specs.feature_update` job's dedupe key
  (`feature-update:<spec>:<feature>:<finish>`) runs one update per feature and finish. Expand only.
- `0120_spec_workflow_runs.sql` (GRN-1.1) adds `spec_workflow_runs`: where a guided workflow of the Specs agent stands
  in a project (GRN-1's Get started), one row per project and workflow (`get_started`), keyed `(org_id, project_id,
  workflow)`, its `state` a JSON object of at most 48 KB (16 KB before RPO-5.2; the table checks 96 KB of `jsonb` text), with who started it and who last saved it and
  when. A composite foreign key takes a run away with its project; `started_by` and `updated_by` are set to null when
  the person is deleted. RLS forced with `org_isolation`, `platform_roles` and `backup_read`. Expand only.
- `0121_agent_job_guesses.sql` (GRN-6.2) adds `agent_jobs.guess_count` (`integer not null default 0`, 0 to 10): how
  many comment threads a draft or refine left where it had to guess. Expand only.
- `0122_specs_test_bugs.sql` (TST-5) adds three tables on the tenant convention for bugs
  ([docs/specs/tests.md](../specs/tests.md#bugs)): `test_bugs` (`BUG-<n>` per project, numbered by `test_counters`
  kind `bug`: a title of at most 300 characters, a Markdown description of 1 to 20,000, status `unresolved`,
  `planned`, `declined` (with a reason of at most 2,000 characters) or `resolved` with a check tying `resolved_at` to
  it, an assignee and a reporter, the run, execution and case it was filed from (each set null when that row goes),
  the execution's evidence files it links, `version` for 409 `version_conflict`, soft-deleted with `deleted_at`),
  `test_bug_work_items` (the work items a bug is planned in, linked or created from it; no foreign key to
  `work_items`, so a deleted item stays named as a deleted link) and `test_bug_events` (a bug's history). It lets
  `test_comments` hold the target `test_bug` and `spec_attachments` the target `test_bug` (files, no document).
  Everything goes with its project and organisation; a person's ids become null when the person is deleted. Expand
  only.
- `0123_comment_agent_ratings.sql` (EDT-8) adds to `spec_comment_threads` the thumbs given when a thread an agent
  started is resolved: `agent_rating` (`up` or `down`, null when nobody rated it), `rated_by` (set to null when the
  person is deleted), `rated_at` and `rated_skill_ids` (`uuid[] not null default '{}'`, at most 20: the skills of the
  agent's answer, copied when it is rated so the counts per skill outlive the chat). One check, added `not valid` and
  then validated, keeps a rating and its time together. Expand only.
- `0124_agent_chat_skill_reads.sql` (SSK-2.2) adds `spec_agent_chat_messages.skill_reads` (nullable `jsonb`): on an
  Ask the agent answer, the revision of each skill its turn read (`{ "<skill id>": <revision> }`, ids and revisions
  only, at most 32,000 characters, checked), which the turn's writes of a kind with skill rules wait for. The check is
  added `not valid` and validated afterwards. Expand only.
- `0125_specs_feature_tree.sql` (DOC-2.1) adds the feature tree to `spec_documents`: `parent_id` (a feature of the
  same organisation, by the composite foreign key `(org_id, parent_id)`, `on delete set null (parent_id)` so a purged
  parent leaves its children at the top; the API keeps it within the project and refuses cycles and more than five
  levels) and `position` (`text collate "C"`, an order key of `@nexgile/spec-model/order-key`). Checks: only a feature
  document (`kind = 'feature'`, no spec) has a parent, never itself; only a feature has a position, at most 64
  characters of `0-9a-z` not ending in `0`. The foreign key and checks are added `not valid` and validated. Existing
  features get keys in the order of their titles, three characters at most. Expand only.
- `0126_specs_feature_tree_index.sql` (DOC-2.1, no transaction) builds `spec_documents_parent_idx` on `(org_id,
  parent_id) where parent_id is not null` concurrently: a feature's children, for the foreign key and for moving a
  deleted feature's children up. Expand only.
- `0128_work_item_shared_chats.sql` (AGT-6) adds `spec_work_item_shared_chats`: an Ask the agent chat shared on a
  work item by its owner, as a read-only copy taken when shared (`messages`, a JSON array of at most 200 messages:
  each one's role, text, status, citations, skill titles, a Questions card's questions and the answers given;
  `message_count`, `text_chars` of at most 400,000, the chat's `title`). One row per item and chat (sharing again
  replaces it). `chat_id` has no foreign key, so the copy stays when the chat is deleted; it goes with the item and
  the project; `shared_by` is set to null when the person is deleted. RLS with `org_isolation`, `platform_roles` and
  `backup_read`. Expand only.
- `0129_automation_tests_triggers.sql` (TST-6) lets an automation's trigger be one of a project's Tests
  (`test_case_created`, `test_case_edited`, `test_run_completed`, `bug_reported`: the check on `automations.trigger`)
  and adds `automation_case_debounce` on the tenant convention: a test-case-edited trigger's quiet period, per
  automation and test case (when the case was last edited and last ran the automation, and the automation chain depth
  of those edits), as `automation_debounce` is for documents. It goes with its automation and its case. Expand only.
- `0131_workflow_reverse_engineering.sql` (BRN-1.1) lets `spec_workflow_runs.workflow` be `reverse_engineering`
  (BRN-1's Reverse engineering) as well as `get_started`: the check is dropped and added again `not valid`, then
  validated. The state's shape is checked by platform-api, per workflow. Expand only.
- `0132_specs_test_agent_runs.sql` (TST-4.2) adds `test_agent_runs` on the tenant convention: one row per **Run with
  agent** of a test run ([docs/specs/tests.md](../specs/tests.md#running-cases-with-the-agent)): the executions the test
  agent runs one turn each and in order (1 to 100), its progress (`position`, the current execution and what its turn
  recorded), where it tests, the browser environment whose test accounts it may use, the person's setup notes, its
  cost and cap, and why it stopped. At most one `queued` or `running` row per project (a partial unique index). It
  goes with its test run and project; `started_by` and `stopped_by` are set to null when the person is deleted. It also
  adds `test_agent_org_id`, `test_agent_run_id` and `test_agent_execution_id` to `oauth_tokens` (set together or not at
  all, never with a chat turn): a test agent turn's token knows its execution, as an Ask the agent turn's knows its
  answer (0087). Expand only.
- `0135_agent_chat_web_reads.sql` (AGT-8) adds `spec_agent_chat_messages.web_reads` (nullable `jsonb`): on an Ask the
  agent answer, what its turn found on the web: how many searches and page reads it made (counted before each runner
  call, for the limits of 8 and 20), the addresses and titles of the results listed and pages read (at most 100: the
  answer's `[web:…]` citations are kept only for them), and 12-character hashes of the links on the pages it read (at
  most 2,000: with those addresses and the ones the person wrote, the only addresses `read_web_page` opens). Never a
  page's text or a query; at most 400,000 characters, checked. The check is added `not valid` and validated
  afterwards. Expand only.
- `0136_knowledge_folders.sql` (KB-2) adds `knowledge_folders` on the tenant convention (primary key `(org_id, id)`):
  a folder of a project's knowledge files (`project_id`, cascading with the project) or of the organisation's own
  (`project_id` null), its `parent_id` (null at the top; a foreign key on `(org_id, parent_id)` and a check that it is
  not the folder itself), `name` (1 to 100 characters, unique among its siblings whatever the case: a unique index on
  `(org_id, project_id, parent_id, lower(name))` with `nulls not distinct`), `created_by` (set null with the person)
  and its times. RLS with `org_isolation`, `platform_roles` and `backup_read`. `knowledge_files.folder_id` names the
  folder a file is in, with a foreign key added `not valid` and then validated (`on delete set null (folder_id)`) and
  an index. Depth (5), the count of a place (500) and cycles are checked by platform-api under the organisation's
  knowledge lock. Expand only.
- `0138_test_bug_cases.sql` (TST-7) adds `test_bug_cases` on the tenant convention: the test cases that guard
  against a bug coming back ([docs/specs/tests.md](../specs/tests.md#regression-tests-from-bugs)), one row per bug
  and case, `origin` `created` (**Create regression test** on the bug's page) or `agent` (an Ask the agent proposal
  that named the bug, applied), with `linked_by` (set to null when the person is deleted) and `linked_at`. It goes
  with the bug, the case and the project; a soft-deleted bug or case keeps its row. An index on `(org_id, case_id)`
  lists the bugs a case guards. Expand only.
- `0139_library_skill_targets.sql` (SSK-4) adds `library_skills.target` (`coding_agent`, the default and every skill
  before, or `specs_agent`): who a Skills Library skill is for. A `specs_agent` skill is a spec project's skill that
  other projects add as a copy ([docs/specs/skills.md](../specs/skills.md#shared-through-the-skills-library)); desktop
  apps and workspaces never load it. The unique key on `(org_id, name)` stays, so a name is the organisation's once
  whatever the target. The check is added `not valid` and validated afterwards. Expand only.
- `0140_agent_chat_queue.sql` (AGT-9) lets a person's Ask the agent message wait for the answer that streams:
  `spec_agent_chat_messages.delivery` (`queue` or `steer`, only on a person's message, with `queued_at`), `steered_into`
  (the answer whose turn read a steer; only on a `done` steer) and `queued_at` (when it was sent; `created_at` becomes
  when its turn started, so the chat stays in order). A person's message may now be `queued`, `steering` or `failed`
  (with a delivery only); an answer's four statuses are unchanged (the unnamed check that tied a person's message to
  `done` is replaced by `spec_agent_chat_messages_person_check` and `_agent_status_check`, which allow more). Checks
  are added `not valid` and validated afterwards. Expand only: the release before it reads a waiting message as an
  unknown status, so during the deploy only a chat with one waiting answers 500 to that release.
- `0145_agent_chat_queue_index.sql` (AGT-9, no transaction) builds `spec_agent_chat_messages_waiting_idx` on `(org_id,
  chat_id, queued_at, id) where status in ('queued', 'steering')` concurrently: a chat's waiting messages, oldest
  first, for the turn that starts the next one when an answer ends. Expand only.
- `0146_spec_test_accounts.sql` (#793, [ADR 0016](../adr/0016-test-accounts-for-the-test-agent.md)) adds two tables
  on the tenant convention for the test agent's test accounts ([docs/specs/tests.md](../specs/tests.md#test-accounts-of-the-test-agent-793)):
  `spec_test_account_approvals` (one row per project: the sha256 of the `.nexgile/browser.json` a project admin
  approved, who and when) and `spec_test_account_secrets` (a project's `secret:<key>` values, unique per key,
  encrypted with the organisation's key like `secrets`: `ciphertext` of 1 to 4,096 bytes, a 12-byte `iv`, a 16-byte
  `tag`, `key_version`; who set it and when). Both follow their project (`on delete cascade` from `spec_projects`);
  the people are `on delete set null`. Expand only.
- `0147_wireframe_and_answers_thread_indexes.sql` (#803, no transaction) builds the partial indexes of 0142 (UX-1:
  `spec_attachments_wireframe_version`, unique on `(org_id, wireframe_id, wireframe_version) where wireframe_id is not
  null`) and 0144 (SYNC-4: `spec_suggestions_answers_thread` on `(org_id, answers_thread_id) where answers_thread_id is
  not null`) concurrently, each dropped concurrently first: the earlier copies of 0142 and 0144 built them inside
  their transactions, which `migrate verify` refuses on existing tables. Expand only.
- `0148_brn4_person_repository_access.sql` (BRN-4, [github-app.md](github-app.md#a-persons-github-account)) adds
  `user_git_identities` (the GitHub account a person linked: GitHub's numeric user id and login, never a token; one
  account per person and one person per account) and `user_git_link_attempts` (the SHA-256 of a link's state, single
  use, 15 minutes), both global with a `user_isolation` policy on `app.user_id` and `on delete cascade` from `users`;
  `org_git_settings` on the tenant convention (`agent_reads_person_access`, off by default; no row is off);
  `workspaces.spec_access_key` (the SHA-256 of the sorted repository ids of an agent workspace that holds only the
  repositories a person may read; null for the project's own); and `spec_agent_chat_messages.workspace_id` (the
  workspace an answer ran on, `on delete set null`) and `repositories_not_read` (`{id, fullName, reason}`, at most
  20 until 0545). Checks are added `not valid` and validated afterwards. Expand only.
- `0149_brn4_indexes.sql` (BRN-4, no transaction) builds `workspaces_spec_access_idx` on `(org_id, spec_project_id,
  spec_access_key) where spec_access_key is not null` and `spec_agent_chat_messages_workspace` on `(workspace_id)
  where workspace_id is not null` concurrently, each dropped concurrently first. Expand only.
- `0150_knowledge_reading_report.sql` (DRD-1) adds `reading_report` (a jsonb list, `[]` by default) to
  `knowledge_versions` and `spec_agent_chat_attachments`: what reading the file found, as codes, counts and places,
  never its text except a sheet's name; and `knowledge_versions.converter_version`, the version of the converter that
  read it (null for one read before). Expand only.
- `requirement_sources` (TRC-1, migration `0151_requirement_sources.sql`, [sources.md](../specs/sources.md)) follows
  the tenant convention: what a criterion, a requirement or a heading of a document rests on (a file's version, a page,
  a work item, a comment, a person's word) with the words it quotes. Rows go with their document and project; a
  knowledge file deleted for good sets `file_id` to null. The same migration adds `requirement_sources` (a jsonb list
  of `{ id, a }`, `[]` by default) to `spec_document_versions`: the sources that counted when the version was written,
  each with its place then. Expand only.
- `0154_sgn1_approval_steps.sql` (SGN-1, [approvals.md](../specs/approvals.md#steps)) adds `specs.approval_steps` (the
  parts of an approval policy that are about steps, at most 128 KB; null for a policy of one list and one number, which
  is every policy stored before) and, to `spec_phase_approvals`, `step_id` (`default` for every approval given without
  steps), `step_name` and `changed_told_at` (when the approver was told that the text changed); to `spec_phase_reopens`
  `step_name` and `thread_id` (the comment thread with the reason a step sent the phase back, `on delete set null`).
  `withdraw_reason` and `cause` take more values. `specs.approval_policy` stays what a release before reads: with steps,
  their people and total. Checks are added `not valid` and validated afterwards. Expand only.
- `0155_sgn1_approval_step_indexes.sql` (SGN-1, no transaction) builds the partial indexes
  `spec_phase_approvals_open_step_key` (one open approval per person, phase and step; `spec_phase_approvals_open_key`,
  one per person and phase, is dropped after it: the release before counts by the spec row's lock, not by the index),
  `spec_phase_reopens_thread` and `specs_approval_reminders` (the specs whose policy has a reminder) concurrently, each
  dropped concurrently first.
- `0156_specs_link_repositories.sql` (RPO-1, [../specs/design-documents.md](../specs/design-documents.md#links)) adds to
  `spec_document_links` the repository a link names (`link_repository`, as written) and the project's connection to it
  (`link_repository_id`, set to null when it is disconnected; never set without a name, a check added `not valid` and
  validated); both are null for a link into the document's own repository, as in every row from before. The tenant
  table `spec_document_link_repository_checks` keeps the last check per document and named repository, beside
  `spec_document_link_checks` for the document's own. Expand only.
- `0157_specs_link_repositories_indexes.sql` (RPO-1, no transaction) builds `spec_document_links_target_repository_idx`
  on `(org_id, project_id, target_path, link_repository_id) where target_path is not null` concurrently, which takes the
  place of 0070's `spec_document_links_target_path_idx` (dropped concurrently; the new one has the same leading
  columns), and `spec_document_links_repository_idx` on `(org_id, link_repository_id) where link_repository_id is not
  null`. Expand only.
- `0158_spec_migration_rehearsals.sql` (RPL-2, [data-migration.md](../specs/data-migration.md)) adds
  `spec_migration_rehearsals` on the tenant convention: a rehearsal of a spec that moves data, with the day, how many
  records moved, how long it took, two values for each check (`checks`, decimals as text) and how many records each
  cleaning rule rejected (`rejected`). Counts and sums only, never a record. Rows go with their spec and project; who
  entered one is `on delete set null`. Expand only.
- `0159_restricted_findings.sql` (IMP-10, [docs/specs/security-findings.md](../specs/security-findings.md)) adds three
  tables on the tenant convention: `spec_security_contacts` (the people a project Owner named, one row each; none: the
  project's Owners are the contacts), `restricted_findings` (a weakness the Specs agent reported: title, description,
  kind, severity in words, state, up to 20 places in the code as a jsonb list, how often it was reported, the work item
  made from it, `on delete set null`) and `restricted_finding_people` (who may see one: `via` `contact`, which counts
  while the person is a contact, or `added`). Findings and contacts follow their project, places on a list their finding
  and their person (`on delete cascade`). A person's rights are checked in the query, not by a policy: read the tables
  for a person only through `apps/platform-api/src/specs/finding-access.ts`. Expand only.
- `0160_search_languages.sql` (LNG-2, [../specs/search.md](../specs/search.md#words-and-languages)) lets both searches read
  each passage in its own language. `knowledge_chunks` and `spec_search_chunks` get `search_configs` (the text search
  configurations it is read with, as text; null for a passage not read yet) and `search_words` (its `tsvector` in them,
  storage `main`; null for one that is English alone, which the generated `tsv` keeps serving). `knowledge_files` gets
  `languages` (found) and `language` (chosen by a person), and `organizations` gets `search_configs` (the ones its
  passages use beside `english`). The functions `knowledge_search_languages` and `spec_search_languages` stand beside
  0072's `knowledge_search` and 0076's `spec_search`, which the release before still calls, with the same rules
  (`security definer`, only rows of `app.org_id`). The checks on the two large tables are `not valid` and no table is
  rewritten. The job `search.languages` fills the columns afterwards. Expand only.
- `0161_search_languages_indexes.sql` (LNG-2, no transaction) builds four partial indexes concurrently: a GIN index on
  `search_words` of each of the two tables, and one on the passages not read yet, empty once the job is done.
- `0162_spec_terms.sql` (DSI-4) adds `spec_terms` on the tenant convention: the terms of a spec project (`project_id`
  set) and of its organisation (`project_id` null, the base of every project's), one row per word and language in each
  list (`term_key`, the word as two are compared), with its meaning, the words to use and not to use, the exceptions,
  the name in the code, whom to ask, the state (`proposed` or `agreed`) and a revision that counts the changes. Everything
  goes with its project and organisation; the people are set to null once they are deleted. Expand only.
- `0163_specs_releases.sql` (SCP-4.1) adds five tables on the tenant convention for frozen versions of a whole project
  ([docs/specs/releases.md](../specs/releases.md)): `spec_releases` (planned or frozen; the name unique in the project,
  whatever its case, among those not deleted), `spec_release_repositories`, `spec_release_documents` (the version of each
  document a frozen release holds), `spec_release_approvals` and `spec_release_records` (the states beside the text, at
  most 1,000 entries a row). `spec_release_documents.version_id` has a foreign key **without** `on delete`, checked at the
  commit: a transaction that deletes a held version fails, so a job that removes versions or documents must leave held ones
  out itself (`versions/prune.ts`, `releases/hold.ts`). It also adds `spec_projects.release_policy`,
  `spec_document_versions.upto_update_id` (the last editing update a version covers) and the version kind `baseline`.
- `0164_sgn1_approval_templates.sql` (SGN-1) adds `approval_policy_templates` on the tenant convention: the approval
  policies an organisation keeps under a name (unique per organisation, letter case aside), in the two parts a spec
  stores its policy in, and who last saved each (null once that person is deleted). The template a project's new specs
  start with is a key of `spec_projects.settings`. Rows go with their organisation. Expand only.
- `feature_rules` and `spec_rule_changes` (IMP-3, migration `0165_feature_rules.sql`,
  [features.md](../specs/features.md#live-planned-or-retired)) follow the tenant convention. `feature_rules` has a row
  for each line of a feature's **Requirements** and **Behaviour and rules**, so that a rule stays the same row while its
  words change: its id in the text, its words and place, since when and through which spec they are live, and for a
  retired one when, why and through which spec it left. `spec_rule_changes` says which criterion of a spec changes,
  replaces or removes which rule; a link follows its criterion when the spec's text is stored
  (`src/specs/rule-change-rows.ts`). Where a spec stands (planned, in work, finished, canceled) is in no column: it is
  worked out when it is read. `spec_documents.rules_revision` is the revision a feature's rules were read at. Rows go
  with their document and spec. Expand only.
- `0166_spec_integration_blocks.sql` (DSI-3) lets `spec_design_components.kind` be `integration`, the sheet of an outside
  system, beside `component` and `model`: the check is added `not valid` and then validated, and no row is changed. Expand
  only.
- `0167_theme_cases.sql` (SCP-8, [../specs/feedback.md](../specs/feedback.md#business-cases)) adds `feedback_theme_cases`
  (at most one per feedback theme: its state, six texts, the numbers with their basis in `figures`, when the theme shipped
  and what came of the promised value) and `feedback_theme_decisions` (every decision with who, when and why, and
  `returned` when the date of a `later` came), on the tenant convention. Rows go with their theme and project; the people
  are set to null once they are deleted. Three partial or project indexes serve the Compare page and the hourly job
  `specs.theme_cases.due`. Expand only.
- `0168_knowledge_personal_data.sql` (DSI-6) adds to `knowledge_versions` what the check for personal data found and what
  became of it (`personal_data`, `personal_data_found` as kinds, counts and columns, `personal_data_decision`,
  `personal_data_by`, `personal_data_at`, `personal_data_ask`), never a value, and `sent_sha256`, the hash of the bytes a
  script sent when values were hidden in the stored file; the status `held` of `knowledge_files`; a null `object_id` for a
  version whose bytes were deleted because the organisation's rules refused it; and `held` in `knowledge_search` and
  `knowledge_search_languages`. Expand only. `0169_knowledge_personal_data_indexes.sql` (no transaction) builds the two
  partial indexes its jobs read.
- `0183_specs_contracts.sql` (DSI-1, [../specs/api-contracts.md](../specs/api-contracts.md)) lets a spec hold API
  contracts: `spec_documents.kind` may be `contract`, the first documents with both a spec and a name (a file name). Their
  text may take 2 MB, in `spec_documents`, `spec_document_versions` and `spec_sync_states`; every other document stays at
  512 KB. `repository_path` says which file of the connected repository a contract is compared with, `approved_version_id`
  which of its versions was approved last, and `spec_phase_approvals.contracts` what an approval said about its breaking
  changes. The checks of `spec_release_documents` let a release hold a contract. Each new check allows every row the old
  one did; it is added `not valid` and then validated. Expand only. `0184_specs_contracts_indexes.sql` (no transaction)
  makes the unique index on a spec's documents leave contracts out, keeps a contract's name unique in its spec whatever
  its case, and indexes the two new references.
- `0173_design_standards.sql` (DSI-2, [../specs/standards.md](../specs/standards.md)) adds six tables on the tenant
  convention: `design_standard_settings` (whether an organisation checks its designs, what a day of checks may cost, its
  kinds of project), `design_standards` (a knowledge file marked as Standards, its owner, and which state of the file was
  read), `design_standard_rules` (its numbered rules: a rule keeps its row while its number stays in the file, new words
  raise `revision`, and one that went gets `retired_at`), `design_standard_checks` (each check: which rules, the SHA-256
  of the text, the agent job; one at a time for a design), `design_standard_results` (the last answer for each design and
  rule, which counts while text and revision are the same) and `design_standard_exceptions` (a rule a project or one
  design may break until a day; one request and one approved exception at a time for the same rule and place). Rows go
  with the organisation, file, project and design; people are set to null once they are deleted. `spec_projects` gets
  `standards_kinds`. Expand only.
- `0174_sgn3_document_files.sql` (SGN-3, [../specs/word-and-pdf.md](../specs/word-and-pdf.md)) adds `spec_document_files`
  (a Word file or a PDF someone asked for: what it is made from, how far it is, and the object with the file; deleted after seven
  days and with its document, spec, project or person) and `org_word_templates` (at most one per organisation: the cleaned
  file's object and what was found in it), on the tenant convention. Expand only.
- `0177_area_steps.sql` (RPL-4, [../specs/getting-started.md](../specs/getting-started.md#partly-built-partly-new)) adds
  `spec_workflow_runs.dismissed`: the next steps of a product's areas that a person dismissed on the project's home, each
  with the area's name, the answer it had and when (at most 16 KB). It is beside `state` because the agent's chat replaces
  the state whole. Expand only: a column with a constant default.
- `0178_knowledge_pictures.sql` (DRD-8, [../specs/knowledge.md](../specs/knowledge.md#describe-the-pictures-in-a-file))
  adds `knowledge_versions.pictures` (the pictures of a version whose content its text does not hold: a hash as key,
  number, place, whether it can be shown) and the table `knowledge_picture_descriptions` on the tenant convention: at most
  one description of a picture in a file, `proposed` by an agent job or `confirmed` by a person. Rows go with the
  organisation and the file; `job_id` and `decided_by` are set to null. Expand only.
- `0179_urgent_fixes.sql` (IMP-5, [../specs/urgent-fixes.md](../specs/urgent-fixes.md)) adds `urgent_fixes` on the tenant
  convention: one row for each fix that went live before its spec, with who owes the spec until when, its pull request
  (once per project, repository and number), the bug made for it, the agent's draft and how the debt was closed. The
  project's label, working days and limit are `spec_projects.settings.urgentFixes`. Rows go with their project; a deleted
  person, work item, repository, agent job or test case leaves the row without it. Expand only.
- `0180_sgn3_pdf_files.sql` (SGN-3.2, [../specs/word-and-pdf.md](../specs/word-and-pdf.md)) lets a row of
  `spec_document_files` say `no_font`: a PDF whose text has letters no font of the service has. Expand only.
- `0181_knowledge_connections.sql` (SRC-2, [../adr/0023-document-system-app-registrations.md](../adr/0023-document-system-app-registrations.md))
  adds `knowledge_connections` on the tenant convention: an organisation's connections to SharePoint and Confluence, with
  the credential encrypted under a label of its own (`knowledge-connection`), and `knowledge_sources.connection_id`, which
  becomes null when the connection is removed. Expand only. `0182_knowledge_connections_index.sql` (no transaction) builds
  the index from a connection to its sources.
- `0185_repository_trees.sql` (RPO-2.1, [../specs/design-documents.md](../specs/design-documents.md#checking-code-links))
  adds `repository_trees`, on the tenant convention: the list of files of a GitLab repository at a commit (modes, blob
  ids and paths, compressed), which GitLab gives 100 at a time, with the place to go on from while it is read. At most
  two for a repository, and none once no project is connected to it. A backup may leave it out: it is read again.
  Expand only.
- `0186_knowledge_pages.sql` (DRD-5, [../adr/0022-text-recognition.md](../adr/0022-text-recognition.md)) adds
  `knowledge_pages` on the tenant convention: one row for each page of a PDF that has scanned pages, and one for an image
  file, with the page's own text, the text that was read in its picture, how sure text recognition was, and the state
  (`text`, `waiting`, `read`, `failed`, `left_out`). A page is stored as soon as it was read, so a stopped
  `knowledge.recognise` goes on with the next one. A partial index finds the pages that wait. Rows go with their version
  and with a file that is refused. Expand only.
- `0187_knowledge_attachments.sql` (DRD-11, [../specs/knowledge.md](../specs/knowledge.md#how-a-saved-email-is-read)) adds
  `knowledge_files.attached_to`, the saved email a file was attached to. It becomes null when that email is deleted for
  good. Expand only. `0188_knowledge_attachments_index.sql` (no transaction) builds the index from an email to its files.
- `0189_knowledge_search_meaning.sql` (LNG-1.3, [Search by meaning](#search-by-meaning)) adds the function
  `knowledge_search_meaning`: the passages nearest to a question's vector, in the files the caller says the person may read,
  of the transaction's organisation alone. Security definer for `nexgile_app` only, like `knowledge_search_languages`, which
  finds them by words. It is accepted by a server without pgvector and finds nothing there. Expand only.
- `0190_quality_entries.sql` (SCP-5, [../specs/quality-targets.md](../specs/quality-targets.md)) adds `quality_entries` on
  the tenant convention: what an organisation changed in the product's catalogue of quality targets, one row per entry
  (`entry_id`, the product's name of it or a UUID for one of the organisation's own), with whether it is hidden, its
  words (`content`, null for the product's) and a revision that counts the changes. Everything goes with the
  organisation; the people are set to null once they are deleted. Expand only.
- `0191_spec_past_versions.sql` (JSY-5, [../specs/past-versions.md](../specs/past-versions.md)) adds `spec_past_versions` on
  the tenant convention: the versions and approvals a document had before Nexgile, as records beside
  `spec_document_versions` and `spec_phase_approvals`: `state` (`proposed`, `taken_over`), `origin`, the version, days and
  names as the original has them, the proof (a knowledge file's version with its name and SHA-256, or an address) and who took
  it over. It goes with its document, project and organisation; the job, the file and the people are set to null. Expand only.
- `0194_repository_templates.sql` (SCP-9, [../specs/repository-templates.md](../specs/repository-templates.md)) adds
  `repository_templates` (the repositories an organisation starts new ones from: the Git connection and path, what it is
  for, who may use it), `repository_creations` (a repository a person went to the Git host to make from one for a spec
  project, `opened` until it is `connected` or `cancelled`) and `org_git_settings.repository_name_rule` (how new names
  look), on the tenant convention. Rows go with the organisation, the Git connection and the project; people are set to
  null once they are deleted. Expand only.
- `0195_knowledge_passwords.sql` (DRD-13, [../specs/knowledge.md](../specs/knowledge.md#files-with-a-password)) adds three
  reasons a knowledge file is `failed` for (`needs_password`, `wrong_password`, `rights_protected`) and
  `knowledge_files.password_tried_at`, when a password was entered for it in the last ten minutes. The password itself is
  stored nowhere. Expand only.
- `0196_rule_evidence.sql` (RUL-1, [../specs/rule-evidence.md](../specs/rule-evidence.md)) lets `requirement_sources.kind`
  be `code` and adds two tables on the tenant convention: `requirement_source_code` (one row for each source of that
  kind: repository, file, lines and commit, the lines themselves with credentials masked, and whether they were compared
  with the file) and `feature_rule_prefixes` (the highest number given under each prefix of rule ids in a project, so
  that none is given twice). Rows go with the source and the project; `repository_id` and `document_id` are set to null.
  The two checks of `requirement_sources` are added `not valid` and then validated. Expand only.
- `0197_parity_plans.sql` (RPL-1, [../specs/parity.md](../specs/parity.md)) adds four tables on the tenant convention.
  `parity_plans`: two sides, each a project and a folder of its feature tree, with their last names, and what the feature
  documents looked like when the items were last compared with them. `parity_items`: one row for each old feature and rule
  (and for each new one that nothing old is paired with), with its last words, the decision, what it was made on, and the
  proof. `parity_targets`: what stands for an item in the new system. `parity_events`: the history. A purged document,
  rule or test sets its id to null and leaves the names; a person whose account is gone too. Expand only.
- `0198_knowledge_page_corrections.sql` (DRD-5.3, [../specs/knowledge.md](../specs/knowledge.md#check-and-correct-what-was-read))
  adds `corrected_text`, `corrected_by`, `corrected_at` and `revision` to `knowledge_pages`: the text a person put in the place
  of what was read, which stays beside it. `revision` counts the changes, so that the second of two people is told. A
  conversion of the same version keeps them, a new version starts without. Expand only.
- `0199_knowledge_source_nodes.sql` (SRC-4, [../specs/connect-confluence.md](../specs/connect-confluence.md)) adds
  `knowledge_source_nodes` on the tenant convention: the pages, folders and attached files of a connected space with the
  one each is below, which the next listing of the source writes again and which go with the source or its connection.
  `knowledge_sources.settings` says what of a connection a source reads. Expand only.
- `0201_demands.sql` (SCP-1, [../specs/demands.md](../specs/demands.md)) adds four tables on the tenant convention.
  `demand_lists`: one list for each tender, contract or regulation of a project, with the version of its source that is read
  now. `demand_sections`: what a version is read in; the text stays in the knowledge file, and its hash finds it there again.
  `demands`: one row for each demand in the words of the source, with where it stands, whether a person accepted it and what
  waits for a decision. `demand_answers`: a project's answer to each. Everything goes with the list or the project; a deleted
  file and a deleted person are set to null. Expand only.
- `0202_project_requests.sql` (SGN-5, [../specs/project-requests.md](../specs/project-requests.md)) adds `project_requests`
  on the tenant convention: one row for each thing a project asks another project of its organisation for, with the work
  item or the spec it is for, the date it is needed by, the answer (a promised date and the work item that answers, or a
  reason) and who sent and answered it. Rows go with the project that asked; when the other project, an item, a spec or
  a person is deleted, the row stays without it and keeps the other project's name. Whether a project takes requests, and
  who hears of them, is `spec_projects.settings.requests`. Expand only.
- `0203_knowledge_parts.sql` (DRD-12, [../specs/knowledge.md](../specs/knowledge.md#very-long-files)) adds `knowledge_parts` on
  the tenant convention: the pages of a long PDF, or the parts of a long Word file or text, while the file is being read,
  so that a run that stops is followed by one that goes on. The rows go when the file is ready, refused, held or failed,
  and with their version. Expand only.
- `0204_trackers.sql` (JSY-1, [../specs/jira.md](../specs/jira.md)) adds three tables on the tenant convention:
  `tracker_projects` (a project of the organisation's Jira that is copied into a spec project, through a connection of
  `knowledge_connections`), `tracker_runs` (one reading of it with its bookmark; one open run for each project, and `holder`
  names the job that may write for it) and `tracker_items` (a ticket as it was last read, known by the Jira's own id, with a
  digest that keeps an unchanged one from being written again). Rows go with the project and the organisation; the
  connection and the people are set to null. 40,000 tickets take about 40 MB. Expand only.
- `0205_gitlab_pushes.sql` (RPO-2.2, [git-hosts.md](git-hosts.md#pushes)) adds to `repositories` the head of a GitLab
  repository's default branch as last heard of (`head_branch`, `head_commit`, `head_source`, `head_checked_at`) and when a
  webhook last reported a push (`push_reported_at`). All nullable, and null for GitHub's repositories. Expand only.
- `0206_open_points.sql` (REG-1, [../specs/open-points.md](../specs/open-points.md)) adds `open_points` (one row per point
  of a project, with its state, owner, date and decision), `open_point_sides` (what each side says and where, with the
  SHA-256 of each sentence it touches, so the same question is not added twice), `open_point_links` (the specs and
  documents a point concerns as a whole) and `open_point_events` (its history, only ever added to), on the tenant
  convention. Rows go with their project; people are set to null once they are deleted, and so are a side's file and
  document. `requirement_sources.kind` and `spec_search_chunks.object_type` may be `open_point`. Expand only.
- `0207_requirement_sources_ref_index.sql` (REG-1, no transaction) builds `requirement_sources_ref_idx` on `(org_id,
  ref_id) where ref_id is not null` concurrently, dropped concurrently first: the places that name a point. Expand only.
- `0208_knowledge_source_folders.sql` (SRC-3, [../specs/connect-sharepoint.md](../specs/connect-sharepoint.md)) adds
  `knowledge_source_folders` on the tenant convention: the folders of a connected library by the library's own ids, which
  its lists of changes are read with, and which go with the source or its connection. `knowledge_sources.top_folder` and
  `filters` say which part of it a person chose, `knowledge_sync_runs.to_place` that everything is listed and waits for its
  folder, and `knowledge_versions.source_modified_by` who changed the original. Expand only.
- `0209_knowledge_copies.sql` and `0210_knowledge_copies_indexes.sql` (REG-2,
  [../specs/knowledge.md](../specs/knowledge.md#copies-that-say-nearly-the-same)) add two tables on the tenant convention.
  `knowledge_fingerprints`: 128 numbers of the text of a file and 64 made of them, with a GIN index by which near-copies are found.
  `knowledge_similar_files`: two files whose texts agree, how far, and whether a person said that both count.
  `knowledge_files.superseded_by` names the file that counts instead, and `compared_version` says which files the job
  `knowledge.compare` still has to look at. The functions of the search get a parameter that keeps the replaced files out or puts them last;
  the ones from before stay and answer as they did. Rows go with their files. Expand only.
- `0211_guests.sql` (SGN-2, [../specs/guests.md](../specs/guests.md), [ADR 0025](../adr/0025-guests.md)) adds five tables
  on the tenant convention. `org_guests`: one row for each stay of a person as a guest of an organisation, which is no
  membership; `org_guest_grants`: the documents, specs and questions given to them, with a role and an end; `guest_invitations`: like
  `invitations`; `org_guest_settings`: the organisation's rules for guests; `org_guest_reads`: that a guest read a document on
  a day, so the audit log gets one entry. `spec_phase_approvals` keeps the mail domain and the signed name of a guest's
  approval. **A guest's transaction** (`Db.withGuest`) sets `app.guest_org_id` and `app.guest_user_id` and not `app.org_id`,
  so `org_isolation` shows it nothing; the `guest_read` policies open eleven tables, for select only, for the rows of the
  documents that `guest_documents()` answers. The rule of who is a guest now is in the functions `guest_stays_of` and
  `guest_documents_of` (security definer, not granted to `nexgile_app`), and the granted ones answer only about the
  transaction's own organisation or person. A trigger on `memberships` ends the stay of whoever becomes a member. The
  `default` plan gets `guests.max`. Expand only.
- `0212_rule_evidence_pushes.sql` (RUL-1, [../specs/rule-evidence.md](../specs/rule-evidence.md#after-a-push)) adds to
  `requirement_source_code` what follows its lines through pushes: the newest commit they were compared with
  (`seen_commit_sha`), what stands in their place when a push changed them (`now_path`, `now_commit_sha`,
  `now_line_from`, `now_line_to`, `now_lines`), when (`changed_at`), and whether a forced push took their commit away
  (`commit_gone`). Its check is added `not valid` and then validated. Expand only.
- `0213_tracker_mappings.sql` (JSY-1) adds `tracker_mappings` on the tenant convention: what the tickets of a copied project
  become (their types, statuses and resolutions, by id and name), or, with a `name` in place of `tracker_id`, a set that
  every project of the organisation can start from. The row goes with the copied project, a set with the organisation; who
  saved it is set to null. Expand only.
- `0214_parity_proposals.sql` (RPL-1.2, [../specs/parity.md](../specs/parity.md#what-the-agent-proposes)) adds
  `parity_proposals` on the tenant convention: one row for each old feature of a parity plan the agent looked at, with the new
  features it found, the rules it compared and a person's answer. A run of the agent goes on with the features that have none,
  so nothing else keeps its place. The row goes with its item. `parity_events` may have the kind `undone`: its check is
  replaced by a wider one. Expand only.
- `0215_code_imports.sql` (DBR-1.2, [database-export.md](database-export.md#import-it)) adds the repositories that the platform
  keeps itself: the definitions of a database, uploaded as one file. `git_installations.provider` and
  `repositories.provider` accept `import`, and an import is a row of `repositories` like every other, under one
  `git_installations` row of its organisation. Five tables on the tenant convention: `code_imports` (a project's import),
  `code_import_versions` (one for each upload: its state, what was in it, which files changed, the places where a secret was
  hidden), `code_import_objects` (the Git objects, compressed as Git compresses them; a later version adds only what is
  new), `code_import_comparisons` (what differs from the project's other repositories) and `code_import_files` (the
  routines a file of such a repository defines: names, lines and signs, never a text). Everything goes with the import,
  its project and its organisation; the people are set to null once they are deleted. Expand only.
- `0216_demand_requirements.sql` (SCP-1) adds `demand_requirements` on the tenant convention: the place of a document that
  answers a demand, proposed by the agent or accepted by a person. A link follows its words through the document's text, and
  `anchor_gone_at` says that they are not there now; it goes with the demand, the document or the project.
  `demand_answers.reopened_from` keeps the state a demand had before its requirement went. Expand only.
- `0217_knowledge_states.sql` and `0218_knowledge_states_indexes.sql` (REG-3,
  [../specs/knowledge.md](../specs/knowledge.md#draft-valid-or-replaced)) add columns, no table. `knowledge_files.document_state` is what holds:
  `unknown`, `draft`, `valid` or `replaced`. `state_set`, its version, person and day are what a person said; `state_words`, `state_word` and
  `state_source` what the source says; `state_found`, its words and place what the text says of itself, which is a proposal only.
  `state_read` says which way of reading it was read with. `knowledge_connections.state_map` holds what a source's words mean here, and
  `knowledge_source_nodes.state_words` the words a listing gave before the file was read. The indexes find the files that wait
  for the job `knowledge.states`. Expand only.
- `0219_code_areas.sql` (RPO-6, [code-index.md](code-index.md#large-repositories)) adds
  `spec_project_repositories.code_areas`, the folders a project put first in the code index (a list of at most 50 paths,
  empty by default; the check is added `not valid` and then validated), and `workspace_repositories.index_changes`, how
  often the files of each folder changed in the last year (nullable). `index_status` may be 256 KB instead of 4 KB: it
  names those folders with their numbers. Expand only.
- `0220_knowledge_hidden_lines.sql` (DRD-9, [../specs/knowledge.md](../specs/knowledge.md#lines-that-look-like-a-secret)) adds
  `hidden_lines` to `knowledge_pages`: which lines of a page's text were hidden because they look like a secret, as rules and line
  numbers, so that the file's note can be made again whenever its text is put together from its pages. Never a value. Expand only.
- `0221_parity_transition.sql` (RPL-3, [../specs/transition.md](../specs/transition.md)) adds two tables on the tenant
  convention for the time in which an old and a new system run side by side. `parity_steps`: the steps of a parity plan with
  their days, conditions and way back, and as JSON only what changes with each: where people use a feature, and which system
  owns a kind of record. `parity_records`: the kinds of record, with the features that change them. Both go with the plan.
- `0222_source_changes.sql` and `0223_source_changes_index.sql` (TRC-2, [../specs/sources.md](../specs/sources.md#when-a-source-file-changes)) add
  two tables on the tenant convention. `knowledge_version_texts` holds the text of a version that a later one replaced, as its passages
  were (`passages`: `h` the headings, `t` the text), and goes with the row of its version. `requirement_source_files` has a row for each
  source that quotes a knowledge file: the passage and its digest, `state` (`same`, `changed`, `gone`), the passage before (`was`), what stands there now
  (`now_*`) in which file and version, and since when (`changed_at`). `knowledge_files.sources_due_at` says since when the job
  `knowledge.source_changed` has to look at a file; the migration sets it for the files that requirements quote already.
  `knowledge_versions.change_untold` holds what added a new version until automations were told of it, and
  `automations_trigger_check` accepts `knowledge_file_changed`. Expand only.
- `0224_rule_certainty.sql` (RUL-2, [../specs/rule-evidence.md](../specs/rule-evidence.md#read-concluded-or-confirmed)) adds
  to `feature_rules` the key of a rule's words (`text_key`) and its last confirmation (`confirmed_at`, `confirmed_by`,
  `confirmed_text`, `confirmed_key`, `unconfirmed_at`), and to `requirement_sources` the words a source was named for
  (`wording_key`) and the kind `conclusion`. The state of a rule is stored nowhere: `specs/rule-certainty.ts` works it out.
  `0225_rule_certainty_index.sql` indexes `confirmed_by` for the deletion of an account. Expand only.
- `0226_tracker_sync.sql` (JSY-2) adds what keeps work items and tickets in step, on the tenant convention.
  `tracker_sync`: for each copied project whether it is on, which side sets each field, what Jira's priorities mean, and its
  webhook (the secret encrypted with the organisation's key; the index `tracker_sync_hook` finds the project of a message).
  `tracker_links`: a work item and its ticket, one to one, with what was applied last. `tracker_people`: which member an
  account of a Jira is, for each address of a Jira. `tracker_hints`: ids of tickets that a webhook named and that wait to be
  read. All go with the copied project or the work item, a row of `tracker_people` with the member or the organisation.
  `work_item_events.source` may also be `tracker` (its check is added `not valid` and then validated). Expand only.
- `0228_handover.sql` (SGN-9, [../specs/handover.md](../specs/handover.md)) adds `handover_things` on the tenant convention:
  a thing somebody looked after that nobody took yet (they left, or it was given to nobody), a connection somebody was asked
  to look after, and who looks after what has no column for its person (specs, features, connections). `kind` and `object_id`
  name the thing without a foreign key; what is gone, closed or taken is left out when the rows are read. Rows go with their
  project; deleted people are set to null, with the name kept for the list. Expand only.
- `0229_knowledge_source_preview.sql` (SRC-3, [../specs/knowledge.md](../specs/knowledge.md#choose-what-is-copied-from-sharepoint))
  lets a run of a source stop before its first copy, for a person to confirm its numbers. `knowledge_sync_runs` gets `preview`,
  `filters`, `found` (files and bytes by type and by reason, no name), `counted_at`, `confirmed_at` and `confirmed_by` (set to
  null once the person is deleted); `knowledge_sources.place` keeps the chosen place as a person knows it. Expand only.
- `0230_knowledge_search_many.sql` (SRC-3) replaces both functions `knowledge_search_languages` (0160, 0209), with the same
  parameters and columns, so that a search over a million passages answers in 0.3 s. While the files a person may read have at
  most 10,000 passages, all that match are ranked, as before; above that 10,000 are, chosen by the rarest words and by how near
  they are to the start of their files. `knowledge_search_passages` does it for one language and `search_rows_expected` asks
  the planner how common a word is; neither is granted to anyone. The words of the passages written from now on are kept
  in the row (`knowledge_chunks.tsv`, storage `main`); no row is rewritten. Measure it with `bun
  apps/platform-api/scripts/knowledge-bench.ts --files 50000 --chunks 1000000`. Expand only.
- `0231_spec_overlaps.sql` (IMP-6, [../specs/overlaps.md](../specs/overlaps.md)) adds two tables on the tenant convention:
  `spec_design_files`, the files a spec's design names with the repository each is in, and `spec_overlaps`, one row for a
  pair of open specs that were found to change the same, with what a person says was agreed. What the two share is worked out
  when it is read, never stored. `specs.design_files_at` says that a design's files were read once; null for a spec from
  before. Rows go with either spec. Expand only.
- `0232_sources_to_check.sql` (TRC-2, [../specs/sources.md](../specs/sources.md#sources-to-check)) adds to `requirement_sources` who said
  last that a place is still right after its source changed (`confirmed_at`, `confirmed_by`, `confirm_note`), and to
  `requirement_source_files` when the people of the document were told of the change (`told_at`; the migration sets it for what is open
  already). Expand only.
- `0233_rule_checks.sql` (RUL-3, [../specs/rule-checks.md](../specs/rule-checks.md)) adds `rule_checks` (one row for each
  rule and person asked: the rule's words when it was sent or answered, the newest answer, the correction's suggestion and
  the open point about answers that contradict each other) and `rule_check_answers` (every answer, only ever added to), on
  the tenant convention. Rows go with their rule; deleted people are set to null. Expand only.
- `0234_cutover_plans.sql` (RPL-5, [../specs/switch-over.md](../specs/switch-over.md)) adds four tables on the tenant
  convention for the switch-over from an old system to a new one. `cutover_plans`: the window as the clock in the plan's
  time zone says it, how to reach people as the team typed it, and the steps the agent proposes until somebody answers.
  `cutover_steps`: what is done, by whom, for how long, after what. `cutover_runs`: a rehearsal or the real run with a copy of the
  plan; one goes on at a time. `cutover_entries`: the log of a run. Two triggers refuse every change of a run that ended and
  of its log, but for the document made from it and for a deleted account's columns.
- `0236_deputies.sql` (SGN-8, [../specs/deputies.md](../specs/deputies.md)) adds `person_deputies` on the tenant convention:
  who stands in for whom, on which days (in the person's time zone, and the two moments they come to), in which projects
  (`project_ids`; null is all) and who set it. Nothing runs when the last day is over: every reader compares `ends_at` with
  the time. Rows go with either person's membership or account. `spec_phase_approvals.for_user_id` (set to null with the
  account) and `as_deputy` say whom an approval was given for, `spec_phase_reopens.for_user_id` the same of a phase that was
  sent back or reopened, and `guest_people()` lets a guest read that name. `0237_deputies_indexes.sql` builds the index of the
  first concurrently. Expand only.
- `0238_open_points_assumptions.sql` (REG-4, [../specs/open-points.md](../specs/open-points.md#assumptions)) adds to
  `open_points` what an assumption says (`assumed`, `how_to_check`, `if_wrong`, null for a contradiction), the due date its
  Admins were told of (`overdue_for`) and the newest agent job that writes what a wrong one changes (`changes_job_id`, set to
  null with the job). Its kind and states were in 0206's checks already. Expand only.
- `0239_code_page.sql` (CIX-9, [code-index.md](code-index.md#character-sets)) adds
  `spec_project_repositories.code_page`, the EBCDIC code page of a repository's mainframe files (nullable, one of
  nineteen; the check is added `not valid` and then validated). Expand only.
- `0240_change_requests.sql` (SCP-3, [../specs/change-requests.md](../specs/change-requests.md)) adds `change_requests` (one
  row per request of a project, with its places, its effect as it was when it was sent, the rule that decides and the
  decision) and `change_request_decisions` (what each person said, in which step, with their reason), on the tenant
  convention. Once a request is decided, triggers refuse every change of both, except that an accepted one becomes done
  and that a deleted account, frozen version or original is set to null; rows go with their project.
  `spec_phase_reopens.change_request_id` and `urgent_fix_id` say what a phase was reopened for. Expand only.
- `0241_uncovered_code.sql` (RPO-8, [../specs/new-code.md](../specs/new-code.md)) adds `uncovered_code` on the tenant
  convention: one row for each folder of a connected repository with new files that no document links, or that somebody
  left out with a reason. The row goes with the project and with the connection. `spec_project_repositories` gets
  `new_code_commit`, the commit the last look was at; `spec_projects` gets the two notices (`new_code_weekly`,
  `new_code_alert_files`, `new_code_alert_days`) and `new_code_summary_at`. Expand only.
- `0242_tracker_sending.sql` (JSY-2, [../specs/jira.md](../specs/jira.md#changes-that-go-to-jira)) adds what sends changes to
  tickets. `tracker_writers`, on the tenant convention: the token of a connection that may write, encrypted with the
  organisation's key; it goes with the connection. `tracker_sync` gets whether changes are sent, whose turn it is and until
  when, the statuses that a person chose, the rule for new tickets, and the tickets that are being made; `tracker_links` which
  version of the item and which state of the ticket were compared last, and what Jira refused; `tracker_items` when the rule
  made a work item of a ticket. Every new column is null or has a constant default. Expand only.
- `0243_change_request_deputies.sql` (SCP-3 with SGN-8, [../specs/deputies.md](../specs/deputies.md)) adds
  `change_request_decisions.for_user_id` (set to null with the account) and `as_deputy`: whom a deputy decided a request
  for. The trigger that keeps decisions lets the first be set to null. `0244_change_request_deputies_index.sql` builds its
  index concurrently. Expand only.
- `0245_programmes.sql` (SGN-4, [../specs/programmes.md](../specs/programmes.md)) lets `spec_projects.kind` be `programme`: a
  space of its own for several projects, with the same members, documents and rights as a project. `programme_projects` on the
  tenant convention says which projects are in it, who added each, and whether the project's own people publish its numbers
  to it (`publishes`, `published_by`). It gives no right on a project: no policy and no role check reads it. Rows go with
  either of the two. Expand only.
- `0246_spec_impact.sql` (IMP-1, [../specs/impact.md](../specs/impact.md)) adds two tables on the tenant convention:
  `spec_impact_reports`, what a spec touches as it was worked out for a person (at most 200 entries of each group, as JSON
  with the ids of the projects they are in), of which the newest one of a spec is kept beside the one under way, and
  `spec_impact_repositories`, the repositories it looked through with the files it touches, against which a push is compared.
  Rows go with the spec. Expand only.
- `0247_knowledge_removals.sql` (SRC-19, [../specs/removed-files.md](../specs/removed-files.md)) adds three tables on the tenant
  convention for files that were deleted because their original had to go. `knowledge_removals`: one row a file, with the reason,
  the numbers and how far the deletion is, and no name; `knowledge_removal_places`: where at least 40 characters of it still stand,
  by id and without the words; `knowledge_never_copied`: digests of originals that no sync and no push brings back.
  `knowledge_sources.delete_after_days` is a source's rule (null: the copies stay), `knowledge_files.source_gone_at` since when a file
  is gone at its source, kept by a trigger. `passage_removed_at` of `requirement_sources` and `open_point_sides`, and
  `spec_past_versions.proof_removed_at`, say since when the quoted words are gone from the row. `0248_knowledge_removals_indexes.sql`
  builds two indexes concurrently. Expand only.
- `0249_withdrawn_files.sql` (TRC-3, [../specs/knowledge.md](../specs/knowledge.md#withdrawn-files)) adds to `knowledge_files` since when
  and why a file is withdrawn, who marked it and their note, and when people were told. Files that were withdrawn before get the date of
  their last change and count as told. `knowledge_search_languages` and `knowledge_search_meaning` get two parameters in functions beside the old
  ones, which answer as before: what sets a file aside, and which files are found. Expand only.
- `0250_withdrawn_files_indexes.sql` adds three indexes, `concurrently`: the withdrawn files of an organisation, those whose people
  were not told yet, and who marked one.
- `0251_recovery_runs.sql` (RPO-7, [../specs/recovery-runs.md](../specs/recovery-runs.md)) adds `recovery_runs` (a long
  recovery run of a project: its state, what it may cost and did cost, what the plan found in each repository; one that has
  not ended for each project) and `recovery_areas` (the folders and files of each area in the run's order, with the work on
  it), on the tenant convention. Rows go with their project; an area outlives the connection of its repository. Expand only.
- `0252_feature_places.sql` (RPL-7, [../specs/places.md](../specs/places.md)) adds three tables on the tenant convention for
  where each feature is live. `project_places`: the countries, customers or sites of a project, each in one group or none.
  `feature_place_states`: the state of a feature in a place with the day it began; no row means not yet.
  `feature_place_changes`: one row for each action, with the cells before and after by id, so that it can be taken back as one;
  the service keeps the latest 100 of a project. `spec_projects.places_word` is what the team calls the places, and `parity_steps`
  gets the places a transition step is for (`places`) and what a person said once it was over (`places_answer`).
- `0253_specs_submodule_links.sql` (RPO-11, [../specs/design-documents.md](../specs/design-documents.md#links-into-submodules))
  adds to `spec_document_links` where a linked file really is when the path leads into a submodule: the project's connection
  to that repository (`submodule_repository_id`, set to null with it) and the path there (`submodule_path`, empty for the
  whole repository). The link check writes both. `0254_specs_submodule_links_index.sql` builds the index concurrently.
  Expand only.
- `0255_knowledge_passages.sql` (TRC-6, [../specs/knowledge.md](../specs/knowledge.md#the-text-of-a-file-and-the-address-of-a-passage)) adds
  `knowledge_chunks.page`, the page a passage of a PDF starts on (null for files read before), and `knowledge_passages` on the tenant
  convention: the sentences of a file that answers of the agent cite, found again by their words in every version. They go with the
  file. Expand only.
- `0256_figma_frames.sql` (DSI-5, [../specs/figma-frames.md](../specs/figma-frames.md)) adds four tables on the tenant convention for
  frames in Figma that requirements rest on. `figma_files`: the files a project reads frames of, when each is asked for next
  and until when Figma lets us wait, and the webhook of the file with its passcode, encrypted. `figma_frames`: a frame that a
  source names. `figma_frame_versions`: what it showed (texts, parts, states) and its picture; only the newest and those that
  a source rests on are kept. `requirement_source_frames`: the version each source rests on and what is different since.
  `spec_projects.figma_ready_only` is the project's setting, and `requirement_sources.kind` may be `frame`; the check is
  added `not valid` and then validated. Expand only.
- `0257_contract_scope.sql` (SCP-2, [../specs/demands.md](../specs/demands.md#contracts)) adds what a clause of a contract
  names besides its words to `demands` (`deliverable`, `acceptance`, `has_penalty`, `due_on`), the customer's acceptance to
  `demand_answers`, and two tables on the tenant convention. `contract_scope_marks`: why a spec, a feature or a work item
  that no clause asks for is done; it goes with what it is about. `demand_list_members`: who may open a list that is
  `is_limited`. The files of such a list (`demand_lists.file_ids`) are read by the same people alone, and row-level
  security keeps to both: the restrictive policy `limited_people` on `demand_lists` and `knowledge_files` takes away what
  `hidden_demand_lists()` and `hidden_knowledge_files()` name for the person of the transaction (`app.user_id`). A
  transaction without a person is a job of the platform and sees all of it; a service token (`app.service_token`) and a
  guest are nobody by name and see none. What reads another table of a list or of a file for a person joins one of the two.
  `demand_list_heads` gives the names of all lists of a project, for who may only know that there is one. The two searches
  of knowledge files are replaced by ones that ask the same function. Expand only.
- `0258_knowledge_outline.sql` (TRC-8, [../specs/knowledge.md](../specs/knowledge.md#the-map-of-a-long-file)) adds two tables on the
  tenant convention. `knowledge_chapters`: one sentence that an agent wrote of each chapter of a long file. `knowledge_reads`: the
  parts of a file that the agent read for an answer or a job, while it works. A run of parts is of one `reading`, the id of the
  file's first part, because the parts change each time a file is read. `spec_agent_chat_messages.knowledge_read` keeps which chapters
  an answer read, `oauth_tokens.agent_job_org_id` and `agent_job_id` name the job of an agent job's token, and the function
  `knowledge_file_matches` says where a search by words matches in some files, without any text. Expand only.
- `0261_azure_devops.sql` (RPO-3.1, [azure-devops.md](azure-devops.md)) lets `git_installations` and `repositories` have the
  provider `azure_devops`. `git_token_credentials` gets `sign_in` (`token`, `client_secret` or `certificate`; every row so
  far is a `token`), `tenant` and `client_id`: the application of the customer's Microsoft Entra tenant that signs in.
  `repositories.external_id` takes 100 characters, because an Azure DevOps repository's holds two UUIDs. Expand only.
- `0262_programme_releases.sql` (SGN-4.2, [../specs/programmes.md](../specs/programmes.md#the-releases-of-a-programme)) adds
  three tables on the tenant convention. `programme_releases` are the releases of a whole programme. `programme_release_projects`
  says of each project which of its own releases is meant, whether its people said that it is ready (`ready_version`: of which
  version), and whether it is left out; the freeze writes the names, the numbers and whether the project published then, and
  such a row stays when the project leaves or is deleted (`project_id` is set to null). `programme_weeks` are the pages about a
  week with the numbers they were written from; a partial unique index lets one of a programme wait to be sent. Expand only.
- `0263_controls.sql` (SCP-7, [../specs/controls.md](../specs/controls.md)) adds four tables on the tenant convention.
  `demand_list_projects`: which projects use a list of controls that belongs to the organisation (such a list is in the
  organisation's knowledge project). `control_proofs`: the proofs a person added to a control, each good until a day.
  `control_states` and `control_follows`: the state each control was last seen in and when it was looked at, to know since
  when it is so and to tell its owner; the state itself is worked out when it is read. `demand_lists` gets the address and
  the date of the official text, `demands` a title, `demand_answers` who gave the state and when, and since when the words
  have to be looked at again. `spec_attachments` takes a proof as its target. Expand only.
- `0264_recovery_work.sql` (RPO-7, [../specs/recovery-runs.md](../specs/recovery-runs.md)) adds two tables on the tenant convention
  for the work on a long recovery run. `recovery_jobs`: each answer of the agent that worked on an area or looked for features to put
  together, with its limit, its cost and the time until which somebody holds it. `recovery_documents`: the documents that the areas
  proposed; the two unique indexes keep each name and each title once in a run. `recovery_runs` gets how many tries failed one
  after another, `recovery_areas` how many questions were asked. Rows go with their run; a job outlives its chat. Expand only.
- `0265_rule_why.sql` (DBR-3.2, [../specs/rule-evidence.md](../specs/rule-evidence.md#why-a-rule-is-as-it-is)) lets
  `requirement_sources.kind` be `change`: what somebody wrote about a change of a rule's code. Its `ref_id` is the connection of
  the repository. The answers to **Why?** are in `agent_jobs.result`; `0266_rule_why_index.sql` builds the index
  that finds them by the rule, concurrently. Expand only.
- `0267_spec_impact_marks.sql` (IMP-1, [../specs/impact.md](../specs/impact.md)) adds two tables on the tenant convention:
  `spec_impact_marks`, that a person looked at an entry of the report or says it is not affected (one open mark for each
  person and entry; a mark that is changed or taken back is ended, never written over), and `spec_impact_approvals`, the
  report an approval was given with. `spec_impact_reports.replaced_at` says since when a report is not the newest: one that an
  approval was given with is kept, any other goes when the next one is done. Rows go with the spec. Expand only.
- `0268_parity_runs.sql` (RPL-6, [../specs/parallel-runs.md](../specs/parallel-runs.md)) adds five tables on the tenant
  convention for what an old and a new system answered differently on the same input. `parity_runs`: one row for each day of a
  parity plan, with its sums. `parity_run_rows`: the differences themselves, which a daily job deletes 90 days after they were sent;
  `rule_id` and `group_id` there are no foreign keys, because up to 100,000 rows a run would be looked at when a rule goes.
  `parity_run_rules`: the expected differences. `parity_run_groups`: a kind of difference and what a person decided on it.
  `parity_run_sums`: how many differences of a run are under a rule or in a group, for good. `parity_plans.quiet_goal` is how many runs in a
  row without a new difference are enough.
- `0269_knowledge_readers.sql` (SRC-6, [ADR 0026](../adr/0026-who-may-read-a-copied-file.md)) lets the database check who may
  read a file that was copied from a document system ([Who reads a copied file](#who-reads-a-copied-file)). On the tenant
  convention: `knowledge_principals` (people and groups of a source), `knowledge_principal_members` (who is in a group),
  `knowledge_reader_lists` and `knowledge_list_readers` (one set of readers, which every file with the same readers names).
  `knowledge_sources.readers_rule` is what an Admin chose; `knowledge_files.access_state`, `readers_id` and `access_reason` are
  what holds for a file. It adds the restrictive policy `source_readers` to the tables with a file's name or text, and the
  same check to the search functions, which run as their owner; those that only a service of the version before asks call the others now. The files of connected sources that are there already are
  closed until an Admin says who reads them. `0270_knowledge_readers_index.sql` (no transaction) builds two indexes: on
  `readers_id`, and one that alone answers which files of a place a person may read, which every search asks. Expand only.
- `0271_knowledge_validity.sql` (TRC-4, [../specs/knowledge.md](../specs/knowledge.md#when-a-rule-holds)) adds to `knowledge_files`
  from which and until which day a file holds: what counts, what a person said and who, what its source says, and what its own
  words name with the version of the reading. `requirement_sources` gets the same for one passage, and for which end a person
  answered or people were told. `knowledge_connections` gets the names of the columns a SharePoint library keeps the days in. The checks
  and foreign keys are added `not valid` and then validated. `0272_knowledge_validity_indexes.sql` builds five indexes concurrently.
  Expand only.
- `0273_tracker_comments.sql` (JSY-3, [../specs/jira.md](../specs/jira.md#comments-and-attached-files)) adds two tables on the
  tenant convention: `tracker_comments` (a comment of a copied ticket as it was last read, known by Jira's own id, with its number)
  and `tracker_files` (which knowledge file an attached file became). `tracker_items` gets `comments_total`, `comments_out` (the
  numbers of the comments that are not here, by why), `files` (what Jira says of the attached files) and `aside_digest`;
  `tracker_projects.comments_read` and `tracker_runs.comments` say whether comments were read. `requirement_sources.kind` and
  `open_point_sides.kind` may be `ticket`; the checks are added `not valid` and then validated. Rows go with their ticket, project
  and organisation. Expand only.
- `0274_knowledge_search_once.sql` (SRC-6) makes `knowledge_search_languages()` and `knowledge_file_matches()` again as `0269` has
  them, but for one thing: which files of limited lists are hidden is asked once for a statement instead of once for each file
  that was found (with 50,000 files and somebody who may read few of them, a search took 1 s, now 0.2 s). Expand only.
- `0275_missing_topics.sql` (SCP-12, [../specs/missing-topics.md](../specs/missing-topics.md)) adds three tables on the tenant
  convention. `organization_topics`: the topics an organisation added to the product's list. `project_topic_checks`: which kinds
  of system a project is, who chose them, and when its topics were last checked. `project_topics`: how one topic stands in a
  project: what the agent found with the words that prove it (a document's id and the quote, never its place, which is worked
  out when it is read), a person's reason why it does not matter there, and the open point made of it. They go with their
  project or organisation, people and points are set to null. Expand only.
- `0276_control_matrix.sql` (SCP-7.2, [../specs/controls.md](../specs/controls.md)) adds `demand_requirements.quote`, the sentence
  that led the agent to a demand (null for a criterion, a rule and what a person linked), and lets `spec_release_records` hold the
  sections `controlLists` and `controls`: the controls of a regulation as they stood at the freeze. Expand only.
- `0277_knowledge_owners.sql` (TRC-5, [../specs/knowledge.md](../specs/knowledge.md#who-keeps-a-file)) adds to `knowledge_files` who
  keeps a file: what counts, when a person said it and who, and whom its source names, by an id there and never by an address.
  `knowledge_source_nodes` gets the same while a source is listed, and `knowledge_connections` the name of a SharePoint
  library's column for it. `source_questions` has a row for each question about a source: its comment thread, whom it went to
  and why, and how often they were reminded. `requirement_sources` gets who said a statement and when. The foreign keys on the older
  tables are added `not valid` and then validated. `0278_knowledge_owners_index.sql` builds four indexes concurrently. Expand only.
- `0279_recovery_review.sql` (RPO-7, [../specs/recovery-runs.md](../specs/recovery-runs.md)) adds what the page of a long recovery run
  needs: `recovery_documents` gets the document that a person created from a proposal, filled for those that were
  created already, and `recovery_runs` what the person it works for was told (areas that are ready, most of the budget, the limit of the
  day). Expand only.
- `0280_parity_closings.sql` (RPL-9, [../specs/close-old-system.md](../specs/close-old-system.md)) adds four tables on the tenant
  convention for closing the old system of a parity plan. `parity_closings`: one row for a plan; while `closed_at` is set, the project in
  `read_only_project_id` can only be read, which `specs/authz.ts` asks with every check of a role (a partial index answers it).
  `parity_closing_points`: what has to be done, with its proof. `parity_closing_dates` and `parity_closing_checks`: what comes years later, and each
  time it was done. A file as a proof is a `spec_attachments` row with the target `closing_point`; its two checks are
  written again. The function `guest_documents_of` of 0211 is replaced: a guest of a project that can only be read is a Viewer. Expand only.
- `0281_spec_rule_holds.sql` (IMP-2, [../specs/hold-behavior.md](../specs/hold-behavior.md)) adds `spec_rule_holds` on the tenant
  convention: a rule, the work item whose tests hold how it behaves today, and the spec that waits for it. Several specs can
  wait for one item, each with a row of its own. `case_id` is the test case of a rule that a person tests by hand, `tests` the
  test files of the item's pull request that name the rule. Rows go with the spec, the rule and the item. Expand only.
- `0282_feature_rechecks.sql` (RUL-7, [../specs/feature-rechecks.md](../specs/feature-rechecks.md)) adds three tables on the
  tenant convention. `feature_code_commits`: for each feature and repository the commit its rules are known to be right at.
  `feature_rechecks`: a look at what changed since, and the reading of it by the agent; a partial unique index keeps two of a
  project from working at the same time. `feature_recheck_items`: what it says of each feature, the names of the files
  that differ, and what the agent found. `rule_checks` gets the agent's suggestion for a rule that a person confirmed
  (`proposal_id`, `proposal_text`, `proposal_why`); `0283_rule_checks_proposal_index.sql` builds the index that finds a check
  by it, concurrently. Everything goes with the project, a feature's part with the feature. Expand only.
- `0284_requirement_scope.sql` (SCP-11, [../specs/scope.md](../specs/scope.md)) adds three tables on the tenant convention.
  `requirement_scope`: what somebody said about a requirement (importance, value, effort, who said so), beside the text: its ID
  and title follow the requirement when the text is renumbered, as `requirement_sources` do. `requirement_needs`: which
  requirement needs which other. `scope_plans`: the person days there are for a spec or a planned release, and a spec's date.
  They go with their project, document, spec or release; people are set to null. `spec_projects.scope_settings` holds the days
  a size stands for and the share of "must" that the board warns at. A frozen release may record a section
  `requirementScope`: the check of `spec_release_records` is replaced by one that allows it (added `not valid`, then
  validated). Expand only.
- `0285_publishing.sql` (SRC-17, [../specs/publishing.md](../specs/publishing.md)) adds four tables on the tenant convention for
  approved specs that are pages in Confluence or files in SharePoint. `publish_targets`: one space or folder with the credential
  that may write there, encrypted with the organisation's key; it is no `knowledge_connections` row, because a connection only
  reads. `publish_projects`: the target of a project, and whether every spec goes there. `spec_publications`: when a spec is
  published next and what came of the last time. `published_pages`: each page or file that we made there, by its id. Such a row
  stays when its spec, project or target goes (the references are set to null), because the sync of the same place leaves our own
  pages out by it. Expand only.
- `0286_product_merges.sql` (RPL-8, [../specs/merge-products.md](../specs/merge-products.md)) adds four tables on the tenant
  convention for two or three products that become one. `product_merges`: one in the project of the target. `product_merge_sides`: its
  old products, each with a parity plan of its own against that project. `product_merge_rows`: what the products do, with the choice for
  it, its reason, the difference between the products and its feature in the target. `product_merge_features`: the old features of a row,
  each an item of its side's plan, with what people typed about them. Expand only.
- `0287_release_record_sections.sql` lets a frozen release record `controlLists` and `controls` again: the check of
  `spec_release_records` that `0284_requirement_scope.sql` set had left out the two sections of `0276_control_matrix.sql`.
- `0288_second_look_index.sql` (RUL-6, [../specs/second-look.md](../specs/second-look.md)) builds, concurrently, the index that
  finds the newest second look at a feature. What it found is in `agent_jobs.result`.
- `0289_config_tables.sql` (DBR-2, [../specs/config-tables.md](../specs/config-tables.md)) adds four tables on the tenant
  convention for tables of a customer's system that people import as evidence. `config_tables`: the table, and which
  columns tell its rows apart; one name of one system is one table of a project. `config_table_versions`: each import,
  and which rows it changed. `config_table_rows`: the rows of the newest import, found again by a digest of their key.
  `requirement_source_config_rows`: the cell a source rests on, and what is there since. `requirement_sources.kind` may be
  `config_row`, whose digest names the cell, also of an empty one; both checks are added `not valid` and then validated.
  Expand only.
- `0290_feature_comparisons.sql` (RPO-16, [../specs/compare-systems.md](../specs/compare-systems.md)) adds eight tables on the
  tenant convention. `feature_vectors`: what the language model of the search by meaning makes of a feature document.
  `feature_looks` with `feature_look_pairs`: the newest look for features that may be the same in two or three projects, and the
  pairs it found. `feature_pair_refusals`: pairs that somebody said are not the same. `feature_comparisons` with
  `feature_comparison_features`: features that are the same capability. `feature_comparison_rows` with
  `feature_comparison_cells`: the table that the agent made of their rules; a cell names the rule, never its words. Everything
  goes with its project, document or rule. Expand only.
- `0293_project_areas.sql` and `0294_project_area_policies.sql` (SGN-7, [../specs/areas.md](../specs/areas.md),
  [ADR 0027](../adr/0027-project-areas.md)) let somebody have a role on a part of a project only. `spec_project_area_members` and
  `spec_project_area_features` are on the tenant convention and say who, with which role, and which features with everything under
  them; `org_guest_grants.with_area` gives a guest the same. What belongs to a part is worked out by `area_documents_of` and the
  functions beside it, never stored. The restrictive policy `area_limit`, on every table that holds something of a project, shows the
  person of the transaction (`app.user_id`, or `app.reader_id` for a job that reads for somebody) no more than that. A transaction
  without a person is a job of the platform and sees every row. For somebody without a part it costs one look at an index a
  statement. A new table of a project gets the policy too: `src/specs/areas/__tests__/tables.integration.ts` fails until then.
  `hidden_knowledge_files()` and `spec_search_languages` leave out what the person does not see. Expand only.
- `0295_spec_documents_code_release.sql` (RPO-10, [../specs/design-documents.md](../specs/design-documents.md#a-document-about-a-release)) adds
  `spec_documents.code_release_id`: the release whose code a project document describes, null for the code as it is today. A check keeps it off a
  spec's documents. A release is marked deleted, not removed, so the reference is only emptied when the project goes. Expand only.
- `0296_spec_documents_code_release_idx.sql` builds the partial index of that column, concurrently: the documents of a release are looked up when
  its branch is pushed to and when it changes. Expand only.
- `0297_measurements.sql` (IMP-8, [../specs/measurements.md](../specs/measurements.md)) adds three tables on the tenant convention
  for what was measured of a system that runs today. `measurement_imports`: a file, with its number of rows, its days and the
  digest of what was read; the rows are not kept. `measurement_series`: what one name of a file came to (average, places of 100,
  worst value and its day). `requirement_source_measurements`: the values a target was set with, its limit, and what was measured
  since. Rows go with their project, import or source; the person who imported is set to null. The check of
  `requirement_sources.kind` is replaced by one that allows `measurement` (added `not valid`, then validated). Expand only.
- `0298_knowledge_readers_checked.sql` (SRC-6, [../specs/knowledge.md](../specs/knowledge.md#how-the-people-of-the-source-are-found))
  adds as of when the readers of a file hold (`knowledge_files.access_checked_at`), when a person's address was read
  (`knowledge_principals.read_at`) and when a source's permissions are read next (`knowledge_sources.readers_next_at`, which is
  now for the sources that are there). `0299_knowledge_readers_checked_index.sql` builds two indexes concurrently: the files of a source
  with that moment, and the sources that are due. Expand only.
- `0300_oddities.sql` (IMP-7, [../specs/oddities.md](../specs/oddities.md)) lets an open point be an oddity (`kind` `oddity`): something the
  product does that looks wrong and that no rule of a feature says. `open_points.relied_on_by` says who relies on it, of a rule that
  looks wrong too, and `test_item_id` is the work item that holds it with a test. `open_point_code`, on the tenant convention, has its
  files and lines. Expand only.
- `0301_guest_projects.sql`, `0302_guest_project_indexes.sql` and `0303_guest_project_policies.sql` (SGN-10,
  [../specs/guests.md](../specs/guests.md#a-role-on-a-whole-project), [ADR 0028](../adr/0028-guests-of-a-project.md)) let a guest have a role
  on a whole project, and let accesses end by themselves. A row of `org_guest_grants` without a spec and a document is such a role;
  the table gets who was asked about the end (`ending_told`), who confirmed it when (`confirmed_at`, `confirmed_by`,
  `review_asked_at`) and since when it is paused (`paused_at`), `memberships` a last day (`ends_at`, `ends_set_by`, `ending_told`) and
  `org_guest_settings` the months of the review and what guests may use of the agent. For such a guest `area_projects()` answers
  every project but theirs, so `area_limit` closes the others; the restrictive policy `guest_limit` closes the tables of the
  organisation that name no project. A new table of an organisation gets one of the two:
  `src/specs/guests/__tests__/guest-tables.integration.ts` fails until then. Expand only.
- `0291_azure_devops_webhooks.sql` (RPO-3.3, [azure-devops.md](azure-devops.md)) lets `webhook_deliveries` have the provider
  `azure_devops`. Expand only.
- `0304_code_owners.sql` (RPO-12, [../specs/code-owners.md](../specs/code-owners.md)) adds two tables on the tenant convention.
  `spec_code_owner_files`: the CODEOWNERS file of each connected repository as it was read last. `spec_code_owner_people`: who an
  owner that such a file names is in the project, where a person said so. Both go with the project, a file also with its repository's
  connection. Expand only.
- `0305_knowledge_connection_access.sql` (SRC-9, [../specs/knowledge.md](../specs/knowledge.md#when-a-person-leaves-and-when-the-sign-in-ends)) adds
  `access_ended_at` to `knowledge_connections`: since when the document system lets the connection in no more. Expand only: null for every row,
  which is what a connection that works has.
- `0306_expert_interviews.sql` (RUL-5, [../specs/expert-interviews.md](../specs/expert-interviews.md)) adds three tables on the tenant
  convention for questions to a person who knows the work. `expert_interviews`: the questions for one person, one open in a project
  (a partial unique index). `expert_questions`: each question with its answer, or who knows it. `expert_statements`: what the agent
  made of an answer, whether the person confirmed it, and what became of it. Expand only.
- `0307_release_fixes.sql` (RPO-14, [../specs/release-fixes.md](../specs/release-fixes.md)) adds `release_branches`, the release branches of a
  connected repository that are watched with the commit of the last look, and `release_fixes`, the changes on them that the default branch does not
  have: one row for each change of a repository (`change_key`), with hashes of the changed lines and never the code. Both are on the tenant
  convention and have `area_limit`: a person with a part of the project sees none of them. Expand only.
- `0308_question_sets.sql` (SCP-6, [../specs/question-sets.md](../specs/question-sets.md)) adds five tables on the tenant
  convention. `question_sets`: what one role is asked, with the last day of an answer. `question_set_questions`: its questions;
  `same_key` makes the same question in two sets one when the answers are compared. `question_set_people`: who is asked, a
  member of the organisation or an address outside it. `question_asks`: a row for each question and person with the newest
  answer; `value_key` is the same for two answers that say the same. `question_outcomes`: what became of the answers.
  They go with their project; people, documents, suggestions and open points are set to null. `org_guest_grants` gets
  `question_person_id`: a guest may see one person's questions. The functions that take an access without a spec and a document
  for one to the whole project (`guest_projects_of`, `guests_of_project`, `guest_open` of `0301_guest_projects.sql`) leave it
  out, and the two checks of the table are written again (`not valid`, then validated). `0309_question_sets_index.sql` builds
  the index of that column and the unique one of accesses to a whole project concurrently. Expand only.
- `0310_knowledge_trust.sql` (SRC-16, [../specs/knowledge.md](../specs/knowledge.md#how-much-a-source-counts)) adds how much a source and a
  file count when two of them differ: `knowledge_sources.trust` (`approved`, `working`, `conversation`; `working` for the sources
  that are there), and on `knowledge_files` what a person said, of which version, who and when. `knowledge_chunks.left_out` has the
  words of a passage that agents do not get. The checks on new columns read no row, and the foreign key is added `not valid` and
  then validated. `0311_knowledge_trust_indexes.sql` builds one index concurrently. Expand only.
- `0312_shared_requirements.sql` (SGN-6, [../specs/shared-requirements.md](../specs/shared-requirements.md)) adds three tables on
  the tenant convention for requirements that several projects use. `shared_requirements`: what a project published, and its place
  in its document. `shared_requirement_versions`: the text of each version. `requirement_source_shared`: the version a place of use
  has, and what its project decided. How a place stands is not stored: it follows from the two. `shared_requirement_places()` runs
  with its owner's rights and counts the places of use for the publishing project, also in projects the reader may not open. Two
  checks of `requirement_sources` are replaced by ones that allow the kind `shared` (added `not valid`, then validated). Expand only.
- `0313_bitbucket.sql` (RPO-4, [bitbucket.md](bitbucket.md)) lets `git_installations`, `repositories` and `webhook_deliveries` have the
  provider `bitbucket`. Expand only.
- `0314_lost_programs.sql` (DBR-10, [../specs/lost-programs.md](../specs/lost-programs.md)) has five tables on the tenant convention
  for programs whose source is lost. `lost_programs` is one of them, with its test system, the addresses of the real system and the
  document that was made of it. `lost_program_screens` has a screen each: what is known of it (`entry`), what a person accepted
  (`accepted`), what no page said (`missing`) and what a person did not want as a rule (`turned_down`). `lost_program_tries` has the
  values that were tried, `lost_program_notes` the wishes, the questions and what is set aside, and `lost_program_sessions` the times
  that the agent went through a program, one running in a project at most. `spec_attachments` takes the target `program_screen`
  and `requirement_sources` the kind `observation`. Expand only.
- `0315_knowledge_reader_rules.sql` and `0316_knowledge_principals_everyone.sql` (SRC-7,
  [../specs/knowledge-sources.md](../specs/knowledge-sources.md#who-reads-the-copy)) add `members_problem` to `knowledge_principals`: why the
  people of a group are not known. A principal of the kind `everyone` lets every reader in, whoever sees the place the file is copied to:
  `knowledge_readable()` and `knowledge_list_people()` count it, and a partial index finds it. Expand only.
- `0317_test_evidence.sql` (DBR-7, [../specs/rule-evidence.md](../specs/rule-evidence.md#a-test-as-evidence)) adds
  `requirement_source_code.test_state`: `on` for lines of a test that runs as far as its file says, `off` for one that is switched off, null for
  other code and for lines that nobody compared since. `open_point_sides.kind` may be `code`: lines of a test that expects
  something else than a rule. Expand only.
- `0318_test_case_imports.sql` (DBR-7, [../specs/tests.md](../specs/tests.md#cases-from-another-tool)) adds two tables on the
  tenant convention for test cases that came from a file of another tool. `test_case_origins`: the tool of a case, its key,
  folder and address there, and a digest of each part as it was imported, by which the next import tells a change here from a
  change there. A tool's key is there once per project. `test_case_import_tools`: the columns of each tool's last file. The
  file is not kept; the person who imported is set to null. Expand only.
- `0319_test_case_rules.sql` (DBR-7, [../specs/tests.md](../specs/tests.md#cases-and-rules)) adds `test_case_rules`, on the
  tenant convention: the rule of a feature document (`feature_rules`) that a test case checks. `proposed` waits for a person,
  `accepted` counts, `declined` is kept so that the agent does not propose it again. The people are set to null. Expand only.
- `0320_knowledge_shared_sources.sql` (SRC-8, [../specs/share-a-source.md](../specs/share-a-source.md)) adds `knowledge_sources.shared`, and two
  tables on the tenant template: `knowledge_source_projects` (the projects a source of the organisation is shared with) and
  `knowledge_source_asks` (what the Admin of a project asks for, one a project). The restrictive policy `shared_with` on
  `knowledge_files` takes away the files of a shared source from who has no role on one of its projects; `shared_sources_beside(project)`
  is the rule, and with a project it names the sources that are not shared with this one too. `attached_in_sources()` finds what is
  attached to the emails of a source. The functions of the search and of near-copies are made again with both. A database without a
  shared source pays one look at an index a statement. Expand only.
- `0321_knowledge_originals.sql` (SRC-11, [../specs/knowledge.md](../specs/knowledge.md#only-the-text-and-a-link)) adds `originals` (`copied` or
  `at_source`) and `originals_at` to `knowledge_sources`, and `original_ref` and `text_bytes` to `knowledge_versions`: a version of a source
  that keeps only the text has the id of its original instead of an object. `knowledge_files.failed_reason` gets `source_unavailable`. Expand only.
- `0322_published_page_edits.sql` (SRC-18, [../specs/publishing.md](../specs/publishing.md#when-somebody-edits-a-page-in-confluence)) adds
  `published_page_edits` on the tenant convention: one row for each change that somebody made in the text of a published page, with a hash of it
  and the suggestion or comment that it became; never the text. It adds `published_pages.seen_version`, `spec_publications.look_at` (when the pages are
  looked at next) and the state `edited`. Specs that are published already are looked at in the course of a day. Expand only.
- `0323_published_page_looks_index.sql` (SRC-18) builds the index over `look_at`, and the one over the specs that wait for a decision,
  concurrently.
- `0324_vendor_upgrades.sql` (IMP-9, [../specs/platform-upgrades.md](../specs/platform-upgrades.md)) adds seven tables on the tenant
  convention for projects on SAP or Salesforce. `vendor_inventories`: one row for each list of components, at most one that is not
  ready (a partial unique index). `vendor_objects`: its components with their class, the way they were made, their files, and the
  names they use. `vendor_files`: what one text of a file said, so that it is read once. `vendor_risks`: where a project sees a risk
  otherwise. `vendor_upgrades` with its list, `vendor_upgrade_notes` (the knowledge files with the vendor's notes) and
  `vendor_upgrade_findings` (what the notes and people say of a component). A list goes when a later one is there and no upgrade
  uses it; everything goes with its project. Expand only.
- `0325_feature_flag_states.sql` (DBR-5, [../specs/feature-flags.md](../specs/feature-flags.md)) adds three columns for lists of
  feature flags, which are configuration tables. `config_tables.kind`: `settings` or `flags`; `config_tables.live_environments`: the
  environments that customers use, at most 50; `config_table_rows.same_since`: the day of the first export in a row with the
  state of now, null of any other table. Expand only.
- `0326_rule_tests.sql` (RUL-8, [../specs/tests.md](../specs/tests.md#test-the-system-that-runs-today)) adds `system` (`new`, `old`,
  `other`, or null for a run that does not say) and `system_name` to `test_runs`, and to `test_case_rules` the words the rule had
  when the case was linked to it (`rule_key`) and the limit and side of the case. The new table `rule_sightings` is on the tenant
  convention: what a result on the old system showed of a rule, and the open point about it. The cases of a part of a project
  (`area_cases_of`) are now also those of its rules. Expand only.
- `0380_case_criterion_words.sql` (TST-1, [../specs/tests.md](../specs/tests.md#a-test-case)) adds `criterion_key` to
  `test_case_criteria`: the key of the words that the criterion had when a person last said that the case checks it. Null in the
  links that are there, which fit whatever the criterion says. Expand only.
- `0377_agent_run_limits.sql` (#1120) lets `test_agent_runs.error_code` say which limit of the plan kept the agent's workspace from
  starting (`running_limit`, `runner_time_limit`, `plan_limit`; [../specs/tests.md](../specs/tests.md#running-cases-with-the-agent)).
- `0327_knowledge_recordings.sql` (DRD-14, [../adr/0029-recorded-meetings.md](../adr/0029-recorded-meetings.md)) adds two tables on the
  tenant convention for recorded meetings. `knowledge_recordings`: a row for each version of a knowledge file that was made from a
  recording, with who said that everyone in it agreed, how much of it is written down, and where the recording is after its
  transcript took its place. `knowledge_recording_parts`: what is written down so far, gone when the transcript is stored.
  Both have the restrictive policy `source_readers`: who may not read the file has no row of them. `knowledge_files.failed_reason`
  may also be `no_speech`, `too_long` or `recording_deleted`. Expand only.
- `0328_approval_signatures.sql` (SGN-11, [../specs/signatures.md](../specs/signatures.md)) adds signatures of approvals.
  `user_sessions.proved_at` and `sign_in_method` say when and how the person of a session signed in. `approval_signing_requests` has what
  somebody is about to sign while they sign in again. `approval_signatures` has the signatures: name, meaning, time, version and the
  sum of its text. `nexgile_app` and `nexgile_system` may insert and read them, not change or delete them, and the trigger
  `approval_signatures_keep` refuses it to everybody else. Two things pass it: `user_id` becomes null with the account, and the
  rows go with a deleted organisation. Expand only.
- `0329_knowledge_recordings_area_limit.sql` (SGN-7, DRD-14) gives `knowledge_recordings` and `knowledge_recording_parts` the
  restrictive policy `area_limit`, as the other tables of a file have it: somebody with a role on a part of a project, or a guest
  of a project, has the rows of the files they are shown. Expand only.
- `0330_code_uploads.sql` (RPO-17, [code-upload.md](code-upload.md)) lets a code import be a folder of code: `code_imports.kind`
  accepts `archive`, and a version has the name and the day that the person gave it (`named`, `dated`), its upload in parts while it
  goes on (`upload_id`) and the file of the archive that a failure is about (`failed_path`). The files are not rows, because there can
  be 200,000 of them: `code_import_segments`, on the tenant convention, names the stored objects of some 16 MB that hold them as a Git
  pack does, and a row of `code_import_objects` has either its content in `data` or its place in a segment. The constraints are added
  `not valid`, then validated. Expand only.
- `0331_spec_variants.sql` (SCP-10, [../specs/variants.md](../specs/variants.md)) adds `spec_project_variants` on the tenant
  convention, with `area_limit`: a row for each project that has a list of variants (countries, customers, editions), as
  JSON that the API checks, and a `version` for two people who change it at once. What holds for which variant is in the
  documents, not here. `test_cases.variant_mark` says for which variants a case is and `test_runs.variant` for which one a
  run was made; both are null for all others, and their checks are added `not valid`, then validated. Expand only.
- `0332_knowledge_mail.sql` (SRC-13, [../adr/0030-incoming-mail.md](../adr/0030-incoming-mail.md)) adds two tables on the tenant
  convention for emails that people forward to a project. `knowledge_mail_addresses`: the address of a project, at most one, and the
  folder its emails go to. `knowledge_mails`: a row for each email that became a file, with who sent it and a digest of its id, for
  the 50 a day and for an email that arrives twice; it goes after 7 days. Both have the restrictive policy `area_limit`. Expand only.
- `0333_knowledge_labels.sql` (SRC-15, [../specs/confidentiality-labels.md](../specs/confidentiality-labels.md)) adds `knowledge_labels` and
  `knowledge_label_settings` on the tenant template, the labels of a file (`label_id`, `source_label_ids`, `inner_label_ids`), the files an
  answer or a job did and did not get (`kept_files`, `given_files`, `agent_model`), and `oauth_tokens.agent_model`. A transaction that reads for a
  model says which one in `app.model` (`tx.readForModel`), and the restrictive policy `kept_from_model` on `knowledge_files` and
  the tables with words of it takes the files away whose labels keep them from this model; `kept_labels()` is the rule. Without
  `app.model`, a statement pays one look at a setting. It empties the change marker of SharePoint sources once, so that their next listing is a
  full one and names the labels. Expand only.
- `0334_knowledge_labels_index.sql` is their index on `knowledge_files`, built concurrently.
- `0335_feature_retirements.sql` (IMP-11, [../specs/features.md](../specs/features.md#retiring-a-feature)) adds
  `spec_documents.retired_at` and two tables on the tenant convention. While `retired_at` is set, a feature is left out of what the
  product does today, and its text cannot be changed (`lock` is `approved`). `feature_retirements`: the plans to retire a feature; at
  most one of them is not over (a partial unique index), and the others are its history. `feature_retirement_work`: what becomes of
  an open spec or work item. Both go with the feature's document. Expand only.
- `0336_old_specs.sql` (RUL-9, [../specs/old-specs.md](../specs/old-specs.md)) adds three tables on the tenant convention for the
  comparison of all old specs of a folder or a connected source with the documents of today. `old_spec_plans`: one for a place in a
  project, with its state, why it pauses and what it may cost and did. `old_spec_files`: how far each file was compared, in which
  version, and of which other file it is a near-copy. `old_spec_findings`: a statement of a file with the passage of today's document
  that contradicts it and its open point, or without one, and where the code does it; near-copies share `same_id`. What names
  a file goes with the file, everything with the project. `open_point_events.event` may be `side`. Expand only.
- `0337_goals.sql` (SCP-14, [../specs/goals.md](../specs/goals.md)) adds three tables on the tenant convention. `project_goals`:
  a goal that a product document writes with an ID, as it was read last; it stays with its last words when no document has it
  any more. `goal_changes`: what became of a goal, with the date, who wrote it and why. `requirement_goals`: which requirement
  serves which goal, beside the text as `requirement_scope` is, with the words of the goal when a person last said so; when the
  goal has others now, the requirement is listed until somebody decides. They go with their project and document; people are
  set to null. Expand only.
- `0338_relays.sql` (SRC-10, [ADR 0031](../adr/0031-relay-inside-the-company-network.md)) adds three tables on the tenant convention, all of
  which go with their connection. `relays`: one for each connection of the kind `relay`, with the hash of its one-time code, the public key
  of the program that used it, and what the program said last (its version, the names of its sources, when). `relay_orders`: what a sync
  waits for, encrypted with its answer; a row goes when its answer was fetched, or after its time. `relay_nonces`: the requests of the last minutes, so
  that none counts twice. Two unique indexes find a relay by its id or its code before its organisation is known. Expand only.
- `0339_product_forks.sql` (RPO-15, [../specs/product-forks.md](../specs/product-forks.md)) adds three tables on the tenant
  convention, with `area_limit`. `project_forks`: which connected repository of a project is a fork of which other one, and who it
  is for. `fork_comparisons`: a comparison of a fork with its base, with the two commits, the last one that both have, and how far they
  are apart; two of one fork are never at work together. `fork_comparison_items`: what the fork does with each feature or folder,
  the names of the files that differ, the places in the code, and what the agent said of it. No line of code is kept.
  Everything goes with its repository, comparison, document or project. Expand only.
- `0340_api_callers.sql` (IMP-4, [../specs/api-callers.md](../specs/api-callers.md)) adds seven tables on the tenant convention:
  `spec_apis`, an API of a project, known by the file name that its contracts have; `spec_api_looks` and
  `spec_api_look_repositories`, the newest look for its callers in the code and what each repository answered (at most 500
  calls and 400 files with names of fields, as JSON without source); `spec_api_logs` and `spec_api_log_callers`, imported
  summaries of logs with the days they cover and the callers of each route (at most 5,000 pairs an import, 60 imports an API);
  `spec_api_callers`, callers that people add; and `spec_api_change_plans`, the plan for what a contract breaks. The first six go
  with the last contract that has the name (`specs.purge`), a plan with its contract. Expand only.
- `0341_knowledge_threads.sql` (SRC-13, [../specs/connect-slack.md](../specs/connect-slack.md), [../specs/connect-teams.md](../specs/connect-teams.md)) adds `knowledge_threads` on the tenant
  convention, with `area_limit`: a row for each thread of a chat that somebody saved, by its ids there, so that each sync reads it again. It
  has no word of the thread, and goes with its file or its source. An index on `knowledge_connections` finds the connections to the
  workspace that a message of Slack names. Expand only.
- `0342_restricted_sources.sql` (TRC-9, [../specs/restricted-sources.md](../specs/restricted-sources.md)) adds four tables on the tenant template:
  `spec_held_texts`, what an agent wrote from a restricted file, until the person it works for decides (the restrictive policy `own_only`
  shows it to nobody else; its content goes with the decision, or after 30 days); `program_given_files`, which of such files a connected program got words
  of, for 24 hours; `document_restricted_sources`, the files a document rests on; and `document_mark_removals`, an Admin's reason why it no
  longer does. `knowledge_labels.asks` says for which labels people are asked. `spec_agent_chats.left_out_files` and `agent_jobs.left_out_files` name the
  files that the person took away from the agent: `app.left_out` (`tx.withoutFiles`) hides them from every query and search of a
  transaction, through `hidden_knowledge_files()`. Expand only.
- `0343_ai_test_sets.sql` (DSI-7, [../specs/ai-features.md](../specs/ai-features.md)) adds five tables on the tenant convention.
  `ai_test_sets`: a named list of cases for a feature that uses AI, with its newest version. `ai_test_set_versions` and
  `ai_test_set_cases`: one import, which never changes, with up to 5,000 cases. `ai_test_results`: what a run of a version came
  to, as a whole, by group and with one letter for each case; the answers are never stored. `ai_target_cases`: the test case that
  stands for a target of a spec, so that a missed target is a failed result of its criterion. They go with their project or test
  set; people are set to null. Expand only.
  workspace that a message of Slack names, and to the tenant that one of Microsoft Teams names. Expand only.
- `0344_unused_code.sql` (DBR-8, [../specs/unused-code.md](../specs/unused-code.md)) adds three tables on the tenant convention, for code
  that is probably never used. `usage_lists`: what production called in a period, as names with their calls. `unused_code_looks`: what
  the last look at a repository's code graph found, one row for each connection; `said` has, for each list, the calls of each
  piece of code, so that a page does not read the lists. `unused_code_kept`: what a person put back into the runs. A look and what was
  put back go with the connection, a list with the project. `recovery_runs.with_unused`: whether a run takes such files. Expand only.
- `0345_job_plans.sql` and `0346_job_plans_document_index.sql` (DBR-6, [../specs/batch-jobs.md](../specs/batch-jobs.md)) let a configuration
  table be the plan of a night batch: `config_tables.kind` may be `jobs`, and the new column `config_tables.document_id` is the map that
  was written of it, null again when that document is deleted. A value that a source rests on may have 10,000 characters
  (`requirement_source_config_rows`; it was 2,000), because a job may wait for hundreds of others. The index is made while the table is in use.
  Expand only.
- `0347_git_relay.sql` (RPO-9, [ADR 0032](../adr/0032-git-through-the-relay.md)) adds `relays.git_hosts` (the Git servers that a relay's own
  file names, with their addresses), `relay_orders.body_object_id` (where a long push lies until the relay fetched it), and
  `git_token_credentials.relay_connection_id` and `relay_source`: the connection's server is reached through this relay, and no credential
  is stored. `relay_parts` is a new table on the tenant convention, without a log (unlogged): the parts of a long answer that came to
  another process than the one whose workspace waits. Each lies there for milliseconds, encrypted; after a crash the table is empty and
  the clone is asked for again. Expand only.
- `0348_ai_model_details.sql` ([organisation-ai.md](organisation-ai.md#the-models-of-a-server-of-your-own)) adds
  `org_ai_connections.model_details`: what the organisation says that the models of its own server can do and cost, by model id.
  Empty for every connection there is. Expand only.
- `0350_refused_feedback_files.sql` ([feedback](../specs/feedback.md)) lets a file of a feedback item keep its row when its
  object is gone: `feedback_attachments.object_id` becomes null (`on delete set null`), so that a refused file says why for
  the day until `feedback.attachments.sweep` takes the row.
- `0351_oauth_grant_sign_in.sql` ([oauth.md](oauth.md#authorize-and-consent)) adds `oauth_grants.identity_provider_id` and
  `.identity_provider_until`: the organisation's sign-in an app was allowed in, and that sign-in's end. Empty for every grant
  there is. Expand only.
- `0352_search_given_skills_last.sql` ([search](../specs/search.md#searching)) replaces the function `spec_search_languages`: the
  passages of the skills that every project is given come after everything else. No row changes. Expand only.
- `0353_spec_changed_in_repository.sql` ([repository](../specs/repository.md#in-the-web-app)) adds
  `spec_sync_states.changed_there_commit_sha`: the commit at which a push to the default branch left another text of a
  document. Empty for every document there is. Expand only.
- `0354_api_callers_asked.sql` (IMP-4) adds `asked` to `spec_api_look_repositories`: the routes a repository's code was searched for (at most
  5,000), so that a change of another route is not said to touch nobody. Null for a search of before. Expand only.
- `0355_past_versions_corrected.sql` ([history from before Nexgile](../specs/past-versions.md)) adds `spec_past_versions.corrected`:
  the fields a person changed before they took an entry over. For the entries there are it names the
  approvals beside a version of a connected source, which a person must have written. Expand only.
- `0356_studio_flags.sql` (STU-1, [ADR 0033](../adr/0033-studio-runtime-and-adk.md)) lets the keys of `feature_flags` and
  `feature_flag_changes` begin with `studio.` too. No row changes. Expand only.
- `0357_studio_projects.sql` (STU-2, [projects](../agents/projects.md)) adds `studio_projects`, `studio_versions` and `studio_files`:
  Studio's projects, who made each version of a project's package, and the files. A content of a file is stored once, with the versions in
  which it stood (`from_version`, `to_version`), so a save writes only what it changed. No content and no version is ever overwritten.
- `0358_studio_map.sql` (ONT-6, [review of the map](../agents/map-review.md)) adds `studio_maps`, `studio_map_entries` and
  `studio_map_decisions`: the entries of a project's business map with what a file has no place for (drafts outside the package, the
  approved content beside a changed one, what a machine found since), and who decided what about which content. It lets
  `studio_versions.made_by` be `review` too. Expand only.
- `0359_studio_runtimes.sql` (STU-12, [the connection with Studio](../agents/connect-studio.md)) adds four tables on the tenant convention.
  `studio_runtimes`: the Runtimes in the networks of customers, with the hash of a one-time code, the public key, and what each said last.
  `studio_runtime_orders`: tries and tests of drafts, encrypted with their answers, for 30 days. `studio_runtime_numbers`: runs and cost for
  each day, area and package. `studio_runtime_nonces`: the requests of the last minutes. Expand only.
- `0360_studio_git.sql` (STU-11, [Studio and Git](../agents/git.md)) adds `studio_git_links` and `studio_git_commits`: the folder of a
  repository that a project is connected with, how far the two are in step and why not, and the commit of each version. Expand only.
- `0361_studio_agent_workspace.sql` (STU-3) lets `workspaces.kind` be `studio_agent`: the one workspace of an organisation in which
  Studio's assistant writes its answers. Expand only.
- `0362_studio_tests.sql` (EVL-4, [test sets](../agents/test-sets.md)) adds `studio_test_sets` and `studio_test_cases`: settled cases of a
  company, without personal data, that a project tests with, what is right in each, and which of them are locked. Expand only.
- `0363_studio_assistant.sql` (STU-3) adds `studio_chats`, `studio_chat_messages` and `studio_drafts` on the tenant convention: what a
  person and the assistant wrote to each other about a project of Studio, and the files that the assistant proposes and nobody took yet.
  Expand only.
- `0364_studio_assistant_documents.sql` (STU-3) adds `studio_chat_documents` and `studio_chat_readings`: the text of the written procedures
  that a person gave to the assistant, and what the model answered about them, so that nothing is asked twice; and columns for what was
  found (`studio_chats.found`) and how far an answer is with it (`studio_chat_messages.reading`). Expand only.
- `0365_studio_releases.sql` (STU-8, [releases in Studio](../agents/studio-releases.md)) adds five tables on the tenant convention.
  `studio_releases`: a request for a release of a project, who approved it, who signed it, and who took it back. `studio_release_files`: the
  signed file of each. `studio_test_reports`: the reports of the tests of a version. `studio_signing_keys`: the keys that sign the
  organisation's releases, the private half encrypted with the organisation's key, or absent when the customer keeps it.
  `studio_release_settings`: how old a test report may be. Expand only.
- `0366_studio_tries.sql` (STU-10, [try a draft](../agents/try-a-draft.md)) adds three tables on the tenant convention. `studio_tries`: what
  belongs to a try beside its order: what it starts, with which model, and from which step of an earlier try. `studio_try_steps`: each step as
  the Runtime told it last, encrypted. `studio_try_said`: what people said to it while it ran, encrypted. All of it goes with the order after
  30 days. Expand only.
- `0368_studio_test_runtime.sql` (STU-10, [a Runtime of ours](../agents/try-a-draft.md#without-a-runtime-of-your-own)) adds two columns to
  `studio_runtimes`. `is_ours`: every organisation may try its drafts in this Runtime; there is one at most. `stands_for`: the row is no Runtime,
  but holds the place of that one in an organisation that has used it, so that the orders of the organisation stay in it. An organisation reads
  how the Runtime is with `studio_test_runtime()` (`security definer`, fixed search path), because the row belongs to an organisation of ours.
  Expand only.
- `0369_studio_sittings.sql` (STU-5, [sittings](../agents/projects.md#sittings)) lets versions of a project be put together before it is full.
  `studio_versions.stands_for`: how many versions one stands for. `studio_versions.kept_for`: what points to a version that no other table
  knows of, a comparison or a merged pull request. `studio_test_reports.project_version`: the version that a report is about, filled for the
  reports that are there. Nine checks of a version number go from 5,000 to 1,000,000, because numbers count on. Expand only.
- `0370_studio_version_words.sql` (STU-5) gives `studio_versions.kept_for` a fourth reason: a person wrote the message of the version.
  Expand only.
- `0371_standards_rule_numbers.sql` (DSI-2, no transaction) and `0372_standards_rule_words.sql` let the rules of a standards file have
  other numbers: a unique index on `design_standard_rules` for the rules that count takes the place of the constraint that a retired
  rule held its number with. The release before this one finds a rule by its number still, and takes the last one it reads.
- `0373_names_of_those_who_decided.sql` (#1323) adds `decider_name()`: the name of somebody who left the organisation, only for
  people who approved, reopened, decided about a change request or froze a release there. Expand only.
- `0381_idempotency_keep.sql` (#1687) adds `idempotency_keep()`: it stores the first answer of a request with an `Idempotency-Key`
  in the transaction of the change itself, so that the two are stored together or not at all. The request role calls it with the
  number of its own attempt, and still has no right on the table. Expand only.
- `0382_studio_version_periods.sql` (#1683, [room for new versions](../agents/projects.md#room-for-new-versions)) gives
  `studio_versions.kept_for` two more reasons: a version that stands for a time and has several authors, and the last one that has an entry of
  the business map. Expand only.
- `0383_studio_release_links.sql` (#1697, no transaction) gives `studio_releases` an index for the release before and one for the report, which
  a deletion looks for. Expand only.
- `0384_references_of_what_goes.sql` (#1717, no transaction) gives 23 references an index: PostgreSQL looks for them when a feedback item, a work
  item, a document, a spec or a workspace goes, and read all rows of the organisation each time. `privacy-schema.integration.ts` finds the next
  reference without one. Expand only.
- `0385_rows_that_go.sql` (#1717) adds `tables_with_more_rows()` and `delete_rows_in_part()`: an organisation or a project that has more than one
  statement can delete goes in parts of 1,000 rows, with the rights of the caller. The names of the tables come from the catalogue
  (`apps/platform-api/src/privacy/in-parts.ts`), so a new table needs nothing. Expand only.
- `0386_shared_requirement_places.sql` (#1710) writes `shared_requirement_places()` of 0312 anew: it reads each table once, so it answers in time
  also right after many rows were written.
- `0387_knowledge_search_ties.sql` (SRC-3, #1712) writes `knowledge_search_languages()` of 0333 anew, for a question that needs only one
  of its words: among passages with the same score, the one with the word that the fewest of them have comes first, and the oldest file
  after that. Every other question is asked with the same statement as before. Each of the two is planned once for a connection. Expand only.
- `0388_rules_with_values.sql` (SCP-10, #1116) takes the key (`text_key`) from the rules of features that name a value for variants, so that
  the platform reads these features again and keeps each such rule with its values. What was said of the rule stays with it. Expand only.
- `0390_studio_store.sql` (#1775, [App store](../agents/app-store.md)) adds `studio_store_entries` and `studio_store_versions`: the projects that an
  organisation puts in the app store of Studio, each version with a copy of its files, and `studio_project_origins`: what a project was made
  from. Expand only.
- `0393_studio_texts.sql` (#1771, [Shared texts](../agents/shared-texts.md)) adds `studio_texts` and `studio_text_versions`: the texts that an
  organisation writes once for all its projects, and `studio_text_uses`: which project took over which version. Expand only.
- `0394_studio_draft_tests.sql` (#1767, [Assistant](../agents/assistant.md#when-tests-did-not-pass)) adds `studio_drafts.tests_because`: why a draft of the
  assistant changes a test of the project. Expand only.
- `0395_work_item_run_stories.sql` ([work items](../specs/work-items.md#hand-stories-to-an-agent)) lets a cloud run do a whole story of a
  spec: `work_item_run_items` (tenant convention, key `(org_id, run_id, item_id)`) holds the tasks it does besides its first one, and
  `work_item_runs` gets `story_id` and `story_title`, `waits_for` (the keys it is queued behind) and `released_at`. Expand only.
- `0396_plan_tickets.sql` ([../specs/jira.md](../specs/jira.md#make-a-whole-spec-in-jira)) adds, on the tenant convention, `plan_tickets`: the
  ticket of a spec (its epic) and of each of its requirements (a story) in a tracker, above those of the work items in `tracker_links`; and
  `plan_ticket_runs`: which types of ticket somebody chose for a spec last, and how far the job is that makes them. Expand only.
- `0397_pull_request_sources.sql` ([../specs/pull-requests.md](../specs/pull-requests.md)) lets the history of work items and of projects
  say that a merge request of GitLab or a pull request of Azure DevOps or Bitbucket made a change (`source`), as it does for GitHub's. Expand only.
- `0398_pull_request_links_by_host.sql` puts the Git host into the unique index of an item's links to pull requests: a repository that is
  mirrored has one name on two hosts, which count their pull requests separately. Expand only.
- `0399_setup_handovers.sql` ([setup.md](setup.md)) adds `setup_handovers` and the function `my_setup_handovers()`. Expand only.
- `0400_invitation_start.sql` ([organisations-and-roles.md](organisations-and-roles.md#what-they-see-first)) adds to `invitations` the
  spec or the agent of Studio that the invited person sees first (`start_kind`, `start_id`; no foreign key: it is read again
  whenever it is shown). Expand only.
- `0401_connected_systems.sql` ([../specs/other-systems.md](../specs/other-systems.md)) adds two tables on the tenant convention for
  connections to a system with an MCP server. `knowledge_connection_tools`: what the server can do, as the last check found it, and
  which of it is on (never a tool that writes). `project_connected_systems`: the projects whose agent may ask there. Expand only.
- `0402_connected_system_people.sql` ([../specs/other-systems.md](../specs/other-systems.md#each-person-signs-in)) adds two more for a
  system where each person signs in. `connected_system_people`: the person's tokens there, encrypted with the organisation's key, and
  until when they are good. `connected_system_sign_ins`: sign-ins that a person began and that did not come back yet; the daily
  `source_sign_ins.sweep` deletes the ones that nobody came back from. Expand only.
- `0403_connected_systems_limits.sql` gives the four tables of the two migrations above `area_limit` (the project's systems) or
  `guest_limit` (the others), as every table of an organisation has one of them. Expand only.
- `0404_join_requests.sql` ([organisations-and-roles.md](organisations-and-roles.md#asking-to-be-let-in)) adds `join_requests`.
  Expand only.
- `0405_ticket_fields.sql` ([../specs/jira.md](../specs/jira.md#fields-that-your-project-wants)) keeps what a project of a tracker wants
  of a new ticket: `plan_ticket_runs.fields` (what the person said for this spec), `tracker_sync.ticket_fields` (what was said last for
  the project, by the type of ticket) and `tracker_sync.ticket_wants` (the fields for want of which the tracker refused one). Expand only.
- `0406_held_runs.sql` ([Run in cloud](../specs/run-in-cloud.md#limits)) lets a cloud run wait for a limit of its organisation
  instead of being refused: `work_item_runs` gets `held_by` (`active_runs`, `daily_budget`) and `request_id` (the same for
  runs asked for at once), and an index over the held runs. Expand only.
- `0407_spec_folders.sql` (DOC-7, [../specs/spec-folders.md](../specs/spec-folders.md)) adds two tables on the tenant convention for the
  specification of a project in folders. `spec_folders`: the folders, in folders, each at an order key among what is beside it.
  `spec_folder_items`: where a spec, or a product, steering or system design document, is; without a row it is in no folder, and one in the
  bin keeps its row. Both have `area_limit`, with the function `area_folders()` for the folders on the way to what somebody with a part of
  a project sees. Expand only.
- `rate_limit_windows` (unlogged), `idempotency_keys` and `schema_migrations` are global. They are listed with their
  reasons in `packages/db/migrations/GLOBAL_TABLES.md`. `idempotency_keys` (PLT-13) has no grant for `nexgile_app`:
  only `Db.system('idempotency')` reaches it, and every statement on it names its whole key
  (`principal_key`, `org_scope`, `key`). The one thing the request role may do is to finish its own attempt, through
  `idempotency_keep()` (0381).
- `0408_org_agent_limits.sql` ([what agents may spend](organisation-ai.md#what-agents-may-spend)) adds `org_agent_limits`: the
  numbers an organisation set for its agents, null where the service's own holds. Expand only.
- `0409_org_directory.sql` ([directory.md](directory.md)) adds three tables on the tenant convention for what the company's directory
  sends. `org_directory_people`: a person, whether they are switched on, and their account once it is known. `org_directory_groups` and
  `org_directory_members`: the groups, and who is in them. Expand only.
- `0410_studio_approvers.sql` ([organisations-and-roles.md](organisations-and-roles.md#studio-approvers)) adds
  `memberships.studio_approver`. Expand only.
- `0411_setup_handover_colleagues.sql` ([setup.md](setup.md)) adds `setup_handovers.finished_at`, `note` and `ending_told_at`, and
  `0412_setup_handover_indexes.sql` allows one open handover of a step for each address instead of one for each step. Expand only.
- `0413_auditors.sql` ([organisations-and-roles.md](organisations-and-roles.md#auditors)) adds `memberships.auditor`. Expand only.
- `0414_users_email_domain.sql` ([organisations-and-roles.md](organisations-and-roles.md#people-of-your-domains-who-are-not-here))
  adds the index `users_email_domain_idx`: accounts by the domain of their address.
- `0415_role_requests.sql` ([organisations-and-roles.md](organisations-and-roles.md#asking-for-the-role-editor)) adds
  `role_requests`. Expand only.
- `0416_relay_trackers.sql` ([connect-relay.md](../specs/connect-relay.md#a-jira-in-your-network)) adds `relays.trackers`: the
  Jiras that a relay's own file names, with their addresses, like `git_hosts`, and the spaces of Confluence that it publishes to. Expand only.
- `0417_members_only_comments.sql` ([comments.md](../specs/comments.md#only-for-members)) adds `spec_comment_threads.members_only` and the
  restrictive policies `members_only` on the threads, their comments and read marks, `spec_attachments`, `spec_search_chunks` and
  `spec_activity`: such a thread is nowhere for a guest. `no_guest()` says whose transaction it is, `guests_reach()` which documents
  guests read, `guest_area_documents()` what one is given with a feature, and `open_comment_threads()` counts for an approval.
  `guest_people()` and `spec_search_languages()` leave such threads out as well. Expand only.
- `0418_automation_approval_triggers.sql` ([automations.md](../specs/automations.md#triggers)) widens `automations_trigger_check` by the
  triggers of approvals and releases: `review_requested`, `phase_approved`, `phase_reopened` and `release_frozen`. Expand only.
- `0419_cowork_specs_access.sql` ([cowork-specs-access.md](../security/cowork-specs-access.md)) adds `oauth_tokens.cowork_org_id`
  and `cowork_workspace_id`, the workspace that a Cowork session's token was made for, and the first-party client
  `nexgile-cowork`. Expand only.
- `0420_automation_notes.sql` ([automations.md](../specs/automations.md#notes)) adds three tables on the tenant convention for what
  the runs of an automation learned: `automation_notes` (one page for each automation, no row until somebody writes or switches it
  off), `automation_note_versions` (the page as each change left it, the newest 200) and `automation_note_changes` (what a run
  wants to note until it ends, and what found no room). Rows go with their automation, a run's changes with the run; `run_id` and
  `changed_by` of a version are set to null when the run or the account goes. Expand only.
- `0421_agent_chat_steps.sql` ([ask-the-agent.md](../specs/ask-the-agent.md#what-the-agent-did-for-an-answer)) adds
  `spec_agent_chat_steps`, what the agent did for an answer (at most 400 rows an answer; they go with it), and on
  `spec_agent_chat_messages` the agent's to-do list (`todo`, `todo_seq`), `step_count` and `steps_seq`. Expand only.
- `0422_document_facts.sql` ([getting-started.md](../specs/getting-started.md#the-five-numbers)) adds three columns to
  `spec_documents`: `is_written`, `criterion_ids` and `facts_revision`, the revision they were worked out from. So the
  numbers of a project's home are counted without reading a text. `0423_document_facts_indexes.sql` indexes the
  documents whose facts are behind their text, and the feedback of a project by its date. Expand only.
- `0424_comment_kinds.sql` (RVW-1, [comments.md](../specs/comments.md#the-kind-of-a-comment)) adds to `spec_comment_threads` what is wrong with the
  passage (`kind`), the change that would settle it (`offer`), the place it contradicts or repeats (`other`) and `kind_set_at`,
  when a person set the kind. `0425_comment_kinds_index.sql` indexes the open threads with a kind by document. Expand only.
- `0426_theme_verdicts.sql` (FDB-1, [feedback.md](../specs/feedback.md#what-a-theme-is)) adds `feedback_theme_verdicts`: what a
  feedback theme is, the newest row of a theme counting and the older ones being its history, with the ids of what it rests on
  (`rests_on`) and digests of what was known then (`facts`, `links`, `rests`). Rows go with their theme and project; the
  person who asked is set to null once they are deleted. Expand only.
- `0427_theme_verdict_jobs_index.sql` (FDB-1) builds the partial index `agent_jobs_theme_verdict_idx` concurrently: the agent
  jobs that looked into one theme, newest first.
- `0428_drift_differences.sql` ([drift-checks.md](../specs/drift-checks.md#differences)) adds `drift_differences`,
  `drift_difference_places` and `drift_difference_findings`: places where code and documents say different things, each with a
  state and a person who looks after it. Expand only.
- `0429_private_areas.sql` ([private-area.md](../specs/private-area.md), [ADR 0036](../adr/0036-private-areas.md)) lets
  `spec_projects.kind` be `private`: the area of one person (`private_to`) in a project (`private_of`), deleted 30 days after
  `private_left_at`. The setting `app.private_reader` of a transaction says whose area it shows: a person's, `platform` for the
  platform's own work, or nobody's; the restrictive policy `private_area` asks it on every table that can hold something of an area, and
  the functions of the knowledge search ask it themselves. `knowledge_files.only_opened_by` is who added a file while nobody else has
  opened it. `restricted_files` counts a file of an area as read by its person alone. Expand only: a release that does not set
  `app.private_reader` sees no area.
- `0430_private_areas_indexes.sql` builds their indexes `concurrently`: one area for each person and project, a person's areas, and the
  files that only their person has opened.
- `0432_code_sorts.sql` (OLD-2, [../specs/business-or-technical.md](../specs/business-or-technical.md)) adds five tables on the
  tenant convention, with `area_limit`, for the code of an old system sorted into business and technical. `code_sorts`: a sorting, with
  its state, why it pauses and what it may cost and did. `code_sort_repositories`: the repositories of it, each in one sorting at
  most, with the commit that was read. `code_sort_files`: the files with code at the blob they were read at. `code_sort_pieces`: a paragraph,
  function or step, with its lines, a digest of what it says, what each agent said of it, and what it is; never its code.
  `code_sort_jobs`: the agent jobs, with the pieces each reads. Everything goes with the project, and what belongs to a repository with
  its connection; people are set to null. Expand only.
- `0433_ai_policy_bypass.sql` ([organisation-ai.md](organisation-ai.md#policies)) adds `org_ai_policies.allow_bypass_permissions`,
  true until an admin turns it off: whether anything in the organisation's workspaces may run with Bypass permissions. Expand only.
- `0434_comment_not_a_problem.sql` (RVW-2, [comments.md](../specs/comments.md#not-a-problem)) adds to `spec_comment_threads` the
  comment that says why a finding is not a problem (`not_a_problem`) and a digest of the passage's paragraph as it was then
  (`not_a_problem_of`), and to `spec_documents` when an agent last reviewed it (`reviewed_at`). Expand only.
- `0435_old_systems.sql` (OLD-1, [../specs/old-systems.md](../specs/old-systems.md)) adds two tables on the tenant convention, with
  `area_limit`. `old_systems`: an old system of a project, a name for a group of its repositories, with the comparison that its step
  "Compare" shows and, where somebody allowed it, what its steps may cost that start by themselves. `old_system_repositories`: its
  repositories, each in one system at most. `code_sort_files` gets the language of a file, whether it is a program or a job, and
  its lines of code; null for what was read before, which is read once more with the next change. Everything goes with the project; people and
  a deleted comparison are set to null. Expand only.
- `0436_feedback_senders.sql` (BTN-1, [../specs/feedback.md](../specs/feedback.md#from-your-own-application)) adds
  `feedback_senders` on the tenant convention, with `area_limit`: the places a project's feedback button stands in, each with a
  public key that can only send (its first 16 bytes are the organisation's id, so a key is looked up inside its own
  organisation), the addresses it may send from, and an optional secret key, encrypted. `feedback_items` gains `sender_id`,
  `kind`, `errors`, `times`, `last_at` and `message_ids`, and takes the source `application`; `feedback_attachments` gains the
  one-time address of a file that was announced (`upload_token_hash`, a hash, and `upload_until`), and its `sha256` may be
  empty until the file is here. Items and files of before keep reading as they did. Expand only.
- `0437_feedback_senders_indexes.sql` builds their indexes `concurrently`: a sender's items by time, a one-time address, and
  the items that hold somebody's id.
- `0438_private_areas_faster.sql` ([ADR 0036](../adr/0036-private-areas.md)) changes no rule: the policies `private_area` of what
  hangs on a file or a document ask a function, `private_file_shut` or `private_document_shut`, which PostgreSQL does not
  plan again for each table a statement names. An organisation where nobody has a private area gets its lists as fast as
  before 0429.
- `0441_studio_registry.sql` (LIB-1, [All agents](../agents/agents-list.md)) adds six tables on the tenant convention. `studio_registry_notes`:
  who answers for an agent of a project, its folder and its tags; only for agents about which somebody noted something.
  `studio_registry_folders`: the folders. `studio_registry_outside`: the agents that run on other platforms, with the public card of each and
  whether its address answers. `studio_registry_views`: the filters that a person keeps, for themselves. `studio_runtime_agent_numbers` and
  `studio_runtime_agents`: runs and cost of each agent for each day and area, when it worked last and whether it answers, as the Runtime tells
  it. `studio_release_settings.owners_needed`: a release needs somebody who answers for each agent. Expand only.
- `0442_put_offs.sql` (SHL-3, [../specs/getting-started.md](../specs/getting-started.md#waits-for-you)) adds `spec_put_offs` on the
  tenant convention, with `area_limit` and `own_only`: which things of the list "Waits for you" a person put off until their next
  day. A row has the kind and the id of the thing and the moment it comes back, and no word of it; nobody else reads it, and it goes with the
  project, with the person, or with the next thing they put off once its day has come. Expand only.
- `0443_agent_chat_helpers.sql` (LIV-3, [ask-the-agent.md](../specs/ask-the-agent.md#helpers)) adds
  `spec_agent_chat_helpers`, the helpers an answer of the agent asked (at most 8 rows an answer; they go with it):
  what each looks into, how it ended, its cost and what it told the agent. `helpers_seq` on `spec_agent_chat_messages` is
  where in the answer's stream the last change of one is, `helper` on `spec_agent_chat_steps` whose step it is, and
  `agent_chat_helper` on `oauth_tokens` marks the token of an answer's helpers, which only reads. Expand only.
- `0444_theme_answers.sql` (FDB-2, [feedback.md](../specs/feedback.md#what-should-happen)) adds `feedback_theme_answers` on the
  tenant convention, with `area_limit`: what people decided should happen with a feedback theme, one row for each decision and
  at most one of a theme without `ended_at`. Rows go with their theme and project; a deleted work item, spec or person is set to
  null. Expand only.
- `0445_studio_project_access.sql` (ORG-1, [members of a project](../agents/project-members.md)) lets a project of Studio be seen by only some
  people. `studio_projects.access` says by whom, `studio_project_people` names the people and groups with what each may do, `org_groups` and
  `org_group_members` are the groups that an organisation makes, and `studio_access_settings` says who sees a new project. The restrictive policies
  `project_access` hide the rows of a project from a person who does not see it (`studio_projects_shut()`), on each table that belongs to a
  project. A job without a person, and `forNobody`, see all of them. Every project that is there stays open, and whoever made it manages it.
  Expand only.
- `0446_skill_proposals.sql` ([skills.md](../specs/skills.md#better-skills)) adds two tables on the tenant convention, with `area_limit`:
  `skill_learning_runs`, what a run of **Improve our skills** could read (ids and times, a person only as a number within the row) and
  what it saw several times, which goes with the run; and `skill_proposals`, the changes that wait for a person or were decided, which
  go with their project. A skill, an automation, a run or an account that goes is set to null there. Expand only.
- `0447_knowledge_pages_in_pages.sql` (KNW-2, [../specs/knowledge.md](../specs/knowledge.md#pages-inside-pages)) adds
  `knowledge_folders.page_id`, the note that is the folder's own page (set to null when that note is purged), and `position`, a key of
  the order people gave, to `knowledge_folders` and `knowledge_files`. All three are empty for what was there. A page for named people closes what is below it:
  `hidden_knowledge_files_of` follows the folders of such pages, the new policy `limited_people` on `spec_documents` closes the
  documents of the files that somebody may not read (`hidden_knowledge_documents`), and `hidden_pages_in` says how many such pages are
  right in a folder. `area_hidden_files_of` keeps its rule and answers at once for who has no part of a project, which every question
  about knowledge files asks: 5 ms less for each. Expand only.
- `0448_knowledge_pages_in_pages_index.sql` builds the unique index of `page_id` `concurrently`: a note is the page of one folder.
- `0449_finding_offers.sql` (RVW-4, [comments.md](../specs/comments.md#take-the-offered-change)) adds to `spec_comment_threads` the
  suggestion that settled a finding (`settled_by`), to `spec_suggestions` what undoes an accepted change (`undo`), and to `users`
  whether they accept an offered change at once. Expand only.
- `0450_test_data.sql` (OLD-8, [../specs/test-data.md](../specs/test-data.md)) adds four tables on the tenant convention:
  `test_data_sets` (a set of test data: how it was made, how far it is, its plan and seed, or what its uploaded columns hold and what
  was decided for each), `test_data_files` (the uploads, for as long as they are there), `test_data_tables` (the finished tables: columns,
  how many rows, and where in the object storage they start) and `test_case_data` (which rows a test case uses). No row of a table is in
  the database, so none is in its backups. Expand only.
- `0451_studio_judges.sql` (QUA-1, [Judges](../agents/judges.md#the-library-of-the-organisation)) adds, on the tenant convention, `studio_judges` and
  `studio_judge_versions`: the judges that an organisation writes once for all its projects; `studio_judge_answers`: answers that people
  mark, their texts encrypted with the organisation's key; and `studio_judge_measurements`: what a judge said to them in a connected
  Runtime, with the reasons encrypted. `studio_runtime_orders` takes the kind `judge`. Expand only.
- `0452_skill_proposals_decided.sql` (LRN-5, [skills.md](../specs/skills.md#deciding-about-a-proposal)) keeps with a proposal of **Improve our
  skills** what became of it: the versions of the skill with and without the change, what accepting it made, whom it was sent to, and how
  often the same was seen again (`helped`). `skill_learning_runs.checks` names the accepted proposals that a run looks at for that, and the
  new table `skill_proposal_recommendations` (tenant convention, `area_limit`) says who recommended one. Expand only.
- `0453_skill_try_jobs_index.sql` builds the partial index `agent_jobs_skill_try_idx` concurrently: the agent jobs that tried a proposal on old
  questions. The questions and answers are in the report of each job.
- `0455_work_item_run_steps.sql` ([run-in-cloud.md](../specs/run-in-cloud.md)) adds what everybody can follow of a cloud run:
  `work_item_run_steps`, one row for each of its six steps in each round (how it stands, its times, counts and cost), and
  `work_item_run_changes`, what a person asked to be changed, which begins a round. Both on the tenant convention with `area_limit`,
  and gone with their run. `work_item_runs` gets `round` and `steps_at`. A run without rows has no steps. Expand only.
- `0456_studio_project_locks.sql` (ORG-4, [locks](../agents/project-locks.md)) adds two tables on the tenant convention, with `project_access`:
  `studio_project_locks`, a row for each time that somebody locked a project of Studio, a folder or a file of it, with the reason and the end, at
  most one open row for a path; and `studio_unlock_asks`, who asked to unlock, once for each lock, which goes with the end of the lock and
  with the membership. Expand only.
- `0457_rule_verdicts.sql` (OLD-3, [../specs/rule-verdicts.md](../specs/rule-verdicts.md)) adds two tables on the tenant convention, with
  `area_limit`, for the rules that agents read beside their code. `rule_verdicts`: a rule of a run, of a document that an area proposed or of
  one of the project, with its words, the lines it rests on (their places and a digest of what they say, never the code), each text
  that it had with what a reader said of it, and what is to happen with it. `rule_verdict_jobs`: the agent jobs, with the rules each reads.
  `recovery_runs` gets `kind` (`write`, or `check` for a run that only checks), and `recovery_documents` gets `rules_from`, the proposal whose
  rules were taken. Everything goes with the run, the document and the project; people are set to null. Expand only.
- `0459_line_tests.sql` (WRK-3, [../specs/tests.md](../specs/tests.md#tests-in-a-work-item)) adds two tables on the tenant convention, with
  `area_limit`: `test_case_item_lines` (which line of an item's Done when a test case checks, known by the line's words; a row goes with
  the link between the case and the item) and `work_item_ticks` (who ticked which line, in which words, when). Expand only.
- `0460_studio_sent_packages.sql` (OPN-1, [../agents/build-server.md](../agents/build-server.md)) adds `studio_projects.sent_version`: the version
  that has exactly the files that a program sent last. As long as it is the newest one, the next package takes its place without a question;
  null when no program sent one, or when changes of others went into it. Expand only.
- `0461_spec_decision_undos.sql` (LIV-5, [../specs/suggestions.md](../specs/suggestions.md#undo-a-decision)) adds `spec_decision_undos` on the tenant
  convention, with `area_limit` and `private_area`: for each decision of a person on suggestions, the text at the places that it changed
  as it was and as it is, and the sources that waited with them, so that this person can undo it. The hourly job `privacy.retention`
  deletes a row a day after its decision. Expand only.
- `0462_review_walk.sql` (RVW-5, [comments.md](../specs/comments.md#go-through-them-one-question-at-a-time)) adds three tables on the
  tenant convention, with `area_limit` and `private_area`. `spec_review_questions`: the question that an agent wrote for a finding, with
  its answers and the passage they fit, one for each finding. `spec_review_walks`: which findings of a document are gone through, in which
  order. `spec_review_passes`: what somebody skipped, asked somebody about or answered with a comment. `spec_suggestions` gets
  `settles_thread_ids`, the other findings that an answer settles. Everything goes with the document; people are set to null, and what
  somebody skipped goes with them. Expand only.
- `0463_studio_map_numbers.sql` (DAT-4, [../agents/questions.md](../agents/questions.md)) lets the business map hold numbers with one meaning, and entries
  that wait alone because they say who sees which rows.
- `0464_difference_work.sql` (DFT-4, [../specs/drift-checks.md](../specs/drift-checks.md#what-follows-from-an-answer)) adds to `drift_differences` what
  a decision sets in motion: the bug that was made of it last, the agent job that suggests what the documents have to say, why no such job
  could start, and what opened the difference again last. Expand only.
- `0465_difference_work_index.sql` builds the indexes of that job and that bug `concurrently`.
- `0466_feedback_alarms.sql` (BTN-4, [../specs/feedback.md](../specs/feedback.md#alarms-from-production)) adds two tables on the tenant convention,
  with `area_limit`. `feedback_alarm_addresses`: the address a project's monitoring posts its alarms to, of whose secret only the SHA-256
  is kept. `feedback_alarms`: a row beside each `feedback_items` row that is an alarm, with the mark that makes two alarms the same, whether
  it goes on, how often it came in each of the last 60 minutes, and what was merged shortly before it began. `feedback_items` takes the source
  `alarm` and the submitter `monitoring`. Everything goes with the item and the project; who made an address is set to null. Expand only.
- `0467_work_item_run_tries.sql` (CWK-4, [../specs/run-in-cloud.md](../specs/run-in-cloud.md#how-your-application-is-started)) adds `work_item_run_tries`
  on the tenant convention, with `area_limit`: how the change of a cloud run was tried out in the running application, the last time of
  each round, with a result, a sentence and the second of the recording for each "Done when" line; gone with its run. Expand only.
- `0468_studio_tables_orders.sql` (DAT-4, [../agents/connect-studio.md](../agents/connect-studio.md)) adds the order `tables`: a connected Runtime lists,
  drafts and checks what is in a test database.
- `0469_work_item_run_steps_left.sql` (CWK-3, [../specs/run-in-cloud.md](../specs/run-in-cloud.md#the-second-agent-checks)) adds `left_over` and
  `told_key` to `work_item_run_steps`: on the row of the step `check` of each round, what the second agent's checks left for the person, and which
  of it the pull request says. Expand only.
- `0470_studio_assistant_proposals.sql` (CNX-12, [../agents/assistant.md](../agents/assistant.md#when-a-step-needs-a-system-that-is-not-there)) adds
  `studio_chat_messages.proposals`: the systems that Studio's assistant proposed for sentences of the person. Expand only.
- `0471_agents_at_work.sql` (SHL-4, [../specs/getting-started.md](../specs/getting-started.md#agents-at-work)) adds triggers on the seven tables that say what an
  agent does (`work_item_runs`, `work_item_run_steps`, `automation_runs`, `recovery_runs`, `recovery_areas`, `agent_jobs`,
  `spec_agent_chat_messages`). They tell `agents_at_work` that the list of a project changed, never what: only when the state or the step is
  another one, not for each word of an answer. No table changes.
- `0472_agents_at_work_index.sql` (SHL-4) adds two indexes to `automation_runs`: what ended lately, and what waits for a decision.
- `0473_comment_checks.sql` (RVW-6, [comments.md](../specs/comments.md#ask-the-agent)) lets a person ask the agent whether a comment is
  right. `spec_comment_threads` gets `asked_by`, `asked_at` and `asked_job` (who asked, when, and the job that looks at it; empty again
  once its answer is written), `asked_problem` (why that job left no answer) and `offer_by` (which comment of the thread offers its
  change). `spec_comments` gets `verdict` (`right`, `not_right` or `cannot_tell`: the comment is such an answer), `read_places` (the
  documents, files and code it rests on, at most 6) and `might_know` (the person who might know). People are set to null. Two checks,
  added `not valid` and then validated. Expand only.
- `0474_theme_lives.sql` (FDB-3, [../specs/feedback.md](../specs/feedback.md#when-it-is-live)) adds three tables on the tenant convention, with
  `area_limit`. `feedback_theme_lives`: each time a feedback theme was live, since when, what says so, the version, what was sent to the people
  who wrote, and how it ended; one row at most has no end. `feedback_told`: each person who was told, by email or in Nexgile, and what became
  of it, without a name or an address. `feedback_told_items`: the reports that this answered; two unique indexes keep a report answered once
  for a theme, and as a whole only once. `feedback_forms.tell_by_itself` lets the message go out without a person, and an answer of
  `feedback_theme_answers` other than Not now may be `returned` too. Rows go with the theme, the item and the project. Expand only.
- `0475_old_spec_differences.sql` (OLD-4, [../specs/old-specs.md](../specs/old-specs.md)) says of each row of `old_spec_findings` of which kind the
  difference is (`difference`), the page, what the old spec says nothing about, the largest amount of money, and by which sentences it is
  known again (`old_keys`, `now_keys`: digests); rows of before get the kind that their words suggest. It adds two tables on the tenant
  convention with `area_limit`. `old_spec_rules`: a rule of the code that was looked for in the old specs of a comparison, and the sentence
  that says the same; it goes with the comparison, the rule and that file. `old_spec_decisions`: what a person said of a difference, kept by
  the sentences of both sides and not by a finding, so that it holds after another comparison. It has no word of an old spec; people, the
  rule, the document, the open point and the bug are set to null. `knowledge_chunks.page_starts` says where in a passage the pages after its
  `page` begin, so that a sentence has a page of its own; null for a file that was read before this. Its check is added `not valid` and
  validated afterwards. Expand only.
- `0476_org_units.sql` (ORG-3, [units](../agents/units.md)) adds units inside an organisation on the tenant convention: `org_units`, a tree of at most
  four levels with the way down to each in `path`, and `org_unit_people`, what a person or a group may do in one and below it. A project of Studio, a
  Runtime, a shared text and an entry of the app store get `unit_id`; empty: the whole organisation, as everything that is there. The restrictive
  policies `unit_access` hide what belongs to a unit from a person who does not see it (`org_units_shut()`), and `studio_projects_shut()` and the
  functions beside it ask for the unit of a project too. Expand only.
- `0477_org_units_indexes.sql` (ORG-3) indexes what belongs to a unit, on each of the four tables. Expand only.
- `0478_difference_people.sql` (DFT-5, [../specs/drift-checks.md](../specs/drift-checks.md#who-is-asked)) adds to `drift_differences` why its person was
  found (the page, since when, or who handed it over with which line) and since when it waits, and to `spec_projects` its time zone and after how
  many working days others are asked too. `drift_difference_asks`: who was asked too, why, and when they were told; gone with the difference and
  when the days begin again. Expand only.
- `0479_difference_people_index.sql` builds the index of who handed a difference over `concurrently`.
- `0480_skill_uses.sql` (LRN-2, [skills.md](../specs/skills.md#how-often-a-skill-is-used)) adds `spec_skill_uses` on the tenant convention,
  with `area_limit` and `private_area`: one row for each answer, agent job and test run that had a skill of the project. The uses stay when
  the chat, the job or the skill is deleted; the person is set to null, and the daily job `specs.purge` deletes a row after 400 days. The
  answers that recorded their skills are counted once by the migration. Expand only.
- `0481_studio_tries_step.sql` (SBX-2, [try a draft](../agents/try-a-draft.md#one-step-with-code-alone)) lets a try be one of a single step:
  `studio_tries.start_kind` takes the word `step`, and the new column `start_step` names the step in the workflow of `start_id`. Expand only.
- `0482_difference_checks_asked.sql` (DFT-6, [drift-checks.md](../specs/drift-checks.md)) adds `checks_asked_at` to
  `spec_project_repositories`: when a person last answered the offer to be told of differences while the repository was connected, so that the
  offer comes once for each repository. Expand only.
- `0483_feature_designs.sql` (MAP-4, [features.md](../specs/features.md#how-a-feature-works-inside)) gives each feature one lasting design:
  `spec_documents.design_scope` may be `feature`, and `design_feature_id` says which feature (one live design each; null again when
  the feature is deleted for good). `spec_design_updates` holds what the finish of a spec did to a design: queued, started as an
  agent job, or not updated and why; it goes with the spec and the design. `area_tree` and `area_limit` of `spec_documents` count a
  feature's design to the parts of a project that have the feature. Expand only.
- `0484_feature_design_indexes.sql` builds the two indexes of `design_feature_id` concurrently: one live design for each feature, and the
  foreign key's.
- `0485_agent_chat_continued.sql` (LIV-6, [../specs/ask-the-agent.md](../specs/ask-the-agent.md#going-on-in-a-new-chat)) adds to
  `spec_agent_chats` `continued_from`, the chat that a chat goes on from (null once that one was deleted), and `continue_offered_at`,
  when its person answered the offer to go on in a new one; and to `spec_agent_chat_messages` `is_summary`, the question and the answer
  that make the summary with which such a chat begins, and `edited_at`, when the person corrected it. Expand only.
  `0486_agent_chat_continued_index.sql` indexes `continued_from`, outside a transaction.
- `0487_rule_samples.sql` (OLD-5, [../specs/rule-checks.md](../specs/rule-checks.md#how-sure-can-we-be)) adds five tables on the tenant convention
  with `area_limit`. `rule_samples`: one draw of the rules of an old system, with its seed, its goal and how it ended. `rule_sample_layers`: the parts that
  each have their share of it. `rule_sample_rules`: the drawn rules in their order, with the words they had; never changed. `rule_sample_people`: who
  grades, and the rule each has before them. `rule_sample_grades`: every answer; one that was changed keeps its row with `replaced_at`. All go with the
  project. The rule, its feature, the check and the people are set to null, a grader's row goes with the account. Expand only.
- `0488_knowledge_deletions.sql` (KNW-2, [../specs/knowledge.md](../specs/knowledge.md#delete-and-bring-back)) adds `knowledge_deletions` on the
  tenant convention, with `area_limit` and `private_area`: a row for each page, folder or file that was deleted with everything below it, with
  the folders that went with it, until it is brought back or 30 days are over. `knowledge_files.deletion_id` and `deleted_from` say to which one a
  file belongs that is `deleted` meanwhile, and what its row said before. Both are null for every other file; their constraints are
  added `not valid`, then validated. Expand only.
- `0489_knowledge_deletions_index.sql` is the partial index of `deletion_id`, built concurrently.
- `0490_do_not_touch.sql` (MAP-5, [../specs/oddities.md](../specs/oddities.md#do-not-touch)) adds `open_point_code.gone_at`, since when a push
  left nothing of the lines of an oddity, and `drift_differences.open_point_id`, the oddity that somebody made of a difference with "it must
  stay". The history of an open point takes the words `code_changed` and `code_gone`. Expand only.
- `0491_do_not_touch_index.sql` builds the index of that foreign key and the one of what stays until a date, `concurrently`.
- `0492_org_unit_rules.sql` (ORG-3, [rules from above](../agents/units.md#rules-from-above)) adds `org_unit_rules`: what holds in a unit and below it, or in the whole
  organisation, each time somebody wrote it. The newest set of a place and a layer holds. Whoever sees the unit reads it. Expand only.
- `0493_run_films.sql` (CWK-5, [../specs/run-in-cloud.md](../specs/run-in-cloud.md#how-your-application-is-started)) adds two tables on the tenant
  convention, with `area_limit`. `work_item_run_films`: the film of the last try of each round of a cloud run, with what was done and when, its stored video
  (`video_id`, null again once the days of the project are over) and the unguessable part of the address of the picture in a pull request.
  `work_item_run_film_pictures`: its pictures, one for each result. Both go with the run; the job `handoff.films.sweep` deletes the files. Expand only.
- `0494_feedback_connect.sql` (BTN-3, [../specs/feedback.md](../specs/feedback.md#connect)) adds to `feedback_senders` how its button
  looks (`look`), when its first message came (`first_heard_at`, for a sender that was heard from before the oldest message that is still
  there), and the work item that was made of it for an agent. `feedback_tests`, on the tenant convention with `area_limit`: messages that a
  button marked as a test, kept apart from the feedback and deleted by the hourly job `feedback.tests_sweep` a day after they came.
  `feedback_mail_addresses`: a project's address for emails that become feedback; the emails themselves are counted in `knowledge_mails`.
  `feedback_items` takes the source `email`. Expand only.
- `0495_work_item_label_starts.sql` (CWK-6, [../specs/automations.md](../specs/automations.md#build-it)) adds `work_item_label_starts` on the
  tenant convention, with `area_limit`: one row for each time the label of an automation that builds items was put on an item, who put it on,
  whether it waits for a place, runs, was refused or is over, and why. A partial unique index lets one label at a time start an item; the
  event that put the label on is written once for each automation, so that a job that runs twice starts nothing twice. Rows go with the item,
  the automation or its run, and 90 days after the label was put on. `tracker_links.labeled_by` says which account of the tracker put which
  label on the ticket, as its message said, until the ticket is read. An automation may start with the label (`work_item_labeled`). The
  checks are added `not valid` and validated afterwards. An open page hears of a change of a row as of other work of agents (`agents_at_work`).
  Expand only.
- `0496_work_item_runs_automation_index.sql` (CWK-6) indexes the runs in the cloud by the automation's run they belong to, `concurrently`.
- `0497_drawings.sql` (KNW-5, [clickable-designs.md](../specs/clickable-designs.md)) adds three tables on the tenant convention, with
  `area_limit`: `spec_drawings` (a clickable design or slides of a project, of a document or of a requirement in it, with which it goes),
  `spec_drawing_versions` (each one a whole page of at most 2 MB, with what the agent drafted and nobody kept yet) and
  `spec_drawing_comments`. A guest who was given the document sees its drawings and the versions that were kept, and no comments. Expand
  only.
- `0498_meeting_points.sql` (KNW-4, [knowledge.md](../specs/knowledge.md#what-a-meeting-decided)) adds `spec_meeting_readings`, one for a file and
  a project, and `spec_meeting_points`, what an agent found in it with the words it rests on and what became of it. Tenant convention, with
  `private_area`, `area_limit`, `kept_from_model` and `source_readers`: whoever may not open the file reads neither. Both go with the file.
  `spec_project_phases.note` is what a meeting said about a phase's time, and `spec_projects.speaker_names` whether a card names who said it.
  Expand only.
- `0499_word_changes.sql` (OLD-6, [../specs/terms.md](../specs/terms.md#change-a-word-everywhere)) adds three tables on the tenant convention with
  `area_limit`. `word_changes`: one change of words in the rules of a project, with what was asked for, how far it is and what it may cost; at most one
  of a project is under way (`word_changes_under_way_idx`). `word_change_texts`: every rule, name and test case that it is about, with its words before
  and after, so that all of it can go back. `word_change_jobs`: what was asked of which agent job. All go with the project; the rule, the document, the
  test case, the suggestion and the people are set to null. Expand only.
- `0500_studio_files_of_any_kind.sql` (LIB-2, [../agents/skills.md](../agents/skills.md)) lets `studio_files` hold files that are no text, as bytes
  behind a mark, each up to 1 MB. Expand only.
- `0501_release_criteria.sql` (SHL-5, [measurements.md](../specs/measurements.md#results)) adds `criteria_count` and `criteria_passed` to
  `spec_releases`: how many acceptance criteria a frozen release had and how many of them had a passed test at that moment. The first person
  who asks for the results writes them, or the job `specs.release_criteria.catch_up`; until then both are null. Expand only.
- `0502_page_alerts.sql` (PGE-6, [../specs/checks.md](../specs/checks.md#alerts-beside-a-page)) adds `spec_alert_answers` on the tenant convention, with
  `area_limit`, `private_area` and `own_only`: what people said to an alert beside a page ("Not now" with its reason, for themselves or for everybody, or
  whom they told), with the ids of what it was about. The alerts themselves are stored nowhere. `spec_documents.text_changed_at` is when a text was last
  written, null for one of before. Expand only.
- `0503_model_words.sql` (CWK-7, [organisation-ai.md](organisation-ai.md#models-for-hard-and-for-simple-work)) adds what stands behind the
  words Recommended, Strong and Quick (`org_ai_policies.model_words`, with a version of its own), the word of a work item, of a cloud run
  and of an automation's agent job (`model_word`), the models that a run was started with (`work_item_runs.models`) and those that did
  each of its steps, with what each cost (`work_item_run_steps.models`). Expand only.
- `0504_spec_export_knowledge.sql` (KNW-2, [../specs/knowledge.md](../specs/knowledge.md#knowledge-in-an-export)) adds `include_knowledge` to
  `spec_exports`: whether the pages of Knowledge go with an export to a repository. False for every export of before. Expand only.
- `0505_studio_content_rules.sql` (SAF-1, [content-rules.md](../agents/content-rules.md#in-studio)) adds
  `studio_content_rules`, on the tenant convention: one row for each version of the content rules of an organisation, with who wrote, asked for,
  approved and signed it. The rules and the signed file are encrypted with the organisation's key. At most one version is open. Expand only.
- `0506_old_system_files.sql` (OLD-7, [../specs/publish-old-system.md](../specs/publish-old-system.md)) adds two tables on the tenant convention with
  `area_limit`. `old_system_publications`: one publishing of an old system, with what was chosen, how much is in it, its number and what is different
  from the one before; ids and counts, never a rule's words. `file_ids` has the handbook files that are quoted, and with one of them its files go.
  `old_system_publication_files`: its files (objects of class `old_system_file`), for 30 days. Both go with the system and the project; who asked is set
  to null. `old_systems.names_in_files` says whether files name people. Expand only.
- `0507_studio_case_tests.sql` (QUA-3, [case tests](../agents/case-tests.md)) adds `studio_case_tests` on the tenant convention, with `project_access`:
  the tests out of real cases that the connected Runtimes propose for a project, each with its file, the release with which the case ran, and what a
  person decided about it. The id is the Runtime's own, so that the same one can come twice. Expand only.
- `0508_studio_try_pins.sql` (FLW-10, [try a draft](../agents/try-a-draft.md#pinned-answers)) adds `studio_try_pins`, on the tenant convention with
  `project_access`: an answer that a step or a system gave in a try, for the next tries of a person or of everybody in the project, encrypted
  with the organisation's key. One's own go with the membership, and all of them 90 days after the last try that had them. `studio_tries.pins`: with
  how many of them a try began. Expand only.
- `0509_document_summaries.sql` (PGE-7, [../specs/one-page-summary.md](../specs/one-page-summary.md)) adds `document_summaries` on the tenant
  convention, with `area_limit` and `private_area`: which product documents are one-page summaries, of what, the ids of what their statements rest
  on with a hash of each as it was, and who said that the page is right, of which text. It goes with its document. Expand only.
- `0510_studio_test_numbers.sql` (QUA-6, [the trend over all versions](../agents/test-report.md#over-all-versions)) adds `studio_test_numbers` on the tenant
  convention, with `project_access`: what every test report of a project comes down to, and which tests began to fail or to pass with it. The rows
  stay when `studio_test_reports` lets go of the report, so nothing refers to it. Studio fills in the reports of before when somebody looks at the
  trend. Expand only.
- `0511_arriving_meetings.sql` (KNW-6, [../specs/meetings-arrive.md](../specs/meetings-arrive.md)) adds three tables on the tenant convention.
  `meeting_choices`: which meetings of a person come to a project, and when they said that everybody in them knows it. `meeting_arrivals`: what
  became of each meeting that a choice was for. Both show the app only the rows of the person who asks (`own_rows`, with the setting of the private
  areas). `knowledge_meetings`: the meetings of a source, with `area_limit`, as `knowledge_threads` has the threads. New columns of
  `connected_system_people` say when somebody's meetings are looked for. Expand only.
- `0512_studio_skills.sql` (LIB-2, [../agents/skills.md](../agents/skills.md)) makes the library of skills out of the shared texts of 0393: a version can
  have files beside its text (`studio_text_files`) and waits until a second person approved it, a skill has somebody who answers for it, and can be for some
  projects only (`studio_text_shares`). Expand only.
- `0513_studio_try_chats.sql` (CHT-6, [try a draft](../agents/try-a-draft.md#talk-with-an-agent)) adds to `studio_tries` which conversation a message
  to an agent belongs to (`chat_id`, the id of the first try of its first message), the number of the message in it (`chat_turn`) and the first
  words for the list (`chat_title_encrypted`, with the organisation's key). Empty for every other try. Expand only.
- `0514_studio_try_chats_index.sql` adds the index `studio_tries_chat_idx` for them, built while the table is in use.
- `0515_studio_rounds.sql` (QUA-4, [simulated users](../agents/simulated-users.md#start-a-round-in-studio)) adds `studio_rounds` and `studio_round_talks` on the
  tenant convention, with `project_access`: rounds of simulated users with an agent of a draft, each beside its row in `studio_runtime_orders`, and
  the conversations of each round, encrypted with the organisation's key, with what a person says of one in place of the judge. They go with the
  order after 30 days. `studio_runtime_orders.kind` takes `simulate`. Expand only.
- `0516_studio_rule_examples.sql` (SAF-2, [../agents/content-rules.md](../agents/content-rules.md#examples-that-must-stay-right)) adds `studio_rule_examples`, on the
  tenant convention: a text that must stay right when somebody changes the content rules, and what has to become of it, encrypted with the organisation's key.
  `studio_content_rules.examples_*`: how they were when a version was approved, and why it was approved all the same. The orders for a Runtime get the kind
  `text`. Expand only.
- `0518_studio_class_cases.sql` (FLW-6, [Are the scores right?](../agents/scores.md#are-the-scores-right)) adds, on the tenant convention,
  `studio_class_cases`: cases of a step that decides between classes, with the class that a person called right, their texts encrypted with the
  organisation's key; and `studio_class_measurements`: which class and which score a model gave them in a connected Runtime, with the reasons
  encrypted. Both go with their project. `studio_runtime_orders` takes the kind `classify`. Expand only.
- `0519_studio_fields_orders.sql` (CNX-8, [../agents/connect-studio.md](../agents/connect-studio.md#the-fields-of-the-company)) adds the order `fields`:
  a connected Runtime says which fields the records of the company have in one of its systems. Expand only.
- `0520_user_tours.sql` (LIB-5, [../agents/tours.md](../agents/tours.md)) adds `user_tours`, a person's table: which short tours of Studio they were
  offered, and where they left one. Expand only.
- `0521_studio_trials.sql` (HST-1, [a Runtime for trials](../agents/trial-runtime.md)) adds `studio_trials`, `studio_trial_passes` and `studio_trial_calls` on the
  tenant convention: the trial that an organisation has, from the press to the proof of its end, with the keys of its machine encrypted with the organisation's
  key; the SHA-256 of what lets a browser in; and what a call of a model that is under way costs at most. `studio_trials_open()` says how many there are in
  the whole installation. Expand only.
- `0522_feedback_refused.sql` (QAL-1, [../specs/feedback.md](../specs/feedback.md#connect)) adds `refused_from` and `refused_at` to
  `feedback_senders`: the web address that tried last to send with the sender's key and is not on its list. Expand only.
- `0523_studio_improve.sql` (QUA-5, [better from what went wrong](../agents/improve.md#in-studio)) adds, on the tenant convention with `project_access`,
  `studio_wrong_looks` and `studio_improvements`: a look at what goes wrong most in the real work of an agent, and a change that a connected Runtime
  tries for one group of it, each beside its row in `studio_runtime_orders`, with which they go after 30 days. `studio_improve_decisions`: which change a
  person took over or refused, and why. It stays with the project, because what was refused does not come back. What is about a group is encrypted with the
  organisation's key. `studio_runtime_orders.kind` takes `groups` and `improve`. Expand only.
- `0524_studio_all_runtimes.sql` (OBS-5, [../agents/all-runtimes.md](../agents/all-runtimes.md)) adds `studio_runtime_areas` on the tenant convention:
  what waits for people in an area of a connected Runtime, and what is left of its budget. `studio_runtime_numbers` gets what judges said of a day
  and which numbers the Runtime keeps back, `studio_runtimes` which it keeps back now. Expand only.
- `0526_studio_orders_by_runtime.sql` (CNX-2, [../agents/models.md](../agents/models.md#whose-tests-have-to-run-again)) adds `by_runtime` to
  `studio_runtime_orders`: somebody at a Runtime asked for these tests, so nobody of the organisation started them. Expand only.
- `0527_studio_trial_releases.sql` (HST-2, [a release in the trial](../agents/trial-runtime.md#from-a-release-to-the-first-answer)) adds `studio_trial_releases`: which
  release somebody sent to the trial, how far it is there, and what it needs. It goes with the trial, the release and the project. Expand only.
- `0528_suggestion_accepted_text.sql` (QAL-1, [../specs/suggestions.md](../specs/suggestions.md)) adds `accepted_text` to `spec_suggestions`: the words
  of an agent's suggestion as they were accepted, when a person had changed them before. `after_text` stays what the agent proposed. Expand only.
- `0529_org_unit_rules_reason.sql` (FIN-3, [rules from above](../agents/units.md#rules-from-above)) adds `reason` to `org_unit_rules`: why somebody wrote this set, in
  their words, at most 200 characters. Null for every set before it, and when nobody said anything. Expand only: a new column.
- `0530_studio_release_offers.sql` (FLW-5, [other packages](../agents/other-packages.md#in-studio)) adds `offers` to `studio_releases`: which
  flows and agents a signed release lets other packages use, with the shape of what they take and give. Null for a release that offers nothing.
- `0531_studio_map_examples.sql` (DAT-6, [../agents/questions.md](../agents/questions.md#examples-of-right-answers)) lets the business map hold examples of right answers.
- `0532_projects_left.sql` (QAL-2, [notifications.md](notifications.md#the-in-app-api)) adds the function `spec_projects_shut_to`: the private projects
  that a person has no role on, so that their inbox leaves out what they cannot open. Expand only: a new function.
- `0533_feature_rule_read_text.sql` (QAL-2, [../specs/rule-evidence.md](../specs/rule-evidence.md#when-a-rule-was-changed-and-the-code-was-not)) adds
  `read_text` to `feature_rules`: what a rule said when its lines of code were named, once it says something else. Expand only.
- `0534_recovery_run_area_max.sql` (QAL-2, [../specs/old-systems.md](../specs/old-systems.md#starting-the-steps)) adds `area_max_usd` to `recovery_runs`: the
  most that one area may cost, when somebody said what all steps of an old system may cost together. Expand only.
- `0535_studio_runtime_console.sql` (OBS-5, [../agents/all-runtimes.md](../agents/all-runtimes.md#from-a-number-to-its-runs)) adds `console_address` to
  `studio_runtimes`: where the Console of a Runtime is, when its settings let Studio know it. Expand only.
- `0538_studio_runtime_proofs.sql` (SAF-8, [sets of rules for laws](../agents/rules-for-laws.md#what-proves-a-rule)) adds `proofs` to
  `studio_runtime_areas`: how many events of each kind the record of an area holds that prove a rule of a ready set, as the Runtime told it last. Expand only: a new column.
- `0539_studio_signed_again.sql` (CNX-2, [../agents/studio-releases.md](../agents/studio-releases.md#sign-the-same-files-again)) adds `again_of` and
  `signed_again_at` to `studio_releases`: the files of a release are signed once more with the report of newer tests, and the one before gets the state `replaced`.
- `0540_studio_text_proposed.sql` (LIB-3, [Shared texts](../agents/shared-texts.md#for-new-projects)) adds `proposed` to `studio_texts`: whether the
  organisation proposes the text for new projects, and whether their agents read it always or when they need it. No row is changed.
- `0541_difference_change.sql` (QAL-2, [../specs/drift-checks.md](../specs/drift-checks.md#who-changed-the-code)) adds to `drift_difference_places` the
  commit that gave the lines of code their words, who wrote it, what they said about it and when, and the words this was looked up for.
- `0542_invitation_start_document.sql` (QAL-1, [organisations-and-roles.md](organisations-and-roles.md#what-they-see-first)) lets an invitation name a
  document of a project as what the person sees first (`start_kind = 'document'`), beside a spec and an agent. Expand only.
- `0543_studio_answer_marks.sql` (DAT-6, [../agents/questions.md](../agents/questions.md#was-that-right)) adds `studio_answer_marks`, on the tenant convention with the policy
  `project_access`: whether an answer of a try was right, who said it, which numbers or tables it is about, and as JSON encrypted with the organisation's key the question, the query and
  what the person wrote. `studio_tries.examples`: which examples of right answers the answer of a try followed. Expand only: one table, and a column with a default.
- `0544_studio_given.sql` (LIB-4, [../agents/given-projects.md](../agents/given-projects.md)) adds `studio_giving`, `studio_given_projects`,
  `studio_given_versions` and `studio_given_reports`: what an organisation gives to others, each version with its files, what was decided, and what
  somebody reported. Row-level security keeps them to their own organisation, as everywhere. Another one reads through four functions
  (`studio_given_shown`, `_files`, `_writers`, `_origin`), and they return only versions that a person at Nexgile has approved. It adds `given_id` to
  `studio_project_origins`, and two checks that let it in. Expand only.
- `0545_chat_repositories_not_read.sql` (QAL, [../specs/ask-the-agent.md](../specs/ask-the-agent.md)) lets `spec_agent_chat_messages.repositories_not_read`
  hold all 200 repositories of a project instead of 20. Only wider: the release before it writes at most what the old check let through.
- `0546_guest_looked_after.sql` (SGN-10, [../specs/guests.md](../specs/guests.md)) adds the function `guest_looked_after` and asks it in
  `guest_project_people`: a guest of a project also sees the name of an Owner or Admin of the organisation who was given something there.
  The policy `area_limit` of `work_item_ticks` shows a tick with its item, also to a guest of the whole project. Expand only.
- `0547_former_names.sql` (QAL, [../specs/getting-started.md](../specs/getting-started.md#rename-delete-and-restore-a-spec-or-a-document)) adds
  `spec_documents.former_names` and `spec_projects.former_keys`: what a feature, a design, a product document or a skill was called in its address
  before, and the keys that a project had, 20 at most. Expand only: two columns with a constant default, their checks added `not valid` and
  validated afterwards. The release before it does not write them.
- `0548_studio_decision_tables.sql` (FLW-4, [Decision tables](../agents/decision-tables.md#the-library-of-the-organisation)) adds, on the tenant convention,
  `studio_decision_tables` and `studio_decision_table_versions`: decision tables that several projects use, with who answers for each and who
  approved which version. Expand only: two new tables.
- `0551_owner_check_lock.sql` (QAL) lets the check that a project has an Owner lock
  the project's row `for no key update`, no longer `for update`: whoever takes an Owner off a project and whoever writes into it at that moment
  do not wait for each other. Expand only: the body of one function.
- `0552_documents_shared_with.sql` (QAL-1, [notifications.md](notifications.md#the-in-app-api)) adds the function `spec_documents_shared_with`: the
  documents that are shared with a person, so that their inbox has the notices about them, also when the project is shut to them. Expand only: a new function.
- `0553_deleted_below_closed_pages.sql` (KNW-2, [../specs/knowledge.md](../specs/knowledge.md#delete-and-bring-back)) makes `hidden_knowledge_files_of`
  again: a file that was deleted below a page for named people, or together with one, stays closed to everybody else until it is gone for good, with its
  document and its comments. Expand only.
- `0556_begun_with.sql` (QAL-1, [../specs/work-items.md](../specs/work-items.md#when-a-requirement-changes)) adds `work_item_requirement_words`: for
  each criterion that a work item names, what it said when the work on the item began (or, before that, when the item got it), and `changed_at`,
  since when the document says something else. It is worked out when a new text of the requirements is stored, so that no list reads a document.
  `told` is a hash of the words that whoever builds it was told of. The policy `area_limit` shows a row with its item. Items of before have no
  row: they say nothing until somebody begins them again. Expand only.
- `0559_item_words_before.sql` (QAL-1, [../specs/work-items.md](../specs/work-items.md#take-back-what-a-program-changed)) adds the column
  `work_item_events.old_words`: what Purpose, Acceptance or Out of scope said before the change, so that what a program wrote over it can be
  given back. The newest 50 of an item keep it. The routes of the history do not send it. Expand only: a nullable column, empty for the
  changes of before.
- `0560_deletion_of_large_organisations.sql` (QAL, [../runbooks/privacy-requests.md](../runbooks/privacy-requests.md)) lets
  `deletion_requests.targets` hold 64 MB: the volume of each workspace of an organisation with a hundred thousand of them. With the 64 KB of before,
  one with more than about 420 workspaces could not be deleted. Expand only: a wider check.
- `0561_version_text_at.sql` (QAL-1, [../specs/versions.md](../specs/versions.md#restore)) adds the column `spec_document_versions.text_at`: when
  the text that the version holds was written. An automatic version is saved minutes later, and a spec is restored to what its documents said at
  a time. Expand only: a nullable column, empty for the versions of before, which count by when they were saved.
- `0562_history_of_long_values.sql` (QAL, [../specs/work-items.md](../specs/work-items.md)) lets `old` and `new` of `work_item_events`,
  `test_case_events` and `test_bug_events` hold 128 KB instead of 4: a reason of 2,000 characters has 6 KB in Japanese, and the names of 100
  criteria up to 10 KB. Expand only: wider checks, added `not valid` and validated afterwards.
- `0563_views_with_many_filters.sql` (QAL, [../specs/work-items.md](../specs/work-items.md)) lets `query` and `layout` of
  `spec_saved_views` hold 64 KB instead of 16: 50 values for each filter, or 50 folded groups with long names, did not fit. Expand only:
  wider checks, added `not valid` and validated afterwards.
- `0564_sources_of_suggestions.sql` (QAL, [../specs/design-docs.md](../specs/design-docs.md)) lets `source_ref` hold 256 KB in
  `spec_suggestions` and 8 KB in `spec_comments`, `open_points` and `requirement_sources` instead of 2: a suggestion that follows 20 moved
  files remembers the old and the new path of each. Expand only: wider checks, added `not valid` and validated afterwards.
- `0565_org_uses_ai.sql` ([organisation-ai.md](organisation-ai.md#an-organisation-that-uses-no-ai)) adds `org_ai_policies.uses_ai`, true until an owner
  or admin says that the organisation uses no AI, with an index that holds only those organisations. Expand only.
- `0566_places_of_large_changes.sql` (QAL, [../specs/release-fixes.md](../specs/release-fixes.md)) lets `places` of `release_fixes` hold
  8 MB instead of 512 KB: the places of a change that touches a line at ten places in each of two hundred files did not fit, and no later
  change of that release branch was looked at. Expand only: a wider check, added `not valid` and validated afterwards.
- `0567_weekly_pages_of_large_programmes.sql` (QAL, [../specs/programmes.md](../specs/programmes.md)) lets `markdown` of `programme_weeks`
  hold 150,000 characters instead of 20,000: a line for each of 100 projects and 200 planned releases. Expand only: a wider check, added
  `not valid` and validated afterwards.
- `0570_limits_of_units.sql` (BLD-10, [limits over several Runtimes](../agents/units.md#limits-over-several-runtimes)) adds `limits` to
  `org_unit_rules`: what all Runtimes of a unit, or of the organisation, may use together, for an hour, a day, a week, a month or a time that
  rolls. `studio_limit_shares` holds how each of them is divided between the Runtimes. A row outlives its Runtime, because one that was removed
  works on with its last share: it goes when the time of the limit is over, or after 32 days. Expand only: a new column and a new table.
- `0571_org_studio_parts.sql` (RDY-1, [the new parts of an organisation](../agents/new-parts.md#new-parts-of-an-organisation)) adds
  `org_studio_parts` on the tenant convention: which new parts of Studio the Owners and Admins turned on or off, when and why, and which ones they
  ask Nexgile to open. Every instance reads the choices with the rules of the flags. Expand only: a new table.
- `0572_studio_hosted.sql` (RDY-6, [a Runtime hosted by Nexgile](../agents/hosted-runtime.md)) adds, on the tenant convention, `studio_hosted`: a Runtime for
  real work that Nexgile runs for the organisation, from the order to the proof of its end, with its secrets and the key of its door encrypted with the
  organisation's key; `studio_hosted_addresses`: what it may reach; `studio_hosted_domains`: its own name, with the certificate; and
  `studio_hosted_challenges`: what an authority of certificates asks for, for ten minutes. `studio_hosted_open(region)` says how many there are in a region. Expand only.
- `0573_severities_of_judges.sql` (EVA-2, [how bad a finding is](../agents/judges.md#how-bad-a-finding-is)) adds `studio_judge_severities`: one
  row for each judge of the program for which an organisation has other values than those that come with it. A judge of the organisation has
  them in its own file, and a project has its copy in its files. Expand only: a new table.
- `0574_studio_proof_days.sql` (GRD-1, [the report for a time](../agents/rules-for-laws.md#the-report-for-a-time)) adds `studio_proof_days` on the tenant
  convention: of each day of an area of a connected Runtime how many events its record holds that prove a rule of a standard, and the least and the most that
  each of its settings was. `studio_runtime_areas` gets `facts`, how those settings stand now, and `known_since`. Expand only.
- `0575_studio_skill_sources.sql` (BLD-7, [where a skill comes from](../agents/skills.md#from-an-address)) adds `studio_skill_addresses`: from which
  addresses an organisation lets skills come in, `studio_skill_sources`: the repositories that they came from and when somebody looks there next,
  and `studio_skill_follows`: which branch or tag and which folder a skill follows, and what the last look has seen. `studio_text_versions` gets
  `origin`, `origin_sum` and `upstream`: the version that came from the repository last, and its files as they stood there. Skills from a connected
  repository are followed from then on. Expand only.
- `0576_requirement_cases.sql` (DPH-3, [the cases](../specs/templates.md#the-cases)) adds two tables on the tenant convention.
  `requirement_case_lists`: the list of cases that every requirement of a project goes through, or of the organisation (`project_id` null), which each project
  without a list of its own follows; own cases that were deleted are kept beside it, so that one comes back with its id. `requirement_case_states`: how a requirement
  stands with a case (answered by which criteria, asked, not needed and why, missing), what an agent found and what a person said in rows of their own. It stands beside the
  text and follows it as `requirement_scope` does, also into another page of the project (`gone_sha`). Expand only: two new tables.
- `0577_workspace_line.sql` (TIM-4, [the line](workspaces-and-runners.md#the-line)) adds `workspace_line`: one row for each request that needs a
  workspace, from the moment it is asked for until its work is over, with its place in the order of the organisation and the job that goes on with it.
  `runner_capacity` gets `draining`: how many workspaces should stop and still have their machine. Expand only.
- `0578_studio_branches.sql` and `0579_studio_branches_index.sql` (BLD-8, [branches](../agents/branches.md)) add `branch_of` and `branch_name` to
  `studio_projects`: a branch is a project of its own below the main one, so everything that is about one project works for it, and no list or count
  has it. `studio_branches`, on the tenant convention with `project_access`, says from which version it was made, how far it is ahead and behind,
  whether only those who release change it, and whether it may be released. `studio_project_rights` gives a branch the rights of its main one, and a
  trigger keeps its title, unit and access the same. Expand only: two empty columns, a table, functions and indexes. The release before makes no branches.
- `0580_recovery_tree.sql` (WHL-2, [the tree of the product](../specs/recovery-runs.md#the-tree-of-the-product)) adds, on the tenant convention,
  `recovery_features`: the features of the tree of a long recovery run, with their places, sources and differences, and when a person approved
  each; and `recovery_tree_changes`: what people and the agent changed in it, with what was there before for the newest ones. `recovery_runs` gets `tree` (what
  was read, what is no feature, the shared parts), `tree_version`, `model_word`, and the pause `part`. Expand only.
- `0581_requirement_form.sql` (DPH-1, [a requirement in full depth](../specs/features.md#a-requirement-in-full-depth)) adds to `feature_rules` what a line of a
  feature is: `kind` (`rule`, `requirement`, `criterion`), `requirement_id`, the row of the requirement of a criterion, and `has_criteria` of a requirement, whose
  criteria then say what holds. `spec_documents.rules_form_revision` is the revision at which the requirements in full depth of a page were read last. Every row of before
  is a `rule` and keeps its id, its number and its words, so its evidence, checks and tests stay on it. `kind` has no default: a row without one was written by the
  release before, and its page is read again when it has the form. Expand only. `0582_requirement_form_index.sql` builds the index on `requirement_id` while people work.
- `0583_automation_offers.sql` (SWI-1, [../specs/automations.md](../specs/automations.md#offered-at-the-right-moment)) adds three tables on the
  tenant convention, with `area_limit`: `automation_offers`, what a project answered when an automation was offered at its moment, one answer
  for everybody; `automation_offer_views` (`own_only`), which offers a person was shown and since when they know the project; and
  `automation_chances`, the pushes that changed files which pages name while nothing compared the two (ids and a count, no path; 90 days).
  Expand only.
- `0584_run_sources.sql` (SOU-1, [what a run reads](../specs/recovery-runs.md#what-a-run-reads)) adds `recovery_runs.with_sources`: whether the answers of a
  long recovery run may read Knowledge and copied tickets beside the code, `recovery_areas.words`: what the files of an area are about, and the kind `sources` of `recovery_jobs`. `recovery_reads` says which parts of
  which file and which ticket they were given, without a word of them, and `recovery_promises` what these promise and no code does. Both on the tenant
  convention with the limit of areas; a row of a file goes with the file. Expand only.
- `0585_past_work.sql` (PAS-1, [the work that is already done](../specs/work-items.md#the-work-that-is-already-done)) adds six tables on the
  tenant convention, with `area_limit`, for the history of a project's code as a proposal of phases and finished items. `past_work`: the reading, one of each
  project, with its state, its budget and what it cost. `past_work_repositories`: how far each repository was read; the names in its commits are there
  only while it is read. `past_work_sources`: each piece of merged work and each finished ticket, with the item that it is in or the reason why it is not told; its
  texts as they were written are cleared when it is read. `past_work_items`, `past_work_phases`, and `past_work_jobs`: the agent jobs and what each cost.
  Nobody who wrote or merged something is named. Expand only: six new tables.
- `0586_page_depth.sql` (EAS-1 and DPH-6, [how complete a page is](../specs/features.md#how-complete-a-page-is)) adds to `spec_documents`, for a
  requirements document and a feature: `requirement_count`, `criterion_count`, `case_counts` (how often each case is settled, asked and missing), `id_letters`
  (`BAS` of `REQ-BAS-001`), `opening_sentence`, and `depth_revision`, the revision that they were worked out from. An answer to a case sets the last one to
  null, and whoever counts next works the page out again. Expand only; the release before does not know the columns. `0587_page_depth_index.sql` builds the
  index of the documents that are behind while people write.
- `0590_studio_branches_in_git.sql` (BLD-8, [branches in Git](../agents/branches.md#branches-in-git)) adds `start`, `start_commit` and `outside` to
  `studio_git_links`: what a job does first with a branch of the repository, the commit at which it is made there, and, for the main branch alone,
  the branches that the repository has beside those of the project. Expand only: three empty columns.
- `0591_recovery_run_map.sql` (DGN-1, [the map of the system](../specs/recovery-runs.md#the-map-of-the-system)) adds `map` to `recovery_runs`: the parts of the system that a
  long run found in the build files, how far it is with drawing them, and what may be missing; at most 4 MB, no address of a setting in it. `recovery_jobs` takes the
  kind `map`, the answer that looks for the parts which no build file shows. Expand only: the release before writes neither.
- `0592_ready_skill_copies.sql` (BLD-6, [ready skills](../agents/skills.md#ready-skills)) adds no table, only the index `studio_files_ready_idx`: the texts of skills in the
  newest versions of projects whose head says which ready skill they are a copy of. A page that lists the copies reads these rows and no others. Expand only.
- `0593_connection_tries.sql` (SWI-2, [connections tried with a real account](../specs/connection-tries.md)) adds three tables on the tenant convention:
  `connection_tries`, a try of a connection in one organisation, one at a time for each system; `connection_try_steps`, what each of its steps counted and why
  it did not pass; and `connection_refusals`, how often an email or a message of a chat was not taken on a day, and why (30 days). `connection_proofs` is
  global (GLOBAL_TABLES.md): what is left of a try in which every step was seen, without the organisation. Nothing in them is a name, a secret or a text. Expand only.
- `0594_value_changes.sql` (SOU-3, [a changed value](../specs/value-changes.md)) adds three tables on the tenant convention with `area_limit`.
  `value_change_looks`: the text of a page before somebody changed it, for the seconds until the service looks at it. `value_changes`: a value, a name or a
  rule that is another one now; one with the same old and new value is open in a project at a time (`value_changes_open_idx`). `value_change_places`: every
  other place that still has the old one, with what it would say and what became of it. All go with the project and the page; people are set to null. Expand only.
- `0595_studio_mail_designs.sql` (STP-3, [Design of emails](../agents/mail-designs.md)) adds, on the tenant convention, `studio_mail_designs`,
  `studio_mail_design_versions` and `studio_mail_fronts`: how the emails look in which an organisation asks people, each version with its signed file,
  and the pages that may stand in front of ours. Expand only: the release before does not read them.
- `0596_recovery_readings.sql` (WHL-1, [the tree of a run](../specs/recovery-runs.md#how-the-tree-is-made)) adds `recovery_readings` on the tenant convention with
  `area_limit`: the parts of a product that agents read before a long run has its tree, each with its state, its tries, its cost and what the agent found: names,
  sentences and paths, never a line of a file. `recovery_runs` gets `way` (`areas`: cut by folder, `tree`: cut along one tree of features) and `read_at`, and the state
  `reading`; `recovery_areas` gets `branch`: the features that a branch writes and the ones beside it. Expand only: the release before never sees a run of the new way,
  since the switch `specs.full_depth` was off in it.
- `0597_studio_hosted_watch.sql` (RDY-8, [how often a hosted Runtime was there](../agents/hosted-runtime.md#uptime)) adds seven tables on the tenant convention, each below its
  `studio_hosted`. `studio_hosted_looks`: what each place saw from outside, a letter for each minute of an hour. `studio_hosted_days`, `studio_hosted_windows` and `studio_hosted_breaks`: the minutes of a day, the times
  that count neither way, and each break. `studio_hosted_watch`: how far they are worked out, what the Runtime takes beside its limits, and the customer's own address for messages, whose signing secret is encrypted with the
  organisation's key; `studio_hosted_messages`: what is on its way there. `studio_hosted_doors`: who of Nexgile may look inside, and for how long. Expand only: seven new tables.
- `0598_past_work_taken_over.sql` (PAS-2, [the work that is already done](../specs/work-items.md#correct-it-and-take-it-over)) adds `from_past` to `work_items` and
  `spec_project_phases`: taken over from the history of the code, not planned here. `past_work_items` and `past_work_phases` get `version` (each correction raises it) and
  `corrected_at`, the items `taken_out_at`, `taken_over_at` and `work_item_id`, the phases `made_phase_id`. A trigger takes the mark from an item that somebody works on
  again, whoever changed its state. Expand only: columns with a default, or empty, that the release before does not know. `0599_past_work_taken_over_indexes.sql` builds
  their indexes while people write.
- `0600_recovery_report.sql` (WHL-5, [the report of a run](../specs/recovery-runs.md#the-report)) adds `recovery_report_lines` on the tenant convention with
  `area_limit`: what the agent and people said of one line of a report, once for all runs of the project (`same_key`), so that nobody decides a thing twice: what
  it costs when it is wrong, whom somebody asked, and what a person decided. `files` are the files of Knowledge that the line rests on: an export has no row of a line
  from a file that is closed to who asks. `recovery_runs` gets `report`: how the run ended, and how far the agent is with the order. Expand only.
- `0601_studio_findings.sql` (EVA-7, [the improvement begins by itself](../agents/improve.md#it-begins-by-itself)) adds six tables on the tenant convention with
  `project_access`: `studio_agent_watches`, how often the real work of an agent is looked at and how much that may cost in a month, and `studio_watch_months`,
  what it has cost; `studio_findings`, a mistake that comes again and again, with its severity and its state, `studio_finding_days` and `studio_finding_runs`,
  the cases and the runs of each day, and `studio_finding_events`, its history. Sentences and words of people are encrypted with the organisation's key.
  `studio_wrong_looks` and `studio_improvements` say which of these rhythms began them and whether their cost is in the sum of the month,
  `studio_runtime_agents` how many low marks wait. Expand only: new tables, and columns that are empty or have a default. `0602_studio_looks_not_counted.sql` and
  `0603_studio_changes_not_counted.sql` build the two indexes that find what is not in the sum of a month yet. `0625_studio_findings_deletion_indexes.sql`
  builds those by which the deletion of a project finds the days, the history and the months.
- `0604_flags.sql` and `0605_flags_index.sql` (SOU-2, [flags](../specs/comments.md#flags)) add to `spec_comment_threads` what an agent says of a
  difference that it raised with the page it wrote (`flag`), which flag of which proposal it was made from (`raised_from`, unique, so each is made
  once), the marks by which one that was closed is not raised again (`flag_mark`) and the same difference on other pages is found (`flag_place`), and
  whether a person decided that the text stays (`kept`). Expand only; the indexes are built while people go on writing.
- `0606_org_studio_parts_from_start.sql` (RDY-2, [on from the start](../agents/new-parts.md#on-from-the-start)) adds `from_start` to `org_studio_parts`: the organisation
  began with the part when it was made. It is written in that transaction only, so nothing goes on by itself in an organisation that exists. Expand only: a new
  column, false in every row of before.
- `0607_security_findings.sql` (SCN-1, [security findings of the code](security-findings.md)) adds five tables on the tenant convention: `security_findings`, one
  weakness in one repository with its state and the hashes by which it is known again; `security_finding_places`, which source sees it on which branch;
  `security_finding_events`, its history; `security_takes`, each time a source brought what it found (of one that is not about security, `area` says which search it was); and `security_settings`, what an organisation chose. They go
  with the repository. Expand only: new tables.
- `0608_cowork_threads.sql` (DOR-1, [threads that start outside the app](threads-from-outside.md)) adds four tables on the tenant convention:
  `cowork_threads`, one row for each thread that a door started, with who it works for, its door and the key of that door (unique, so that the same
  event starts one thread), its state, question, report, pull request and cost; `cowork_thread_changes`, each state with its time;
  `cowork_thread_messages`, the later messages in their order; and `cowork_thread_files`, what came along. The task, the messages and the files are
  deleted as soon as the runner has them. Expand only: new tables.
- `0609_recovery_run_pages.sql` and `0610_recovery_run_pages_index.sql` (DGN-2, [the pages of the design](../specs/recovery-runs.md#the-pages-of-the-design)) add `page`, `page_key`, `page_name` and `suggested` to
  `recovery_areas`: a page about the whole system that a long run writes after its features is a row there, with the part that it is about and the file name that
  its document gets, so that other pages can link to it before it is written. One index, built while runs go on, keeps one page for a part in a run. Expand only: the release before makes no such row.
- `0612_prq6_person_git_accounts.sql` (PRQ-6, [person-git-tokens.md](../security/person-git-tokens.md)) adds `org_git_settings.commit_identity` (whose
  name stands on commits, `bot` by default) and `commit_identity_required`, the name and the address of a linked GitHub account
  (`user_git_identities.display_name`, `commit_email`), and three tables on the tenant convention: `person_git_accounts`, a person's account at a Git server,
  whose access is encrypted with the organisation's key and there only while the organisation puts its people's names on commits; `person_git_sign_ins`,
  sign-ins that nobody came back from yet; and `git_person_apps`, the OAuth application with which people sign in at a server of the organisation.
  A person reads their own rows of the first also outside of an organisation's transaction, for the export of their data. Expand only: columns that are
  empty or have a constant default, and new tables.
- `0613_a_hundred_files.sql` (EAS-4, [many files at once](../specs/knowledge.md#adding-files)) adds `knowledge_files.added_as`: the name that a file of a chosen folder had there, when another
  folder's file has it here already and this one is kept as `<name> (2)`, so that the same folder chosen again finds its file. And `jobs.turn`: how many jobs of the same person waited when this one was
  queued; one waits up to a minute for each turn while others are due, so that one file is read between the hundred of somebody else. `knowledge_versions.extent` says how much was read of a version: pages, slides, sheets, minutes or words. Expand only: columns that may be empty and one with a default.
  `0614_a_hundred_files_indexes.sql` builds the index over the files that are being read while people write.
- `0615_large_files_in_parts.sql` (EAS-4, [large files in parts](object-storage.md#large-files-in-parts)) adds `objects.upload_id` and `objects.parts`: with which upload in parts the
  bytes of a `pending` object come, and which of its parts have arrived, so that a large file goes on where it stopped. Expand only: two columns that may be empty.
- `0616_depth_checks.sql` (DPH-5, [is it complete?](../specs/checks.md#is-it-complete)) adds two tables on the tenant convention with `area_limit`.
  `depth_checks`: a second agent looks whether pages are complete, those of an answer (`message_id`) or one document (`document_id`), one at a time of each;
  `notes` is what one reading of the sources found, kept so that nobody reads the same ones twice (`sources_sha`), or since when somebody reads them. `depth_check_requirements`: how far it is
  with each requirement, whose words it knows again by a digest (`text_sha`). `spec_agent_chat_messages` gets `depth_check`: how the check of an answer
  stands. All go with the answer, the document and the project. Expand only: new tables, and a column that is empty.
- `0617_own_machines.sql` (MCH-9, [machines of a customer](own-machines.md)) adds five tables on the tenant convention: `own_machines`, one for each machine
  that an organisation connected, with what its program said last and which copy of platform-api holds its connection; `own_machine_keys`, the one-time keys
  that pair one, each as its hash; `own_machine_certificates`, the public keys with which they sign their connection; `own_machine_people`, who may have
  workspaces on a machine for trusted people; and `own_machine_leftovers`, what is to be deleted on a machine that was away. `workspaces.own_machine_id` says
  on which machine a workspace runs; empty, it runs in our cloud, and only then `runner_capacity_count()` counts it. A connection names its certificate and a
  program its key before the organisation is known, so these two have an index of their own. Expand only. `0618_own_machines_index.sql` builds the index of
  the workspaces of a machine.
- `0619_auto_review.sql` (PRQ-1, [the automatic review](automatic-review.md)) adds three tables on the tenant convention: `review_repositories`, which repositories are
  reviewed; `pull_request_reviews`, one row for a pull request and commit with where its work stands, who holds it and what it cost; and
  `pull_request_review_findings`, what was found and where its comment stands. They go with the repository. `workspaces.kind` may be `review_agent` too (the new
  check is `not valid`, so no row is read under the lock). Expand only.
- `0620_recovery_models.sql` (TIM-3, [which model does what](../specs/recovery-runs.md#which-model-does-what)) adds `recovery_runs.models` (the models that a run
  began with), `away` (those that it waits for, with since when and when they are asked again) and `may_be_weaker`, the pause `model_away`, and `model` to
  `recovery_jobs`, `recovery_readings` and `rule_verdict_jobs`: which model did this piece of work, and for which one it stood in. Null is the default model, as
  in every run from before. Expand only, no new table.
- `0621_spend_budgets.sql` (CTL-1, [budgets in money](budgets.md)) adds six tables on the tenant convention: `spend_budgets`, what the organisation and
  each person may spend in a day, a week or a month, and what holds for one person in place of it (it ends with the membership); `spend_entries`, what
  each use of a model cost, once for each report, whoever pays; `spend_buckets`, the same in sums of 15 minutes, in 16 slots so that many writers do not
  wait for one row; `spend_purses`, the small amounts that a runner holds; `spend_notices`, which warning was told; `spend_orgs`, a number that goes up
  with each change of a budget. They are filled only while the switch `cloud.person_budgets` is on. Expand only: new tables.
- `0622_previews.sql` (SHW-1, [preview addresses](previews.md)) adds, on the tenant convention, `previews`, one row for each address of an app that runs in a
  workspace, with a unique index on its name over all organisations, because a visitor names it before anybody knows the organisation, and one on the app, so that
  the same app has one address at a time; and `preview_passes`, the SHA-256 of the codes and passes that let a browser in. Both go with the workspace. Expand only.
- `0623_depth_check_models.sql` (TIM-3) adds `depth_checks.model`: the model of a check that looks at the pages of a long run. Null is the project's quick model. Expand only, no new table.
- `0637_recovery_branches.sql` (WHL-3, [branches of a long run](../specs/recovery-runs.md#branches)) adds three columns: `recovery_features.page_name`, what the page of a feature
  is called, settled before any branch writes, so that no two of them write the same page; `recovery_documents.feature_id`, which feature a page or a design is of, empty for a run
  without a tree; and `recovery_areas.max_cost_usd`, what a person let one branch cost. `0638_recovery_branches_index.sql` builds the two unique indexes while people
  write: one name once in a run, and one page and one design for each feature. Expand only: columns that may be empty.
- `0626_studio_runtime_use.sql` (SEE-4, [reports for any days](../agents/all-runtimes.md#reports-for-any-days)) adds `studio_runtime_use` on the tenant
  convention: what was used on a day in an area of a connected Runtime, in lines that add up, with the times of its runs as how often each was there.
  `studio_runtime_areas.tells_use` says how much of it the administrators of the area let Studio know. Kept for 400 days. Expand only.
- `0627_studio_hosted_copies.sql` (RDY-7, [the copies of a hosted Runtime](../agents/hosted-runtime.md#backups-and-restore)) adds to `studio_hosted` which volume is
  its own, how far it is copied and when it gets a new version, and four tables below it on the tenant convention: `studio_hosted_copies`, each whole copy by when and
  how much; `studio_hosted_restores`, each time that one was brought back, with the machine beside the Runtime and its door key, encrypted with the organisation's key;
  `studio_hosted_updates`, each change of its version; and `studio_hosted_exports`. Expand only: columns that may be empty, or have a usual value, and four new tables.
- `0628_review_fixes.sql` (PRQ-1) adds three columns to `pull_request_review_findings`: `fix_thread_id`, the newest thread from outside (`cowork_threads`) that
  repairs the finding, and `fix_asked_in` and `fix_reply_id`, the comment on the code host that asked for it and our answer there. Its index is built concurrently in
  `0629_review_fixes_index.sql`.
- `0630_cowork_task_starts.sql` (AUT-1, [start a task from outside](start-a-task.md)) adds four tables on the tenant convention: `cowork_tasks`, the scheduled tasks
  of a workspace as its runner told them last, so that a message can be checked while it sleeps; `cowork_task_starts`, what can start a task, such as an address,
  of which only a SHA-256 is kept; `cowork_task_messages`, what came in for a task in the last 30 days and what became of it; and `cowork_task_queues`, the
  workspaces with messages that wait, and which server looks after each now. They go with the workspace. Expand only: new tables.
- `0672_cowork_task_limits.sql` (AUT-5, [limits of a scheduled task](task-limits.md)) adds to `cowork_tasks` which limit holds back a start now and until when, as
  the workspace said it last, whether messages wait or are skipped until then and how many more may be before the task switches itself off, how many
  were skipped, and when the owner heard of it. Expand only: columns that are null or have a constant default. `0673_cowork_task_limits_index.sql` builds the
  index by which the oldest skipped messages of a task are found, while people write.
- `0741_cowork_task_triggers.sql` (AUT-2, [start a task from outside](start-a-task.md#triggers)) lets a row of `cowork_task_starts` be a trigger: what it waits for
  and in which project, repository or tracker. `cowork_task_messages` gets the trigger that a message came through and which of its filters matched what, and two
  columns by which a task that would start itself again and again is stopped. `repositories.last_push` is the newest push the platform heard of. Expand only:
  columns that are null or have a constant default. `0742_cowork_task_triggers_indexes.sql` builds the indexes by which an event finds its triggers, while people write.
- `0681_pull_requests.sql` (PRQ-4, [read a pull request](read-pull-requests.md)) adds four tables on the tenant convention: `pull_request_repositories`, when the open pull
  requests of a repository were read from its Git host and why they could not be; `pull_requests`, what a line of the list shows of each open one and of each that somebody
  opened; `pull_request_pages`, what its page showed last, for when the host is away, never a line of code; and `pull_request_read_files`, the files that a person has read.
  They go with the repository, and 30 days after a pull request was closed. `0682_pull_requests_index.sql` builds the indexes by which the thread or the run that opened
  one is found. Expand only: new tables and indexes.
- `0631_private_network.sql` (MCH-12, [systems in the company's network](inner-systems.md)) adds what a relay offers to the programs in
  workspaces and for whom it is open (`relay_systems`, `relay_system_openings`, and `systems_authority` and `systems_told_at` at `relays`), the
  connections that are open now (`relay_tunnels`), what they say while their two ends came to two instances (`relay_tunnel_parts`, encrypted and
  without a log), and who used which system how much, by the hour (`relay_system_uses`, kept for 90 days). Expand only.
- `0697_databases_behind_relays.sql` (WIS-4, [databases inside your network](data-connections.md#a-database-inside-your-network)) lets a connection to such a system be
  this service's own, for a database that chats ask: `relay_tunnels` and `relay_system_uses` get `data_connection_id`, and exactly one of it and `workspace_id` is set.
  `0698_databases_behind_relays_indexes.sql` builds two indexes while people write. Expand only: the release before this one makes only rows of workspaces.
- `0633_meeting_cases.sql` (SOU-4, [knowledge.md](../specs/knowledge.md#what-a-decision-needs)) adds `spec_meeting_questions`, what a decision of a meeting leaves open
  and nobody said there, with its possible answers and the one that somebody gave, under the rules of `spec_meeting_points` (`0498`). A criterion that a decision
  needs besides is a point below it (`decision_id`) with the case that it answers and the question whose answer it is; of a decision `spec_meeting_points` holds which
  job goes through its cases and when that answered. Expand only: a new table, and columns that are null for every point of before.
  `0634_meeting_cases_indexes.sql` builds the indexes of those columns while people write.
- `0635_environments.sql` (MCH-3, [environments that are built ahead](environments.md)) adds four tables on the tenant convention: `environments`, what is built, with
  when it is built next and why; `environment_repositories`, of which repositories; `environment_builds`, every build with its number, where it stands, who holds
  it (`claim`), what was understood of the description and the name of the copy of its disk (`copy_ref`); and `environment_build_log`, what its steps printed. A
  partial unique index allows one build of an environment at a time. `workspaces.kind` may be `environment_build` too, the machine of a build, which no route
  shows (the new check is validated after it is added, so no row is read under the lock); `workspaces.environment_build_id` says with which build a workspace
  began; `secrets.for_builds` marks a secret of the organisation for builds. Expand only: new tables, one more value, and columns that are empty or false in
  every row from before. `0636_environments_index.sql` builds the index of the workspaces of a build.
- `0639_studio_try_days.sql` (SEE-4, [who builds](../agents/who-builds.md)) adds `studio_try_days` on the tenant convention, with the rights of the project: how many
  tries and runs of tests somebody asked for on a day, and what they cost, from the moment on when their requests are deleted. The function
  `studio_keep_tries` adds up those of a Runtime that is removed. Kept for 400 days. Expand only: a new table and a function.
- `0640_repository_wikis.sql` (WIS-3, [the wiki of a repository](repository-wiki.md)) adds five tables on the tenant convention: `repository_wikis`, one row for each
  repository with a wiki and what people set for it; `repository_wiki_pages` and `repository_wiki_sections`, the pages and their parts, with fingerprints of the lines
  that each sentence names and never the code itself; `repository_wiki_runs`, each time that pages were written, with what it cost; and `org_wiki_settings`. They go
  with the repository. Expand only: new tables.
- `0641_thread_machines.sql` and `0642_thread_machines_index.sql` (MCH-1, [a machine for a thread](workspaces-and-runners.md#a-machine-for-a-thread)) add two
  tables on the tenant convention: `thread_machines`, one row beside the row in `workspaces` for each machine of a thread, with whose thread it is and when it
  goes, and `workspace_copies`, the copies of a workspace's disk that the disks of those machines are made from. `workspaces` gets the kind `thread` and
  `thread_of`, the workspace that such a machine belongs to, with an index of its own. Expand only.
- `0643_feature_map_places.sql` (DGN-4, [the features on the map](../specs/design-documents.md#the-features-on-the-map)) adds `feature_map_places` on the tenant convention, with
  the policy for people who have a role on a part of a project: on which boxes of the map a person put a feature (`lives`), and on which of those that its code or its design names it does not
  live (`not_here`), one row for a feature. What the code and the designs say is worked out when the map is read, and no table has it. Expand only: a new table.
- `0644_security_repairs.sql` (SCN-1, [security findings of the code](security-findings.md)) adds two tables on the tenant convention: `security_repairs`, one row
  for each thread that repairs findings of a repository, with its branch, its pull request and how it ended, and `security_repair_findings`, which findings those
  are. They go with the repository and with the finding; a thread that is deleted leaves its row without it. Expand only: new tables.
- `0648_recovery_report_same.sql` (WHL-5, [lines that ask the same](../specs/recovery-runs.md#lines-that-ask-the-same)) adds `same_as` to
  `recovery_report_lines`: the `same_key` of another line that asks what this one asks, as the agent said, or its own, when a person said that it asks something
  else. Expand only: a new column.
- `0649_value_changes_rule_now.sql` and `0650_value_changes_job_index.sql` (SOU-4, [a rule that a meeting decided anew](../specs/value-changes.md#a-rule-that-a-meeting-decided-anew)):
  a row of `value_changes` about a rule may say what the rule says now, and several rows may name the same agent job, since rules that were decided together are
  asked about together. Expand only: the release before writes neither.
- `0651_feature_joins.sql` (DPH-7, [one page for each feature](../specs/features.md#one-page-for-each-feature)) adds two tables on the tenant convention: `feature_joins`,
  that a person joined a feature with the spec of the same name, how far that is, and which number each requirement of the spec has on the page; the spec's old address leads
  to the feature by it, also when the spec is deleted for good. `feature_join_rows`: which rows of other tables went along, with what they were before, so that one press
  puts them back; they go 30 days later with the spec. Expand only: new tables.
- `0652_studio_sets_of_runs.sql` (EVA-6, [test sets](../agents/test-sets.md)) lets a test set hold real runs. `studio_test_sets` gets the kind `runs`, what a Runtime said
  of the set that it sent and whether all of its parts are here, who proposed its cases for the project, and who accepted or declined them. `studio_test_cases` gets the test
  of the run, whether the case still waits for that, and the file that it became. Expand only: columns that are empty or have a value for every row from before, and wider
  checks, which are validated after they are added.
- `0653_chat_model_word.sql` (TIM-2, [models for hard and for simple work](organisation-ai.md#models-for-hard-and-for-simple-work)) adds
  `spec_agent_chats.model_word`, Recommended, Strong or Quick in place of a named model, and how an answer came to its model at
  `spec_agent_chat_messages.answer_model` and `agent_jobs.answer_model` (names of models only). Expand only: columns that may be empty.
- `0654_agent_commits.sql` (PRQ-6, [person-git-tokens.md](../security/person-git-tokens.md#the-last-commits-with-the-name-on-each)) adds `agent_commits` on the tenant convention: the last
  commits of an organisation's agents with whose name stands on each, for Settings, Git. A row goes with its workspace, its repository and its organisation, and after 90 days. A person
  reads their own rows also outside of an organisation's transaction, for the export of their data. Expand only: a new table.
- `0655_rule_reasons.sql` (SOU-5, [why the rules are as they are](../specs/rule-evidence.md#why-the-rules-are-as-they-are)) adds six tables on the tenant convention, with
  `area_limit`, for the tickets and change requests that are the reasons of a project's rules. `rule_reason_checks`: the comparison, one of each project, with its state, its
  budget and what it cost. `rule_reason_repositories`: how far the history of each repository was read. `rule_wishes`: what somebody asked for, a ticket, an entry of a file of
  Knowledge, or merged work. `rule_reason_rules`: the rules that were compared, with the commits of their lines. `rule_reason_pairs`: a rule and what may be its reason, how
  well it fits and why, and what a person said. `rule_reason_jobs`: the agent jobs and what each cost. Expand only: new tables.
- `0656_studio_findings_of_all.sql` (EVA-8, [one page for the findings of all agents](../agents/improve.md#all-agents)) adds to `studio_findings` who looks after
  a finding (`given_to`) and until which day (`until`), and to its history to whom it was given and a note. Six new tables on the tenant convention:
  `studio_finding_choices`, how a person wants to hear of findings; `studio_finding_chats`, a chat or an address that hears of them, with its address and
  its secret encrypted by the organisation's key, and `studio_finding_sends`, what is on its way there; `studio_watch_limits`, one limit of money for the
  looks of many agents (`studio_agent_watches.limit_id`); `studio_look_costs`, what looks begun by hand have cost in a month, because their orders are
  deleted; and `notification_rules`, a way to be told that the organisation fixed for a kind of message. `studio_runtime_agent_numbers` gets what judges
  said of an agent's runs on a day. The sums of looks begun by hand until now are added up once. Expand only: new tables, empty columns, and a list of
  words that is longer. `0657_studio_findings_of_all_indexes.sql` builds the indexes of the new columns while people write.
- `0658_recovery_feature_designs.sql` (DGN-3, [the designs of the features](../specs/recovery-runs.md#the-designs-of-the-features)) allows one more word in
  `recovery_areas.page`: `features`, the row that writes the designs of the features of one area. Such a row may have no places in the code, as an area of features that
  are only planned has none. Expand only.
- `0659_ai_dictation.sql` (EVR-3, [dictation.md](dictation.md)) adds where speech is turned into text to `org_ai_policies`: `dictation` (one of the
  shared connections, or only the browser; null while nobody chose), with a version of its own and the time of the choice. Expand only.
- `0660_preview_sharing.sql` (SHW-2, [preview addresses](previews.md)) lets a preview be for named people (`preview_people`) or, with a password, for people without an account
  (`preview_guest_passes`, which names nobody), and adds to `previews` the hash of that password, the branch, whether a pull request names the address, whether the workspace's
  runner is still to be told so (`link_due`), how often the password let somebody in, and a number that counts the changes. `preview_rules` says how far the owners and editors of a
  workspace may share, one row for an organisation that chose it. Expand only: new columns that may be empty or have a default, two checks that allow more, three new tables.
- `0661_audit_overview.sql` and `0662_audit_overview_indexes.sql` (SEE-6, [the audit log begins with an overview](audit-log.md#the-overview)) add the counts of
  days that are over (`audit_counted`, `audit_day_counts`, `audit_day_actors`, `audit_month_actors`), when a person changed something or was refused
  (`audit_person_quarters`) and from which countries they were at work (`audit_person_countries`), what somebody has seen with their note
  (`audit_looks_seen`), the programs that follow the log and how often each one asks (`audit_readers`), the checks of the chain (`audit_proofs`), and
  `rested_from` and `rested_until` of `api_tokens` and `ended_api_tokens`. The counts hold ids, never names. The second one builds two indexes of `audit_events`
  without holding up what writes to it. Expand only; the code of before leaves all of it alone.
- `0665_own_roles.sql` (CTL-3, [roles and rights](roles.md)) adds two tables on the tenant convention: `org_roles`, a role that an organisation put together itself, with the names
  of its rights, and `org_role_grants`, who has it: a person (it ends with the membership), a group made here, a group of the company's directory, or a service token. The functions
  `own_roles_of`, `own_rights`, `own_token_rights`, `own_right_held` and `people_with_own_right` answer what somebody may do through them, and that nobody has any where the switch
  `cloud.own_roles` is off (the transaction says so in `app.own_roles`). Five functions that decided by the name of a built-in role ask for the right as well. Expand only: new tables
  and functions.
- `0666_person_sources.sql` (CTL-7, [own sign-ins at sources](personal-sign-ins.md)) adds four tables on the tenant convention: `person_sources`, what an administrator chose for a
  source by its address, and how Nexgile is known there, encrypted with the organisation's key; `person_source_places`, the sources of each workspace as its runner tells them;
  `person_source_sign_ins`, who is signed in where, with the tokens or the key encrypted; and `person_source_tries`, sign-ins that nobody came back from yet. A person's rows go
  with their membership. Expand only: new tables.
- `0667_page_takes.sql` (BIG-3, [take over what the agent wrote](../specs/ask-the-agent.md#take-over-what-the-agent-wrote)) adds three tables on the tenant
  convention with `area_limit`. `page_takes`: one press on **Take over** for many pages, who pressed and where, and how far it is, also with taking it back.
  `page_take_pages`: its pages in their order, what each became, why one was left out or could not be taken back, and what it takes to take it back; a partial
  unique index gives each page of an answer to one press. `page_sends`: a page of an answer that waits for somebody else to read it, one person at a time. All go
  with the project; what a page was goes with its chat and its document (`forgetTakenPages`). Expand only: new tables.
- `0668_past_work_again_days.sql` (PAS-3, [the work that is already done](../specs/work-items.md#correct-it-and-take-it-over)) lets the trigger of `0598` take the days of the past from an item
  together with its mark, when somebody works on it again: they said when it was built, and work of today would be overdue by them. A day that a person set stays. Expand only: a function is replaced.
- `0669_review_rules.sql` (PRQ-2, [rules, limits and numbers of the automatic review](automatic-review.md#settings-of-a-repository)) adds to `review_repositories` which pull
  requests and files are read, how strict the review is, its language, whether its check may hold a merge back, three limits in US dollars, and a number that goes up
  with each change; to `pull_request_reviews` the rules that it was given; and to `pull_request_review_findings` the kind of mistake and the rule that it breaks. Three new
  tables on the tenant convention: `review_workspaces`, which repository a workspace of reviews was for; `review_rules`, the files `REVIEW.md` of a branch as they were read
  last; and `review_kinds`, the kinds of finding that people closed three times. They go with the repository. Expand only: columns that may be empty, or have a usual value,
  and new tables. `0670_review_rules_indexes.sql` builds three indexes of the findings while reviews go on.
- `0671_code_searches.sql` (SCN-2, [searches of a whole repository](code-searches.md)) adds three tables on the tenant convention: `code_search_settings`, what a
  repository is searched for by itself; `code_searches`, one search with its commit, its step, who holds it, its limit and what it cost; and `code_search_parts`, the pieces that
  agents read, with their answers, which go after a month. They go with the repository. `workspaces.kind` may be `search_agent`, by a wider check that is validated
  after it is added. Expand only: new tables.
- `0674_data_connections.sql` (WIS-4, [databases that a chat can ask](data-connections.md)) adds four tables on the tenant convention: `data_connections`, one row for each
  database with its account, its secret encrypted with the organisation's key, what of it may be seen and what a question may take; `data_connection_people`, who may ask it
  where it is not everybody; `data_tables`, the names of its tables, views and columns as they were read last, and no value; and `data_questions`, the record of what was
  asked, for 180 days and without the rows. Expand only: new tables.
- `0675_several_answers.sql` (NXT-2, [ask several](../specs/ask-the-agent.md#ask-several)) adds `several_answers` on the tenant convention with `area_limit`:
  a question that several models answer, with the answer (`message_id`) and the question of its chat, the models under the letters A to D, what it would cost
  and what it cost, the names of what they read with a digest of it (`sources_sha`), and what was said: each answer, each judgement and what was left
  (`course`, at most 1 MB). `spec_agent_chat_messages` gets `several_answers`: how that stands, as the chat shows it. Both go with the chat. Expand only: a new
  table and a column that may be empty; the code of before shows such an answer as any other.
- `0676_studio_tool_texts.sql` (TOL-3, [better texts for tools](../agents/tool-texts.md)) adds two tables on the tenant convention: `studio_tool_text_rounds`, one round of
  proposals for each service or MCP server of a business map, with the last measure as JSON; and `studio_tool_text_proposals`, one row for each of its calls, with what the call
  said before and what a model proposes. They go with the project. `studio_chats.purpose` is `texts` for the answers that do the work of a round: no list of chats has them.
  Expand only: two new tables and a column that may be empty.
- `0677_studio_model_tries.sql` (BLD-2, [Studio proposes a model](../agents/models.md#studio-proposes-one)) adds `studio_model_tries` on the tenant convention with
  `project_access`: with which models the tests of an agent ran and what came of it, and what a model said about how hard its work is. Each row has the id of its
  order in `studio_runtime_orders` and stays when that is deleted after 30 days, until there are twenty newer ones of the agent. Expand only: one new table.
- `0678_studio_rule_judges.sql` (GRD-4, [checks by a model](../agents/checks-by-a-model.md#in-studio)) adds `studio_runtime_areas.judges`: how often the models of an area
  that judge texts were right about each rule in words, under a digest of it, and what they cost, as the Runtime told it last. Expand only: a new column.
- `0679_comment_other_tickets.sql` (WLK-2, [flags](../specs/comments.md#flags)) lets `spec_comment_threads.other` be a copied ticket or a file of a chat. The program has
  both since SOU-2, and the check refused them, so that a flag because of a ticket never became a comment. Expand only: two more words in a check.
- `0683_member_days.sql` (SEE-5, [the members and their use](../agents/members.md)) adds to `memberships` the days on which somebody was here last: `signed_in_on` and
  `signed_in_by`, the last sign-in with which they opened this organisation, `used_on`, and `token_used_on`; and to `organizations` since when they are known,
  `member_days_since`. Days, never a time. Expand only: columns that are null. `0684_member_days_indexes.sql` builds three indexes concurrently: `studio_versions_person` and
  `studio_runtime_use_person` for what one person did, and `usage_daily_person` for the use of some people over their days.
  `0688_member_use_index.sql` builds the last one again, with `starts_with` in place of two borders: between them no key lies in a database that sorts as a language does.
- `0685_chat_moves.sql` (CLI-5, [move a chat](move-a-chat.md)) adds, on the tenant convention, `chat_moves`, one row for each chat that a person sends from their computer into a
  workspace: how large it is, which parts of it arrived, how far it is and the id of the chat there. Not what the chat is called or holds. The rows go after 30 days, and with the workspace.
  Expand only: a new table.
- `0686_recovery_run_left_out.sql` (WHL-6, [the start of a run](../specs/recovery-runs.md#the-start)) adds `left_out` to `recovery_runs`: the files and the sources of Knowledge that
  none of its agents reads, because the person who started it said so. Expand only: a column that may be empty.
- `0687_containers.sql` (MCH-5, [Docker in a workspace](docker-in-a-workspace.md)) adds three tables on the tenant convention: `org_containers`, whether the
  workspaces of an organisation have Docker and what it may use, with no row while nobody changed the usual; `workspace_containers`, whether the machine of a
  workspace can have it, as the runner said last; and `workspace_container_days`, for how long Docker ran in a workspace on a day and the most that it took of
  the memory and the disk, kept for 25 months. Expand only: new tables.
- `0689_studio_tool_texts_shut.sql` (TOL-3, [who opens a project](../agents/project-members.md)) gives the two tables of `0676` the policy `project_access` that every table below a project
  of Studio has: who may not open the project gets nothing of them, also not in the export of the organisation. Expand only: two policies.
- `0691_pull_request_explanations.sql` (PRQ-4) adds `pull_request_explanations`, what the model of the organisation wrote about one commit of a pull request, who asked for it and what
  it cost, on the tenant convention. It goes with the pull request, and when the one of a newer commit is written. Expand only: a new table.
- `0692_verdict_files.sql` and `0693_verdict_files_indexes.sql` (EAS-6, [verdicts in Excel](../specs/rule-checks.md#verdicts-in-excel)) add two tables on the tenant convention
  with `area_limit`: `rule_sample_files`, a table with verdicts that somebody brought back for a sample of rules (its name, a SHA-256 of its bytes and where it stands, not the
  file), and `rule_sample_file_rows`, its rows: what stood in them, what that means, and what became of it at the rule. `rule_sample_grades` and `rule_checks` get the name of an
  expert who has no account (`expert_name`, and `expert_key` to know them again), `rule_sample_grades` also the file, how sure the expert is and a remark, `rule_checks` who brought
  the verdict, `feature_rules` whose verdict confirmed the rule. The files go with their sample, and one that was not taken over can be deleted with every name in it. `0693`
  builds the indexes on the tables that were there, concurrently. Expand only.
- `0694_cowork_thread_plan.sql` (DOR-7, [agents in tickets](agents-in-tickets.md)) adds `cowork_threads.plan`: the steps of a thread, as its runner told
  them last, for the comment of a ticket that changes while the agent works; and `is_settled`, that its runner has put it away because nothing of it is
  left to look at. Expand only.
- `0695_ticket_agents.sql` (DOR-7) adds five tables on the tenant convention: `ticket_agent_settings`, what the agent writes into tickets;
  `ticket_agent_projects`, which tickets of a followed project start it and who may do that; `ticket_agent_news`, what a webhook said of a ticket, by ids,
  once for each change (`unique (org_id, address, kind, change_id)`); `ticket_agent_runs`, an agent at work on a ticket, one for each ticket at a time
  (the index `ticket_agent_runs_one_idx`); and `ticket_agent_comments`, its own comments. All of it goes with the project of the tracker, a run also
  with its thread. Expand only.
- `0696_review_hosts.sql` (PRQ-3, [how a review begins on each code host](automatic-review.md#when-it-reviews)) adds to `review_repositories` when the host last told of a pull
  request, when Nexgile looked itself and what it saw (numbers, commits and last changes of the open pull requests, no names), and which right the token of the connection
  lacks. Expand only: columns that may be empty, which the release before neither reads nor writes.
- `0699_value_places_in_files.sql` (SOU-3, [a changed value](../specs/value-changes.md)) lets a place of `value_change_places` be a passage of a file of
  Knowledge (`found_on` and `stays` 'file'). Expand only: one more word in two lists.
- `0700_studio_map_variants.sql` (STP-2, [the review of the business map](../agents/map-review.md#a-variant-of-a-decision-table)) lets `studio_map_entries` and `studio_map_decisions` have
  the kind `variant`, with the name of the rule and its own in `entry_id`. Expand only: wider checks.
- `0704_cowork_threads_api.sql` (DOR-2, [the API for threads](api-threads.md)) adds four tables on the tenant convention: `api_token_workspaces`, the workspaces that a
  service token may use for threads and the administrator with whose rights it does; `cowork_callback_hosts`, the hosts of callers that an administrator allowed, each
  with the secret that signs the calls there, encrypted; `cowork_thread_callbacks`, the caller's address of a thread, encrypted; and `cowork_thread_calls`, each change
  that such an address hears of with what it answered, and no text of the thread. The last two go with their thread. Expand only: four new tables.
- `0705_page_takes_with_flags.sql` (BIG-3, [take over what the agent wrote](../specs/ask-the-agent.md#take-over-what-the-agent-wrote)) adds `with_flags` to `page_takes`: the person
  takes these pages along with their flags, so none of them stays out for a flag or because an agent still looks at it. Expand only: a column with a default.
- `0706_outside_actions.sql` (NXT-1, [what to do in other systems](../specs/outside-actions.md)) adds five tables on the tenant convention. `outside_action_kinds`: what an
  organisation allows; a kind without a row is not allowed. `outside_action_accounts`: a person's own account in a connected system, with its token encrypted by the
  organisation's key; it goes with their membership and with the connection. `outside_action_lists` and `outside_actions` (both with `area_limit` and `guest_limit`): what
  follows from a meeting, a run, a decision or a question, each entry with exactly what is sent, who said yes to which version of it by its digest, when the other system
  was called, and what stood there before. They go with what they were made from. `feedback_replies`: what the team answered to a message, which stays with the message.
  Expand only: new tables.
- `0707_run_orders.sql` (WLK-2, [something odd](../specs/recovery-runs.md#something-odd)) adds `recovery_orders`: a text that tells an agent what to do, which an agent of a
  long recovery run found in the code, in a file of Knowledge or in a copied ticket, with its words and its place. On the tenant convention with the limit of areas; a row goes with
  its run, its file, its copied project or the connection of its repository. Expand only.
- `0708_studio_requests_of_people.sql` (GRD-2, [requests of people](../agents/requests-of-people.md#what-studio-sees)) adds `studio_proof_days.requests`: of each day
  the requests of people about their own data that somebody noted, answered or ended, with a number, a kind, laws and days, and never who asked.
  `0709_studio_requests_of_people_index.sql` builds the index on the few days that have some, without a stop of the writes. Expand only.
- `0710_studio_registry_values.sql` (BLD-3, [All agents](../agents/agents-list.md)) adds three tables on the tenant convention, for what people note about agents in their
  own words. `studio_registry_fields`: a note that every agent of the organisation has: its kind, its choices, whether it must be there, and who changes it.
  `studio_registry_values`: one note of one agent, which belongs to a field by its name, so what was noted before the field was fixed stays. A note that somebody took away
  keeps its row, so that nobody writes over what somebody else noted meanwhile. `studio_registry_value_history`: what each note was, the last 50 of one. Notes about an agent of a
  project have `project_access`, and go with the project. `doors` on `studio_runtime_agents`: how people reach an agent there beside the Console, as the Runtime tells it. Expand
  only: new tables and a column that can be null.
- `0711_own_use.sql` (CTL-12, [budgets in money](budgets.md#what-a-person-used)) adds `spend_entries.work_ms`, how long an agent worked (a turn that ended has a row
  of its own, without costs), and, on the tenant convention, `spend_places`: what each chat is called in which a person used something. Expand only.
- `0712_own_use_index.sql` (CTL-12) builds the index of `spend_entries` by chat, concurrently. Expand only.
- `0714_chat_moves_out.sql` (CLI-6, [move a chat](move-a-chat.md)) makes room in `chat_moves` for a chat that a person brings from a workspace to
  their computer (`way` 'to_computer'): `from_chat_id`, the states `packing` and `ready`, three more reasons of a failure, and a size that is not known before the file is
  made. Expand only: the code of before reads the rows of the other way.
- `0715_security_sources.sql` (SCN-3, [other scanners](other-scanners.md)) adds six tables on the tenant convention: `security_sources`, a scanner that is read, with its key
  encrypted with the organisation's key; `security_source_projects`, what it calls a project and which repository that is; `security_source_pages`, what a reading that is under
  way brought so far; `security_source_entries`, one entry of it and which finding it became, with the state on both sides; and `security_batches` with `security_batch_pieces`,
  a group of findings that is repaired and each of its pull requests. `security_settings.repairs_at_once` says how many of those are open at one moment, and
  `security_findings.reach` with its three columns whether the program reaches a weak place. Expand only: new tables, and columns that may be empty or have a usual value.
- `0716_cowork_chat.sql` (DOR-4, [chat programs](chat-programs.md)) adds six tables on the tenant convention, with `guest_limit`. `cowork_chat_programs`: a chat program that is
  connected, its login encrypted by the organisation's key. `cowork_chat_rooms`: the channels in which its bot is, with their repository, who may start and what is shown.
  `cowork_chat_accounts`: who wrote to the bot, and whose account it is; the link goes with the membership. `cowork_chat_conversations`: which conversation is which thread.
  `cowork_chat_events`: what the program said, once for each of its numbers (`unique (org_id, program_id, key)`), and `cowork_chat_messages`: what the bot says, once for each
  place in a conversation (`unique (org_id, program_id, place, slot)`). All of it goes with the program. Expand only: new tables.
- `0717_judges_with_programs.sql` (EVA-5, [a judge that is a program](../agents/judges.md#a-program-of-your-own)) gives `studio_judge_versions` the text of the
  program and its language, whether somebody else has approved it, who that was, when and why; every version of before is open, as it was. It adds two tables on
  the tenant convention with `project_access`: `studio_judge_tries`, on which runs somebody tried such a judge and what it said, both encrypted, and
  `studio_judged_runs`, what a judge could look at in the last tests of a project, encrypted. The rows of both go after 30 days, and with their project. Expand only.
- `0718_pull_request_own_reviews.sql` (PRQ-5, [ask, comment and approve on the page of a pull request](review-pull-requests.md)) adds four tables on the tenant convention.
  `pull_request_own_reviews` and `pull_request_drafts`: the review that one person writes about one pull request, and its comments, until they stand at the Git host, with how
  far the sending is. `pull_request_questions`: what they asked, and the answer. `pull_request_repairs`: which thread repairs a comment or a check. The first three go with
  the person's membership, all of them with the pull request. `org_git_settings.approve_own`, off by default: people may approve their own pull requests. Expand only.
- `0721_studio_programs_of_areas.sql` (TLK-3, [ready code in Studio](../agents/ready-code.md#in-studio)) adds `programs` to `studio_runtime_areas`: which parts programs can use in
  an area, and which workflows and agents they may ask for there, as the Runtime said last. Null where it says nothing, or where Studio may not know its address. Expand only: a new column.
- `0722_rule_sets.sql` (CTL-6, [sets of rules](rule-sets.md)) adds three tables on the tenant convention. `org_rule_sets`: a set with its name, what it is for, its
  rules (`jsonb`, only what differs from the organisation) and a version that goes up with each change. `org_rule_set_places`: where it holds: a repository, a group, a
  group of the directory, a workspace, a scheduled task of a workspace, an automation or a door; a row goes with what it stands for. `workspace_rules_held`: which
  version of the rules a workspace's runner said that it holds, since when, and which kinds it is too old to know. Expand only.
- `0723_environment_versions.sql` (MCH-4, [environments that are built ahead](environments.md#versions)) adds to `environments` the version that new workspaces keep
  to (`pinned_number`, `pinned_by`, `pinned_at`), held to a build of the same environment by a key, and to `environment_builds` the names and versions of the
  packages that a good build holds. Expand only: columns that are empty in every row from before; the checks and the key are validated after they are added.
  `0724_environment_versions_index.sql` builds the index of who chose a version.
- `0725_address_lists.sql` (CTL-4, [sign-in only from your addresses](allowed-addresses.md)) adds four tables on the tenant convention. `org_address_lists`: whether an
  organisation is reached from its own addresses alone, who may come from anywhere, whom to ask, and a version that goes up with each change; no row: there is no list.
  `org_address_ranges`: the ranges, each with its name and for whom it is. Both are read whole for a guest too, whose requests are decided with them. `org_address_refusals`
  (`guest_limit`): who was refused or would have been, one row for each caller, address and program with a count, for 30 days. `org_address_ways_back` (`guest_limit`): the
  links with which an Owner came in who was refused, by the hash of their token. Expand only: new tables.
- `0726_review_approvals.sql` (PRQ-9, [approving small pull requests by a rule](approval-rules.md)) adds to `org_git_settings` whether the lock "Agents never approve" is open
  (`approvals_open`, false also without a row), who changed it and when, and two tables on the tenant convention. `review_approval_rules`: what a pull request of a repository has to
  be like, and whether the rule watches, approves or is off; the table itself refuses a rule that approves before it watched for 14 days. `review_approvals`: what a rule said of a
  pull request at a commit, with what this stood on, and whether people decided the same. At most one approval stands for a pull request. Both go with the repository; a rule that
  is deleted leaves its record. Expand only: new tables and columns with a usual value or null.
- `0727_environment_proposals.sql` (MCH-4, ["Write it for me"](environments.md#write-it-for-me)) adds `environment_proposals` on the tenant convention: what an agent
  writes for whom, each text with what became of its build, what the model cost, and the pull request. A partial unique index allows one at a time for a folder of a
  repository. `environments.is_trial` and `environment_builds.is_trial` mark the hidden environment whose builds are the tries; a good build of it has no copy, so the
  check on `copy_state` allows that (made again under a new name, and validated after it is added). Expand only.
- `0728_data_notes.sql` (WIS-5, [questions about data](data-questions.md)) adds `data_notes` on the tenant convention with `guest_limit`: what people know about a database
  that a chat can ask, one sentence about a table or about a word. `state` is `proposed` as long as only an agent said it. A note names its table and does not point to it,
  because a check of the connection writes `data_tables` anew. It goes with its connection. Expand only: a new table.
- `0729_cowork_thread_levels.sql` (DOR-3, [no chains](threads-from-other-tools.md#the-rules)) adds `cowork_threads.level`, how many threads from outside stand
  above this one with itself, and `started_in`, the thread in which it was started. `without_price`: its model has no price, so what it cost is not known. Rows from
  before have level 1 and known costs. Expand only.
- `0730_sets_with_a_release.sql` (EVA, #2412, [what runs where](../agents/test-sets.md#what-runs-where)) lets all cases of a test set run with the tests of a release.
  `studio_test_sets` gets `all_with_release`, that somebody has said so (never of a set of real runs), and `studio_test_cases` gets `last_tests`: of an open case, which
  report it ran for last, how many of its runs passed and which kinds of things went wrong, without a word of a run. A locked case has none. Expand only: a constant and
  an empty column in every row from before.
- `0731_web_editor.sql` (SHW-6, [the editor in the browser](web-editor.md)) adds `kind` to `previews`: `app`, an app that somebody shared, or `web_editor`, the address of one person's
  own editor. It adds one table on the tenant convention, `web_editor_profiles`: the settings files and the extensions that a person has in the editor of every workspace of the
  organisation, encrypted with the organisation's key; the row goes with their membership. Expand only: a column with a default and a new table; the code of before makes and reads
  rows of the kind `app` alone.
- `0732_cowork_chat_apps.sql` (DOR-5, [Slack](slack.md)) adds what the first chat program needs: `cowork_chat_programs.missing_rights` and `checked_at`, the rights that its
  app lacks there and when that was asked; `cowork_chat_rooms.is_shared`, whether another company reads the channel; `cowork_chat_conversations.app_seen`, the last message
  of the thread that was looked at for words written in the app; and one table on the tenant convention, with `guest_limit`: `cowork_chat_installs`, an app that is on its
  way in, for ten minutes, once, and only for whoever began it. Expand only: a new table, and columns that may be empty or have a usual value.
- `0733_data_pages.sql` (WIS-5, [questions about data](data-questions.md)) adds `data_pages`, answers that people keep with their two questions, what was said about the
  rows and the numbers of then; `data_schedules`, one person's order to ask such a page by the clock; and `data_schedule_runs`, each time that was due, once for each
  `(schedule_id, due_at)`, so that nothing is asked and said twice. All on the tenant convention with `guest_limit`. A page goes with its connection, an order with its page
  or its person. Expand only: new tables.
- `0736_group_budgets.sql` (CTL-2, [budgets in money](budgets.md#groups)) adds five tables on the tenant convention: `spend_group_budgets`, what the people of a
  group may spend, together or each of them, and who decides about it; `spend_group_notices`, which warning of them was told; `spend_group_choices`, which group of
  somebody in several counts; `spend_groups`, the names of groups that use was recorded for; `spend_requests`, who asked for more of a budget and what was said. And
  columns that may be empty: `group_id` on `spend_purses` and `spend_entries`, `spend_entries.repositories`, and on `spend_orgs` what everybody gets without
  asking and how the groups stood. Expand only.
- `0737_incidents.sql` (AUT-6, [alerts and incidents](alerts-and-incidents.md)) adds five tables on the tenant convention: `incident_agents`, an agent that looks into alarms,
  with the address of its channel encrypted with the organisation's key; `incidents`, what it looks into, with its report, its repair and the draft of the report afterwards;
  `incident_alarms`, which items of the feedback belong to one (an item belongs to one incident at a time); `incident_events`, the time line; and `incident_messages`, what the
  channel was told. `cowork_threads` gets `alarm_rules`, what a thread that looks into an alarm may read, and `incident_report`, what it found out. Expand only: new tables, and
  columns that may be empty.
- `0738_message_rules.sql` (CTL-13, [rules for messages](message-rules.md)) adds four tables on the tenant convention with `guest_limit`. `org_message_rules`: a rule
  with what it looks for (`jsonb`), what happens then, and the set of rules with which it goes; of an own checking service also the secret, encrypted.
  `org_message_rules_for_all`: whom somebody asks, what everybody may read, and whether excerpts are kept. `message_rule_hits`: that a rule found something, for whom,
  where and what came of it, for 90 days; an excerpt, encrypted, for 30. `message_rule_days`: the numbers of the page, so that it counts no record. To
  `workspace_rules_held` it adds `messages`: whether the machine of a workspace holds these rules.
- `0739_comment_commands.sql` (DOR-9, [commands in the comments of pull requests](pull-request-commands.md)) adds to `cowork_threads` whether the commits go onto the
  branch of an open pull request (`onto_base`), and the newest one that is there (`landed_commit`); `comment_command_repositories`, what is set for the commands of a
  repository; and `comment_commands`, one row for each comment that was a command, by its number on the code host, with the thread that it started and our answer. Both on the
  tenant convention with `guest_limit`; they go with their repository. Expand only: new tables, a column with a usual value and one that may be empty.
- `0740_commit_signing_keys.sql` (PRQ-7, [signed commits](signed-commits.md)) adds `commit_signing_keys` on the tenant convention: the SSH keys that sign commits, an
  organisation's (no person) or a member's own, with the private half encrypted and emptied once the key ended, from when and until when each signs, and what each Git server
  said of it. A person reads their own over all their organisations, for the export. And `agent_commits.signature`, `signature_doubt` and `signature_tries`: how a commit
  stands with that. Expand only: a new table, and columns that may be empty or have a usual value.
- `0743_knowledge_readers_counted.sql` (SRC-7, [who reads the copy](../specs/knowledge-sources.md#who-reads-the-copy)) adds `count_knowledge_principals()` and `count_knowledge_principal_members()`
  (`security definer`, fixed search path, nothing in or out). They count the two tables inside the transaction that has just stored a large group. PostgreSQL's own
  count, about once a minute, does not see rows that are not committed: when it fell into the first large group, the check of each member read everybody.
- `0744_all_work.sql` (CLI-8, [all work](all-work.md)) adds, on the tenant convention, `work_entries`, one row for each chat and thread of a workspace as it
  is now, and `work_lists`, how far the runner of the workspace told them. Both are written by the internal route `runner.allWork` only and read by `allWork.list`
  and `allWork.waiting`, which wake no workspace. A row that is gone stays an hour without its words, so that open pages hear of it.
- `0745_studio_promotions.sql` (BLD-9, [bring one branch into another](../agents/bring-into.md)) adds, on the tenant convention with `guest_limit` and `project_access`,
  `studio_promotions`: what was brought from one branch of a project of Studio into another one, or waits for it, with the versions of both, what a person decided about places
  that both had changed (whose words, and a digest of them), and the pull request; and `studio_promotion_answers`: who said yes or no. `source_id` and `target_id` point to no
  table, because what two branches have in common is worked out from all rows, also when one of the branches is gone. To `studio_branches` it adds four columns with how far
  the branch was ahead and behind when something was brought last. Expand only: new tables, and columns that may be empty.
- `0746_public_code.sql` (SCN-7, [new code against public code](public-code-check.md)) adds `public_code_settings`, what an organisation wants when new lines are like public code, with an outside
  service whose key is encrypted with the organisation's key; and `public_code_checks`, one comparison of the new lines of a branch, one row for the same lines, rules and set
  `(org_id, repository_id, branch, content_key)`. Both on the tenant convention with `guest_limit`. A check goes with its repository and outlives its workspace. Expand only: new tables.
- `0747_settings_api.sql` (CLI-10, [settings through the API](settings-api.md)) adds `settings_marks` on the tenant convention: which settings a token keeps in
  code, by the kind and the id of the setting, without a reference to it, so that the pages can say so. A deleted token takes its marks along. It also lets a
  token have up to 200 scopes, because the settings bring two for each area.
- `0748_cowork_chat_sees_rooms.sql` (AUT-2, [a message in a channel](start-a-task.md#a-message-in-a-channel)) adds `cowork_chat_accounts.sees_rooms`: which channels somebody
  reads in the chat program, as it answered last, by the id of their `cowork_chat_rooms`. Expand only: a column with a constant default.
- `0749_studio_ways.sql` (BLD-9, [the way of an organisation](../agents/ways.md)) adds, on the tenant convention with `guest_limit`, `studio_ways`: a way from development to live, with
  its steps in one column: the branch of each, what must be true before something comes into it, and the areas of Runtimes that get its releases; and with `project_access` besides,
  `studio_project_ways`: which way a project goes, and `studio_step_values`: the places of its files whose value belongs to the step, without the value. The functions `studio_way_of()` and
  `studio_step_of()` say which way a project goes and which step a branch is there, for the queries that ask what holds for a branch. `studio_releases.places` says which areas get a release;
  empty means every one, as before. Expand only: new tables and functions, and a column that may be empty.
- `0750_publications.sql` (SHW-3, [published creations](published-creations.md)) adds six tables on the tenant convention with `guest_limit`: `publications`, a creation with an address, found by the
  SHA-256 of the name in it and kept when its workspace is deleted; `publication_versions`, the copies that are kept, each an object of the class `published_page`; `publication_people`, whom it names;
  `publication_visitors`, who opened it; `publication_rows`, what is kept with it, where `is_visitors` marks what the next version leaves alone; and `publication_rules`, how far people may publish. Expand
  only: new tables.
- `0751_hosted_code_index.sql` (WIS-1, [the code index on the platform](code-index-on-the-platform.md)) adds, on the tenant convention with `guest_limit`, `hosted_code_indexes`, one row for
  a connected repository: whether it is to have an index (`choice`; null follows `org_git_settings.code_index_scope`), how far it is, the newest push that no build has begun with, and which
  copy of the service has the row until when; and `hosted_code_files`, the file of its words and the one of its graph, with their keys under the organisation's key. Their bytes are objects of
  the class `code_index`. `code_index_copies` is global: the copies of platform-api that answer questions now. `workspaces.kind` gets `code_index`, the machine that reads the repositories.
  Expand only.
- `0752_studio_improve_branches.sql` (END-2, [into another branch](../agents/improve.md#into-another-branch)) adds to `studio_improve_decisions` in which branch a change was taken over (`branch_id`, without a
  reference, because the decision outlives the branch) and with which version of the project that branch came in (`arrived_version`, `arrived_at`). `studio_finding_events.what` takes `arrived`. Expand only: columns that may be empty.
  `0753_studio_improve_branches_index.sql` builds the index of what has not come in yet, while people write.
- `0754_shared_chats.sql` (SHW-4, [share one chat](share-a-chat.md)) adds, on the tenant convention with `guest_limit`, seven tables. `shared_chats`: a chat of a workspace that is
  shared now, with what is left out and how far its copy is; everything else goes with its row. `shared_chat_people`: with whom, a person, a group or a group of the directory, one row
  each, with a reference to the membership of whoever shared it, so that it ends when they leave. `shared_chat_entries`: the copy, one row for each message or step at its place, sealed
  with the organisation's key; `n` is the state of the copy that brought it, so that a reader asks for what is newer. `shared_chat_files` (the objects that it shows, by SHA-256),
  `shared_chat_words` (messages on their way to the chat), `shared_chat_reads` (who has it open) and `shared_chat_rules` (how far an organisation lets its people share).
  Expand only: new tables.
- `0756_code_search_numbers.sql` (SCN-5, [searches for slow places, unused code, missing tests and barriers](quality-searches.md)) adds the numbers of these searches: `security_findings.amount`,
  how much of it there is; `security_takes.area`, which search a take-in was of, where null means about security; `security_repairs.measured` and `cowork_threads.measured`, what was counted before
  and after a repair; and `security_repair_findings.n`, which number a finding has in the thread's task. Expand only: columns that may be null or have a constant default.
- `0757_studio_cases_of_branches.sql` (BLD-9, [one branch into another](../agents/bring-into.md)) says of each test set, test case and marked case of a step where it began: `made_in` on `studio_test_sets`, `studio_test_cases`
  and `studio_class_cases` is the branch in which somebody added it, `decided_in` and `marked_in` the one in which somebody decided about it or marked it (null: this one), and `first_id` the number of the first one of its
  copies. With the time beside it, Studio knows whether another branch has seen it. Expand only: a null in every row of before.
- `0758_cowork_repository_looks.sql` (AUT-3, [events of a Git host](start-a-task.md#events-of-a-git-host)) adds `cowork_repository_looks` on the tenant convention with
  `guest_limit`: one row for each part of a repository that a task of Cowork listens to, with when it was looked at, what the next look compares with, and why a look failed. It goes
  with its repository. `cowork_tasks.enabled_at` says when a task was switched on again last. Expand only: a new table, and a column that may be empty.
- `0759_oauth_device_codes.sql` (CLI-1, [sign in with a code](oauth.md#sign-in-with-a-code)) adds the global table `oauth_device_codes`: a program that waits for a person to type its code. It hangs on an
  `oauth_requests` row and goes with it; `nexgile_app` has no grant. Expand only: a new table.
- `0760_rule_papers.sql` (GRD-3, [papers for an assessor](../agents/papers-for-an-assessor.md)) adds, on the tenant convention with `guest_limit`, two tables. `studio_control_states`:
  how it stands with a control of a security standard, one row for each, with the reason sealed with the organisation's key; `revision` counts the changes, so that nobody overwrites
  what another person has just written. `studio_paper_files`: a file for an assessor (an object of class `studio_rule_paper`) and which points it shows; it goes when its object goes.
  Expand only: new tables.
- `0761_cloud_sign_ins.sql` (MCH-13, [sign-in to a cloud account](cloud-sign-in.md)) adds, on the tenant convention with `guest_limit`: `identity_names`, how tokens
  name an organisation, which stays after its deletion so that nobody gets the name again (so its `org_id` has no foreign key); `cloud_sign_ins`, what an administrator
  allows, with the names that the cloud gave; `cloud_sign_in_places`, for which repositories and sets of rules; and `cloud_sign_in_uses`, for which thread there was a token
  in the last 30 days. And the global table `identity_keys`, the keys that sign these tokens, apart from `signing_keys`. Expand only: new tables.
- `0762_benefit_numbers.sql` (CTL-11, [numbers that show whether it helps](benefit.md)) adds, on the tenant convention with `guest_limit`, what the page Benefit is made of. The
  facts: `benefit_repositories` (when a repository was read last), `benefit_requests` (one row for a pull request, without its words), `benefit_days` (who used an agent on
  which day, in which thread) and `benefit_threads` (threads that finished). The sums, without a person: `benefit_sums` and `benefit_people`. And `benefit_orgs`: what the
  organisation entered, and how far the count is. The facts stay when a thread or a workspace goes; a person who is deleted is taken out of them. Expand only: new tables.
- `0763_cowork_task_checks.sql` (AUT-4, [only when](start-a-task.md#only-when)) adds `cowork_task_checks` on the tenant convention with `guest_limit`: what looks at the messages of a task
  before a run begins, a sentence for a model or a file of the workspace, how many it decided and how many of these people turned around, what its answers cost in a month, and which server
  asks now. It goes with its task. `cowork_task_messages` gets what the check said of a message, what it cost, who decided in its place, and the hash of the mark by which an event of GitHub
  is known that came in twice. `0764_cowork_task_checks_index.sql` indexes the messages that wait for a check or a person, and the marks, without a lock. Expand only: a new table, and
  columns that may be empty.
- `0765_computers.sql` (CLI-7, [folders of own computers](../desktop/share-a-folder.md)) adds two tables on the tenant convention with `guest_limit`: `computers`, one row for each computer whose
  person lets their chats use folders on it, found by the SHA-256 of the secret of its line, never with the names of the folders; and `computer_rules`, how far that may go in an organisation. Expand
  only: new tables.
- `0766_cowork_chat_homes.sql` (AUT-8, [workstreams in chat](workstreams-in-chat.md)) adds `cowork_chat_homes` on the tenant convention, with `guest_limit`: which workstream of a workspace lives in
  which channel of a chat program, who looks after it there, when its summary comes, how it stood when its workspace spoke last, and what the next summary is compared with. A row goes with its
  channel, its program or its workspace. `cowork_chat_conversations.home_id` and `runner_thread` say which workstream a conversation belongs to, and which of its threads.
  `0767_cowork_chat_homes_index.sql` indexes them without a lock: one conversation for each thread. Expand only: a new table, and two columns that may be empty.
- `0768_personal_secrets.sql` (CTL-8, [secrets of your own](personal-secrets.md)) adds, on the tenant convention with `guest_limit`: `personal_secrets`, a variable of one person
  with its value encrypted with the organisation's key; `personal_secret_places`, the workspaces and repositories that one is for; and `personal_secret_rules`, what the
  organisation allows. A person's rows go with their membership. Expand only: new tables.
- `0769_cowork_thread_changes_sent.sql` (CLI-2, [changes that you did not push](api-threads.md#changes-that-you-did-not-push)) adds `changes_base` and
  `changes_patch` (at most 5 MiB) to `cowork_threads`: they hold what came with a start until the workspace has it, and are empty then. Expand only.
- `0770_voice_talk.sql` (EVR-4, [talk with the agent](talk-with-the-agent.md)) adds to `org_ai_policies` who speaks the answers of a talk and how many minutes a person may talk
  in a day (`talk`, null while nobody chose, with a version of its own), and the table `talk_days` on the tenant convention with `guest_limit`: the seconds of each person on each
  day (UTC), and the talk that goes on now. Expand only: columns that may be empty or have a default, and a new table.
- `0771_phone_licences.sql` (MCH-8, [phone apps](phone-apps.md)) adds `org_phone_licences` on the tenant convention with `guest_limit`: who accepted the licence of the
  Android tools for an organisation, when, and the date of the text. Expand only: a new table.
- `0772_browser_sign_ins.sql` (SHW-9, [browser sign-ins for the whole organisation](browser-sign-ins.md)) adds on the tenant convention with `guest_limit`: `browser_sign_ins`, one row for the
  sign-in of an environment, by its name and its whole address, with the cookies and the test account encrypted, until when it holds, and which workspace signs in again now;
  `browser_sign_in_offers`, what waits 15 minutes for an administrator; `browser_sign_in_uses`, which workspace opened it and when, for 90 days; and `browser_production_places`, the
  addresses that a project file marks as production. A sign-in that ended has no cookies and no password any more. Expand only: new tables.
- `0773_cowork_thread_messages_waiting.sql` (LST-4, [limits under load](limits-under-load.md#alarms)) indexes the messages that no thread from outside has
  yet: the worker looks for the oldest one each minute (`cowork_waiting_seconds`). It changes no table.
- `0774_repository_rights.sql` (CTL-5, [who sees which repository](repository-rights.md)) adds, on the tenant convention with `guest_limit`, four tables. `repository_rights`: whether a Git
  server said that a person may read a repository. `repository_rights_looks`: when it was asked for that person, and why it gave no answer. `workspace_access_held`: the places of people in
  workspaces that hold a repository which they may not read; such a row is taken out of `workspace_access` and goes back there. `workspace_repository_allowances`: whom an owner let in by
  name. All of them go with the membership, the repository and the workspace. `org_git_settings` gets `repositories_by`. Expand only: new tables, and a column with its default.
- `0775_look_back.sql` (WIS-6, [look-back.md](look-back.md)) adds `org_ai_policies.allow_look_back`, whether chats can be looked back at: true until an admin
  turns it off. Expand only: a new column with a default.
- `0776_company_map_asked.sql` (USE-10, [Ask](company-map-ask.md)) adds `company_map_asked` on the tenant convention with `guest_limit`: what people asked the company map, for
  90 days and for themselves alone. A row has the words of a question, which question it went on from, how it ended, and how it was counted, so that the same question is
  counted the same way; never a number, a row or a word of an answer. `held_by` and `held_until` say which copy of platform-api answers it. Expand only: a new table.
- `0780_are_we_affected.sql` (SCN-4, [are we affected](are-we-affected.md)) adds four tables on the tenant convention with `guest_limit`: `security_package_places`, a branch or a
  version of a repository whose packages are read; `security_package_files`, each file there that names packages; `security_packages`, one package in one version; and
  `security_package_notices`, which weakness the owners were told of. Three tables have no tenant: `advisories`, `advisory_ranges` and `advisory_reads` hold the open database of
  weaknesses, the same for everybody; the request role only reads them. Expand only: new tables.

- `0777_company_sources.sql` (CMP-3, [the sources of the company map](company-map-sources.md)) adds nine tables on the tenant convention with `guest_limit`. `company_sources`: a system of the
  company, whoever reaches it; one that somebody joined with another keeps its row, and `into_id` and `root_id` say whose part it is. `company_source_people`, who sees it; `company_source_keys`,
  by which the entries of the map name it, where a key stays without a source so that it is never given twice; `company_source_ways`, the database of Cowork or the connection of a Runtime, without
  a reference, because one that was deleted is said; `company_sources_apart`, what is not the same; and `company_source_secrets`, the secret of the digests, encrypted with the organisation's key.
  `studio_runtime_source_areas`, `studio_runtime_sources` and `studio_runtime_source_tables` are what a Runtime tells of its connections, and go with it. `data_tables` gets `primary_key` and `refs`,
  null until the next check has read them. Expand only: new tables, and columns that may be null.
- `0778_studio_map_things.sql` (CMP-2, [things and words](../agents/package-format.md#things)) lets `studio_map_entries` and `studio_map_decisions` have the kinds
  `thing` and `word`. Both are descriptions, and no row of a source stands in them. Expand only: wider checks.
- `0781_company_matches.sql` (ONE-3, [matching records](../agents/matching.md)) adds, on the tenant convention with `guest_limit`, three tables for records of two sources that have no
  number in common. `company_match_runs`: a match that somebody started or that ran at night, how far it is, and what came out, in numbers alone, for 90 days. `company_match_keeps`: that a
  person wants the pairs of a match to be kept, with whose rights, and what the next night needs. `company_match_pairs`: the two keys of each pair, up to 500 together, encrypted and bound to
  their match and row; nothing else of a record. All of it goes with each of the two sources, the kept pairs with their person. Expand only: new tables.
- `0783_company_map_places.sql` (GRF-1, [the company map as a graph](company-map-graph.md)) adds `company_map_places`, on the tenant convention with `guest_limit`: where each box of the graph
  stands, for each way to group it, the same for everybody in the organisation. It has no reference to the entries, because a group is none: a place whose entry is gone, or that a person may not
  see, is given to nobody. Expand only: a new table.
- `0784_company_map.sql` (CMP-1, [the company map](company-map.md)) adds five tables on the tenant convention with `guest_limit`. `company_maps`: the map of an organisation with its
  version, and the row that every write locks. `company_map_entries`: the entries as they are written now, with what the lists search and which sources somebody has to be allowed to
  ask. `company_map_texts`: every text that counted, from which version to which. `company_map_versions` and `company_map_decisions`: who decided what, when and why. All of them go with
  the organisation. Expand only: new tables.
- `0785_package_notices_org.sql` (SCN-4, [are we affected](are-we-affected.md)) adds the foreign key to `organizations` that `security_package_notices` lacked:
  its rows stayed after an organisation was deleted.
- `0786_tunnel_rules.sql` (CLI-4, [SSH into a workspace](ssh.md)) adds `tunnel_rules` on the tenant convention with `guest_limit`: whether people of an organisation may reach its
  workspaces with SSH from their own computers, and with keys of their own. Expand only: a new table.
- `0788_company_map_places_group.sql` (GRF-1, [the company map as a graph](company-map-graph.md)) adds `within` to `company_map_places`, the group in which a box stands at its place, and
  to its key: a box that comes into another group finds a new place there. No release before this one reads or writes the table.
- `0789_tunnel_visits.sql` (CLI-4 and CTL-8, [SSH into a workspace](ssh.md), [own secrets](personal-secrets.md)) adds `tunnel_visits` on the tenant convention with `guest_limit`:
  when a person was last in a workspace from their own computer, so that its runner gets what is theirs as after a visit with the browser. Gone after two days. Expand only: a new table.
- `0790_data_rows.sql` (ACR-5, [who sees which rows](data-rows.md)) adds, on the tenant convention with `guest_limit`, two tables. `data_people`: what administrators keep of a person so that a
  column of a database can say whose a row is, such as the region. `data_person_accounts`: the account that a person has in a database of their own, its secret encrypted with the
  organisation's key. Both go with the membership, the second one with the connection too. `data_connections` gets `row_rules`, whose rows a question gives; `data_questions` gets
  `own_rows` and `chat_id`; `data_tables.state` may be `own_rows` or `rows_not_set`. The trigger `data_tables_rows_guard` keeps the release before from opening a table with such a rule.
  Expand only: new tables, columns with a default, and a wider check.
- `0791_company_map_versions.sql` (CMP-7, [versions of the company map](company-map-versions.md)) adds `company_map_uses`, on the tenant convention with `guest_limit`: which entry of the map a
  place of the product works with, such as a project of Studio or a kept answer, with which version, and when it said so last. What the place is called, and who may see it, stands in its own
  table. `company_map_texts` gets `meaning`, a digest of the part of a text on which answers hang; `data_schedule_runs` gets `map_version_at`, the version with which an answer was worked out;
  and a decision of the map can be `back`. Expand only: a new table, columns that may be null, and a wider check.
- `0793_org_plugins.sql` (CTL-14, [plugin rules](plugin-rules.md)) adds five tables on the tenant convention with `guest_limit`. `org_plugin_rules`: whether all plugins may be
  used, only those of the list, or none, and a number that goes up with each change that a workspace has to hear of. `org_plugin_marketplaces`: where plugins are listed.
  `org_plugins`: a plugin of the list, or one that is forbidden, where it comes from, what holds for it, and which version is used. `org_plugin_versions`: each version
  that was read, with its bundle (an object of the class `plugin_bundle`), its checksums and what it may do. `org_plugin_troubles`: what a workspace says is wrong there
  with a plugin. To `workspace_rules_held` it adds `plugins_stamp`: which change of these rules the machine of a workspace holds.
- `0794_org_outgoing.sql` (CTL-10, [an installation for one customer](single-customer.md#nothing-goes-home)) adds two tables on the tenant convention with `guest_limit`, which only an
  installation for one organisation reads or writes. `org_outgoing`: one row for each kind of outgoing connection that an administrator switched, with who did it and when.
  `org_update_looks`: when the update service was asked last, and the versions that it named. Expand only: new tables.
- `0795_company_map_leaving.sql` (GRF-2, [the company map](company-map.md#the-life-of-an-entry)) adds `leaving` to `company_map_entries`: somebody who may not approve wants the entry out, and
  nobody has decided. Who, when and why stands in `about`. A decision of the map can be `want_out` and `keep`. Expand only: a column with a default, and a wider check.
- `0797_company_map_models.sql` (DRF-4, [bring in a model](company-map-models.md)) adds `company_map_models`, on the tenant convention with `guest_limit`: the models of other programs that
  came into the company map as drafts, by the name that people gave each, so that a newer file finds its entries again. It has where the model came from and in which sources its tables are,
  how many numbers were written over, and what somebody said about a number that the map had already. The file is not kept. Expand only: a new table.
- `0798_data_apps.sql` (ACR-8, [systems that are no database](data-apps.md)) lets `data_connections.system` be Salesforce, SAP, ServiceNow or Microsoft Dynamics. `max_calls` and
  `day_calls` say how often such a system is called for a question and in a day, `calls_on` and `calls_used` count them, and `reading_confirmed_by` with `reading_confirmed_at` is who said
  that its account can only read, where the system does not tell it. `data_questions.calls` is how many calls a question took. Expand only: a wider check, and columns that are null or have
  a default. `0799_data_apps_index.sql` adds the index for who confirmed it, without holding up the table.
- `0800_company_map_watch.sql` (CMP-8, [when a source changes](company-map-changes.md)) adds three tables on the tenant convention with `guest_limit`. `company_map_looks`: the last look at a
  source of the company map. `company_map_watched`: what each entry was right with and what changed for it, gone with the entry. `company_map_table_prints`: the tables as they were then, once
  for all entries. `studio_runtime_sources` gets `wanted_at`, empty at first, and the check of `company_map_decisions` one more word. Expand only.
- `0801_cowork_closed_doors.sql` (the epic DOR, [threads from outside](threads-from-outside.md)) adds `cowork_closed_doors`, on the tenant convention: a row for each way in
  for threads (the API, other AI tools, the terminal program) that an administrator closed, with who and when. No row: it is open. Expand only: a new table.
- `0803_data_person_sign_ins.sql` (ACR-8, [each person's own sign-in](data-apps.md#each-person-with-their-own-sign-in)) adds `data_person_tries`, on the tenant convention with `guest_limit`:
  sign-ins that a person began on a page of such a system and did not come back from yet, good for ten minutes. In `data_person_accounts` the tokens of a sign-in stand where the secret of an
  account does; `secret_encrypted` is null when the system does not take it any more, `account` when it does not say who signed in, and `renewing_until` lets one program renew it at a time.
  Expand only: a new table, a new column, and two columns that may be null.
- `0804_customer_keys.sql` (CTL-9, [an organisation's own key](customer-keys.md)) adds two tables on the tenant convention with `guest_limit`. `org_customer_keys`: the key in the
  organisation's own account at a cloud that its data lies under, how far a change-over is, and since when the key does not open anything. `object_seals`: the key of each file that
  is encrypted before it gets to the storage. And two columns: `org_keys.customer_key_id`, which of these keys wraps a data key inside the master key's wrapping, and
  `organizations.key_locked_at`, since when nobody is let in because that key does not work. Expand only: new tables and nullable columns. The release from before
  reads everything but what lies under a customer's key.
- `0805_customer_keys_index.sql` (CTL-9) builds the partial index over the organisations that are locked, without stopping writes.
- `0806_company_map_quality.sql` (PRV-2, [how right the map is](company-map-quality.md)) adds three tables on the tenant convention with `guest_limit`. `company_map_questions`: questions whose
  answer somebody knows, with that answer and the sources that it needs. `company_map_measures`: that they were asked again, with which version of the map and which model, and which worker has it.
  `company_map_measured`: what came out of each, a verdict and how it was counted, never a number. `company_map_asked` gets `measured` for a question that belongs to a measurement. Expand only: new
  tables, and a column with a default.
- `0807_company_map_notes.sql` (CMP-6, [notes and terms](company-map-notes.md)) adds `company_map_notes`, on the tenant convention with `guest_limit`: what became of each note on a database
  and each term of Specs that a program has read for the company map, which entry it belongs to, the words of it that say something else, and who decided or asked about it. The note and the
  term themselves are not copied and not changed, and the row goes with them. Expand only: a new table.
- `0808_workspace_systems.sql` (MCH-11, [Windows and macOS machines](own-machines-windows-macos.md)) adds `system` to `workspaces`: `windows` or `macos` for a workspace on such a machine of
  the organisation, null for Linux. A check wants a machine or a pool of the organisation beside another system. Expand only: a column that may be null, and a check that no row of today breaks.
- `0809_questions_across.sql` (ACR-3, [questions over several sources](questions-over-several-sources.md)) adds `data_questions_across`, on the tenant convention with `guest_limit`: a
  question as it was written, in the names of the company map, the entries that it rests on, what each source was asked about with the sums of its questions, and what became of it. Never a row
  of a source, and never a key that went from one source to the next. Kept for 180 days. `data_questions` gets `across_id` and `part`, for the questions that were a part of such a one; they
  go with it. Expand only: a new table, and two columns that are null.
- `0810_questions_across_index.sql` (ACR-3) builds the partial index for that reference, without stopping writes.
- `0811_company_map_draft_runs.sql` (DRF-1, [the agent that drafts](company-map-drafts.md)) adds five tables on the tenant convention with `guest_limit`. `company_draft_runs`: one piece of work, what
  somebody ordered, how far it is, what it cost, what it left out and could not find out. `company_draft_sources`: its sources, each free for one draft at a time. `company_draft_questions`: what it
  asked a person, and the answer. `company_draft_entries`: which entries it wrote, in groups. `company_draft_work`: what a worker that was stopped has found already; it is gone when the draft ends. No
  row of a source is in any of them. Expand only: new tables.
- `0812_system_openings_for_rule_sets.sql` (MCH-12 with CTL-6, [systems in your own network](inner-systems.md)) adds `rule_set_id` to `relay_system_openings`: a system is open for a set of
  rules, besides for workspaces and repositories, and the opening goes with the set. `0813_system_openings_for_rule_sets_index.sql` builds its index. Expand only: a column that may be null,
  and a check that took the place of a narrower one.
- `0814_company_match_answers.sql` (ONE-4, [doubtful pairs](../agents/matching.md#doubtful-pairs-somebody-looks)) adds `company_match_answers`, on the tenant convention with `guest_limit`: what somebody said about
  two records, with their two keys encrypted and bound to the match and the row, and nothing else of a record. `company_match_keeps` gets `lessons`, `taught_at` and `answers_since`: what the program has learned
  from the answers, in numbers. The answers go with each of the two sources and when somebody switches the keeping off. Expand only: a new table, and columns that may be null or have a default.
- `0815_company_map_gate.sql` (PRV-2, [before something new counts](company-map-quality.md#before-something-new-counts)) adds `company_map_gates`, on the tenant convention with `guest_limit`: one
  row for an organisation whose map has questions with known answers, which says whether a new version or a new model waits to be measured, and which one answers until then. `company_map_measured` gets
  `again` and `is_worse`. Expand only: a new table, and columns with a default. The release from before answers out of the newest version, also while that one waits.
- `0816_api_token_numbers.sql` (USE-9, [the company map for programs](company-map-as-code.md)) adds `api_token_numbers`, on the tenant convention with `guest_limit`: which numbers of the company map an API token may
  ask, by which fields it may split them, what each was made of when it was chosen, and in whose name the token asks. Its rows go with the token, and when that person leaves the organisation. Expand only: a
  new table.
- `0817_company_map_key_counts.sql` (CMP-8, [when a source changes](company-map-changes.md#when-keys-find-no-partner-any-more)) adds `company_map_key_counts`, on the tenant convention with
  `guest_limit`: how many keys of a thing, of a link to a thing or of a match found their partner in another source when they were counted last, and when they are counted again. Gone with the
  entry. `company_map_watched` gets `partners`, the best share since the entry was right last. Numbers and names of tables, never a key. Expand only: a new table, and a column that is null.
- `0820_company_map_asked_with_map.sql` (PRV-2, [Ask with the company map](company-map-ask.md#with-the-company-map-over-several-sources)) lets `company_map_asked` and `company_map_measured` keep a question that was
  counted with the names of the map. It names no source, because it can need several. Expand only: two checks that allow more.
- `0822_company_map_papers.sql` (DRF-3, [documents in a draft](company-map-drafts.md#documents)) adds `company_map_papers`, on the tenant convention with `guest_limit`: what the entries of the company map call
  each document of Knowledge, and which version of its text they rest on, with how the last look found the file ([when a document changes](company-map-drafts.md#when-a-document-changes)); what it found for an entry stands in `company_map_watched`, with `paper <id of the file>` as the source. Its row stays when the file is deleted, and points to none, so that nobody is shown a sentence of a file that nobody may open.
  `company_draft_papers`: the documents that a draft reads, and what became of each; gone with the draft and with the file. No word of a document is in either. Expand only: new tables, filled once with what the map has.
- `0823_company_map_draft_numbers.sql` (DRF-2, [numbers in a draft](company-map-drafts.md#numbers)) adds `numbers` to `company_draft_runs`: each number that a draft found in a view, a kept answer or
  a question, with its places and what came out of the try, which is one total for a closed month and no row. `company_draft_questions.asks` takes two more: `which_number` and `limit`.
- `0824_company_map_other_tools.sql` (USE-8, [the company map from another AI tool](company-map-from-other-tools.md)) adds `other_tools` to `company_maps`: whether other AI tools may read the map and ask
  through it, as an owner or admin says. True for every organisation until somebody says something else, because each person agrees for their own tool first. Expand only: a new column with a default.
- `0825_company_map_field_counts.sql` and `0826_company_map_field_counts_index.sql` (ONE-5, [which system leads](../agents/who-counts.md)) add to `company_map_key_counts` the columns `fields`,
  `fields_at`, `fields_why`, `fields_tries`, `fields_next_at` and `fields_asked_at`: in how many records of a thing its systems do not say the same of a field. Only rows of a thing have them. The index
  is for the clock. Both only add, and the numbers are made again by the next counting.
- `0827_company_map_word_choices.sql` (USE-1, [with the company map](data-questions.md#with-the-company-map)) adds `company_map_word_choices` on the tenant convention with `guest_limit`: what a word with
  several meanings means for one person, as the key of an entry of the map. Gone with the membership. Expand only: a new table.
- `0828_company_wrong_answers.sql` (DRF-5, ["This is wrong"](company-map-wrong-answers.md)) adds `company_wrong_answers` and `company_wrong_said`, both on the tenant convention with `guest_limit`: an answer about data
  that somebody called wrong, how it was counted, and which change of the company map the agent found for it; and what each person said of it, once for each person. The answer itself is not kept. The same question waits
  there once at a time, and so does the same change. Expand only: new tables, which the previous release does not know.
- `0830_company_map_home.sql` (USE-9, [a repository as the home of the map](company-map-as-code.md#a-repository-as-the-home-of-the-map)) adds `company_map_homes` and `company_map_home_files`, on the tenant
  convention with `guest_limit`: the repository, the branch and the folder in which the files of the company map lie, how far the two are, and which entry each file is. No word of an entry stands there. To
  `company_map_entries` it adds `beside`: changes wait beside what counts, so the entry is among those to decide. It has what each of them rests on, because only whoever may see one of them is told. Expand only: two new tables, and a column that can be empty.
- `0831_spec_map_reads.sql` (USE-5, [words of the company map in Specs](../specs/terms.md#words-of-the-company-map)) adds `spec_map_reads`, on the tenant convention with `area_limit`: which entries of the
  company map a document uses, in which of its requirements, and the requirements that set a target for a number, as a program read them out of the revision that the row names. It holds ids and numbers of
  requirements, and no word of the document. Gone with the document. Expand only: a new table.
- `0832_cowork_task_messages_counted.sql` (LST-4, [limits under load](limits-under-load.md#what-was-found-and-repaired)) tells PostgreSQL that a task of `cowork_task_messages` is in one workspace and a
  workspace in one organisation (`create statistics`), and counts the table anew. Without it a plan that is made once for every task reads all messages that the task ever kept for each new one.
- `0833_pull_request_chats.sql` (PRQ-5, [read a pull request](read-pull-requests.md)) adds `pull_requests.agent_workspace_id`: in whose workspace the chat or the thread was that wrote a pull request which a
  program opened, or which an agent opened in the name of a person. Null for every other one. Expand only.
- `0834_data_turns.sql` (ACR-9, [the budget of a source](data-connections.md#the-budget-of-a-source)) adds, on the tenant convention with `guest_limit`, two tables. `data_turns`: one short line for each
  question that waits for its turn at a source or has it, over every copy of platform-api, and only so long. `data_source_load`: how a source is at the moment, which is its work of the last hour by the
  minute, since when it gives no answer, and whether it is slower than usual. Both go with the connection, and neither has a row, a statement or a name. `data_connections` gets `at_once`, `hour_minutes`
  and `people_only`; `data_questions` gets `is_program`, and `studio_runtime_sources` gets `at_once`, which a Runtime tells. Expand only: new tables, and columns with a default or empty.
- `0835_watched_pull_requests_changed.sql` (LST-6, [watches](runner-control-channel.md#watches-and-github-wakes)) adds `runner_watches.changed_at`: when something last happened to a pull request that a
  workspace which runs waits for. Null once the workspace was told.
- `0836_company_map_watched_numbers.sql` (USE-6, [watched numbers](company-map-watched-numbers.md)) adds `company_map_number_watches`, `company_map_number_hears` and `company_map_number_looks`, on the tenant
  convention with `guest_limit`: which number of the company map a person watches, with its limit and its times, who hears of it besides them, and what each look found, once for each time that was due. A value
  of a number stands there, and no row of a source. Gone with the person's membership. Expand only: new tables, which the previous release does not know.
- `0837_references_without_an_index.sql` (no transaction) gives two references of 0833 and 0836 an index, as `0384` did for others: what names a workspace in `pull_requests`, and who hears of a watched
  number in `company_map_number_hears`. Expand only.
- `0838_company_map_watch_rule.sql` (USE-6, [watched numbers](company-map-watched-numbers.md)) adds `company_map_number_watches.rule_at`: since when a watch has its limit and its days, so that what it found
  before is not read as if it had been judged by them. Null where it has always had them. Expand only: one column that is empty at first.
- `0839_data_pages_of_the_map.sql` (USE-3, [a page over the company map](data-questions.md#a-page-over-the-company-map)) lets `data_pages.connection_id` be null for a page that asks with the names of
  the company map, and adds `source_ids` (the connections that it reached), `kept_asked` (what each of them was asked for the kept numbers, without keys and rows) and `map_version_at`. `data_schedules`
  gets `map_told_at`, up to which version its person was told what changed, and `data_schedule_runs` gets `away_source`, the source that did not answer at first. New is `data_page_changes_read`, on the
  tenant convention with `guest_limit`: up to which version somebody has read what changed on such a page. Expand only: a column that may be null, new ones with a default or null, and a new table.
- `0840_company_map_number_goals.sql` (USE-6, [the goal of a workstream](workstream-goals.md)) adds `company_map_number_goals`, on the tenant convention with `guest_limit`: how the goal of a workstream stands
  that a number of the company map measures, for the page of that number. The goal with all its values is in its workspace. Gone with the workspace, and when the goal is over. Expand only: a new table.
- `0841_ends_of_alarms.sql` (BTN-4, [../specs/feedback.md](../specs/feedback.md#alarms-from-production)) adds `ends_heard` to `feedback_alarm_addresses`: a digest and the sender's own time of the last 100 alarms that
  ended within two days, so that a beginning that arrives after its own end does not stay open. Expand only: one column with a default.
- `0843_sso_client_secret_ends.sql` (END-5, [a new client secret](single-sign-on.md#a-new-client-secret)) adds the last day of an OpenID Connect client secret to `org_identity_providers`, and the next
  secret while it waits for its first sign-in. Expand only: five columns that can be null, and a check that the next secret is whole or not there.
- `0844_asked_page.sql` (SRC-17, [../specs/publishing.md](../specs/publishing.md#for-operators)) adds `asked` to `spec_publications`: the page or file that Confluence or SharePoint was asked for,
  until its id is known, so that a lost answer makes no second one. Expand only: one column that is empty at first.
- `0847_wanted_while_open.sql` (#2506, [../specs/knowledge.md](../specs/knowledge.md)) adds `wanted` to `knowledge_sync_runs`: what somebody asked of a source while it was being copied. The run that is
  open began before, so it keeps the wish, and the next one starts as soon as it has ended. Expand only: one column that is empty at first.
- `0848_audit_names.sql` (END-5, [what an entry of the audit log is about](audit-log.md#what-an-entry-is-about)) adds `audit_names`, on the tenant convention with `guest_limit`, `project_access` and
  `unit_access`: what a thing of Studio, a group or a unit was called that is deleted or has another name since. Triggers `audit_name_keep` on their tables write it, in the transaction that
  deletes or renames; the request role only reads it. Expand only: the version before leaves the table alone.
- `0849_audit_target_index.sql` (END-5, `-- migrate: no-transaction`) builds `audit_events_one_target_idx` on the target of an entry and drops `audit_events_target_idx` of `0662`, which was on
  `left(target_id, 200)` and never served the request role: under row-level security a condition is looked up in an index only when its functions are leakproof. The version before reads as it did.
- `0850_map_answers_by_the_clock.sql` ([a page over the company map](data-questions.md#a-page-over-the-company-map)) adds the trigger `data_schedule_runs_map_guard`: a release from before
  0839 cannot take an answer by the clock that is worked out over the company map. It knows no such page, and would stop the order for good. The answer waits for a release that knows it.
  Expand only: a function and a trigger.
- `0851_found_by_function.sql` (END-5, [an index that serves nobody](#writing-queries)) adds seven functions (`security definer`, fixed search path, only rows of `app.org_id`) that answer with ids
  found by an index that the request role cannot use: `comments_of_agent_chat`, `suggestions_of_agent_chat`, `links_of_pull_request`, `pages_titled`, `runtime_use_of_person`, `people_with_address`
  and `coding_agent_worked_on`. The question that calls one reads the rows themselves, under its policies. Expand only: functions.
- `0852_review_lists_in_all_scripts.sql` (END-5, [what a form takes is kept](platform-api.md#what-a-form-takes-is-kept-and-read-again)) makes the checks of the lists in
  `review_repositories` and `review_approval_rules` wider: branches, authors, paths and names of checks fit in every script, as many and as long as the forms take them.
  Expand only: wider checks, added as not valid and validated after it.
- `0854_audit_names_of_specs.sql` (#2522, [what an entry of the audit log is about](audit-log.md#what-an-entry-is-about)) adds `spec_project_id` to `audit_names` with the policies `area_limit` and
  `private_area`, and the triggers `audit_name_keep_deleted` and `audit_name_keep_renamed` on the tables of Specs whose rows have a name: what something was called that is deleted or has another
  name since. A new table of that kind gets them too. Expand only: a nullable column and triggers that write for the version before as well.
- `0855_audit_names_project_index.sql` (#2522, `-- migrate: no-transaction`) builds `audit_names_spec_project_idx`, so that the names of a project go with it without a look through the table.
- `0856_audit_names_of_the_app_store.sql` (#2522) gives the trigger function of `0848_audit_names.sql` another look at the app store: the title of an entry is kept when it is deleted only if a version of it was
  approved. It deletes the names that were kept of entries that nobody had approved.
- `0858_large_company.sql` (END-5, [a large company](#writing-queries)) writes nine functions about rights again in PL/pgSQL, with the same answers: `own_roles_of`, `own_rights`, `own_right_held`,
  `org_unit_rights`, `studio_project_rights`, `studio_project_grant`, `studio_projects_shut`, `studio_projects_open` and `org_units_shut`. It adds `own_rights_by_person(org)`, the rights that own roles
  give, of everybody at once. Expand only.
- `0859_large_company_indexes.sql` (END-5, `-- migrate: no-transaction`) builds three indexes for the same: `studio_chats_person`, `workspaces_with_machine` on the workspaces that have a machine or are
  about to get one, and `workspaces_code_index` on the machines that read code for the search. Expand only.
- `0860_company_map_words.sql` (CMP-8, [when a source changes](company-map-changes.md#when-a-source-writes-its-words-in-another-way)) lets `company_map_key_counts` have a row for an object too, and adds
  `words`: how many of its rows have each word by which a number chooses them, and how many other values the column has. Expand only: a column that may be null, and a wider check.
- `0861_name_order.sql` (#2528, [writing queries](#writing-queries)) adds the collation `name_order`, in which "Step 2" stands before "Step 10". Expand only.
- `0862_source_two_ways.sql` and `0863_source_two_ways_index.sql` (#2547, [../specs/sources.md](../specs/sources.md#when-a-passage-can-be-read-in-two-ways)) add to `requirement_sources` what a day or
  an amount of the quoted passage means that can be read in two ways (`read_as`), as a person said, who (`read_as_by`) and when (`read_as_at`). Expand only.
- `0869_folder_of_a_repository.sql` (LST, #2305, [a repository gets another name](github-app.md#in-the-workspaces-that-have-the-repository)) adds `folder_name` to `workspace_repositories`: the name that a
  renamed repository had before, which its folder in the workspace keeps. Expand only: one column that may be null.
- `0870_earlier_main_branch.sql` (LST, #2305, [what names the main branch](github-app.md#what-names-the-main-branch)) adds `earlier_branch` and `earlier_branch_until` to
  `repositories`: the default branch from before the present one, and when it got another one. A branch that a host deletes may be the main one under its earlier name. Both may be null. Expand only.
- `0871_branches_of_threads.sql` (LST, #2305, [names of branches](git-hosts.md#names-of-branches)) lets `runner_watches` have rows of the kind `own_branch`: a branch of a thread whose project names its
  branches otherwise, in `event`, up to 250 characters. Expand only: two wider checks.

`bun packages/db/src/migrate.ts verify` (also `bun run --cwd packages/db migrate:check`) migrates a scratch database
from zero and fails when:

- a table with `org_id` lacks RLS enabled and forced, the `org_isolation` policy on `app.org_id`, an index starting
  with `org_id`, `org_id not null`, or one of the four `nexgile_app` grants;
- `nexgile_app` holds `UPDATE` or `DELETE` on `audit_events`;
- a table has no `org_id` and no row in `GLOBAL_TABLES.md`;
- `organizations` loses its policy on `id`.

## Who reads a copied file

A file that was copied from a document system is read only by who may open it there (SRC-6). The database checks it, so a new
query, route or tool cannot forget it:

- A transaction has a reader, the setting `app.file_reader`: the person of `withOrg(orgId, fn, { userId })`, or what `files`
  says: `{ userId }`, `'nobody'` (a service token, a guest) or `'platform'` (every file). `tx.readFilesAs(reader, fn)` changes it
  for one call. Without any of them only the files that everyone of the place may read are there. A job that has to see every
  file and does not say `files: 'platform'` therefore does nothing with a copied one: say it, add the file of the code to the
  list in `scripts/__tests__/knowledge-file-readers.test.ts`, and let no name, word or number of a file out.
- The policy `source_readers` is restrictive, so it only takes rows away. It is on `knowledge_files` and on each table with a
  file's words. **A new table that names a knowledge file needs it too**, or a line in `WITHOUT` of
  `knowledge/__tests__/knowledge-readers.integration.ts` that says who hides what of it is not for everyone.
- An `update` or `delete` by a reader who may not see the row changes no row and is no error.
- **How old may it be?** The policy knows who reads a file as it was read last. Before words of a file go to somebody,
  `unchecked()` (`knowledge/readers/fresh.ts`) asks whether that was in the last 60 minutes; `knowledgeFileScope`,
  `mayOnKnowledgeFile`, `readableKnowledgeFiles` and the retriever do it for you. When it was not, `AppDeps.db` rolls the transaction
  back, asks the source, and **runs it again**: do nothing outside the database in it that must not happen twice. A job's own
  `ctx.db` does not ask, so for it such a file is not there.
- `knowledge_readable()` gives the lists the reader is in. A `security definer` function runs without the policy, so one that
  reads files asks it itself, as `knowledge_search` does.

## Writing queries

```ts
import type { Db } from '@nexgile/db'

const rows = await db.withOrg(orgId, (tx) => tx.sql`select id, name from workspaces where id = ${id}`, { name: 'workspaces.get' })
await db.withOrg(orgId, async (tx) => {
  await tx.named('workspaces.rename')`update workspaces set name = ${name} where id = ${id}`
  await audit.record({ actorType: 'user', actorId: userId, action: 'workspaces.rename', outcome: 'success' }, tx)
})
```

- The only way to run SQL is the tagged template. Every interpolated value is a bound parameter. No exported function
  takes SQL text, and `tx.sql('select …')` throws.
- Bun's helper form works for rows, update sets and lists: ``tx.sql`insert into t ${tx.sql(rows)}` `` and
  ``tx.sql`… where id in ${tx.sql(ids)}` ``. A JavaScript array passed as a plain value fails. Use the
  `in ${tx.sql(list)}` form. Objects go in as `${obj}::jsonb`.
- A list that can be long and goes in as JSON is written `= any(array(select jsonb_array_elements_text(…)))`, as
  `studio/lists.ts` does. With `in (select jsonb_array_elements_text(…))` PostgreSQL can choose to unpack the list again
  for every row while its statistics do not know the rows yet: 10,000 ids took 17 seconds in place of half a second.
  `apps/platform-api/src/__tests__/query-lists.test.ts` finds the second form.
- The same minute after a large write is where a join of two large tables goes wrong: PostgreSQL takes each condition for one
  that finds a row or two, and reads the second table through again for each row of the first. Read each side once, with its
  own condition, as `with … as materialized`, and join those (`CODE_OF_RULES` in `specs/rule-certainty.ts`: 1 second in place
  of more than 60). `lateStatistics` in `packages/db/src/testing.ts` holds a test database in that minute, so that a test shows it
  every time and not now and then.
- A statement that takes some of what is due makes its choice once: `where id = any(array(select id … limit 20 for update skip locked))`, or
  `with due as materialized (select … for update skip locked) update … from due` when the key has more than one column. Written as
  `where id in (select … limit 20 for update skip locked)` or `from (select … limit 20 for update skip locked) due`, PostgreSQL may make the choice
  again for each row, as soon as it takes the table for an empty one, and each time without the rows that the statement has changed already: it then takes
  everything that waits. A table of things to do is an empty one most of the time. `apps/platform-api/src/__tests__/query-lists.test.ts` finds
  that form, and `store/__tests__/late-statistics.integration.ts` of the Runtime shows it.
- Two more guesses go wrong however long the rows are there. A table with a policy has no statistics for `like`: `path like 'agents/%'` counts as one
  row where there are thousands, and a join behind it reads the other table again for each. And after some requests a connection keeps one plan
  for all values, which knows nothing of how much this project or organisation has. So begin with the small side and look up the other one for each
  row (`cross join lateral (… offset 0)`, `newestAgents` in `studio/agents/store.ts`), and write a set to leave out as `not in (select …)` of a column that is
  never null, which is read once (`changedBy` in `studio/releases/store.ts`: 11 ms in place of 2.6 seconds with 3,000 versions). To see the
  second kind, set `plan_cache_mode` to `force_generic_plan` in the transaction, as the test of `changedBy` does.
- An index on `lower(name)`, on `data ->> 'key'`, on `left(text, 200)`, on `coalesce(…)`, on a citext column, or a GIN index serves nobody under a policy. PostgreSQL looks a condition up in an index
  for the request role only when its functions are leakproof, skips the index otherwise and says nothing. In a test with ten rows, and in `psql` as the owner of the tables, all looks right; with 200,000 rows
  the titles that one page links to took a quarter of a second. `=` and `<` of text, numbers, times and ids are leakproof, and so is `md5(…)`. Three ways out: a column that holds the value as it is asked
  for; a function of the owner that answers with the ids, as those of `0851` do; or a question that reads the rows once for everybody (`standing` in `modules/directory/store.ts`). Such an index can still give
  the order of a list. `apps/platform-api/test/indexes-for-somebody.integration.ts` holds each of them with who it is for, and fails for a new one; the Runtime has the same test.
- Something that is asked about one person, one project or one repository must not be asked again for each of them: a company has 10,000 people. Ask for everybody in one question, and then look each up.
  For who may do what there are `standingOfEveryRow` and `memberMay` (`authz/own-roles.ts`), `peopleToTell` (`specs/authz.ts`, whom a message about a project goes to) and `rulesOf(tx, about)`
  (`modules/own-machines/pools.ts`). A message to those who may decide asked for the rights of each person: 8.5 seconds with 10,000 people. So did a list of people, with `own_rights` in its columns.
- A function of the language SQL that PostgreSQL cannot write into the question itself is planned anew in every statement that calls it, and so are those that it calls. One in PL/pgSQL keeps its plans for
  as long as the connection lives. This counts for what a policy calls, which every statement pays for: `studio_projects_shut` took 9 ms of each before `0858`.
- A subquery of a statement over all organisations names the organisation too (`i.org_id = w.org_id and i.workspace_id = w.id`), or the index that begins with `org_id` is not used: the look for machines that
  nobody knows read 71 million rows for 6,300 workspaces.
- The same holds for what a join is looked up by. Under a policy `w.id = coalesce(t.thread_of, t.id)`, `f.id = value::uuid` and `f.id = (e ->> 'fileId')::uuid` read every row of the organisation: `coalesce` and
  the cast of a text are not leakproof. Write `case when t.thread_of is null then t.id else t.thread_of end`; make the ids first, `= any(array(select value::uuid from …))` or
  `from unnest(array(select x::uuid from …)) b (id)`; or let `jsonb_to_recordset(…) as e ("fileId" uuid)` give them their type. A run of the Runtime that repeats another one, or was started by one, read all
  runs of its area for each step up. `query-lists.test.ts` finds the first form.
- "This one's own, or one that something else names" in one condition (`i.theme_id = t.id or i.id in (select …)`) reads every row as well. Take the ids of both with `union` and look the rows up by them
  (`reportsOf` in `feedback/evidence.ts`: 3 ms in place of 420 with 150,000 reports).
- A change that concerns everybody, such as a rule of the organisation or a Git server that goes, changes its rows with one statement, writes their entries with `auditSink.recordAll` and tells of them
  with one `notifyAccesses`. One after the other, five statements for each of 4,900 places in workspaces took longer than the 30 seconds that a request has. A transaction holds the lock of a workspace for
  no more than a few hundred of them: all transactions of the database share a few thousand locks. `settlePlaces` (`modules/repository-rights/places.ts`) says where the next ones begin.
- A function that answers with a list of people, such as `org_unit_reached_by`, is called with what is the same for all rows: `tx.orgId`, and not `m.org_id`. Called with a column of the row it is asked again
  for each of 10,000 people (5.9 seconds). `query-lists.test.ts` finds it.
- Of what a company ever made, most sleeps. A question about the workspaces that run now begins with `hasMachine` (`modules/runners/has-machine.ts`), the words of the partial index `workspaces_with_machine`.
- Hold a row that others name with `for no key update`, as an ordinary `update` does. Whoever stores a row with a foreign key to it asks for its key, and
  `for update` makes them wait: a comment, a link or an activity row of somebody else then stands still until the end of the transaction, and
  two who wait for each other end as a deadlock, which a person sees as "Something went wrong on our side". `for update` is for a transaction that deletes
  the row or changes its key.
- Two transactions that hold the same rows take them in the same order, whatever the caller's list looks like: the lock of an order or a number
  (`pg_advisory_xact_lock`), the project, the spec, its documents and work items, and of several rows of one kind `order by id`. More of that order:
  - the line of all agent jobs (`lockOrgAgentJobs`) and the lock of new test cases (`lockNewCases`), then the project's next number, then its labels;
  - a work item, the difference that it came from, its bugs, their test cases; a test run before its tests; the work items before the statuses of the board;
  - an automation before its runs; the connected project of a tracker before its tickets (`lockTracker`);
  - the turn of the looks of a project of Studio (`takeTurns`) before its findings; the looks that begin by themselves, the orders and the findings of a Runtime
    before the Runtime, when it is deleted (`holdWorkOf`).
- `apps/platform-api/test/question-per-row.integration.ts` asks every reading route twice, the second time with 60 more rows in every table, and fails when one sends more than 25 additional questions.

  A job that cannot keep the order waits for less than a second, lets go and begins again (`givingWay` in `modules/storage/objects-service.ts`).
  `answeredOrWaiting` in `test/helpers/at-once.ts` is for the test of one such pair: the test holds the first row, the change waits for it, and the test
  still gets the second. Three more tests try it by chance. Two run fourteen changes of one project in the same moment:
  `CHANCE_MS=60000 bun test ./apps/platform-api/src/testing/__tests__/at-once.integration.ts` has test runs, bugs and feedback;
  `CHANCE_MS=60000 bun test ./apps/platform-api/src/specs/__tests__/api.integration.ts -t 'chosen by chance'` has the routes of Specs.
  In the third three people work and type in a project while an agent writes in it, and nothing of theirs may go:
  `CHANCE_MS=60000 bun test ./apps/platform-api/src/specs/recovery/__tests__/beside-people.integration.ts`.
- A statement that had to wait for a row sees the newest version of that row and every other table as it was before the wait. So
  `delete … where not exists (…)` on a limit of money took the limit from an agent that somebody had just put under it. Who decides about a
  row by another table holds the row by a statement of its own first (`select … for update`) and looks and writes in the next one, as
  `dropLimits` in `studio/improve/limits-store.ts` does; and whoever changes the other table holds the same row before. `oneAfterTheOther` in
  `test/helpers/at-once.ts` is for the test of such a pair.
- A list that people read by name has one order, the one in which somebody looks for a name: "Step 2" before "Step 10", whatever is written in capitals, and "Ärger" beside "Arbeit".
  In a query that is ``order by ${nameOrder(tx, tx.fragment`f.name`)}, f.id``, and for the next page the same on the left side of `>`; a list that code sorts takes `compareNames` (both of
  `text-search/name-order.ts`), and one that the browser sorts the `compareNames` of `apps/web/src/specs/by-name.ts`. The cursor of a page holds the name as it is, in full. The order is the collation
  `name_order` of `0861`, which is as fast as `lower(name)`; it needs a PostgreSQL with ICU, as the official packages, images and managed services have it. No index and no unique rule uses it, so that
  a newer ICU breaks nothing: PostgreSQL may say once in each connection that the collation was made with another version, until `alter collation name_order refresh version`.
  `scripts/__tests__/name-order.test.ts` finds a list of Specs or of the documents that has an order of its own. Names for a program, such as paths and the short names in an address, keep theirs.
- `tx.fragment` is the same tagged template without running it: a condition to interpolate into another query of
  the transaction (``const visible = tx.fragment`exists (… where w.user_id = ${userId})` `` then
  ``tx.sql`… where ${visible}` ``). Its values stay bound parameters. PLT-10's activity visibility rules use it.
- Give each transaction and query a name (`{ name }`, `tx.named(…)`): `^[a-z][a-zA-Z0-9_.:-]{0,99}$`. Names are
  the label of `db_query_duration_seconds` (`other` until one of its runs took 100 ms on the instance, and for all but
  the first 300 such queries, so that the metric stays small) and the `db_slow_query` line. SQL text never is.
- `withUser(userId, fn)` sets only `app.user_id`, for a person's rows across organisations (memberships, sessions).
- Ids are UUIDv7 made in the application (`Bun.randomUUIDv7()`), so they sort by time. `withOrg` and `withUser`
  refuse an id that is not a UUID.
- A transaction that throws is rolled back whole.

### Cross-organisation access

`db.system(task, fn)` runs as `nexgile_system` for the named tasks of `SYSTEM_TASKS` in `packages/db/src/db.ts`:
`webhook.route`, `runner.reconcile`, `jobs.claim`, `retention.sweep`, `identity.lookup`, `invitations.lookup`
(PLT-04: an invitation by its token hash), `company.lookup` (the organisations that a person's own confirmed address
lets them join, whether one of them keeps its people in it, and the accounts of an organisation's own verified domains), `migrations`, `idempotency` (PLT-13's `Idempotency-Key` store),
`keys.signing` (PLT-09: the global `signing_keys` table), `keys.master` (PLT-09: organisation keys by master key
id across organisations, for the startup check, `keys.ts rotate-master` and `keys.ts verify`), `audit.seal`,
`audit.verify`, `audit.anchor` and `audit.retention` (PLT-10: sealing, verifying, anchoring and retention of the
audit chains, and retention of the activity feed), and `git.installation.attach` (PLT-05: which organisation holds
an installation, during the install callback), `git.sync` (PLT-05: every attached installation, for the 6-hourly
sync), `settings.write` (PLT-07: the global `platform_settings` table, for `scripts/settings.ts`) and
`runner.auth` (PLT-15: the runner credential of a token's SHA-256, before its organisation is known). PLT-05 uses `webhook.route` for GitHub deliveries. Each call
increments `db_system_access_total{task}` and logs `db_system` at debug level. Every call site is listed with its
reason in `apps/platform-api/src/SYSTEM_DB_USES.md`. `src/__tests__/system-db-uses.test.ts` fails, naming the file and
line, when a `db.system('<task>', …)` call in `apps/platform-api/src` or `packages/db/src` is not listed. Adding a
task is a code review decision: extend `SystemTask` and the table in the same pull request.

## Migrations

Files are `packages/db/migrations/NNNN_name.sql`: four digits, lower case, underscores. `bun run db:migrate` (`bun
packages/db/src/migrate.ts up`) applies the pending ones in order:

- Two runs never migrate at once: each takes the advisory lock 727001, and a second run waits (asking again every
  100 ms with `pg_try_advisory_lock`), then finds nothing to apply. It never waits inside `pg_advisory_lock`: that
  would hold a snapshot, which the first run's `CREATE INDEX CONCURRENTLY` (a no-transaction file) waits for, and
  PostgreSQL ends the pair as a deadlock.
- Each file runs in its own transaction that starts with `set local lock_timeout = '5s'`. A migration that cannot get
  its lock gives up with exit 1 instead of queueing behind a long query while every request queues behind it. A caller
  of `runMigrations` may ask for more `tries`, as the Agent Runtime does: then a file that ended for a lock or a
  deadlock begins again after a pause, as a whole (`migration_waits`). While those who held the lock are still in the
  same transaction, it does not ask for it again, for up to 30 seconds each time, so nobody queues behind it.
- Both lines say who held the lock (`in-the-way.ts`), for example `In its way: "pg_dump" (process 4711, login backup,
  since 2027-01-01T02:00:04Z)`: a backup, a long report or a console that somebody left open in a transaction.
- A file that fails part-way is rolled back whole: no table from its first statements and no `schema_migrations` row.
  The run prints `failed <file>: <PostgreSQL's message> (SQLSTATE …)`, exits 1, and the next run retries the file.
- Each applied file is recorded with its sha256. An applied file that was edited stops the run with exit 2 naming the
  file. So does a missing or duplicated number. The one exception is `SUPERSEDED_SHA256` in `migrate.ts`: a migration
  edited after it merged but before staging or production ran it, with the sha256 of its earlier copy. A developer's
  database that ran that copy has the current copy recorded instead (`migration_superseded`), and a later migration
  repairs the difference. It lists 0140, 0142, 0144, 0511, 0539, 0543, 0544 and 0565, whose first copies
  built an index inside the transaction on a table that was there already (#800, #803, #1979); 0145, 0147 and 0568 drop
  those indexes and build them concurrently.
- Output: `applied 0001_base.sql in 41 ms` per file, or `nothing to apply`. With `--json`, and by default in staging
  and production, each line is a JSON log line instead (`service: "nexgile-migrate"`, the text line as `msg`) with the
  event `migration_applied` (`migration`, `duration_ms`), `migrations_up_to_date`, `migration_failed`,
  `migration_changed`, `migration_unknown`, `migration_superseded`, `database_created` or `migrate_error`; `--text`
  forces the plain lines. The connection string never appears in either.
- A file whose first line is `-- migrate: no-transaction` (only for `CREATE INDEX CONCURRENTLY` and its kin, OPS-03)
  runs one statement at a time outside a transaction, and is recorded once every statement succeeded; after a failure
  the next run starts it again from the top. See [deploy.md](deploy.md#migration-rules) for what it may hold.
- `bun packages/db/src/migrate.ts status` lists applied and pending files. `verify` is the lint above, plus the
  expand-and-contract rules of [deploy.md](deploy.md#migration-rules) on new files (`--base-dir`,
  `--production-releases`).
- Exit codes: 0 done; 1 a file failed, a lock timeout, lint problems or no database; 2 the files themselves are wrong.

Policy:

- **Forward only, no down migrations.** Disaster recovery is a restore from backup (OPS-06).
- **Expand, then contract.** Every migration must work with the previous application version still running. Add a
  column and backfill it in one release, and drop the old one in a later release. `migrate:check` enforces it
  (OPS-03): a drop, rename, type change or `SET NOT NULL` on an existing table or column needs a
  `-- contract: <git sha>` line whose release is in production, and an index on an existing table is built
  `CONCURRENTLY` ([deploy.md](deploy.md#migration-rules)). A rolled-back image keeps working on
  the newer schema: platform-api accepts a database with applied migrations it does not know (`migrations_newer` in
  the log) and refuses only one that misses a migration of its own release (`migrations_missing`, "run bun run
  db:migrate").
- **Numbering.** Each issue takes the next free number when it merges, for example `<next>_oauth.sql`. When two issues
  developed in parallel pick the same number, the one that merges second renumbers its file before merging. Never
  renumber after: the checksum guard refuses a change to an applied file.
- In staging and production OPS-03's migration task runs `migrate.ts up` from the platform-api image with
  `DATABASE_URL` set to `DATABASE_MIGRATOR_URL`. Request handlers and workers never get that URL.

## Search by meaning

Knowledge is searched by words, and beside that by meaning: a passage that says "reimbursement ceiling" answers a
question about "refund limit" (LNG-1, [ADR 0021](../adr/0021-search-by-meaning.md)). This needs the PostgreSQL extension
**pgvector, 0.8.0 or later**. Everything else in this product works without it.

**Without the extension**, or with an older one, nothing stops: every migration runs, the service starts, and Knowledge
is searched by words alone. The missing step is named in three places:

- the migration task's last line, `note: search by meaning stays off and Knowledge is searched by words: …` (with
  `--json` the event `vector_missing`),
- the service's log at startup: `vector_missing` as a warning, or `vector_ready` with the version,
- `bun run local:dev --local-db`, below "migrations applied".

Only a superuser may create the extension; a managed service lets its admin user do it. The service's four roles cannot,
and no migration tries to. `infra/db/bootstrap-roles.sql` creates it where the server offers a version that is new
enough, says `search_by_meaning` in its last line, and never fails because of it. So a new environment needs nothing
more than that file; for a database that is already in use, run it again or run the one statement below.

**What is stored.** `knowledge_chunk_vectors` (migration `0175_knowledge_vectors.sql`) has a row a passage and model:
384 numbers as `real[]`, a type every server has, so the table exists without the extension too. The index that finds the
nearest ones needs pgvector's types: `migrate.ts up` makes it after the migrations, on every run in which the extension is
there and the index is missing or broken (`ensureVectorIndexes` in `packages/db/src/vector.ts`; event
`vector_index_created`, or `vector_index_failed`, which is a note and fails no deploy). A row and its index entry take about
4 kB. Deleting a passage deletes its rows.

**How they are searched.** `knowledge_search_meaning` (`0189_knowledge_search_meaning.sql`) compares the question with every
passage the person may read while those are 10,000 or fewer: exact, and a small organisation is not in the way of a large one.
Above that it uses the index, which goes on past the rows of others until it has the 50 nearest, for at most 40,000 rows.

**Where they are computed.** On the worker, by a model that platform-api's image holds
(`KNOWLEDGE_EMBED_MODEL_DIR=/app/models/embedding`), or by the extract service when `KNOWLEDGE_EXTRACT_MODE=service`, which
then needs the same variable; the image is the same. Nothing leaves the machine. Plan for:

- **memory**: up to 950 MB for each process of the model while it computes, of which there are at most two in the service that computes, one
  for passages and one for questions;
- **time**: about half a second of two processor cores a passage. The files from before are filled in in the background,
  newest first, in the part of the time that `KNOWLEDGE_EMBED_FILL_PERCENT` allows (50 when it is not set): 10,000 passages
  take about three hours at 50 %. New files do not wait for them. Lower it on a machine that shares its processor.

### An own server

1. Install pgvector for the server's PostgreSQL version: the package `postgresql-16-pgvector` of the PostgreSQL project's
   own repository (https://wiki.postgresql.org/wiki/Apt), or the image `pgvector/pgvector`, which is the official
   `postgres` image with the extension. Ubuntu 24.04's own package is 0.6.0, which is too old. From the source:

   ```sh
   git clone --branch v1.0.0 https://github.com/pgvector/pgvector.git && cd pgvector
   make && sudo make install          # needs postgresql-server-dev-16 and a C compiler
   ```

2. As a superuser, in the platform's own database (not in `postgres`):

   ```sql
   create extension if not exists vector;
   select extversion from pg_extension where extname = 'vector';   -- 0.8.0 or later
   ```

3. Run the migration task again (`bun run db:migrate`, or a deploy) and restart the service. Its log says `vector_ready`.

An older version is replaced with `alter extension vector update;`, once the server's files are newer.

### A managed PostgreSQL

What each provider's own pages said on 22 December 2026:

| Service | pgvector for PostgreSQL 16 | Before `create extension vector` | Who may run it |
|---|---|---|---|
| Amazon RDS | 0.8.0 from 16.5 on, newer with later minor versions ([AWS](https://aws.amazon.com/about-aws/whats-new/2024/11/amazon-rds-for-postgresql-pgvector-080)) | Nothing | The admin user (`rds_superuser`) |
| Google Cloud SQL | 0.8.5 ([Google](https://docs.cloud.google.com/sql/docs/postgres/extensions)) | Nothing | `postgres`, or another member of `cloudsqlsuperuser` |
| Azure Database, flexible server | 0.8.7 ([Microsoft](https://learn.microsoft.com/en-us/azure/postgresql/extensions/concepts-extensions-by-engine)) | Allow it: `VECTOR` in the server parameter `azure.extensions`. The module in `infra/tofu/modules/postgres/azure` does | The admin user |
| Oracle Cloud | 0.8.0 ([Oracle](https://docs.oracle.com/iaas/Content/postgresql/extensions.htm)) | Enable it in the database system's configuration (`oci.admin_enabled_extensions`), and apply that configuration | The admin user |

None of them was tried by us: there is no account to try them with. Steps 2 and 3 above are the same for each.

On RDS a server that runs an older minor version of PostgreSQL first needs the newer one. On Oracle Cloud our module does
not enable the extension, because Oracle's page does not say under which name; look for `vector` in the list the console
shows.

### Backups and restores

`pg_dump` writes `create extension vector` into the dump, not the extension's files. A server that a dump is restored to
therefore needs pgvector installed, once the source has it; without it `pg_restore` stops at that statement.
`infra/dr/verify-db.ts` has the check `extensions`, which says so. The backup job's own image needs no pgvector.

### On a developer's machine

`bun run cloud:dev` has it. For a PostgreSQL of your own, install it as above; the migration runner then creates it,
because its user is a superuser in development and test. The tests that need it are left out with a message where the
server has none, and fail in CI if they would be.

## Jobs

`createJobQueue(db)` in `packages/db/src/jobs.ts`; the worker role of platform-api runs them
(`apps/platform-api/src/jobs/worker.ts`).

- `enqueue({ kind, payload, orgId?, runAt?, dedupeKey?, seesThis?, maxAttempts? }, tx?)` returns the job id. With `tx`, the job
  exists only if that transaction commits, and `orgId` defaults to the transaction's organisation. A second enqueue
  with the same `dedupeKey` adds nothing and returns the existing id. Kinds look like `area.action`. Payloads are JSON
  objects of at most 64 KiB, refused at enqueue naming the kind.
- `seesThis` is for a key that stands for a time, such as once a minute: the job has to see what this transaction writes. One of
  the key that has not begun is held until the commit, so it does. One that runs or is over read before, so another is queued
  behind it, with `:2`, `:3`, … after the key. Without it, what is asked for while the job of that minute is at work is lost.
- `claim` uses `select … for update skip locked`, so concurrent workers never take the same job. It sets
  `locked_until` to `now() + PLATFORM_JOBS_LOCK_SECONDS`, and the worker extends the lock every third of that while
  the handler runs. A worker that dies leaves the job `running`. The job is claimed again with the next attempt when
  its lock passes, or marked `dead` when that was its last attempt.
- When the database goes away while a claim runs, the claim may be made without its answer. So a worker whose last poll
  failed first calls `giveBack`: the jobs that it holds without knowing them are due again at once, and that attempt does
  not count. A job that ended while the database could not be told is not given back, because it ran: the worker tells how it ended as
  soon as the database answers again.
- Organisations take turns. The next job is of the organisation with the fewest jobs running (over all workers); of its
  kinds, the one with the fewest running; only then the one that is due first. So an import that queues thousands of
  jobs holds up neither another organisation nor its own organisation's jobs of another kind, such as an email. Of
  the jobs without an organisation (the platform's own, which serve all of them) each kind takes its turn like one. A job of some milliseconds is over before the
  next claim could see it running, so each worker also tells its claims which jobs it ran in the last 10 to 20 seconds:
  among organisations (and then kinds) with equally many running, the one with the fewest of those is next. When nobody
  else waits, one organisation gets every place. A worker claims at most half of its places at once, so the next claim sees what the first one took. A
  claim reads every due job, without a lock, and keeps the first few: about 2 ms with a short queue, 15 ms with 15,000
  due jobs, 50 ms with 60,000.
- A handler that throws is retried after `min(2^attempts × 10 s, 1 h)`. After `max_attempts` (default 8) the job is
  `dead`. `last_error` is stored after `redactSecretsInText`, cut to 2,000 characters. The worker logs `job_failed`
  (kind, id, attempt) and `job_dead` at the last attempt.
- Delivery is at least once. A handler must be safe to run twice.
- Recurring kinds: `schedule({ kind, everySeconds })`. Each poll enqueues every due kind with the dedupe key
  `schedule:<kind>:<floor(epoch seconds / everySeconds)>`, so all instances together enqueue it once per period.
- The database's clock decides when a job is due (LST-4). A job without `runAt` is due by `now()`. A `runAt` or `retryAt` is worked out
  by the clock of a program; when that one differs from the database's by more than 5 seconds, the difference is taken out of
  it. The periods of the recurring kinds are the database's too: a worker asks for its time once a minute and counts itself in between. So a
  machine whose clock is wrong for a while leaves no job behind that waits for a time to come.
- A worker takes a job with a `runAt` only when its own clock has reached that time too (#2506), since the job looks at that clock whether its time
  has come: on a machine that is half a second behind it would find "not yet" and end. Not by more than 5 seconds: such a clock does not count.
- Kinds are registered in `apps/platform-api/src/jobs/registry.ts` with
  `registerJobKind(kind, { handler: (payload, ctx) => Promise<void>, samplePayload, schedule?, maxAttempts? })`.
  Payloads hold ids, never secrets. `registry.test.ts` passes each sample payload through `redactSensitiveValues` and
  expects no change.
- Platform jobs: `retention.sweep` runs daily. It deletes `done` and `dead` jobs that finished more than 7 days ago
  (OPS-07 owns the retention policy) and rate-limit windows that have ended. What the clock queues at least once an hour
  is nine of ten rows, also when nobody uses the platform (about 200,000 a day): of those, what went well goes after a day. `rate_limit.cleanup` deletes ended
  windows every 5 minutes. `idempotency.cleanup` deletes `idempotency_keys` rows older than 24 hours every hour.
  `identity.cleanup` (daily) deletes sign-in attempts older than a day and sessions revoked or expired more than 30
  days ago. `keys.rotate_signing` (daily, PLT-09) rotates the signing key when the newest one is 30 days old and
  deletes keys retired more than a day ago. `runner.reconcile_all` (every `RUNNER_RECONCILE_INTERVAL_SECONDS`, PLT-07)
  takes every workspace that needs a step one step further; `runner.reconcile` (one workspace) is queued by the API
  after a change commits, with the dedupe key `runner.reconcile:<workspace id>:<epoch ms / 100>` (the key is unique
  across all jobs ever queued, so it carries a time bucket); `runner.volume_delete` runs
  `WORKSPACE_VOLUME_RETENTION_DAYS` after a workspace is deleted; `runner.idle_check` (every minute) stops idle
  workspaces and `runner.orphans` (every 10 minutes) removes left-over runners
  ([workspaces-and-runners.md](workspaces-and-runners.md)). PLT-11's `usage.runner_seconds` (hourly), `usage.members`,
  `usage.reconcile` and `usage.retention` (daily) and `usage.quota_check` (every 5 minutes) meter usage and enforce
  monthly limits ([usage-and-quotas.md](usage-and-quotas.md)). PLT-14's `api_tokens.expiry` (hourly) sends
  `api_token.expiring` notices and records `api_token.expired`, and `api_tokens.cleanup` (daily) deletes tokens that
  ended more than 30 days ago ([api-tokens.md](api-tokens.md)). PLT-16's `billing.apply` (one per received billing
  event, dedupe key `billing:<provider>:<event id>`) applies a provider's event to the organisation's subscription and
  plan, `billing.grace` (every 15 minutes) sends the reminder before a past-due grace ends and moves the organisation to
  `default` after it, and `billing.cleanup` (daily) deletes received events older than 90 days
  ([billing.md](billing.md)). WEB-16's `source_sign_ins.sweep` (daily) deletes source sign-in rows a day after they
  expired ([sources.md](sources.md)). PLT-18's `sso.domains.recheck` (daily) queues one `sso.domains.recheck_one` per
  verified domain, which looks its TXT record up again and sets `lapsed` after 7 days without it
  ([single-sign-on.md](single-sign-on.md)).

## Rate limits shared by instances

`PLATFORM_RATE_LIMIT_STORE=postgres` (required in staging and production) uses `PostgresRateLimitStore`: one
`insert … on conflict do update set hits = hits + 1 returning hits` per request on `rate_limit_windows`. Windows are
fixed and aligned to the rule's `windowSeconds`. `resetAt` is the end of the window. A fixed window can let up to
twice the limit through around a window boundary: a burst at the end of one window and another at the start of the
next. The memory store of one instance uses a sliding window and does not have this edge. The window is computed from
each instance's clock, so instances must keep their clocks in sync (NTP).

## Audit rows

`createAuditWriter(db).record(event, tx?)` inserts one row into `audit_events`. With `tx` it is part of the same
transaction, so a rolled-back change leaves no audit row. `details` pass `redactSensitiveValues`. Malformed IP
addresses are stored as null, and long fields are cut. platform-api's route binder records each audited route through
it: `success`, `failure`, and `denied` for 403 refusals. PLT-10 adds the hash chain, queries and export. `ip` and
`user_agent` are personal data.

## LISTEN and NOTIFY

`db.notify(channel, payload)` runs `select pg_notify($1, $2)`. To notify only when a change commits, run
``tx.sql`select pg_notify(${channel}, ${payload})` `` inside the change's `withOrg`. PostgreSQL delivers a notification
sent in a transaction only at commit. `db.listen(channel, onPayload, { onListen })` keeps one connection per process.
It reconnects on its own and calls `onListen` after every subscription. Notifications are hints only: PostgreSQL does
not keep one for a session that is not listening. Re-read the database in `onListen`, and keep polling as the path
that guarantees delivery (PLT-07, PLT-12). Channels match `^[a-z][a-z0-9_]{0,62}$`.

A listening connection asks nothing, so it would not notice that the server vanished without closing it (see
[Timeouts and outages](#timeouts-and-outages)). It is therefore asked every 15 s; with no answer within 5 s a new
connection subscribes to every channel again (`packages/db/src/listen.ts`), so an instance misses notifications for
20 s at most, and `onListen` tells the caller to read again.

Channels in use:

| Channel | Payload | Sent by | Heard by |
|---|---|---|---|
| `session_revoked` (PLT-03) | `{ "session_id", "user_id", "reason" }` | every session revocation | PLT-08 closes that session's gateway connections |
| `oauth_grant_revoked` | the grant's id | a trigger on every revoked OAuth grant (migration `0077_gateway_token.sql`) | the gateway closes the connections of that grant |
| `org_key_rotated` (PLT-09) | the organisation's id | `keys.ts rotate-org` | every instance drops that organisation's cached data keys; a reconnect of the listener drops them all |
| `workspace_state` (PLT-07) | `{ "org_id", "workspace_id", "state" }` | every workspace state change | PLT-08 and the web app's live state |
| `workspace_access` (PLT-07) | `{ "org_id", "workspace_id", "user_id", "role" }`, `role` null when the access was removed | every access change and owner transfer | PLT-08 re-checks or closes that person's connections |
| `membership_changed` (PLT-08) | `{ "org_id", "user_id" }`; `user_id` null for the whole organisation, with `reason` `org_suspended` when an operator suspended it, or `own_key_refused` when its own key does not open its data any more (CTL-9) | PLT-04's member removal, role change and owner transfer; the organisation's deletion or suspension | PLT-08 re-checks that person's connections, or closes every connection of the organisation |
| `feature_flags` | the flag's key | every change of a flag | every instance reads its flags again |
| `notifications` | `<userId>:<notificationId>` | every notification of the app | the person's open pages |
| `spec_activity` | `<projectId>:<entryId>` | every entry of a project's activity | the project's open pages |
| `agents_at_work` (SHL-4) | `<projectId>`, or `<projectId>:<userId>` for a chat, which is one person's | triggers (migration `0471_agents_at_work.sql`): a run of an agent began, went to its next step, waits for somebody or ended | the project's open pages, those of that person alone for a chat |
| `spec_collab` | the document and the id of its last stored edit | co-editing: every edit | the instances that have the document open; each also reads every 5 s |
| `spec_collab_awareness` | the document, the sending instance and the update, under 6 KB | co-editing: carets | the same |
| `spec_collab_rights` | the project's id, or `org:<orgId>` | every change of who may read or write | every instance checks its open documents |
| `agent_chat` | `<chatId>:<messageId>:<seq>` | every change of an agent's answer | the chat's open pages |
| `relay_orders` | the relay's id | a request that goes on to a customer's Git server | the instance the relay asks for work; it also looks every second or so |
| `relay_answers` | the order's id, or `tunnel:<connection id>` with the end that something is there for | the relay's answer; a connection to a system whose two lines came to two instances (MCH-12) | the instance that waits for it; it also looks by itself |
| `relay_systems` (MCH-12) | the organisation's id | another list of systems from a relay, or a system opened or closed | every instance that has connections of the organisation asks whether they may go on; it also does so every 20 seconds |
| `studio_link` (STU-12) | the id of a connected Runtime | an order for it, an order that was stopped, something that a person said to a try, another list of releases, its key taken back | the instance where the Runtime's question is open; it also looks every 2 seconds |
| `studio_orders` (STU-12) | the order's id | the end of an order | the instance that waits for it |

## Timeouts and outages

- Each transaction sets `statement_timeout` to `DATABASE_STATEMENT_TIMEOUT_MS` (15 s). A cancelled statement
  (SQLSTATE `57014`) is `DbStatementTimeoutError`. The request answers 503 `unavailable` and logs
  `db_statement_timeout` with the query name.
- Every connection says when it opens what it depends on: the time zone (UTC), the forms of dates, bytes and numbers, and that a transaction
  sees what others have finished (`read committed`). So the administrator of the server may give the database the time zone of the company or
  a stricter order of transactions (`OWN_SETTINGS` in `packages/db/src/pool.ts`). Migrations say the same. A connection that you open yourself,
  with `psql` or a tool for reports, has the settings of the server.
- `DATABASE_URL` and `DATABASE_SYSTEM_URL` have the address of the server itself, and not that of a pooler in front of it, such as PgBouncer
  (often port 6432). The service has a pool of its own, and hears through its connections what other instances do. A pooler refuses the settings
  above, and the service ends at its start with `database_behind_pooler`. Do not make the pooler ignore them
  (`ignore_startup_parameters`): then they are lost without a word.
- Two transactions that each wait for a row that the other holds: PostgreSQL ends one of them (SQLSTATE `40P01`), and that is
  `DbDeadlockError`. It wrote nothing, and the other one goes on. The request answers 503 `unavailable` with `Retry-After: 1` and logs `db_deadlock`
  with the query name and the table; the web app asks again by itself where the request has a key, and a job runs again. The
  cure is the order: whoever changes several rows takes them in the order in which everybody else does.
- Somebody adds something to a place that another person deletes in the same moment: the route saw the place, and the database no longer has it when the
  row is written (SQLSTATE `23503`, on the side of whoever writes; `isRowGone`). Nothing was written. The request answers 409 `conflict` with the reason
  `gone_meanwhile` and logs `row_gone` with the route and the constraint, and a tool of an agent hears `conflict`. A route that holds the place while it
  writes (`for key share`) can say what is missing, which is better. The other side, a row that cannot go because others still name it, stays a mistake of ours.
- A table that gets a column while the service runs, as in an update: a statement that reads all columns and was prepared on a connection before fits no more
  (SQLSTATE `0A000`, "cached plan must not change result type"), once for each statement and connection. That is `DbNewShapeError`. It wrote nothing, and the next
  try goes through: the request answers 503 `unavailable` with `Retry-After: 1` and logs `db_new_shape` with the query name, and a job runs again. Some of these lines during an
  update are as it should be.
- A row that is read first and changed later is held `for no key update`. `for update` is for a row that **goes** in this transaction, and for one
  that nobody may name meanwhile: with it everybody waits who stores a row that refers to it, such as the source of a requirement that an
  agent writes while the file is only read again. In Knowledge, `knowledge/__tests__/holds.test.ts` names the few places that hold a file or
  a source `for update`, each with its reason.
- The order in Knowledge: `knowledge.lock` (the organisation's files and bytes), then the source, its run, the run's items, the file, its versions,
  and the count of the storage last. A job that changes only its run and later the source holds the source first (`holdSource`), and bytes for a file that
  is here are stored with `lockKnowledgeOf(fileId)`: storing them counts first and looks at the file afterwards.
- Each transaction sets `jit` to `off`, whatever the server's setting is. PostgreSQL has it on by default and then
  compiles each statement whose estimated cost is above 100,000. A statement with row policies, such as
  `knowledge.search`, is above that also with a handful of rows: compiling took 1 to 4 s, the search itself 20 to
  100 ms.
- A transaction of Specs (its name begins with `specs.`, or `route.specs.` and `authz.specs.` for its routes) sets `plan_cache_mode` to
  `force_generic_plan`: a connection plans a statement once, for any values, and keeps the plan. Left alone PostgreSQL plans a statement
  anew for each of its first five runs. With row policies that takes longer than most answers: beside forty people in a project of 1,000
  features the database planned for 88 s and answered for 64 s in one and a half minutes. With kept plans it was 10 s and 39 s, and the
  slowest pages opened in 0.9 s in place of 3.7 s (31 December 2026). The 915 statements behind those pages were run with both kinds of
  plan: none took longer with the kept one than with a new one and the planning of it. All other transactions leave the choice to
  PostgreSQL (`auto`). A plan that was made while a table had a few rows stays when thousands were written, until autovacuum has counted them.
  So after a statement that took 5 s or more with its kept plan, all of them are planned anew for three minutes (`db_plans_anew`,
  `packages/db/src/kept-plans.ts`). And some kept plans are bad ones for good: with the row policies PostgreSQL counts on one row for a project,
  so it may read all documents of the project again for each of its specs or designs. One such question, which every page of a project asks,
  took 1.7 s with 1,000 features and 1,000 designs, and 0.02 s with a plan for its values. So when a statement took 100 ms or more twice in a
  row, its next run is planned for its values, and when that is at least three times as fast, this statement alone gets such plans for an hour
  (`db_plan_anew`); otherwise it is left in peace for a quarter of an hour. The first run on a connection does not count: it also plans. **When you write a statement for Specs, think of the plan for any
  values:**
  - Two long lists of a project that are joined (its features and their designs) are read one by one through an index that is unique, or
    asked in two questions and put together in the code.
  - `= any(${list})` is looked through one by one, for each row. For a long list write `in (select unnest(${list}))`.
  - A filter that may be left out (`${x}::text is null or col = ${x}`) uses no index. Where that filter has to use one, the
    transaction sets `force_custom_plan` for itself, as `apps/platform-api/src/audit/search.ts` does.
- What every request asks (whose session it is, whether its limit is reached) goes to the database as one question alone, without a
  transaction around it: `db.system(task, fn, { name, isOneQuestion: true })`. That is one way there and back in place of four. A second
  question in `fn` is refused. The connection's own `statement_timeout`, the same 15 s, holds for it, and nothing else of what a transaction
  sets does: never use it for a table whose rows depend on who reads. Together with the settings that go out with the first question, a small
  request of a signed-in person asks 9 times in place of 16, and takes the API 1.7 ms of computing in place of 2.3 ms (31 December 2026).
- Bun's pool waits without limit for a free connection when every connection is taken by a transaction. `createDb`
  gates each pool. A transaction that waits longer than `DATABASE_ACQUIRE_TIMEOUT_MS` (5 s) fails with
  `DbPoolTimeoutError`: 503 `unavailable` and `db_pool_timeout`. A connection that is free again goes to the organisation that holds the fewest, so one
  that asks for hundreds of things at once does not hold up the others. While nobody else waits it may have them all.
- Some work asks for a second connection while it holds one: it keeps a lock of its own (a server change of a document, an import, a runner that is
  started) while others write, or it needs the rights of the other pool. It goes before all who hold none, and from a pool size of 8 on the last
  connection of each pool is for such work alone. So it always ends, also when it holds all the others. Before (until January 2027) 20 of them at once
  stood still until each was given up after 5 s. That holds for a second connection and not for a third one. Where no lock is needed, pass `tx` on in
  place of `db`: a connection that only waits is one that somebody else does not have.
- When more ask than can be served in time, as after an outage, a new request is not put into the line: the gate knows how long a connection is held
  and how many turns a request takes, and says 503 at once when its turn would come too late. `Retry-After` is one second at first, and grows up to 20 while
  it goes on, with chance in it, so that not all come back together. Work outside of a request, such as a job, waits as ever.
- What decides about the threads and cloud runs of an organisation holds its lock. Many such decisions at once wait for each other in the program
  (`handoff/turns.ts`) and not at the lock, where each of them would hold a connection.
- A lost connection is `DbUnavailableError`: 503 and `db_unavailable`. So is a server that has no connection left (SQLSTATE
  `53300`). A full disk (`53100`) is one with the reason `disk_full`: 503 and `db_disk_full`, with a sentence that says so. What reads
  goes on, and what a job or an agent's answer has to write is asked again like after a lost connection. `maybeDone` says that `COMMIT` was sent and no answer came: the change may be stored. The pools reconnect when
  PostgreSQL is back.
- Work that was paid for holds out for up to a minute instead of failing (`packages/db/src/outage.ts`). `throughOutage(run)` runs one thing again,
  which must be safe to write twice. `patiently(work)` is for work of many steps, such as making suggestions of an agent's answer: each
  transaction in it waits by itself, so what the earlier ones stored is not written again. One with `maybeDone` is not run again.
- A server that vanishes (its machine is gone, a standby took over) closes nothing: its connections stay open and
  silent, and Linux gives them up only after about 15 minutes. So a question that has no answer 5 s after its statement
  timeout (20 s in all) ends as `DbUnavailableError`, and the whole pool is replaced: `db_pool_replaced` with `pool`
  `app`, `system` or `ping` (`listen` for the listening connection). Transactions of the old pool that still get answers have 15 s to end
  (`packages/db/src/pool.ts`).
- A server whose place another one has taken often comes back as its copy: it answers questions and refuses each change (SQLSTATE `25006`).
  The name of the database leads to the new server a little later, and a connection that was made in between would stay at the copy until it
  is 30 minutes old. So the first refused change, or the next question of the readiness check, replaces every pool: `db_pool_replaced` with
  `why` `no_changes`. While the name still leads to the copy, that happens every 5 s. The change itself ends as `DbUnavailableError`.
  The request has 503 with the reason `no_changes`, the log `db_no_changes`, and each page says that everything can still be read.
- So a page must open then. Whatever it puts right before it reads (a state whose time is over, a look that it orders, facts that fell behind) goes into
  `asUpkeep(tx, work)` of `packages/db/src/upkeep.ts`, which leaves it out while the transaction can only read; `onlyReads(tx)` says so where that is not
  enough. Neither costs a question. Not for what a person asked for, and not for what closes something for somebody: that is refused until it can be written.
  `apps/platform-api/test/only-reads.integration.ts` opens every route that reads in that state, and is red for a new one that writes first.
- An instance whose machine is gone closes nothing either, and PostgreSQL by itself keeps what its transactions have locked for two hours
  or more. So the first transaction of each connection tells the server to look for a sign of life (`packages/db/src/let-go.ts`): the locks
  of a lost machine are free after about 25 s. The server also ends a transaction that is silent for 60 s, because its process stands
  still. That process gets `DbUnavailableError`, and nothing of the transaction is kept. A stricter setting of the server or of the login
  stays as it is.
- Work that holds a lock while another system answers says how long that takes: `db.withOrg(orgId, fn, { name, silentMs })`. Without it a
  transaction in which another system needs more than 60 s fails.
- `/readyz` checks `database` with `select 1` on a connection of its own, within 2 s. It answers 503 with
  `"database": "failed"` or `"timeout"` within 3 s of an outage, and 200 again within 5 s of recovery.

Connection budget: one instance can hold up to `2 × DATABASE_POOL_MAX + 2` connections: the app pool, the system pool, the
readiness connection and the LISTEN connection. PostgreSQL's `max_connections` must cover every instance, the migration task and
on-call sessions.

It opens them only as they are needed, and as few as work at the same time: the first connection that is free does the work, and one
that nobody needed for 30 s ends (`packages/db/src/pool.ts`).

### The memory of a connection

A connection of the app pool keeps every statement that it has run ready, with its plan and the row rules in it, about 160 KB each, for
as long as it lives (15 to 30 minutes, each one for a time of its own, or until it was idle for 30 s). platform-api has more than 1,300 of them. So one that works all
the time gets to about 200 MB after 8 minutes and 280 MB after 20; one of the system pool stays near 20 MB. New connections start at a
few MB.
On 1 January 2027, with many more statements and three browsers at once, it was 330 MB on average after 19 minutes and 446 MB at most.

How many work at the same time decides the rest. Measured in walks through Specs, after 20 to 25 minutes:

| | The own memory of all connections of one instance |
| --- | --- |
| Three browsers at once, about 20 requests a second | 2.1 to 2.4 GB |
| One or two browsers | 0.4 to 1.2 GB |
| Three browsers, when all connections took turns ([before #1979](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1979)) | 4.4 to 4.6 GB |

The more kinds of pages people use at the same time, the nearer a server comes to the most: count **350 MB for each connection of the
app pool** beside `shared_buffers`, and lower `DATABASE_POOL_MAX` before the server's memory is short.

## Tests

- Plain `bun test` never needs a database. platform-api's unit tests use the fake `Db` of
  `apps/platform-api/test/helpers/fake-db.ts`: `ping` resolves, and every other method throws
  `fake Db: not available in unit tests`.
- Database tests are `*.integration.ts` files under the folders of `PLATFORM_TEST_FOLDERS` in
  `scripts/run-platform-integration-tests.ts` (`packages/db`, `apps/platform-api`). Run them with:

  ```bash
  TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run test:platform
  bun run test:platform migrate        # only files whose path contains "migrate"
  bun run test:platform --without=agent-runtime    # all but those of the agent Runtime
  bun run test:platform --shard=1/4    # the first of four parts that take about as long, to divide them over four machines
  bun run test:platform --jobs=2       # two files at a time; a test that measures a time can fail then. A file opens about
                                       # 25 connections and the running local stack 27, of the 100 that PostgreSQL allows.
                                       # Files that count the same databases of the server (COUNT_THE_SAME) never run beside each other
  bun packages/db/src/testing.ts --drop-all   # drop every nexgile_test_* database afterwards (development and test only)
  ```

  The runner exits 1 with `TEST_DATABASE_URL is not set or not reachable; start PostgreSQL (docs/cloud/database.md)`
  when there is no server. It runs each file with `bun test --timeout 30000 ./<file>`, one at a time: the first file after a new
  migration makes the template database, which takes longer than Bun's five seconds on a busy machine. The leading `./` matters: on Bun
  1.3.10 a bare path is read as a name filter. It fails when the captured output holds `nexgile-dev` or the password
  of any database URL in its environment.
- In a test, `createTestDatabase()` from `@nexgile/db/src/testing.ts` copies a fresh `nexgile_test_<random>` database
  from a template migrated once per set of migration files: `nexgile_test_template_<12 hex of their sha256>`, under
  `pg_advisory_lock(727002)`. It returns `{ db, url, name, createdMs, drop }`. Its `db` runs tenant queries as
  `nexgile_app`, never as the superuser of `TEST_DATABASE_URL`. `rls.integration.ts` has a guard test for that.
  `twoOrgFixture(db)` creates organisations A (`00000000-0000-7000-8000-00000000000a`, `test-a`) and B
  (`…0b`, `test-b`). `startTcpProxy(target)` puts a proxy in front of PostgreSQL to simulate an outage (`down()`,
  `up()`) or a server that vanished (`silence()`).
- `drop-all.integration.ts` runs `--drop-all` for real, so run one `test:platform` at a time against one PostgreSQL
  server (a second run's databases would be dropped).
- Two files of `apps/platform-api/src/studio/hosted` open the pages of a real Runtime. Build them once, in 15 seconds:
  `bun run --cwd apps/agent-console build`. CI does it before the tests.
- CI runs `bun run test:platform` with a `pgvector/pgvector:1.0.0-pg16-trixie` service (OPS-03, LNG-1).

### Tests on another day

`bun run test:day` runs tests as if it were another day, on Linux:

```bash
bun run test:day 2028-02-29 apps/platform-api/src/specs/release-fixes      # unit tests (`bun test` with these files)
bun run test:day 2027-03-28 --at=01:30 --zone=Europe/Berlin packages/spec-model   # in the night when the clock jumps
bun run test:day +45 --db specs/handoff                                    # database tests, 45 days from now
```

With `--db`, or with the name of an `*.integration.ts` file, it is `test:platform` with a PostgreSQL of its own that has
the same clock. That one is kept in `infra/.data/another-day` and runs only as long as the tests do; no
`TEST_DATABASE_URL` is needed. Worth a look are a 29 February, a 31st (three months after it there is no 31st), a
Sunday, the first day of a year, and the two nights when the clock jumps.

- Only the time of day moves: a wait takes as long as it did, and the time limits of PostgreSQL hold. (Under `faketime`
  PostgreSQL never ends a statement at its `statement_timeout`.)
- What a test starts as a program of its own has the other day as well, also when it gets an environment of its own.
- The times of files are today's. A test that compares one of them with now is red on every other day, and Git can take a
  changed file for an old one. So look at a red test on an ordinary day too (`+7`) before you blame the day.
- Leave out the tests that start a browser: Chromium does not work with a moved clock.

A test that names a day turns red by itself once that day is over, on a morning when nobody changed anything. So:

- Count the day from today (`new Date(Date.now() + 30 * 86_400_000)`), or give the code a clock that stands still. Write
  a day in full only where it is over already and has to be, or where nothing compares it with today.
- "In three months" is not 90 days, and not what JavaScript makes of it: for `setUTCMonth` three months after 31 January
  are 1 May, for PostgreSQL 30 April.
- Words on a page can depend on the year: in January a day of last month is written with its year.

Measured on PostgreSQL 16 in Docker (bench.integration.ts and the harness): migration from zero about 40 ms, a test
database copied from the template in about 50 ms, `withOrg` overhead about 0.4 ms per transaction at p95.

## Runbook

- **Stuck or failing jobs** (through the system connection):
  `select kind, status, attempts, last_error from jobs where status in ('failed','dead') order by created_at desc limit 20`.
  A `dead` job does not run again. Fix the cause, then enqueue a new job.
- **`db_pool_waiting` above 0** for minutes: requests queue for connections. Look for slow queries
  (`db_slow_query`, `db_query_duration_seconds` by name), then raise `DATABASE_POOL_MAX` within the connection budget.
- **`db_statement_timeout` lines**: the named query needs an index or a smaller batch.
- **`db_deadlock` lines**: two changes take the same rows in opposite orders. One line in a day harms nobody; the same query name again and
  again is a mistake in the code. Look for the other one in PostgreSQL's own log, which has both statements.
- **`db_new_shape` lines**: a migration gave a table a column while the service ran. Some of them during an update are as it should be: nothing was written,
  and the next try goes through. Lines at any other time mean that somebody changed a table by hand.
- **A migration exits 1 with `lock timeout`**: a long transaction holds a lock on the table. Find it in
  `pg_stat_activity` and run the migration again when it is gone.
- **`/readyz` `database` failing**: check PostgreSQL, the network, and `database_unavailable` lines.
- Suggested alerts (OPS-04): any increase of `jobs_dead_total` in 15 minutes (ticket); `db_pool_waiting` above 0 for
  5 minutes (page); `jobs_queue_depth` of one kind above 1,000 for 15 minutes; `/readyz` `database` failing.
