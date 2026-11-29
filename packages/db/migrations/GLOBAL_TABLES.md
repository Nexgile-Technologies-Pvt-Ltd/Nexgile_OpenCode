# Global tables

Tables without an `org_id` column. Every other table holds customer data and follows the row-level security
convention of `docs/cloud/database.md` (`org_id uuid not null`, an index starting with `org_id`, RLS enabled and
forced, the `org_isolation` policy). `bun packages/db/src/migrate.ts verify` fails on a table that has neither
`org_id` nor a row here.

| Table | Why it is global |
|---|---|
| `schema_migrations` | The migration runner's record of applied files; describes the schema, not a customer. |
| `rate_limit_windows` | Request counters keyed by route, rule and caller (IP, user or token id); rows live minutes and hold no customer data. |
| `organizations` | The tenants themselves. Not global in effect: RLS is enabled and forced with the `org_isolation` policy on `id` (`verify` checks it). |
| `idempotency_keys` | The first answer of a create request sent with an `Idempotency-Key`, keyed by caller (`user:<id>`, `token:<id>`, `runner:<id>`), organisation (`org_scope`) and key; rows expire after 24 hours. Reached only through `Db.system('idempotency')` (the request role has no grant), and every statement names `principal_key` (apps/platform-api/src/http/middleware/idempotency.ts). |
