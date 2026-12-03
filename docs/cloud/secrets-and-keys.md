# Secrets and keys

The cloud holds other people's credentials: Git tokens, project environment variables, MCP server secrets and AI
provider keys that agents use. This page covers how platform-api keeps them: the key hierarchy, what is encrypted
where, the secrets API, the keys the runners get, the signing keys behind runner tokens, rotation, and what to do on
call (PLT-09, issue #431).

Code: `apps/platform-api/src/modules/keys/` (provider, encryption, secrets service, workspace keys, signing, rotation,
handlers, jobs), `apps/platform-api/scripts/keys.ts` (rotation and verification commands),
`packages/platform-client/src/schemas/{secrets,keys}.ts` (routes and schemas),
`packages/platform-client/src/internal/runner-token.ts` (the runner token claims), migration
`packages/db/migrations/0007_keys_secrets.sql`.

## The key hierarchy

```
PLATFORM_MASTER_KEY (environment or secret manager; never in the database)
├── org_keys: one data key (DEK) per organisation and version
│   ├── secrets: the organisation's and its workspaces' secret values
│   ├── workspace_keys: each workspace's runner protector key (RUN-04)
│   └── later: encrypted columns of other issues (PLT-05 user tokens, PLT-06 access tokens, PLT-18), via encryptForOrg
└── signing_keys: the platform's Ed25519 private keys (runner tokens, platform calls)
```

- The **master key** (key encryption key, KEK) is 32 random bytes. Its id, `kek_id`, is the first 8 hex characters of
  its SHA-256; rows name the id of the key that wrapped them, never the key. The key provider (`provider.ts`) is the
  only code that holds it.
- An **organisation data key** (DEK) is 32 random bytes made the first time the organisation encrypts something. One
  organisation can never decrypt another's values: each has its own DEK, and the associated data below binds every
  ciphertext to its organisation and row.
- **Signing keys** are wrapped with the master key directly, because they belong to the platform, not to an
  organisation.

Every encryption is AES-256-GCM with a random 12-byte IV and a 16-byte tag (`aead.ts`).

## What is encrypted where

| Table (column) | Encrypted with | Associated data | Scope |
|---|---|---|---|
| `org_keys` (`wrapped`) | the master key `kek_id` | `org-key:<orgId>:<version>` | tenant (RLS) |
| `secrets` (`ciphertext`) | the organisation's DEK `key_version` | `secret:<orgId>:<secretId>:<keyVersion>` | tenant (RLS) |
| `workspace_keys` (`wrapped`) | the organisation's DEK `key_version` | `workspace-key:<orgId>:<workspaceId>:<version>:<keyVersion>` | tenant (RLS) |
| `signing_keys` (`private_wrapped`, PKCS#8) | the master key `kek_id` | `signing-key:<kid>` | global, `Db.system('keys.signing')` only |
| later issues' columns | the organisation's DEK | `<label>:<orgId>:<id>:<keyVersion>` (each kind of column has its own label) | tenant |

Because the associated data names the row, a ciphertext, IV and tag copied into another row, another organisation
or another key version fails authentication (`secrets.integration.ts`, "Encryption"). Nothing else is secret in these
tables: names, kinds, hints, times and key ids are metadata.

`value_hint` is the last 4 characters of a value of at least 16 characters, and null for a shorter one, so a hint
never gives away most of a short value.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PLATFORM_KEY_PROVIDER` | `local` | The key provider. Until D2 chooses a cloud KMS, `local` is the only one; any other value stops startup naming the variable. |
| `PLATFORM_MASTER_KEY` (or `PLATFORM_MASTER_KEY_FILE`) | required | Base64 of 32 random bytes (`openssl rand -base64 32`). Missing: startup stops with `PLATFORM_MASTER_KEY is required (base64 of 32 bytes; see docs/cloud/secrets-and-keys.md)`. There is no built-in development key. |
| `PLATFORM_MASTER_KEYS_PREVIOUS` (or `_FILE`) | empty | Comma-separated base64 keys used only to unwrap, during a master key rotation. |
| `PLATFORM_ALLOW_LOCAL_KEYS` | unset | Production only: the `local` provider is refused unless this is `1` (or `true`, `yes`, `on`), set deliberately. Staging does not need it. |
| `PLATFORM_DEK_CACHE_SECONDS` | `300` | How long an unwrapped DEK stays in memory, 0 to 300 (0 = never cached). |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `MICROSOFT_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_SECRET` (each also `_FILE`) | unset | Platform secrets for hosted source sign-in, read with `getPlatformSecret(name)` and passed to runners by PLT-15 (WEB-16). |

In production, startup also refuses a key that is not 32 bytes. The startup log line names the provider and key ids
only: `kek_provider`, `master_kek_id`, `previous_master_kek_ids`, `allow_local_kek`, `dek_cache_seconds` and
`platform_env_set` (which of the platform secrets are set, never their values).

**Development.** `apps/platform-api/.env.local` holds `PLATFORM_MASTER_KEY=<base64 of 32 bytes>`; the local stack
(`bun run cloud:dev`, docs/cloud/local-stack.md) generates one into `infra/.env.local`. A new master key makes the
existing development secrets unreadable: drop and recreate the development database and run `bun run db:migrate`.

**Staging and production.** The key comes from the hosting's secret manager (OPS-02), mounted as
`PLATFORM_MASTER_KEY_FILE`. Until a KMS adapter exists for the provider chosen under D2, these environments run the
`local` provider with `PLATFORM_ALLOW_LOCAL_KEYS=1` and the master key only in the secret manager; OPS-05's threat
model records this as an accepted risk.

## The secrets API

The web app's pages on these routes (the organisation's Secrets page and a workspace's Secrets tab) are WEB-07's; how a
person uses them is in [organisation-settings.md](organisation-settings.md#secrets).

| Route | Method and path | Action |
|---|---|---|
| `secrets.org.list` | `GET /api/v1/orgs/:orgId/secrets` | `secret.org.manage` (owner, admin) |
| `secrets.org.put` | `PUT /api/v1/orgs/:orgId/secrets/:name` | `secret.org.manage` |
| `secrets.org.delete` | `DELETE /api/v1/orgs/:orgId/secrets/:name` | `secret.org.manage` |
| `secrets.workspace.list` | `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets` | `workspace.secret.manage` (resource grant of the workspace owner, PLT-07) |
| `secrets.workspace.put` | `PUT /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name` | `workspace.secret.manage` |
| `secrets.workspace.delete` | `DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name` | `workspace.secret.manage` |

Values are **write-only**. Lists and `PUT` answers carry metadata only:
`{ id, name, kind, shareWithWorkspaces, valueHint, createdAt, updatedAt, lastUsedAt, expiresAt }`.

- **`PUT`** takes `{ value, kind, shareWithWorkspaces?, expiresAt? }` and answers 201 for a new secret and 200 for a
  replaced one, with `{ secret: <metadata> }`. A replace gets a new IV and ciphertext. It keeps `shareWithWorkspaces`
  and `expiresAt` when they are left out; `expiresAt: null` removes the expiry. `shareWithWorkspaces` is for
  organisation secrets only.
- **`If-None-Match: *`** (the client's `ifNoneMatch: '*'`) makes `PUT` create only. When the name exists it answers
  412 `precondition_failed` (`details.reason: 'secret_exists'`) and changes nothing. The insert is
  `on conflict do nothing`, so two concurrent creates give one 201 and one 412. Any other `If-None-Match` value is
  400 `bad_request`. WEB-07's "Add secret" sends it so it cannot silently replace a secret another admin just made.
- **`DELETE`** answers 204, or 404 when there is no such secret. Deletion is immediate; runners pick up the change at
  their next fetch (PLT-15) or restart.
- **Kinds:** `env`, `git_token`, `provider_key`, `mcp_secret`, `webhook_secret`.
- **Names:** `env` secrets are environment variable names (`^[A-Z_][A-Z0-9_]{0,127}$`); other kinds
  `^[a-z0-9][a-z0-9._-]{0,127}$`. Names the platform sets in runners are refused whatever the kind, compared without
  case: `NEXGILE_*`, `GH_*`, `GITHUB_*`, `GIT_*`, `BUN_*`, `LD_*`, `PATH`, `HOME`, `NODE_OPTIONS`. This stops a
  secret from overriding runner settings or injecting code (`LD_PRELOAD`, `NODE_OPTIONS`). A refused name is 400
  `validation_failed` on `params.name`.
- **Values:** at least 1 character and at most 64 KiB in UTF-8 (400 `validation_failed` on `body.value`).
- **Expiry:** `expiresAt` must be in the future when it is set. An expired secret stays listed, with its `expiresAt`
  in the past, and runners no longer receive it.

### Limits

| Limit | Answer |
|---|---|
| 200 secrets per workspace, 500 of an organisation's own scope | 402 `quota_exceeded`, `details.limit` `secrets_per_workspace` or `secrets_per_org` |
| 60 writes (`PUT` and `DELETE`, organisation and workspace routes together) per person per minute | 429 `rate_limited` |
| 600 writes per organisation per hour | 429 `rate_limited` |
| 120 lists per person per minute | 429 `rate_limited` |

The two write limits are checked in the handler after authorisation, in buckets shared by all four write routes
(`secrets.writes.user:<userId>`, `secrets.writes:<orgId>`), so a person cannot get more writes by mixing routes.

### Workspace routes before PLT-07

The workspace routes authorise `workspace.secret.manage` on the resource `{ type: 'workspace', id, orgId }`. Until
PLT-07 registers its `workspace` resource grant resolver, `authorize()` has no resolver for that type and refuses
everyone: 404 for non-members, 403 for members. Tests register a test resolver
(`apps/platform-api/test/helpers/test-workspace-grants.ts`, `TestWorkspaces.add(orgId, ownerId)`) that gives the
chosen owner `workspace.secret.manage` and `workspace.connect` on that workspace only; PLT-07's tests repeat the
owner case with the real resolver.

### Audit events

| Event | Details |
|---|---|
| `secret.created`, `secret.updated` | `label` (the secret's name), `scope`, `kind`, `share_with_workspaces` (and `workspace_id` for a workspace secret) |
| `secret.deleted` | `label`, `scope`, `kind` (and `workspace_id`), plus `reason: 'workspace_deleted'` when `deleteWorkspaceSecrets` removed it |
| `secret.delivered` | PLT-15's `GET /internal/v1/runner/secrets`, once per runner instance and secrets version: `runner_instance_id`, `version`, `count`, `names` (at most 200; never a value) |
| `keys.master_rotated` | `org_rows_rewrapped`, `signing_rows_rewrapped`, `failures`, `rows_left` |
| `keys.org_rotated` | `from_versions`, `to_version`, `values_reencrypted`, `protector_rows_reencrypted` |
| `keys.signing_rotated` | target the new `kid`; `active_from`, `immediate`, `retiring` (keys that stop signing) |

Never a value, a hint, a ciphertext or a key. They are entries of PLT-10's catalogue (`src/audit/catalogue.ts`,
[audit-log.md](audit-log.md)) and are written through `AuditSink` in the change's transaction. The secret's name is
`label` because the catalogue allows no details key called `name`, and a key containing `secret` or `key` would be
replaced with `[REDACTED]`.

## Services for other issues

`deps.keys` (`modules/keys/index.ts`, `KeyServices`) is what other modules call:

| Function | Used by | What it does |
|---|---|---|
| `encryptForOrg(tx, { label, id }, plaintext)`, `decryptForOrg(tx, ctx, value)` | PLT-05, PLT-06, PLT-18 | Encrypt a column with the organisation's current DEK; store `ciphertext`, `iv`, `tag` and `keyVersion`. Give each kind of column its own lower-case `label`. |
| `resolveForWorkspace(orgId, workspaceId)` | other issues | `{ NAME: value }`: organisation secrets with `shareWithWorkspaces` plus the workspace's own (the workspace wins on equal names), leaving out expired ones; sets `last_used_at`. |
| `secrets.resolveWithVersion(tx, workspaceId)` | PLT-15's `secrets` route | In the caller's transaction: `{ env, platformEnv, version }`: `resolveForWorkspace`'s values (for commands), the platform secrets that are set (for the runner's engine only, never for commands), and the `secretsVersion` of the same moment. |
| `secrets.secretsVersion(tx, workspaceId)` | PLT-15's heartbeat | `sv_…`: a hash of the chosen secrets' ids and change times and of the platform secrets; reads no value. |
| `getPlatformSecret(name)` | PLT-15, WEB-16 | A platform secret of the configuration table above, or null. |
| `createWorkspaceKey(orgId, workspaceId)` | PLT-07 (workspace created) | Version 1 of the runner protector key; a second call returns the same key. |
| `workspaceProtectorKey(orgId, workspaceId)` | PLT-15, RUN-04 | `{ keyId, key, previous: [{ keyId, key }] }`: the current key and every retired one, newest first. |
| `deleteWorkspaceSecrets(orgId, workspaceId)` | PLT-07's volume-deletion job | Deletes the workspace's own secrets and its `workspace_keys` rows (organisation secrets shared with workspaces are not touched); one `secret.deleted` per secret with `reason: 'workspace_deleted'`; idempotent. |
| `signWithPlatformKey(payload, { typ, maxLifetimeSeconds })` | PLT-15's `signPlatformCall` | Signs with the active signing key (EdDSA, `kid` and `typ` in the header). |
| `signRunnerToken(subject)` | PLT-08 | A runner access token (below). |

Plaintext values live only inside the call that needs them: they are never logged, never put in job payloads and
never returned by the public API. A key or value that cannot be opened throws `KeyUnavailableError`, which routes
answer 503 `unavailable`; it is never retried with another key and never answered with partial data.

## What the runner receives, and when

- **At start, and when the heartbeat's versions change** (PLT-15's `GET /internal/v1/runner/secrets` and
  `protector-key`, [runner-control-channel.md](runner-control-channel.md#secrets); RUN-04): the workspace's resolved
  secrets, the platform secrets apart from them (`resolveWithVersion`), and its protector key
  (`workspaceProtectorKey`). The heartbeat answers `secretsVersion` and `protectorKeyId`, so a change reaches a
  running runner within one heartbeat.
- **The protector key** encrypts the runner's `credentials.enc` on its volume (RUN-04's cloud `OsSecretProtector`).
  Its `keyId` is `wk_v<version>_<first 8 hex characters of the key's SHA-256>`, so a file can say which key it needs
  without the key. After a rotation the runner gets the new key plus `previous`, and re-encrypts the file on boot.
  When the workspace is deleted (after `WORKSPACE_VOLUME_RETENTION_DAYS`), its `workspace_keys` rows go with its
  secrets, which makes any credentials left on the volume unreadable.
- **Changes** reach a runner at its next fetch or restart; nothing is pushed.

## Signing keys, the JWKS and runner tokens

Runner access tokens (PLT-08) and platform calls to runners (PLT-15) are JWTs signed with the platform's Ed25519
keys (`signing.ts`).

- **First start.** When no key can sign (a new database, every test database), startup creates one active at once.
  This is the only key ever activated without notice. Two instances starting together make one key (an advisory
  lock).
- **Rotation.** A new key is published in the JWKS at once and signs from `active_from = now + 24 h`. The key before
  it stops signing then and stays published until `retire_after = active_from + 1 h`. The daily `keys.rotate_signing`
  job rotates when the newest key is 30 days old and deletes keys retired more than a day ago.
- **Instances** read the key list at most every minute, so every instance and every runner knows a key long before
  it signs.
- **The JWKS** is `GET /internal/v1/jwks.json` on the internal listener only (port 8081; the public port answers
  404). It lists the public keys whose `retire_after` has not passed, `{ keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid,
  alg: 'EdDSA', use: 'sig' }] }`, with `Cache-Control: public, max-age=300`. A runner that sees an unknown `kid`
  should fetch it again, at most once a minute.

### Runner token claims

The schema is `RunnerTokenClaims` in `packages/platform-client/src/internal/runner-token.ts`, exported through
`@nexgile/platform-client/internal`, so the runner (RUN-01) verifies the same shape the platform signs:

| Claim | Value |
|---|---|
| header `alg`, `typ`, `kid` | `EdDSA`, `nexgile-runner-access+jwt` (`RUNNER_ACCESS_TOKEN_TYP`), the signing key |
| `iss` | `PLATFORM_PUBLIC_URL` |
| `aud` | `nexgile-runner:<workspaceId>` (`runnerTokenAudience`) |
| `sub` | the person's user id |
| `org`, `ws`, `rid` | organisation, workspace and runner instance ids |
| `role` | the person's workspace role: `owner`, `editor` or `viewer` (D11, PLT-07) |
| `name` | display name, at most 200 characters |
| `cid` | the gateway connection id, at most 64 characters |
| `scope` | `rpc` |
| `jti`, `iat`, `exp` | a UUID, and `exp - iat` at most 60 seconds (`RUNNER_TOKEN_MAX_LIFETIME_SECONDS`) |

There is no `wid` claim, and the object is strict: an unknown claim fails the parse.

### The checks RUN-01 makes

1. The signature against the platform's JWKS, with `alg` EdDSA only (no `none`, no HMAC, no other algorithm).
2. Header `typ` is `nexgile-runner-access+jwt`.
3. `iss` is the platform's public URL.
4. `aud` is `nexgile-runner:<its own workspace>`, and `ws` is that workspace too.
5. `rid` is its own instance id.
6. The claims parse with `RunnerTokenClaims` (so `role` is one of the three values).
7. `exp` has not passed, with at most 30 seconds of leeway (`RUNNER_TOKEN_CLOCK_TOLERANCE_SECONDS`), and
   `exp - iat` is from 1 to 60.
8. `jti` has not been seen within its lifetime.

`packages/platform-client/test/internal/runner-token.test.ts` writes these checks out once as a reference verifier
with `jose` and tests each refusal: no `role` or `role: 'admin'`, `exp - iat = 120`, a wrong `aud`, `ws`, `rid`, `iss`
or `typ`, `alg: none`, `HS256` keyed with the public key, a retired key, a changed signature, the leeway and a
replayed `jti`.

## Rotation and verification

Run the commands from `apps/platform-api` so they read the service's settings (`.env.local`, or the deployment's
environment), adding `--env-file=../../infra/.env.local` before the script path against the local stack:

```sh
cd apps/platform-api
bun scripts/keys.ts rotate-master --new-key-file <path> [--batch-size 500] [--pause-ms 0]
bun scripts/keys.ts rotate-org --org <organisation id> [--batch-size 500]
bun scripts/keys.ts rotate-signing [--immediate]
bun scripts/keys.ts verify [--batch-size 500]
```

They print the result on stdout and progress on stderr as `keys_rotation_progress` JSON lines (`command`, `batch`,
`rows_done`, `rows_left`). They never print a value or a key. Exit code 0 means everything is done, 1 that something failed or is
left, and 2 a usage error.

### Rotating the master key

Do this when a master key may have leaked, when someone who knew it leaves, or on the schedule OPS-09 sets. Every
step can be undone until step 5.

1. **Make the new key** in the secret manager: `openssl rand -base64 32`. Keep the old one.
2. **Let every instance read both keys.** Add the new key to `PLATFORM_MASTER_KEYS_PREVIOUS` on every instance,
   keeping `PLATFORM_MASTER_KEY` as it is, and restart them one by one. (Otherwise, during the next step, an instance
   still on the old settings cannot open a key another instance has just wrapped under the new one.)
3. **Switch.** Set `PLATFORM_MASTER_KEY` to the new key and `PLATFORM_MASTER_KEYS_PREVIOUS` to the old key on every
   instance, and restart them one by one. New keys are now wrapped under the new key.
4. **Re-wrap.** From one place with the step 3 settings, run
   `bun scripts/keys.ts rotate-master --new-key-file <file holding the new key>`. It refuses a file that is not the
   current `PLATFORM_MASTER_KEY`. It re-wraps every `org_keys` row and signing key in batches of 500 and ends with:
   ```
   rotate-master: 700 organisation keys and 1 signing keys re-wrapped under 3f9a1c2e
   0 rows left under other master keys: the old key can be removed from PLATFORM_MASTER_KEYS_PREVIOUS
   0 failures
   ```
   It is safe to stop or kill and run again; it picks up the rows still under other keys.
5. **Remove the old key** from `PLATFORM_MASTER_KEYS_PREVIOUS` on every instance and restart them. If any row still
   used it, startup stops with `master_key_unknown` naming its key id, before it serves anything.
6. **Verify:** `bun scripts/keys.ts verify` must end with `0 failures`.
7. **Keep the old key** in the secret manager for as long as database backups taken before the rotation are kept
   (OPS-06): their `org_keys` rows are wrapped under it. Destroy it after that.

Secrets themselves are not re-encrypted by a master key rotation: they are encrypted with the organisation keys,
which only get a new wrapping.

### Rotating an organisation's data key

`bun scripts/keys.ts rotate-org --org <id>` makes a new DEK version, re-encrypts that organisation's secrets and
workspace protector keys under it, and retires the old version:

```
rotate-org: organisation <id> now uses key version 2 (retired 1); 20 secrets and 3 workspace keys re-encrypted
```

Instances keep working during it. The command sends `org_key_rotated` with the organisation id (`Db.notify`), and
every instance drops that organisation's cached DEKs, so writes on any instance use the new version within a second.
A write that raced the rotation holds the old key row until it commits; the command's last pass re-encrypts any row
still under the old version before it sets `retired_at`. Other organisations are not touched. Use it when one
organisation's data key may have leaked, or when the organisation asks.

### Rotating the signing key

`bun scripts/keys.ts rotate-signing` schedules a new key now (it signs in 24 hours, as the daily job would). A second
run while one is scheduled changes nothing.

`--immediate` is for a suspected leak of a signing key: the new key signs at once and the old keys leave the JWKS at
once. Runner connections that are already open are not affected; new tokens need the new key, and runners pick it up
when they fetch the JWKS again for the unknown `kid`. Tokens live at most 60 seconds, so a leaked key stops being
useful a minute after runners have the new JWKS.

### Verifying

`bun scripts/keys.ts verify` opens every organisation key, signing key, secret and workspace key in batches and
reports failures by kind and id, never with a value:

```
verify: 1200 organisation keys, 1 signing keys, 20 secrets, 3 workspace keys opened
  failed: secret 0190a000-0000-7000-8000-000000000001 (decrypt_failed)
1 failures
```

`decrypt_failed` means a changed ciphertext, IV, tag or associated data; `unknown_key` a master key that is not
configured; `missing_key` a value whose organisation key version does not exist. Run it after every rotation and in
OPS-06's restore drill.

## Runbook (OPS-09)

- **A master key may have leaked:** rotate the master key (all steps above), then rotate every organisation's data
  key if the database may have leaked too (`rotate-org` for each organisation, from a list of
  `select id from organizations`), because whoever has both can unwrap the old DEKs.
- **A signing key may have leaked:** `bun scripts/keys.ts rotate-signing --immediate`.
- **One organisation's data may have leaked** (a database dump of its rows): `rotate-org --org <id>`, and ask the
  organisation to replace the secrets themselves at their providers, because rotation protects the stored copies,
  not values someone has already read.
- **`secret_decrypt_failed` in the logs, or `secrets_decrypt_total{outcome="failure"}` rising:** run
  `bun scripts/keys.ts verify`; a `decrypt_failed` row was changed in the database (restore it from a backup), an
  `unknown_key` row needs its master key back in `PLATFORM_MASTER_KEYS_PREVIOUS`.
- **Startup stops with `master_key_unknown`:** the log names the key ids (`kek_ids`) rows use that the instance does
  not have. Put the missing key back in `PLATFORM_MASTER_KEYS_PREVIOUS` (or fix `PLATFORM_MASTER_KEY`); never delete
  the rows.
- **"My workspace does not get a secret":** the `secret.delivered` audit rows (one per runner instance and secrets
  version) list the names it received (PLT-15); check the secret's scope, `shareWithWorkspaces` and `expiresAt`.

## Logs, metrics and alerts

| Log event | Fields |
|---|---|
| `keys_ready` | startup done: `key_provider`, `master_key_id` |
| `master_key_unknown` (fatal) | `kek_ids` the database uses that are not configured |
| `signing_key_created` | the first key of a new database: `kid`, `active_from` |
| `signing_key_rotated` | `kid`, `active_from`, `immediate`, `retiring` |
| `keys_rotate_signing` | the daily job: `rotated`, `kid`, `active_from`, `retired_deleted` |
| `keys_rotation_progress` | `command`, `batch`, `rows_done`, and at the end `rows_left` (and `failures` for rotate-master, `org_id` and `to_version` for rotate-org) |
| `secret_written` | `org_id`, `scope`, `workspace_id`, `name`, `kind`, `created`: never the value or the hint |
| `secret_deleted` | `org_id`, `scope`, `workspace_id`, `name` |
| `workspace_secrets_deleted` | `org_id`, `workspace_id`, `values_deleted`, `protector_rows_deleted` |
| `secret_decrypt_failed` (error) | `org_id`, `secret_id` (or `label` and `row_id` for another kind of value), `key_version`, `reason`, `kek_id` for an unknown master key: never the value or the ciphertext |

Metrics: `secrets_decrypt_total{outcome}` (`success` or `failure`) and
`keys_rotation_last_success_timestamp{kind="signing"}` (when the newest signing key was created). OPS-04 alerts on
any `outcome="failure"` and when the signing key is older than 35 days (the daily job should have rotated at 30).

**Field names and redaction.** The logger replaces any field whose name contains `token`, `key`, `secret`,
`password`, `credential`, `auth` or `cookie` with `[REDACTED]`, and the audit writer does the same for `details`
keys. Id and count fields of this module are therefore either listed in the logger's `TRUSTED_FIELDS` (`secret_id`,
`key_version`, `kek_id`, `kek_ids`, `master_key_id`, `key_provider`) or named without those words
(`org_rows_rewrapped`, `values_reencrypted`, `retiring`). Follow the same rule for a new field, or it will show up as
`[REDACTED]`.

