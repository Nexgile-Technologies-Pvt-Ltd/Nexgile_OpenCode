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
