# Cross-organisation database access

`Db.system(task, …)` runs as the `nexgile_system` role, which has `BYPASSRLS`: row-level security does not
separate organisations there. Every call site is listed below with its reason, and
`src/__tests__/system-db-uses.test.ts` fails, naming the file and line, when a `db.system('<task>', …)` call in
`apps/platform-api/src` or `packages/db/src` has no row here, or a row no longer has a call.

Adding a call: use an existing task only when the reason is the same; otherwise add the task to `SYSTEM_TASKS` in
`packages/db/src/db.ts` in the same pull request, with its row here, and let review decide. Each call increments
`db_system_access_total{task}` and logs `db_system` at debug level.

| Task | File | Why |
|---|---|---|
| `jobs.claim` | `packages/db/src/jobs.ts` | The worker claims, heartbeats, completes and fails jobs of every organisation, marks jobs dead whose worker died on the last attempt, and counts the queue for `jobs_queue_depth`. Platform jobs (no organisation, such as the schedules) are enqueued here too, because `nexgile_app` cannot see a row with a null `org_id` and the dedupe lookup must. |
| `retention.sweep` | `packages/db/src/jobs.ts` | The daily `retention.sweep` job deletes `done` and `dead` jobs of every organisation that finished more than 7 days ago. |
| `retention.sweep` | `packages/db/src/rate-limit-store.ts` | The `rate_limit.cleanup` job (every 5 minutes) and `retention.sweep` delete rate-limit windows that have ended; the table is global, the system role only keeps the delete off the request pool. |
| `migrations` | `packages/db/src/migrate.ts` | At startup platform-api reads `schema_migrations` to refuse serving when a migration of its release is missing. |
| `idempotency` | `apps/platform-api/src/http/middleware/idempotency.ts` | The `Idempotency-Key` store: `idempotency_keys` is a global table keyed by caller (`user:<id>`, `token:<id>`, `runner:<id>`), which `Db` cannot scope with a session variable, so the request role has no grant on it and only this role reaches it. Every statement names `principal_key` except the hourly `idempotency.cleanup`, which deletes every caller's rows older than 24 hours. |
| `identity.lookup` | `apps/platform-api/src/modules/identity/store.ts` | Sign-in and the session cookie, before the person is known (PLT-03): the sign-in attempt by its state hash, the identity by provider and subject, the email check against other people, the user and session the callback creates (with their audit rows), the session by its token hash on every request, and the `auth_sessions_active` count. Everything after the person is known (`/me`, the session list, revocations, `last_seen_at`) runs through `Db.withUser`. |
| `retention.sweep` | `apps/platform-api/src/modules/identity/store.ts` | The daily `identity.cleanup` job deletes sign-in attempts older than a day and every person's sessions revoked or expired more than 30 days ago. |
| `invitations.lookup` | `apps/platform-api/src/modules/orgs/store.ts` | Finding an invitation by the SHA-256 of its token (`POST /api/v1/invitations/lookup` and `/accept`, PLT-04), before the signed-in person is a member of its organisation: the invitation, its organisation's name and the inviter's display name. Accepting then runs in `Db.withOrg` of that organisation, where the invitation row is locked and checked again. |
| `retention.sweep` | `apps/platform-api/src/modules/orgs/store.ts` | Organisation slugs (PLT-04): taking a slug whose 30-day reservation after another organisation's rename has ended deletes that reservation first (row-level security hides it); the daily `org_slugs.cleanup` deletes every ended reservation and the daily `invitations.cleanup` deletes every organisation's invitations accepted, revoked or expired more than 30 days ago. |
| `audit.seal` | `apps/platform-api/src/audit/sealer.ts` | The `audit.seal` job (every 2 s, PLT-10) gives every new audit row of every organisation, and of the platform chain, its place in its chain: it locks the chain head, reads the unsealed rows, writes `seq`, `prev_hash`, `hash` and `sealed_at` (the only columns `nexgile_system` may update, once) and moves the head; it also counts unsealed rows for `audit_unsealed_rows`. |
| `audit.verify` | `apps/platform-api/src/audit/verify.ts` | The weekly `audit.verify` job and `scripts/audit.ts verify` walk every chain (organisations and the platform chain) from the genesis hash or its newest retention anchor, recomputing each sealed row's hash; read only. |
| `audit.anchor` | `apps/platform-api/src/audit/jobs.ts` | The daily `audit.anchor` job copies every chain head into `audit_anchors` (and the log). |
| `audit.retention` | `apps/platform-api/src/audit/jobs.ts` | The daily `audit.retention` job writes a retention anchor per chain and deletes sealed audit rows older than `PLATFORM_AUDIT_RETENTION_DAYS` (at least 90; the guard trigger refuses anything younger). |