## The log guard

The integration suite checks that secret values never leak (PLT-09 step 11). Tests write values made by
`guardedValue()` (`apps/platform-api/test/helpers/secret-guard.ts`, random 40-character strings). Each test world
registers what it produces with `guardText()`: every app's log lines, the audit log, every answer text and the
output of spawned processes. When a world closes, `checkGuardedValues()` searches those texts and the database's
`jobs` payloads and `audit_events` rows, and a find fails the file that caused it. `bun run test:platform` collects
the values of every file (`NEXGILE_SECRET_GUARD_FILE`) and searches all test output at the end, printing
`log guard: none of the N secret values the tests wrote is in the test output`. Use `guardedValue()` for any secret
value a new test writes.

## Backups and recovery

Database backups (OPS-06) hold ciphertext and wrapped keys only. The master key is not in the database: back it up
with the secret manager's own recovery (OPS-02, OPS-06), because losing it makes every secret, organisation key and
signing key unreadable, and nothing can bring them back. OPS-06's restore drill includes `bun scripts/keys.ts verify`.
Deleting an organisation (OPS-07) is to drop its DEKs first (crypto-shredding), then its rows.

## With a cloud KMS (D2)

`KeyProvider` (`provider.ts`) is the seam: `currentKekId()`, `knows(kekId)`, `wrap(dek, aad)` and
`unwrap(wrapped, aad)`. A KMS adapter (a follow-up issue per provider once D2 chooses hosting) implements it with the
KMS's own key id as `kek_id` and the associated data as the KMS encryption context. Then:

