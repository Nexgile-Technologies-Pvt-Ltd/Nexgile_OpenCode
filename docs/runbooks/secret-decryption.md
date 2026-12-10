---
owner: PLT-09
last_reviewed: 2026-12-10
alerts: [SecretDecryptionFailures]
---
# Secret decryption failures

Status: Draft (OPS-04 M2, #463, for PLT-09). Alert: `SecretDecryptionFailures` (page), in
`infra/observability/alerts/platform.yaml`. Rotations and leaks are [keys.md](keys.md); the design is
[docs/cloud/secrets-and-keys.md](../cloud/secrets-and-keys.md).

## What it means

platform-api failed to decrypt an organisation's secret or key in the last 5 minutes
(`secrets_decrypt_total{outcome="failure"}`). What depended on it fails: a workspace does not get its secrets, a Git
connection or an AI connection cannot be used, a webhook cannot be verified. Unlike most failures this is never
"try again later": the same row fails every time until someone acts.

The usual causes, worst first: a row changed in the database by something other than the service, a master key the
instance no longer has (a rotation finished too early, or `PLATFORM_MASTER_KEYS_PREVIOUS` lost a value in a deploy),
or the key service (KMS) refusing the service's identity.

## Dashboard

The service overview's security row. In Explore:

- `sum by (instance) (increase(secrets_decrypt_total{job="nexgile-platform-api",outcome="failure"}[15m]))`: one
  instance or all of them?
- Logs: `{service_name="nexgile-platform-api"} | event="secret_decrypt_failed"`, which names the organisation and the
  key ids, never the value.
- `keys_rotation_last_success_timestamp` by kind: did a rotation run just before?

## First 5 minutes

1. One instance or every instance? One instance only: its settings differ (a deploy that did not get
   `PLATFORM_MASTER_KEYS_PREVIOUS`, or a KMS permission of its identity). Every instance: the data or the key service.
2. Run `cd apps/platform-api && bun scripts/keys.ts verify` with the service's environment. It names each row that
   does not decrypt and why: `decrypt_failed`, `unknown_key` or `missing_key` (what each means is in
   [keys.md](keys.md#decrypt-failures-and-master_key_unknown)).
3. With a KMS provider (`aws-kms`, `gcp-kms`, `azure-key-vault`, `oci-vault`): the key service's own audit log shows
   whether it refused the service, and why (a disabled key, a removed grant).
4. Was a master key rotation or a restore from backup done in the last day?

## Mitigations

- **`unknown_key`**: put the old master key back in `PLATFORM_MASTER_KEYS_PREVIOUS` (or the old KMS key id in
  `PLATFORM_KMS_KEY_IDS_PREVIOUS`) and redeploy; then finish the rotation with `bun scripts/keys.ts rotate-master`
  before removing it again.
- **The key service refusing**: give the service's identity its grant back as `infra/tofu` has it; re-enable a
  disabled key.
- **`decrypt_failed` rows** (changed in the database): restore the rows from a backup
  ([docs/cloud/backups.md](../cloud/backups.md)); never delete them. Treat an unexplained change as an incident
  (below).
- Tell the organisations affected to set the secret again only if the row cannot be restored.

## When to escalate

- Rows changed by something other than the service, or a key service refusing for no known reason: this may be an
  intrusion. Follow [security-incident.md](security-incident.md) and page the second person.
- `missing_key`: the owner of PLT-09 the same day.
- Every organisation's secrets failing: SEV1.
