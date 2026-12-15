---
owner: PLT-17
last_reviewed: 2026-12-10
alerts: [ObjectStorageErrors]
---
# Object storage errors

Status: Draft (OPS-04 M2, #463, for PLT-17). Alert: `ObjectStorageErrors` (page), in
`infra/observability/alerts/infrastructure.yaml`. Single uploads, quota disputes and restoring an object are
[object-storage.md](object-storage.md); the store itself is [docs/cloud/object-storage.md](../cloud/object-storage.md).

## What it means

More than 1% of platform-api's calls to the object store failed for 10 minutes (`storage_errors_total{op}` over
`storage_operation_seconds_count{op}`): the store did not answer or refused. People see uploads that do not finish,
attachments and exports that do not download, and Specs and feedback files missing; jobs that read or write objects
fail and retry.

Signed URLs go from the browser to the store directly, so a store that refuses browsers but answers platform-api does
not show here (people report uploads stuck at 100%; see [object-storage.md](object-storage.md)).

## Dashboard

The service overview's dependencies row. In Explore:

- Error ratio by operation: `sum by (op) (rate(storage_errors_total{job="nexgile-platform-api"}[10m])) / sum by (op) (rate(storage_operation_seconds_count{job="nexgile-platform-api"}[10m]))`.
- Latency: `histogram_quantile(0.95, sum by (le, op) (rate(storage_operation_seconds_bucket[10m])))`.
- Logs: `{service_name="nexgile-platform-api"} | event="storage_operation_failed"`, with the operation, the bucket and
  the store's error code.

## First 5 minutes

1. Which error code? `AccessDenied`, `InvalidAccessKeyId` or `SignatureDoesNotMatch` are the service's credentials or
   its bucket policy (a rotated key, a changed role); `SlowDown` or `503` are the store throttling; timeouts with no
   code are the network or the store's region.
2. One operation or all? Only `put` failing with all reads fine is often a full quota or a changed bucket policy.
3. Run the settings check against the environment: `cd apps/platform-api && bun scripts/storage.ts check`. An `error`
   line names the bucket and the setting.
4. The provider's status page for the region (S3, Google Cloud Storage, Azure Blob, OCI, by `OBJECT_STORAGE_DRIVER`).
5. A platform-api deploy or an infrastructure change (OPS-03's `infra/tofu`) in the last hour?

## Mitigations

- **Credentials or policy**: put the service's credential or role back as `infra/tofu` has it (OPS-03's drift check
  shows the difference) and restart the instances so they read it.
- **The store throttling or down**: turn new uploads off with `cloud.uploads` ([kill-switches.md](kill-switches.md))
  so people get a clear message instead of failed uploads; downloads keep working where the store answers. Say so on
  the status page.
- **Jobs that died meanwhile**: once the store answers, put them back ([jobs-dead.md](jobs-dead.md)).

## When to escalate

- More than 10% of operations failing for 15 minutes, or downloads failing: SEV2, page the second person.
- The provider's outage: open a case with it and follow its status page.
- Objects missing or overwritten: [object-storage.md](object-storage.md) ("Restoring an object") and the owner of
  PLT-17.