- the master key never enters the process, and `PLATFORM_MASTER_KEY` is not needed for that provider;
- `PLATFORM_ALLOW_LOCAL_KEYS` is no longer set in production;
- master key rotation becomes a KMS key rotation plus `rotate-master` to re-wrap under the new key version, or
  nothing for a KMS that keeps old versions able to decrypt;
- organisation keys, secrets, signing and the API do not change, and DEKs are still cached so each value does not
  cost a KMS call.

## Testing

- Unit: `cd apps/platform-api && bun test src/modules/keys` (`crypto.test.ts` includes the timing of 10,000 4 KiB
  round trips with a cached DEK, which must average under 1 ms); `cd packages/platform-client && bun test`.
- Integration (PostgreSQL, docs/cloud/database.md "Tests"): `apps/platform-api/test/secrets.integration.ts` (API,
  isolation, limits, `If-None-Match`, `resolveForWorkspace` with 200 secrets under 50 ms, encryption, audit) and
  `keys-rotation.integration.ts` (startup on an empty database, an unknown master key, `rotate-master` killed after
  its first batch and run again, `rotate-org` with two processes, signing rotation, `verify`).
- The secrets routes have tenant-isolation fixtures (`test/isolation-fixtures.ts`) and contract fixtures
  (`test/contract.integration.ts`); the JWKS route is exempt from isolation because it has no organisation.
