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
| `users` | A person across organisations (PLT-03). Not global in effect: RLS is enabled and forced with the `user_isolation` policy on `id = app.user_id`, so `Db.withUser(id)` sees only that person; the callback creates users through `Db.system('identity.lookup')`. |
| `user_identities` | A person's sign-in identities (provider and subject). RLS on `user_id = app.user_id`; looked up by `(provider, subject)` only through `Db.system('identity.lookup')`. |
| `user_sessions` | Sessions of the web app, keyed by the SHA-256 of the cookie token. RLS on `user_id = app.user_id` (the session list and revocations); the authentication middleware finds a session by its token hash through `Db.system('identity.lookup')`. |
| `sign_in_attempts` | One row per sign-in started (state hash, browser binding hash, nonce, PKCE verifier), single use, expires after 10 minutes and is deleted after a day. It belongs to no person yet, so it has no RLS and no grant for `nexgile_app`: only `Db.system('identity.lookup')` and the `identity.cleanup` job reach it. |
| `audit_chain_heads` | The newest sealed position (`seq`, `hash`) of each audit chain (PLT-10), keyed by `chain_id`: an organisation's id, or all zeros for the platform chain. RLS is enabled and forced with a read policy on `chain_id = app.org_id`; `nexgile_app` may only read its organisation's head, and only `Db.system('audit.seal')` writes it. |
| `audit_anchors` | Copies of audit chain heads (`daily`, written by `audit.anchor`) and the last row each retention run deleted (`retention`, where verification starts), keyed by `chain_id` as above. Same read policy; only `Db.system('audit.anchor')` and `Db.system('audit.retention')` write it. |
| `signing_keys` | The platform's Ed25519 signing keys for runner access tokens and platform calls (PLT-09): one key set for the whole platform, published in one JWKS. The private keys are wrapped with the master key. Reached only through `Db.system('keys.signing')` (the request role has no grant). |
| `webhook_deliveries` | Webhook deliveries of GitHub (PLT-05), keyed by provider and `X-GitHub-Delivery` id: a delivery arrives before its organisation is known. `payload` holds the body only until its `github.webhook` job ends; rows are deleted after 14 days. Reached only through `Db.system('webhook.route')` (routing and the job) and `Db.system('retention.sweep')` (the cleanup); the request role has no grant. |
| `platform_settings` | Settings of the whole platform (PLT-07), keyed by name: the `runner_image` setting OPS-03's rollout writes (`{ image, canaryImage?, canaryPercent }`). Not customer data. The request role has no grant; the reconciler reads it through `Db.system('runner.reconcile')` and operators and the deploy job write it through `Db.system('settings.write')` (`apps/platform-api/scripts/settings.ts`). |
