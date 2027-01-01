---
owner: OPS-06
last_reviewed: 2026-12-10
alerts: []
---
# Restore or replace a platform secret or key

Status: Draft (OPS-06, #496, step 7). What to do when a platform secret is lost, overwritten or leaked, or a key is
scheduled for deletion. Where each secret lives and how it is set: [infrastructure.md](../cloud/infrastructure.md#secrets);
the key hierarchy: [secrets-and-keys.md](../cloud/secrets-and-keys.md).

## When to use it

- platform-api does not start because a secret is empty, wrong or deleted.
- Someone deleted a secret or a KMS key, or scheduled one for deletion.
- A secret leaked: rotate it (the table below), and follow [security-incident.md](security-incident.md) too.

Workspace secrets (organisation AI connections and the like) are not here: they are encrypted with PLT-09's keys and
stored in the database or a volume, so they come back with [restore-database.md](restore-database.md) or
[restore-workspace.md](restore-workspace.md). The drill checks that a restored workspace still decrypts them.

## What the provider keeps

| What | Kept by AWS | Who may delete it |
|---|---|---|
| Secrets Manager secret `nexgile/<env>/<NAME>` | every version until replaced (`AWSPREVIOUS` is the one before); a deleted secret waits 30 days in production, 7 in staging, and can be restored until then | the operator role; the deploy roles may not |
| KMS key (data, backups, the backup account's) | a key scheduled for deletion waits 30 days and can be cancelled until then; nothing brings back a deleted key | nobody but the operator role; every deploy role is denied `kms:ScheduleKeyDeletion` |

## Steps

### A secret deleted or overwritten

1. **Deleted:** restore it while its waiting period lasts, then restart platform-api:

   ```sh
   aws secretsmanager restore-secret --secret-id nexgile/<env>/<NAME>
   ```

2. **Overwritten with a wrong value:** move the label back to the previous version:

   ```sh
   aws secretsmanager describe-secret --secret-id nexgile/<env>/<NAME>   # find the version ids
   aws secretsmanager update-secret-version-stage --secret-id nexgile/<env>/<NAME> --version-stage AWSCURRENT \
     --move-to-version-id <previous version id> --remove-from-version-id <wrong version id>
   ```

3. **Gone for good** (past its waiting period): create a new value as in the table below, and set it as
   infrastructure.md says (from a file only you can read, never on the command line).

### A key scheduled for deletion

Cancel it at once and enable it again; data encrypted under it stays readable only while the key exists:

```sh
aws kms cancel-key-deletion --key-id <key id>
aws kms enable-key --key-id <key id>
```

Then find who scheduled it (CloudTrail `ScheduleKeyDeletion`); only the operator role can, so it is an incident.

### Replacing each secret

| Secret | When lost or leaked |
|---|---|
| `DATABASE_URL`, `DATABASE_SYSTEM_URL`, `DATABASE_MIGRATOR_URL`, `DATABASE_BACKUP_URL` | a new password for the role ([infrastructure.md](../cloud/infrastructure.md#database-passwords)), then the secret, then a restart |
| `PLATFORM_MASTER_KEY` (local provider only) | lost: every organisation key wrapped under it is lost too; restore the secret's previous version, never generate a new one first. Leaked: [keys.md](keys.md) |
| `PLATFORM_OIDC_CLIENT_SECRET` | the account server's owner issues a new one; restart rotation |
| `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_CLIENT_SECRET` | a new key or secret in the App's settings on GitHub, stored as infrastructure.md says ([github-app.md](github-app.md)) |
| `PLATFORM_UNSUBSCRIBE_KEY`, `PLATFORM_METRICS_TOKEN`, `PLATFORM_OPERATOR_TOKEN` | a new random value (`openssl rand`), restart rotation; the collector gets the new metrics token in the same change. The unsubscribe key also seals the confirmed rules in exported `sources.json` files: those from before a new key are left out at an import unless the old one is listed as a previous key |
| `PLATFORM_SMTP_URL`, `PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET` | new credentials at the email provider, or a new secret of the application in Microsoft Entra ID, then revoke the old ones there |
| `INTERNAL_TLS_CERT`, `INTERNAL_TLS_KEY` | a new pair from the environment's internal CA |
| `RUNNER_TLS_CA`, `RUNNER_TLS_CA_KEY` | a new internal CA ([runner-hosting.md](../cloud/runner-hosting.md#the-runner-ca)): its certificate beside the old one in `RUNNER_TLS_CA`, its key in `RUNNER_TLS_CA_KEY`, and a new `INTERNAL_TLS_CERT` pair from it. Lost: no new runner starts until then, and the running ones keep working. Leaked: the same at once, then stop the runners the old CA signed and take its certificate out |
| `OTEL_EXPORTER_OTLP_HEADERS` | a new token at the telemetry backend (OPS-04) |

## When to escalate

- A KMS key was deleted, or the master key is lost with no previous version: page the owners of PLT-09 and OPS-06.
  Data under that key cannot be read; restoring the database will not help.
- Any deletion or scheduling nobody on call made: [security-incident.md](security-incident.md).
