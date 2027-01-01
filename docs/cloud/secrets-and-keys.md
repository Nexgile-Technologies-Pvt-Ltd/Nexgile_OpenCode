# Secrets and keys

The cloud holds other people's credentials: Git tokens, project environment variables, MCP server secrets and AI
provider keys that agents use. This page covers how platform-api keeps them: the key hierarchy, what is encrypted
where, the secrets API, the keys the runners get, the signing keys behind runner tokens, rotation, and what to do on
call (PLT-09, issue #431), and the cloud key services that hold the master key in production (PLT-20, issue #569).

Code: `apps/platform-api/src/modules/keys/` (provider, encryption, secrets service, workspace keys, signing, rotation,
handlers, jobs; the KMS providers in `aws-kms.ts`, `gcp-kms.ts`, `azure-key-vault.ts`, `oci-vault.ts`,
`kms-providers.ts` and their contract in `provider-contract.ts`), `apps/platform-api/scripts/keys.ts` (rotation and verification commands),
`packages/platform-client/src/schemas/{secrets,keys}.ts` (routes and schemas),
`packages/platform-client/src/internal/runner-token.ts` (the runner token claims), migration
`packages/db/migrations/0007_keys_secrets.sql`.

## The key hierarchy

```
master key: a key in the cloud's KMS (PLATFORM_KMS_KEY_ID), or PLATFORM_MASTER_KEY with the local provider
            (never in the database)
├── org_keys: one data key (DEK) per organisation and version
│   ├── secrets: the organisation's and its workspaces' secret values
│   ├── workspace_keys: each workspace's runner protector key (RUN-04)
│   └── later: encrypted columns of other issues (PLT-05 user tokens, PLT-06 access tokens, PLT-18), via encryptForOrg
└── signing_keys: the platform's Ed25519 private keys (runner tokens, platform calls)
```

- The **master key** (key encryption key, KEK) wraps the keys below. In staging and production it is a key in the
  cloud's key service (KMS), which never leaves it: `kek_id` is the key's own id there (an ARN, a resource name, a key
  identifier or an OCID; [Key providers](#key-providers-plt-20)). With the `local` provider (development, tests and
  the local stack) it is 32 random bytes in `PLATFORM_MASTER_KEY`, and `kek_id` is the first 8 hex characters of its
  SHA-256. Rows name the id of the key that wrapped them, never the key; the key provider (`provider.ts`) is the only
  code that uses it.
- An **organisation data key** (DEK) is 32 random bytes made the first time the organisation encrypts something. One
  organisation can never decrypt another's values: each has its own DEK, and the associated data below binds every
  ciphertext to its organisation and row.
- **Signing keys** are wrapped with the master key directly, because they belong to the platform, not to an
  organisation.
- **An organisation's own key** (CTL-9, off by default): an organisation can name a key in its own account at Amazon, Google or
  Microsoft. Its data keys are then wrapped twice, with that key inside and the master key outside, and `org_keys.customer_key_id` is
  set. Without the customer's key nobody opens them. [customer-keys.md](customer-keys.md) explains it.

Every encryption is AES-256-GCM with a random 12-byte IV and a 16-byte tag (`aead.ts`).

## What is encrypted where

| Table (column) | Encrypted with | Associated data | Scope |
|---|---|---|---|
| `org_keys` (`wrapped`) | the master key `kek_id` | `org-key:<orgId>:<version>` | tenant (RLS) |
| `secrets` (`ciphertext`) | the organisation's DEK `key_version` | `secret:<orgId>:<secretId>:<keyVersion>` | tenant (RLS) |
| `workspace_keys` (`wrapped`) | the organisation's DEK `key_version` | `workspace-key:<orgId>:<workspaceId>:<version>:<keyVersion>` | tenant (RLS) |
| `signing_keys` (`private_wrapped`, PKCS#8) | the master key `kek_id` | `signing-key:<kid>` | global, `Db.system('keys.signing')` only |
| the columns of `sealed-columns.ts` | the organisation's DEK | `<label>:<orgId>:<id>:<keyVersion>` (each kind of column has its own label) | tenant |

Because the associated data names the row, a ciphertext, IV and tag copied into another row, another organisation
or another key version fails authentication (`secrets.integration.ts`, "Encryption"). Nothing else is secret in these
tables: names, kinds, hints, times and key ids are metadata.

`value_hint` is the last 4 characters of a value of at least 16 characters (of a key file, those before its `-----END`
line), and null for a shorter one, so a hint never gives away most of a short value.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PLATFORM_KEY_PROVIDER` | `NEXGILE_CLOUD`'s, else `local` | `local`, `aws-kms`, `gcp-kms`, `azure-key-vault` or `oci-vault` ([Key providers](#key-providers-plt-20)). `NEXGILE_CLOUD=aws` makes it `aws-kms`, `gcp` `gcp-kms`, `azure` `azure-key-vault`, `oci` `oci-vault`. Production refuses `local`. |
| `PLATFORM_KMS_KEY_ID` | required with a KMS provider | The current key, in the provider's form: an AWS key ARN, a Cloud KMS crypto key name, a versionless Key Vault key identifier or an OCI key OCID. New keys are wrapped under it. |
| `PLATFORM_KMS_KEY_IDS_PREVIOUS` | empty | Comma-separated earlier keys of the same provider, used only to unwrap, during a [KMS key change](#changing-the-kms-key). |
| `PLATFORM_KMS_ENDPOINT` | the cloud's own | Another address for the key service: a VPC or private endpoint's DNS name, LocalStack in tests. Required with `oci-vault` (the vault's crypto endpoint); refused with `azure-key-vault` (its key id names the vault). `https` outside development and test; never on this machine in staging or production. |
| `PLATFORM_KMS_OCI_AUTH` | `workload-identity` | `oci-vault` only: `workload-identity` (OKE) or `config-file` (an OCI CLI config, `OCI_CLI_CONFIG_FILE` and `OCI_CLI_PROFILE`; refused in production). |
| `PLATFORM_MASTER_KEY` (or `PLATFORM_MASTER_KEY_FILE`) | required with `local` | Base64 of 32 random bytes (`openssl rand -base64 32`). Missing with `local`: startup stops with `PLATFORM_MASTER_KEY is required (base64 of 32 bytes; see docs/cloud/secrets-and-keys.md)`. There is no built-in development key. Refused with a KMS provider: a local key that rows still use goes in `PLATFORM_MASTER_KEYS_PREVIOUS` ([Moving from local to a KMS](#moving-from-local-to-a-kms)). |
| `PLATFORM_MASTER_KEYS_PREVIOUS` (or `_FILE`) | empty | Comma-separated base64 local keys used only to unwrap: during a local master key rotation, or while rows move from `local` to a KMS. |
| `PLATFORM_ALLOW_LOCAL_KEYS` | unset | No longer has an effect (production refuses `local` whatever it says); accepted so an old deployment's settings still load. Remove it. |
| `PLATFORM_DEK_CACHE_SECONDS` | `300` | How long an unwrapped DEK stays in memory, 0 to 300 (0 = never cached). |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `MICROSOFT_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_SECRET` (each also `_FILE`) | unset | Platform secrets for hosted source sign-in, read with `getPlatformSecret(name)` and passed to runners by PLT-15 (WEB-16). |
| `PLATFORM_HOSTED_MODEL_API_KEY` (also `_FILE`) | unset | ACC-5: the Anthropic API key of Nexgile's own model for the Specs agent ([organisation-ai.md](organisation-ai.md#nexgiles-model)). Unset: never offered. Not one of the platform secrets above: PLT-15 hands it only to Specs agent workspaces of organisations that use the model, and no answer to a person, log line or audit row holds it. With it: `PLATFORM_HOSTED_MODEL_MODELS` (default `claude-opus-5-5`), `PLATFORM_HOSTED_MODEL_DAILY_COST_USD` (default 5) and, in development and tests only, `PLATFORM_HOSTED_MODEL_FAKE_URL`. |
| `STUDIO_TRIALS_MODEL_KEY` (also `_FILE`) | unset | HST-1: the key of the account at the maker of the models that the [Runtimes for trials](../agents/trial-runtime-operators.md) use. platform-api asks the maker itself (`src/studio/hosted/models.ts`), so no machine of a trial, answer, log line or audit row has it. `STUDIO_TRIALS_DATABASE` (also `_FILE`), an administrator's address of a PostgreSQL, exists for development and tests only. |
| `STUDIO_HOSTED_<REGION>_COPIES_KEY` (also `_FILE`) | unset | RDY-7: with what platform-api makes the second place of a region, in which the [copies of a hosted Runtime](../agents/hosted-runtime-operators.md#the-second-place) lie, gives each machine a key for its own part of it, and deletes copies whose time is over. No machine, answer, log line or audit row has it |
| `STUDIO_HOSTED_<REGION>_BUCKETS_KEY` and the keys of the places where machines run (each also `_FILE`) | unset | RDY-6: with what platform-api makes the machines and the buckets of the [hosted Runtimes](../agents/hosted-runtime-operators.md#the-settings) of a region. No machine, answer, log line or audit row has one. What belongs to one customer (the keys with which their Runtime encrypts, the key of their bucket, the secret of their sign-in service, the values in their settings) is in `studio_hosted.secrets_encrypted`, under the organisation's data key or the customer's own key |
| `STUDIO_HOSTED_PLACE_<CODE>_KEY` (also `_FILE`) | unset | RDY-8: with which a program that [measures from outside](../agents/hosted-runtime-operators.md#measure-from-two-places) asks for the addresses, sends what it saw, and has a hosted Runtime do its small run. It opens nothing else, and this service keeps its SHA-256 alone. A machine of a customer never sees it. With what a message to a customer's own address is signed is in `studio_hosted_watch.tell_secret_encrypted`, under the organisation's data key |

Startup refuses a local key that is not 32 bytes. The startup log line names the provider and key ids only:
`kek_provider`, `master_kek_id` (the KMS key id, or the local key's id), `previous_master_kek_ids` (KMS ids, then
local ids), `kms_endpoint` (when set), `dek_cache_seconds` and `platform_env_set` (which of the platform secrets are
set, never their values).

**Development.** `apps/platform-api/.env.local` holds `PLATFORM_MASTER_KEY=<base64 of 32 bytes>`; the local stack
(`bun run cloud:dev`, docs/cloud/local-stack.md) generates one into `infra/.env.local`. A new master key makes the
existing development secrets unreadable: drop and recreate the development database and run `bun run db:migrate`.

**Staging and production.** The master key is the `workspace-secrets` key of OPS-02's kms module (its `key_ids`
output) in the cloud's own key service, used through the service's workload identity: no key material is in the
environment. `NEXGILE_CLOUD` picks the provider. Production refuses `local`; staging may still run it with the key in
the secret manager (`PLATFORM_MASTER_KEY_FILE`) until it moves to its KMS (OPS-05's accepted risk AR1).

## The secrets API

The web app's pages on these routes (the organisation's Secrets page and a workspace's Secrets tab) are WEB-07's; how a
person uses them is in [organisation-settings.md](organisation-settings.md#secrets).

| Route | Method and path | Action |
|---|---|---|
| `secrets.org.list` | `GET /api/v1/orgs/:orgId/secrets` | `secret.org.read` (owner, admin, and the right "See names of secrets" of an [own role](roles.md)); `valueHint` is null without `secret.org.manage` |
| `secrets.org.put` | `PUT /api/v1/orgs/:orgId/secrets/:name` | `secret.org.manage` |
| `secrets.org.delete` | `DELETE /api/v1/orgs/:orgId/secrets/:name` | `secret.org.manage` |
| `secrets.workspace.list` | `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets` | `workspace.secret.manage` (resource grant of the workspace owner, PLT-07) |
| `secrets.workspace.put` | `PUT /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name` | `workspace.secret.manage` |
| `secrets.workspace.delete` | `DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/secrets/:name` | `workspace.secret.manage` |

Values are **write-only**. Lists and `PUT` answers carry metadata only:
`{ id, name, kind, shareWithWorkspaces, forBuilds, valueHint, createdAt, updatedAt, lastUsedAt, expiresAt }`.

- **`PUT`** takes `{ value, kind, shareWithWorkspaces?, forBuilds?, expiresAt? }` and answers 201 for a new secret and 200 for a
  replaced one, with `{ secret: <metadata> }`. A replace gets a new IV and ciphertext. It keeps `shareWithWorkspaces`,
  `forBuilds` and `expiresAt` when they are left out; `expiresAt: null` removes the expiry. `shareWithWorkspaces` and
  `forBuilds` are for organisation secrets only.
- **`forBuilds`** (MCH-3) gives the secret to the machines that build [environments](environments.md), and only secrets
  of the kind `env` can have it. The two marks are apart: a secret that is only shared with workspaces does not reach a
  build, and one that is only for builds does not reach a workspace.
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
| `secret.created`, `secret.updated` | `label` (the secret's name), `scope`, `kind`, `share_with_workspaces`, `for_builds` when it is set (and `workspace_id` for a workspace secret) |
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
| `encryptForOrg(tx, { label, id }, plaintext)`, `decryptForOrg(tx, ctx, value)` | PLT-05, PLT-06, PLT-18 | Encrypt a column with the organisation's current DEK; store `packEncrypted` of it. Give each kind of column its own lower-case `label`, and add the column to `sealed-columns.ts`. |
| `resolveForWorkspace(orgId, workspaceId)` | other issues | `{ NAME: value }`: organisation secrets with `shareWithWorkspaces` plus the workspace's own (the workspace wins on equal names), leaving out expired ones; sets `last_used_at`. For an agent's workspace (`specs_agent`, `studio_agent`) the organisation's are left out. |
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
- **With [sets of rules](rule-sets.md)** (CTL-6) that the workspace or its repositories have, it receives only the secrets that these allow, and a change of
  a set is another `secretsVersion`. What the set of a person, a task, an automation or a door takes away, the runner leaves out itself, for each command.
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

### The keys for customers' clouds

Work in a workspace signs in to a customer's cloud account with a token of the platform ([cloud-sign-in.md](cloud-sign-in.md), MCH-13). The keys for these
tokens are RSA (RS256, which every cloud takes), in a table of their own (`identity_keys`), sealed like the others. So neither kind of token passes for the
other.

- **First start.** The first key is made when somebody opens the two public documents or needs a token, not before.
- **The public documents** are `GET /.well-known/openid-configuration` and `GET /.well-known/jwks.json` on the public port, open to everybody.
- **Rotation.** The daily job makes a new key when the newest is 90 days old. It is published 72 hours before it signs, and the old one stays published for 26
  hours after it stopped, because some clouds read the list only once a day.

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
bun scripts/keys.ts rotate-master [--new-key-file <path>] [--batch-size 500] [--pause-ms 0]   # the file: local only
bun scripts/keys.ts rotate-org --org <organisation id> [--batch-size 500]
bun scripts/keys.ts rotate-signing [--identity] [--immediate]   # --identity: the keys that customers' clouds check
bun scripts/keys.ts rotate-push [--leaked]
bun scripts/keys.ts verify [--batch-size 500]
```

They print the result on stdout and progress on stderr as `keys_rotation_progress` JSON lines (`command`, `batch`,
`rows_done`, `rows_left`). They never print a value or a key. Exit code 0 means everything is done, 1 that something failed or is
left, and 2 a usage error.

### Rotating the master key

This is the `local` provider's rotation. With a KMS provider the key's own automatic rotation needs nothing here, and
moving to another key is [Changing the KMS key](#changing-the-kms-key): the same steps with
`PLATFORM_KMS_KEY_ID` and `PLATFORM_KMS_KEY_IDS_PREVIOUS`, and `rotate-master` without a key file.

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

`bun scripts/keys.ts rotate-org --org <id>` makes a new DEK version, re-encrypts that organisation's secrets, its
workspace protector keys and every other value that `encryptForOrg` wrote (the credentials of connections, model keys,
tokens of Git hosts, webhook secrets, passwords of test accounts, what Studio's tries hold) under it, and retires the
old version:

```
rotate-org: organisation <id> now uses key version 2 (retired 1); 20 secrets, 3 workspace keys and 14 other values re-encrypted
```

A value that does not open under any version is named (`failed: value <table.column>:<row>`) and stays as it is; the
command then ends with exit code 1. Values that are gone within a day (e-mails that wait, orders to a relay) stay under
the version that wrote them. The columns are in `apps/platform-api/src/modules/keys/sealed-columns.ts`; a new column of
this kind belongs there, and a test says so when it is missing.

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

`--identity` does the same with [the keys for customers' clouds](#the-keys-for-customers-clouds): the new key signs in 72 hours. With `--immediate` every
token that is out stops working, and a cloud that keeps the old list takes no new one until it reads the list again.

### Verifying

`bun scripts/keys.ts verify` opens every organisation key, signing key, secret and workspace key in batches and
reports failures by kind and id, never with a value:

```
verify: 1200 organisation keys, 1 signing keys, 20 secrets, 3 workspace keys, 14 other values opened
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
- **The key for messages on phones may have leaked** (`push_keys`, [on-the-phone.md](on-the-phone.md)):
  `bun scripts/keys.ts rotate-push --leaked`. It ends every device; the app subscribes again when a person opens it.
- **One organisation's data may have leaked** (a database dump of its rows): `rotate-org --org <id>`, and ask the
  organisation to replace the secrets themselves at their providers, because rotation protects the stored copies,
  not values someone has already read.
- **`secret_decrypt_failed` in the logs, or `secrets_decrypt_total{outcome="failure"}` rising:** run
  `bun scripts/keys.ts verify`; a `decrypt_failed` row was changed in the database (restore it from a backup), an
  `unknown_key` row needs its master key back in `PLATFORM_MASTER_KEYS_PREVIOUS`.
- **Startup stops with `master_key_unknown`:** the log names the key ids (`kek_ids`) rows use that the instance does
  not have. Put the missing key back in `PLATFORM_KMS_KEY_IDS_PREVIOUS` (a KMS key id) or
  `PLATFORM_MASTER_KEYS_PREVIOUS` (a local key id), or fix `PLATFORM_KMS_KEY_ID` or `PLATFORM_MASTER_KEY`; never
  delete the rows.
- **Startup stops with `key_provider_unusable`:** the KMS refused the startup wrap and unwrap of the current key. The
  `reason` is the service's code: an access error means the workload identity lacks the
  [permission](#key-providers-plt-20) on that key; a disabled key (`DisabledException`, `key_disabled`,
  `FAILED_PRECONDITION`) or one pending deletion (`KMSInvalidStateException`) means someone changed the key: enable it,
  or cancel the deletion within its window; a timeout or `status_5xx` means the service did not answer.
- **Requests answer 503 and log `key_unavailable` with `reason: provider_unavailable`:** the KMS stopped answering or
  refused the key after startup (the `code` says which). Data keys already cached keep working for up to
  `PLATFORM_DEK_CACHE_SECONDS`. Check the cloud's status and the key's state; nothing in the database is wrong, so do
  not run a rotation.
- **"My workspace does not get a secret":** the `secret.delivered` audit rows (one per runner instance and secrets
  version) list the names it received (PLT-15); check the secret's scope, `shareWithWorkspaces` and `expiresAt`.

## Logs, metrics and alerts

| Log event | Fields |
|---|---|
| `keys_ready` | startup done: `key_provider`, `master_key_id`, and with a KMS provider `kms_probe_ms` (the startup wrap and unwrap) |
| `master_key_unknown` (fatal) | `kek_ids` the database uses that are not configured |
| `key_provider_unusable` (fatal) | the KMS provider cannot use its current key at startup: `key_provider`, `kek_id`, `reason` (`provider_unavailable: <the service's code>`, such as `AccessDeniedException`, `DisabledException`, `status_403_PERMISSION_DENIED`) |
| `key_unavailable` (warn) | a request needed a key it could not open (503): `route`, `reason`, and for a KMS `kek_id` and `code` |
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

Database backups (OPS-06) hold ciphertext and wrapped keys only. The master key is not in the database: a KMS key is
kept by the key service (the kms module refuses to turn off its deletion window, 30 days by default, so a deleted key
can be restored within it); a local key must be backed up with the secret manager's own recovery (OPS-02, OPS-06).
Losing it makes every secret, organisation key and signing key unreadable, and nothing can bring them back. OPS-06's restore drill includes `bun scripts/keys.ts verify`.
Deleting an organisation (OPS-07) is to drop its DEKs first (crypto-shredding), then its rows.

## Key providers (PLT-20)

`KeyProvider` (`provider.ts`) is the seam: `currentKekId()`, `kekIds()`, `knows(kekId)`, `wrap(dek, aad)` and
`unwrap(wrapped, aad)`. Organisation keys, secrets, signing keys, rotation and the API are the same for every provider.
A KMS provider is a chain (`KeyChain`): the current key (`PLATFORM_KMS_KEY_ID`) wraps; it, the previous KMS keys
(`PLATFORM_KMS_KEY_IDS_PREVIOUS`) and then the local keys of `PLATFORM_MASTER_KEYS_PREVIOUS` unwrap, each the rows that
name it.

What every KMS provider does the same way:

- The associated data of each wrapped key (`org-key:<orgId>:<version>`, `signing-key:<kid>`) is bound by the key
  service itself, so a wrapped key copied into another row does not open.
- **Startup** wraps and unwraps 32 random bytes with the current key before serving (`kms_probe_ms` in `keys_ready`).
  A wrong key id, a disabled key or a missing permission stops startup with `key_provider_unusable`, naming the key
  and the service's code.
- **Time limits and retries:** 5 s per attempt and at most 3 attempts (100 ms and 400 ms apart), only for network
  errors, time-outs, 408, 429 and 5xx answers. A refusal is not retried.
- **Failures:** a ciphertext the service refuses (changed, cut, another key's, other associated data) is
  `decrypt_failed`; a key id the chain does not hold is `unknown_key`, with no call to the service; anything else
  (access, a disabled or deleted key, throttling, no answer) is `provider_unavailable` with a short code, such as
  `AccessDeniedException`, `status_403_PERMISSION_DENIED` or `timeout`. Requests answer 503 `unavailable`, and
  `rotate-master` and `verify` stop instead of counting rows as broken. No error, log line or audit row carries a
  key, a value or a ciphertext: the services' own messages never leave the provider files.
- **Cost:** an unwrap calls the service only when the organisation's data key is not in the cache
  (`PLATFORM_DEK_CACHE_SECONDS`, 300 s by default), so an instance makes at most one call per organisation key every
  five minutes. Measured against LocalStack's KMS in the test container (`aws-kms.integration.ts`, 200 organisations):
  an unwrap with the cache warm p95 0.007 ms; a cache miss (the database read and the KMS call) p95 5.6 ms; a KMS
  `Decrypt` alone p95 4.9 ms. OPS-17's conformance runs record each cloud's own numbers (#580 D).

| Provider | `kek_id` (`PLATFORM_KMS_KEY_ID`) | Calls | Identity | Permission on the key |
|---|---|---|---|---|
| `aws-kms` | the key ARN, `arn:aws:kms:<region>:<account>:key/<id>` (never an alias) | `Encrypt`, `Decrypt` with encryption context `{"nexgile:aad": <aad>}` | EKS Pod Identity (the AWS SDK's default chain) | `kms:Encrypt`, `kms:Decrypt` |
| `gcp-kms` | the crypto key name, `projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>` (no version) | REST `:encrypt`, `:decrypt` with `additionalAuthenticatedData` and CRC32C checksums | GKE Workload Identity (the metadata server) | `roles/cloudkms.cryptoKeyEncrypterDecrypter` |
| `azure-key-vault` | the versionless key identifier, `https://<vault>.vault.azure.net/keys/<name>` | `wrapkey`, `unwrapkey` (RSA-OAEP-256) and `GET` the key | AKS workload identity (`AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_FEDERATED_TOKEN_FILE`) | Key Vault Crypto User |
| `oci-vault` | the key OCID, `ocid1.key.oc1.<region>.…` | the vault's crypto endpoint `/20180608/encrypt`, `/decrypt` with `associatedData` | OKE workload identity (a resource principal session token) | `use keys` |

The identity is platform-api's workload identity: the one object-storage's module makes (`platform_api_identity`),
which OPS-02's api-service runs the service and the `keys.ts` one-off task as. Grant the permission on the
`workspace-secrets` key of the kms module (its `key_ids` output) only, and on a previous key only the decrypt half.

### aws-kms

```sh
PLATFORM_KEY_PROVIDER=aws-kms        # or NEXGILE_CLOUD=aws
PLATFORM_KMS_KEY_ID=arn:aws:kms:us-east-2:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab
# PLATFORM_KMS_ENDPOINT=https://vpce-0abc-kms.us-east-2.vpce.amazonaws.com   only for an interface endpoint without private DNS
```

- The region is the ARN's; a previous key may be in another region (one client per region).
- The wrapped key is KMS's ciphertext blob; the IV and tag columns stay empty. `Decrypt` names the key, so KMS refuses
  a blob of another key (`IncorrectKeyException`) instead of opening it with whatever key it names.
- The IAM policy of the role (the kms module's key policy leaves access to IAM):

  ```json
  {
    "Effect": "Allow",
    "Action": ["kms:Encrypt", "kms:Decrypt"],
    "Resource": "<workspace-secrets key ARN>",
    "Condition": { "ForAllValues:StringEquals": { "kms:EncryptionContextKeys": ["nexgile:aad"] } }
  }
  ```

  plus `kms:Decrypt` alone on each ARN in `PLATFORM_KMS_KEY_IDS_PREVIOUS`.
- **Rotation:** the kms module turns on KMS's yearly automatic rotation. The ARN stays the same and KMS keeps every
  older key material, so nothing in the database changes. Changing to another key (a new ARN) is
  [Changing the KMS key](#changing-the-kms-key).

### gcp-kms

```sh
PLATFORM_KEY_PROVIDER=gcp-kms        # or NEXGILE_CLOUD=gcp
PLATFORM_KMS_KEY_ID=projects/nexgile-prod/locations/us-central1/keyRings/nexgile-production/cryptoKeys/nexgile-production-workspace-secrets
# PLATFORM_KMS_ENDPOINT=https://cloudkms.googleapis.com   (default; a Private Service Connect name otherwise)
```

- Every request and answer carries CRC32C checksums, as Google's data integrity guidance asks: a checksum that does
  not match is tried once more, then `provider_unavailable` (`integrity_check_failed`). An answer naming another key is
  refused.
- Grant the platform-api Google service account (bound to the Kubernetes service account by Workload Identity)
  `roles/cloudkms.cryptoKeyEncrypterDecrypter` on the crypto key, and `roles/cloudkms.cryptoKeyDecrypter` on a
  previous key.
- **Rotation:** the kms module rotates every 90 days. Cloud KMS wraps under the primary version and records the
  version in the ciphertext, so older rows keep opening while their version is enabled. Never disable or destroy a
  version that rows may use: change to a new key first, which re-wraps every row.

### azure-key-vault

```sh
PLATFORM_KEY_PROVIDER=azure-key-vault   # or NEXGILE_CLOUD=azure
PLATFORM_KMS_KEY_ID=https://nexgile-production-kv.vault.azure.net/keys/nexgile-production-workspace-secrets
# AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_FEDERATED_TOKEN_FILE (and AZURE_AUTHORITY_HOST) come from AKS workload identity
```

- Key Vault's `wrapkey` takes no associated data, so the provider seals the data key with AES-256-GCM under a random
  content key, with associated data `azure-key-vault:<key id>/<version>:<aad>`, and Key Vault wraps the content key
  (RSA-OAEP-256 with the vault's RSA-HSM key). The stored value holds the format, the key version, the wrapped content
  key and the sealed data key.
- The current version comes from `GET <key id>` and is kept 10 minutes (up to 24 hours when Key Vault does not
  answer). Unwrap uses the version the value names.
- Give the managed identity the pod federates to the **Key Vault Crypto User** role on the key (scope
  `<vault id>/keys/<name>`). The vault's firewall admits the cluster's subnet (the kms module's `subnet_ids`).
- **Rotation:** the key's rotation policy makes a new version every year. New wraps use it within 10 minutes; older
  versions keep unwrapping (Key Vault allows `unwrapKey` on an expired version). Never disable an older version: change
  to a new key first.

### oci-vault

```sh
PLATFORM_KEY_PROVIDER=oci-vault      # or NEXGILE_CLOUD=oci
PLATFORM_KMS_KEY_ID=ocid1.key.oc1.iad.<…>
PLATFORM_KMS_ENDPOINT=https://<vault>-crypto.kms.us-ashburn-1.oraclecloud.com   # the vault's crypto endpoint
# PLATFORM_KMS_OCI_AUTH=workload-identity (default); config-file with OCI_CLI_CONFIG_FILE, OCI_CLI_PROFILE (not production)
```

- The crypto endpoint is the vault's: `oci kms management vault get --vault-id <vault OCID> --query 'data."crypto-endpoint"'`.
- Requests are signed (RSA-SHA256, OCI's HTTP signature). In OKE the key is a session key whose resource principal
  token comes from the cluster's proxymux (`https://$KUBERNETES_SERVICE_HOST:12250`), renewed 5 minutes before it
  expires and once more on a 401.
- The policy, in the key's compartment:

  ```
  Allow any-user to use keys in compartment <compartment> where all {
    request.principal.type = 'workload', request.principal.namespace = '<namespace>',
    request.principal.service_account = 'platform-api', request.principal.cluster_id = '<cluster OCID>',
    target.key.id = '<key OCID>' }
  ```
- **Rotation:** the kms module rotates the key yearly; older versions keep decrypting while they are enabled.

### Changing the KMS key

To move to another key (a suspected compromise of the key's permissions, another account or project, a key that must
be destroyed), with no request failing on the way. Each step can be undone until step 5.

1. **Make the new key** (a new purpose key of the kms module, or by hand) and grant the identity the full permission
   on it.
2. **Announce it.** Add the new key to `PLATFORM_KMS_KEY_IDS_PREVIOUS` on every instance, keeping
   `PLATFORM_KMS_KEY_ID`, and restart them one by one: every instance can now open what the new key wraps.
3. **Switch.** Set `PLATFORM_KMS_KEY_ID` to the new key and `PLATFORM_KMS_KEY_IDS_PREVIOUS` to the old one on every
   instance, and restart them one by one.
4. **Re-wrap.** From one place with the step 3 settings: `bun scripts/keys.ts rotate-master` (no key file; the new key
   is `PLATFORM_KMS_KEY_ID`). It ends with `0 rows left under other master keys` and `0 failures`, and can be stopped
   and run again.
5. **Remove the old key** from `PLATFORM_KMS_KEY_IDS_PREVIOUS`, restart, and run `bun scripts/keys.ts verify`.
6. **Keep the old key** enabled, with only the decrypt grant, as long as database backups taken before step 4 are kept
   (OPS-06); then schedule its deletion.

`aws-kms.integration.ts` runs steps 2 to 5 with one instance in step 2's settings and one in step 3's taking writes
with no data key cache while `rotate-master` runs: none answers 503.

### Moving from local to a KMS

A database whose rows are under a local master key (a staging database from before PLT-20, for example):

1. Grant the identity the permission on the KMS key.
2. On every instance set `PLATFORM_KEY_PROVIDER` (or `NEXGILE_CLOUD`) and `PLATFORM_KMS_KEY_ID`, move the local key from
   `PLATFORM_MASTER_KEY` to `PLATFORM_MASTER_KEYS_PREVIOUS` (`PLATFORM_MASTER_KEY` must be unset), and restart all of
   them together (an instance still on `local` cannot open a key a KMS instance has just made). Without the local key,
   startup stops with `master_key_unknown` naming its key id.
3. `bun scripts/keys.ts rotate-master` re-wraps every row under the KMS key.
4. `bun scripts/keys.ts verify`, then remove `PLATFORM_MASTER_KEYS_PREVIOUS` and restart. Keep the local key in the
   secret manager while backups taken before step 3 are kept.

### Running a provider locally

- `aws-kms`: LocalStack (`docker run -d -p 127.0.0.1:4566:4566 -e SERVICES=kms localstack/localstack:4.9`), keys made
  with `aws --endpoint-url http://127.0.0.1:4566 kms create-key`, and `PLATFORM_KMS_ENDPOINT=http://127.0.0.1:4566`
  with `AWS_ACCESS_KEY_ID=test` and `AWS_SECRET_ACCESS_KEY=test`.
- `gcp-kms`, `azure-key-vault`, `oci-vault`: their APIs' stand-ins in `apps/platform-api/test/helpers/kms-standins.ts`
  (each checks the identity, the signature or the token the provider sends, and keeps real key versions); the clouds'
  own services run in OPS-17's conformance runs (#580 D).

## Testing

- Unit: `cd apps/platform-api && bun test src/modules/keys` (`crypto.test.ts` includes the timing of 10,000 4 KiB
  round trips with a cached DEK, which must average under 1 ms); `cd packages/platform-client && bun test`.
- Integration (PostgreSQL, docs/cloud/database.md "Tests"): `apps/platform-api/test/secrets.integration.ts` (API,
  isolation, limits, `If-None-Match`, `resolveForWorkspace` with 200 secrets under 50 ms, encryption, audit) and
  `keys-rotation.integration.ts` (startup on an empty database, an unknown master key, `rotate-master` killed after
  its first batch and run again, `rotate-org` with two processes, signing rotation, `verify`).
- Key providers (PLT-20): `provider-contract.ts` is the contract every provider passes (round trip, the associated
  data bound, changed or cut ciphertexts, a relabelled key, an unknown key id refused without a call, rotation, 50
  calls at once, the startup probe, and no key, value or ciphertext in any error). `bun test test/kms-providers.test.ts`
  runs it for `local` and for `gcp-kms`, `azure-key-vault` and `oci-vault` (workload identity and config file) on
  their stand-ins, with retries, time-outs, token renewal, version caching and the configuration's refusals.
  `test/aws-kms.integration.ts` (in `bun run test:platform`) runs it for `aws-kms` on LocalStack's KMS
  (`TEST_LOCALSTACK_URL`, or a container it starts with Docker; under `CI` a missing LocalStack fails the file), with
  real platform-api processes: the move from `local`, a disabled key at startup, the key change of
  [Changing the KMS key](#changing-the-kms-key) under writes with no 503, the log check, and the latency numbers above.
- The secrets routes have tenant-isolation fixtures (`test/isolation-fixtures.ts`) and contract fixtures
  (`test/contract.integration.ts`); the JWKS route is exempt from isolation because it has no organisation.
