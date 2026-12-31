---
owner: PLT-09
last_reviewed: 2026-12-03
alerts: []
---
# Platform keys: rotating the master key, and a suspected leak

Status: Draft (OPS-09, #407), from PLT-09's [secrets-and-keys.md](../cloud/secrets-and-keys.md#runbook-ops-09).
Started by people: the scheduled rotation of the master key, someone who knew a key leaving, or a key that may have
leaked. The key hierarchy (master key, organisation data keys, signing keys) is in
[secrets-and-keys.md](../cloud/secrets-and-keys.md#the-key-hierarchy).

Every command here runs from `apps/platform-api` with the deployment's environment (a one-off task of the platform-api
image in staging and production, with the OPS-02 operator role), or with `--env-file=../../infra/.env.local` before
the script path against the local stack. The commands never print a key or a value: never paste one into a ticket, a
chat or a shell history either (use a file that only you can read, then delete it).

## When to use it

- **Scheduled:** rotate the master key once a year (Proposed; Aryan confirms with OPS-05's key policy), and whenever
  someone who could read it leaves.
- **A master key may have leaked** (it was in a log, a screenshot, a repository, a laptop that was lost).
- **A signing key may have leaked** (runner tokens could be forged).
- **One organisation's stored data may have leaked** (a dump of its rows).
- `secret_decrypt_failed` in the logs, `secrets_decrypt_total{outcome="failure"}` rising, or platform-api refusing to
  start with `master_key_unknown`.

## Rotating the master key

With a KMS key provider (`aws-kms`, `gcp-kms`, `azure-key-vault`, `oci-vault`; PLT-20), the key service's own
automatic rotation needs nothing from you. To move to another KMS key (the permissions on the old one may be
compromised, or the key must be destroyed), follow
[Changing the KMS key](../cloud/secrets-and-keys.md#changing-the-kms-key): the same steps as below with
`PLATFORM_KMS_KEY_ID` and `PLATFORM_KMS_KEY_IDS_PREVIOUS`, and `rotate-master` without `--new-key-file`. The steps
below are for the `local` provider.

Every step can be undone until step 5. Do it in a quiet hour and tell the on-call channel when you start and end.

1. **Make the new key** in the secret manager: `openssl rand -base64 32`. Keep the old one.
2. **Let every instance read both keys.** Add the new key to `PLATFORM_MASTER_KEYS_PREVIOUS` on every instance,
   keeping `PLATFORM_MASTER_KEY` as it is, and restart them one by one.
3. **Switch.** Set `PLATFORM_MASTER_KEY` to the new key and `PLATFORM_MASTER_KEYS_PREVIOUS` to the old key on every
   instance, and restart them one by one.
4. **Re-wrap.** With the step 3 settings: `bun scripts/keys.ts rotate-master --new-key-file <file holding the new key>`.
   It re-wraps every organisation key and signing key in batches and ends with
   `0 rows left under other master keys` and `0 failures`. It is safe to stop and run again.
5. **Remove the old key** from `PLATFORM_MASTER_KEYS_PREVIOUS` on every instance and restart them. An instance that
   finds a row still under it stops at startup with `master_key_unknown` before serving anything: put the key back and
   run step 4 again.
6. **Verify:** `bun scripts/keys.ts verify` must end with `0 failures`.
7. **Keep the old key** in the secret manager for as long as database backups taken before the rotation are kept
   (OPS-06's retention): their organisation keys are wrapped under it. Destroy it after that, and note the day in the
   secret manager's entry.

## A suspected leak

Start [security-incident.md](security-incident.md) (SEV2 at least) at the same time; this runbook is its key part.

- **The master key:** rotate it (all the steps above, without waiting for a quiet hour). With a KMS provider the key
  material cannot leave the key service: what can leak is the permission to use it, so first remove the grant from
  every identity but platform-api's, check the key service's audit log (CloudTrail, Cloud Audit Logs, Key Vault
  diagnostics, OCI Audit) for calls you do not expect, then change to a new key. If the database may have
  leaked too, also rotate every organisation's data key, because whoever has both can unwrap the old ones:
  `bun scripts/keys.ts rotate-org --org <id>` for each id of `select id from organizations`.
- **A signing key:** `bun scripts/keys.ts rotate-signing --immediate`. The new key signs at once and the old ones leave
  the JWKS; runner tokens live at most 60 seconds, so a leaked key is useless a minute after runners fetched the new
  JWKS. Open runner connections are not cut.
- **The key that customers' clouds check** ([cloud-sign-in.md](../cloud/cloud-sign-in.md)): `bun scripts/keys.ts rotate-signing --identity --immediate`. Whoever
  has the old key can sign in to every cloud account that trusts us, until that cloud reads the new list, which can take a day. So tell the organisations that
  have a sign-in (`select distinct org_id from cloud_sign_ins`) at once: they close the role or the provider in their cloud until they saw a check work again.
- **The key for messages on phones and computers:** `bun scripts/keys.ts rotate-push --leaked`. Whoever has the old key
  and an address of a device could send messages to it, so every device ends; the app subscribes again, without a
  question, when a person opens it.
- **One organisation's stored data:** `bun scripts/keys.ts rotate-org --org <id>`. Tell the organisation's owners to
  replace the secrets themselves at their providers (API keys, tokens, the credentials of their connections): rotation
  protects the stored copies, not values
  someone has already read. Use [comms-templates.md](comms-templates.md), "Security notice", whose timing counsel sets.

## Decrypt failures and `master_key_unknown`

- `secret_decrypt_failed` or `secrets_decrypt_total{outcome="failure"}` rising: run `bun scripts/keys.ts verify`. A
  `decrypt_failed` row was changed in the database (restore it from a backup, [backups.md](../cloud/backups.md)); an
  `unknown_key` row needs its master key back in `PLATFORM_MASTER_KEYS_PREVIOUS`; a `missing_key` row names an
  organisation key version that does not exist (escalate). A `value` row is `<table.column>:<row>`: when no backup has
  it, the person who set it types it again on the product's page (a connection's credential, a model's key).
- Startup stops with `master_key_unknown`: the log names the key ids (`kek_ids`) rows use that the instance does not
  have. Put the missing key back in `PLATFORM_MASTER_KEYS_PREVIOUS` (or fix `PLATFORM_MASTER_KEY`). Never delete the
  rows.
- "My workspace does not get a secret": the `secret.delivered` audit rows list the names each runner instance
  received; check the secret's scope, `shareWithWorkspaces` and `expiresAt` with the person.

## When to escalate

- Any suspected leak: the security owner (OPS-05), SEV2 at least, before you start rotating.
- `verify` reports failures after a rotation, or `missing_key`: page the PLT-09 owner; do not retry rotations.
- The signing key is older than 35 days (`keys_rotation_last_success_timestamp{kind="signing"}`): the daily job did not
  rotate; ticket for the PLT-09 owner.
