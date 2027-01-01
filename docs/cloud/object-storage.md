# Object storage

Files that do not belong in PostgreSQL: attachments, uploaded documents, exports, a person's data export. platform-api
keeps them in an S3-compatible object storage service and hands browsers short-lived signed URLs, so file bytes go
straight between the browser and the storage service and never through platform-api (PLT-17).

Every other module stores files through `ObjectsService` (`apps/platform-api/src/modules/storage/`), never through a
store. This page covers the buckets and classes, the upload and download flow, the quota, expiry and clean-up, what
OPS-07 calls to delete everything of an organisation or a person, the bucket settings and their check, and the logs
and metrics.

## Buckets

Two buckets, one per role. Modules name the role (`objects` or `exports`), never the bucket.

| Role | Variable | Local stack | Versioning | Holds |
|---|---|---|---|---|
| `objects` | `OBJECT_STORAGE_BUCKET` | `nexgile-dev-objects` | on | Lasting objects; OPS-06 replicates this bucket |
| `exports` | `OBJECT_STORAGE_EXPORTS_BUCKET` | `nexgile-dev-exports` | off | Short-lived objects such as exports; not replicated |

The two must be different buckets; startup refuses the same name for both. With `NEXGILE_ENV=test` the defaults are
`nexgile-test-objects` and `nexgile-test-exports`, so the local database password (`nexgile-dev`) never shows in test
output.

A store refuses keys with any other character than `a–z 0–9 _ . / -`, and `.` or `..` segments (see "Objects and
keys" for the layout). Deleting by prefix needs at least the owner (`orgs/<id>/`).

## Classes

Every object belongs to a class (`apps/platform-api/src/modules/storage/classes.ts`): which bucket it goes to, how
large it may be, which types it takes, who uploads it, how long it lives, whether it counts toward the quota, and who
may read it.

| Class | Owner | Bucket | Size | Types | Uploaded by | Kept | Counts | Read by | Link |
|---|---|---|---|---|---|---|---|---|---|
| `export` | OPS-07 | `exports` | 5 GiB | `application/zip` | the service | 7 days | no | the person who requested it | 24 hours |
| `personal_export` | OPS-07 | `exports` | 5 GiB | `application/zip` | the service | 7 days | no | the person it belongs to | 24 hours |
| `dev_demo` | PLT-17 | `objects` | 1 MiB | `text/plain` | a browser | 1 day | no | the person who uploaded it | 5 minutes |
| `workspace_upload` | WEB-14 | `exports` | 1 GiB, in parts | any | a browser | 1 day | no | the person who uploaded it (the runner reads it over the internal API) | 5 minutes |
| `workspace_download` | WEB-14 | `exports` | 2 GiB | any | the service, in parts | 1 day | no | the person who asked for it | 5 minutes |
| `feedback_attachment` | SAG-05 | `objects` | 10 MiB | PNG, JPEG, GIF, WebP, PDF, `text/plain`, `application/json` | a browser or an API client | until its item is deleted | yes | whoever may read the feedback item, once the file passed its checks (before that, its uploader) | 5 minutes |
| `agent_chat_attachment` | AGT-4.2 | `objects` | 25 MiB | the knowledge types (PDF, Word, PowerPoint, Excel, CSV, Markdown, text, HTML) and PNG, JPEG, GIF, WebP | a browser or an API client | until its chat is deleted (at Delete chat), or 7 days when no question took it | yes | the chat's owner alone, while the chat is not deleted | 5 minutes |
| `knowledge_recording` | DRD-14 | `objects` | 480 MiB | MP3, M4A, WAV, MP4 | a browser or an API client | until its transcript is stored; where the organisation keeps recordings, as long as the version with the transcript; 7 days when nobody wrote it down | yes | nobody before its transcript is there, then whoever may read that | 5 minutes |
| `spec_document_file` | SGN-3 | `exports` | 500 MiB | Word (`.docx`), PDF | the service | 7 days | no | nobody through the object routes: `specs.documentFiles.download` checks that the person who asked may still read what is in it | 5 minutes |
| `old_system_file` | OLD-7 | `exports` | 500 MiB | ZIP, Excel, PDF, JSON | the service | 30 days | no | nobody through the object routes: `specs.oldSystemFiles.download` checks that the reader may open every feature and every handbook file whose words are in it | 5 minutes |
| `word_template` | SGN-3 | `objects` | 20 MiB | Word (`.docx`) | the service, as a cleaned copy of the upload | until it is replaced or taken away | yes | nobody (the file maker alone) | none |
| `code_import_upload` | DBR-1.2 | `objects` | 128 MiB | `text/plain`, `.zip`, `.gz` | a browser or an API client | until it was read: minutes, or 1 day when its upload stopped | no | nobody (the job that reads it alone: a secret in it is not hidden yet) | none |
| `chat_move` | CLI-5 | `objects` | 500 MiB | `application/octet-stream` | platform-api, from the parts of 5 MiB that the desktop app sends it, or a runner for a chat that goes to a computer (CLI-6) | until the workspace made the chat of it: seconds, or 1 day when it did not | no | nobody (the workspace's runner reads it over the internal API) | — |
| `code_upload` | RPO-17 | `objects` | 2 GiB | `application/octet-stream` (a zip, tar or tar.gz) | platform-api, from the parts of 8 MiB that a browser or an API client sends it | until it was read: minutes, or 1 day when its upload stopped | no | nobody (the job that reads it alone) | none |
| `code_import_pack` | RPO-17 | `objects` | 116 MiB (16 MiB as a rule) | `application/octet-stream` | platform-api (the job that reads an upload) | as long as the uploaded code | yes | nobody (platform-api alone: it answers a file with its secrets masked, and a runner's `git fetch`) | none |
| `figma_picture` | DSI-5 | `objects` | 20 MiB | PNG | the service, from Figma | as long as the version of the frame it shows | yes | nobody through the object routes: `specs.figma.picture` checks for a role on the project | none |
| `studio_try_file` | FIL-1 | `objects` | 20 MiB | `application/octet-stream` (its name says the kind) | the service, from a request | 30 days, or until somebody deletes it | yes | nobody through the object routes: only a Runtime that works on a [try](../agents/try-a-draft.md#files) with the file fetches it | none |
| `studio_rule_paper` | GRD-3 | `objects` | 50 MiB | `application/octet-stream` (its name says the kind) | the service, from a request | until somebody deletes it | yes | nobody through the object routes: `studio.rulePapers.file` and `studio.rulePapers.archive` check for the right to read the audit log, and only ever save it ([papers for an assessor](../agents/papers-for-an-assessor.md)) | none |
| `test_data_upload` | OLD-8 | `exports` | 50 MiB | `text/csv` | a browser | until its set is kept or deleted, a day at the most | no | nobody (the job that reads it alone: it may hold the data of real people) | none |
| `test_data` | OLD-8 | `objects` | 200 MiB | `text/csv` | the service | as long as its set of test data | yes | nobody through the object routes: `specs.testData.download` checks who may use the set | none |
| `run_film` | CWK-5 | `objects` | 32 MiB | `video/webm` | platform-api, from the parts of 5 MiB that a workspace's runner sends it | for the days that the project says (90), or until its run or the next try of the round | yes | nobody through the object routes: `specs.cloudRuns.filmVideo` checks the role on the run's project | 15 minutes |
| `run_film_picture` | CWK-5 | `objects` | 2 MiB | JPEG | platform-api, from a workspace's runner | as long as the run, or until the next try of the round | yes | nobody through the object routes: `specs.cloudRuns.filmPicture` checks the role on the run's project; the first one of a film also stands in the pull request of a private repository, under an address that nobody can guess (`specs.cloudRuns.publicPicture`) | 5 minutes |
| `shared_chat_file` | SHW-4 | `objects` | 25 MiB | `application/octet-stream` | platform-api, from a workspace's runner | as long as the [shared chat](share-a-chat.md) shows it | yes | nobody through the object routes: `sharedChats.file` checks who may read the chat | none |

`dev_demo` exists only in `development` and `test` (`storage.ts demo` and the tests use it). `personal_export` is the
one class that belongs to a person instead of an organisation: its rows have no organisation and its keys are under
`users/<user id>/`. WEB-14's two classes are transient copies of a workspace's files on their way between a browser
and the workspace's runner ([files-in-the-browser.md](files-in-the-browser.md)); the workspace volume stays the place
where files live.

**Adding a class** (SAG-02 `knowledge`, SPC-17 `spec_attachment`, SAG-05 `feedback_attachment`, SAG-03 `skill_bundle`, WEB-14
`workspace_upload` and `workspace_download`, AGT-4.2 `agent_chat_attachment`, SGN-3 `spec_document_file` and `word_template`, OLD-7 `old_system_file`, DBR-1.2 `code_import_upload`,
RPO-17 `code_upload` and `code_import_pack`, CLI-5 `chat_move`, DSI-5 `figma_picture`, DRD-14 `knowledge_recording`, FIL-1 `studio_try_file`, GRD-3 `studio_rule_paper`, CTL-14 `plugin_bundle`): add its name to `OBJECT_CLASS_NAMES` and its entry to `OBJECT_CLASSES`
in the consumer's own change, with the values its issue gives:

```ts
knowledge: {
  bucket: 'objects',
  owner: 'SAG-02',
  maxBytes: 50 * MiB,                  // a browser upload: at most 480 MiB in one signed PUT; more with `goesOnHours`, in parts
  contentTypes: ['application/pdf', 'text/markdown', 'text/plain'], // or 'any'; media types without parameters
  uploadedBy: 'browser',               // or 'server' (putFromServer)
  retentionDays: null,                 // null: until deleted
  countsTowardQuota: true,
  canRead: async (ctx, object) => …,   // the consumer's permission rule; every read route applies it
  onReady: async (tx, object) => …,    // optional: runs in the transaction that makes the object ready
},
```

`classes.test.ts` fails for a class without `canRead`, a browser class above 480 MiB that is not sent in parts (`goesOnHours`), an unknown bucket or a type that
is not a media type.

## Objects and keys

`objects` (migration `0016_objects.sql`) holds one row per object: its organisation (or, for `personal_export`, its
person), class, bucket role, key, the cleaned file name, the content type, the size and SHA-256, the state, and what
`storage.verify` checked (`version_id`, `etag`). Row-level security keeps each organisation's rows apart; a personal
export's row is visible only through `Db.withUser` for its person, never inside an organisation's scope.

States: `pending` (signed, not uploaded yet; expires an hour after it was created), `verifying` (`complete` was
called; `storage.verify` is queued), `ready`, `rejected` (with `reject_reason`), `deleting`.

The key is built from ids only: `orgs/<org id>/<class>/<object id>` (or `users/<user id>/personal_export/<object id>`).
The file name a person gave is kept in the row, with any path, control and bidirectional characters removed, and is
only ever used in `Content-Disposition`: an upload named `../../orgs/<another org>/x` is stored under the uploader's
organisation and downloads as `x`.

## Uploading from a browser

1. **The consumer's route** checks its own permission and calls `ObjectsService.createUpload(tx, { orgId, class,
   fileName, contentType, sizeBytes, sha256, createdBy, workspaceId?, ownerRef? })` in its transaction. The service
   checks the input (400 `validation_failed`: a file name of 1 to 255 characters, a size from 1 byte, 64 lower-case
   hex characters of SHA-256), the class's size (413 `payload_too_large` with `details.maxBytes`) and types (415
   `unsupported_media_type` with `details.accepted`; a type with parameters is refused, because the browser must
   send exactly the signed value), and the quota (402, below). It inserts a `pending` row and answers
   `{ object, upload: { url, method: 'PUT', headers: { 'Content-Type' }, expiresAt } }`: a signed PUT valid 15
   minutes (`azure-blob` adds `x-ms-blob-type: BlockBlob` to the headers). The browser sets `Content-Length` itself;
   it is signed too, except by `azure-blob`.
2. **The browser** sends the bytes: `fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file })`. The
   storage service refuses (403) another type, another length, and a URL past its expiry. An Azure SAS cannot bind
   the type and length, so with `azure-blob` such an upload is stored and step 4 rejects it (`size_mismatch`,
   `type_mismatch`) and deletes it.
3. **The browser** calls `POST /api/v1/orgs/:orgId/objects/:objectId/complete`. Only the person who started the
   upload may (everyone else gets 404). A `pending` object becomes `verifying` and one `storage.verify` job is queued
   (`dedupeKey` `storage.verify:<id>`); a second call, also at the same moment, changes nothing and answers the
   current state.
4. **`storage.verify`** reads the stored object's size and type, then streams that version once through SHA-256. A
   match makes the row `ready` (with the version and ETag it checked, and the class's `onReady` in the same
   transaction); otherwise the row is `rejected` with `size_mismatch`, `type_mismatch`, `checksum_mismatch` or
   `missing`, its bytes leave the quota, and the stored object is deleted with every version. A storage service that
   does not answer fails the attempt; the job runs again with PLT-02's backoff and the object stays `verifying`.

### Large files in parts

A file of 16 MiB or more (`OBJECT_IN_PARTS_BYTES`) that a person adds to the knowledge comes in parts of 8 MiB instead of
one signed PUT, so that one that stopped goes on where it stopped (EAS-4). After step 1 the browser asks
`GET …/objects/:objectId/parts` which parts have arrived, and sends the others one after another to
`PUT …/objects/:objectId/parts/:part?sha256=…`. platform-api streams each into the storage service's own multipart upload
and checks its length and SHA-256 as it passes; a part that arrived differently is refused (`checksum_mismatch`) and does
not count. `complete` answers 409 `parts_missing` until all are there, and `storage.verify` joins them before its checks
of step 4, the SHA-256 of the whole file among them.

- Only the person who started the upload sends or sees its parts, and only while the object is `pending`; everybody else
  gets 404. Two pages that send the same file share one upload, and a part sent twice replaces itself.
- Each part gives the object a new hour. After an hour without one, `storage.sweep` removes it with what had arrived.
- When the storage service has dropped the upload (its lifecycle rule does after a day), a part answers 409
  `upload_gone`, and the file is sent again from its first part.
- A client that knows nothing of parts goes on using the signed PUT, for files of any size.

Files the service makes itself (exports) go through `putFromServer`: streamed to the store with their SHA-256
computed on the way, stopped above the class's size, and stored `ready`.

## Downloading

`GET /api/v1/orgs/:orgId/objects/:objectId/download-url` (and `GET /api/v1/me/objects/:objectId/download-url` for a
personal export) answer `{ url, expiresAt }` after the class's `canRead`: a signed GET valid 5 minutes (24 hours for
exports), always as an attachment with the cleaned file name and the stored type. Anyone the rule does not admit gets
404; the person it admits gets 409 `conflict` with `details.reason: 'object_not_ready'` for an object that is not
`ready`.

The link is pinned to the version `storage.verify` checked, so a signed PUT used again after `ready` (S3 accepts it
until its expiry) changes nothing that is served. In a bucket without versioning, a browser-uploaded object's ETag is
compared first, and a changed object answers 409 with `object_changed`. A download link of an export is audited
(`object.download_url_issued`); other downloads are not, so ordinary reads do not flood the log.

## Files of an organisation with its own key

Where the data of an organisation lies under its own key ([customer-keys.md](customer-keys.md), CTL-9), each of its files is encrypted before it gets to the
storage, with a key of its own that lies in `object_seals`. What changes for whoever uses this module: nothing. `read`, `putFromServer`, uploads in parts and links work as
described here, sizes and checksums are those of the file, and a range is a range of the file. What is different underneath:

- A link leads to the platform, `/api/v1/sealed-files/<token>`, because the storage could only give out what it cannot read. The token is signed, for one file, one
  method and as long as a link of the storage would be. The route takes ranges, sends the same headers, and answers 404 for a link that is over.
- In the bucket a file is a little longer: 28 bytes for each 64 KiB. Its type there is `application/octet-stream`.
- `personal_export` is never encrypted this way: it belongs to a person, not to an organisation.
- A consumer that reads the bucket itself, past `objects`, gets bytes that nobody can read. None does.

## Limits and quota

- Each class's size and types; 480 MiB for a browser upload in one signed PUT. `workspace_upload` takes 1 GiB in parts, and goes
  on for 24 hours after it began (`goesOnHours`); an unfinished upload of another class ends an hour after its last part.
- Per organisation, the bytes of `pending`, `verifying` and `ready` objects of the classes that count, at most
  the plan's `storage.bytes.max` (PLT-11 passes its `StorageQuotaPolicy`; on the `default` plan
  `PLATFORM_DEFAULT_STORAGE_BYTES_MAX`, 10 GiB; [usage-and-quotas.md](usage-and-quotas.md)). The check locks the
  organisation's plan row and `storage_usage` row, so two uploads at the same moment cannot both take the last bytes.
  The kept number of `storage_usage` decides below 90 % of the limit; from there on the objects are added up for each
  check, so a refusal is always counted, and an upload to an organisation with many files stays quick (SRC-5). A
  refusal is 402 `quota_exceeded` with `details: { limitKey: 'storage.bytes.max', limit, used, resetsAt: null }`. A rejected or
  deleted object frees its bytes in the same transaction.
- Route limits: `complete` and `download-url` 60 a minute per person, the object and its parts 120, one part 600, the
  usage 60.

## Routes

| Route | Who | Answer |
|---|---|---|
| `POST /api/v1/orgs/:orgId/objects/:objectId/complete` | the person who started the upload; `Idempotency-Key` supported | `{ object: { id, state } }` |
| `POST /api/v1/orgs/:orgId/objects/complete` | the same for up to 20 uploads (`{ objectIds }`) | `{ objects: [{ id, state }] }` |
| `GET /api/v1/orgs/:orgId/objects/:objectId/parts` | the person who started the upload | `{ partBytes, parts, here }` |
| `PUT /api/v1/orgs/:orgId/objects/:objectId/parts/:part?sha256=` | the person who started the upload | `{ part, sizeBytes }` |
| `GET /api/v1/orgs/:orgId/objects/:objectId` | the class's `canRead` | `{ id, class, fileName, contentType, sizeBytes, state, createdAt }` |
| `GET /api/v1/orgs/:orgId/objects/:objectId/download-url` | the class's `canRead` | `{ url, expiresAt }` |
| `GET /api/v1/me/objects/:objectId/download-url` | the person a personal export belongs to | `{ url, expiresAt }` |
| `GET /api/v1/orgs/:orgId/storage/usage` | owners and admins (`usage.read`) | `{ bytes, limit, byClass: [{ class, bytes, objects }] }` |

Signed out, every route answers 401. No answer carries a bucket name, an endpoint other than the signed URL's, or a
credential.

## Expiry and clean-up

Two jobs of the worker role (`modules/storage/lifecycle.ts`):

- **`storage.sweep`** runs every hour:
  - a `verifying` object whose `storage.verify` has not decided after 2 hours (its job went `dead`) becomes
    `rejected` with `verify_timeout`, audited as `object.rejected`;
  - a `pending` upload is removed an hour after it was created (it was never completed);
  - an object is removed once its `expires_at` passes (an export after 7 days);
  - each of these becomes `deleting` first, and its bytes leave the quota in the same transaction;
  - every `deleting` and `rejected` object then loses its stored object with every version, in the replica too for
    the `objects` bucket, and its row is removed;
  - a delete the store refuses leaves the row for the next run, so a crash part-way is repaired by the next sweep;
  - each run logs one `storage_sweep` line with its counts. Expiry is retention, not a person's action, so it is not
    audited per object.
- **`storage.usage`** runs every day:
  - it recounts each organisation's counted bytes from `objects`;
  - a `storage_usage` counter that differs is corrected under the organisation's lock and logged as
    `storage_usage_drift`, with the stored and recomputed bytes;
  - it sets the `storage_objects` and `storage_bytes` gauges;
  - it calls every `StorageUsageSink`, one report per organisation with its bytes and `byClass`. PLT-11 registers
    one with `registerStorageUsageSink` for its `storage.bytes` gauge (counted classes only, one a class a day).

Both work across organisations (`storage.sweep` and `storage.usage` in `apps/platform-api/src/SYSTEM_DB_USES.md`), in
batches of 1,000 rows. The sweep handles 100,000 expired objects in one run (see "Benchmark").

## Deleting everything of an organisation, a workspace or a person (OPS-07)

`deps.storageDeletion` (`modules/storage/deletion.ts`) has three hooks:

- **`deleteForOrg(orgId)`** deletes the prefix `orgs/<orgId>/` in both buckets with every version, and in the replica.
  It then removes the organisation's rows and its `storage_usage` row, and records `storage.org_purged` with the
  counts.
- **`deleteForWorkspace(orgId, workspaceId)`** deletes the objects whose `workspace_id` is that workspace, and frees
  their bytes.
- **`deleteForUser(userId)`** deletes the person's personal exports (`users/<userId>/`) and the `export` objects they
  requested in any organisation. What the person added to an organisation, such as knowledge files, stays with the
  organisation.

Each hook:

- returns `{ objects, versions, replicaVersions, rows }` for OPS-07's deletion record;
- logs a `storage_purge` line;
- is idempotent: run again, it deletes nothing more. A run that stopped part-way (prefix deletes go 1,000 keys a
  page) is finished by the next, and the two runs' counts add up to the total;
- throws if the replica refuses a delete. The caller's step is then retried, never marked done, and the rows stay
  until the stored objects are gone everywhere.

A soft-deleted organisation (PLT-04) keeps its objects until OPS-07's hard deletion; all of its routes already
answer 404.

## The replica

`OBJECT_STORAGE_REPLICA_BUCKET` names OPS-06's copy of the `objects` bucket in the backup region, with
`OBJECT_STORAGE_REPLICA_ENDPOINT` and `OBJECT_STORAGE_REPLICA_REGION` (the main credentials). Replication does not
copy deletes of a specific version, so every delete of the sweep and the deletion hooks is repeated there with every
version. It is unset in development.

## Bucket settings and their check

Run `storage.ts check` from `apps/platform-api` (against the local stack, put `--env-file=../../infra/.env.local`
before the script path):

```bash
cd apps/platform-api && bun --env-file=../../infra/.env.local scripts/storage.ts check
cd apps/platform-api && bun --env-file=../../infra/.env.local scripts/storage.ts check --replication   # and the copy in the backup region (OPS-06)
```

It reads both buckets' settings with the service's own credentials and prints one line per setting and bucket:
`ok`, `warning` or `error`, then the bucket name and the setting. It exits 1 when any line is an error. OPS-03 runs it
after each staging and production deploy, and OPS-02 sets the values.

| Setting | `objects` | `exports` |
|---|---|---|
| `exists` | answers | answers |
| `versioning` | Enabled (OPS-06) | off |
| `public_access_block` | all four settings on | all four settings on |
| `anonymous_access` | an anonymous listing and read get 403 | the same |
| `encryption` | a default encryption rule (the environment's data key, OPS-02) | the same |
| `lifecycle` | abort incomplete multipart uploads after 1 day; expire non-current versions after 35 days | abort incomplete multipart uploads after 1 day; expire objects after 8 days (a backstop behind the 7-day sweep) |
| `cors` | `PUT`, and nothing else, from `PLATFORM_PUBLIC_URL`'s origin, header `content-type` | `PUT` and `GET` from that origin (WEB-14) |

The local server (OPS-01) has no encryption key and may refuse lifecycle rules. With `NEXGILE_ENV=development`,
`encryption` and `lifecycle` problems are therefore warnings; in every other environment every problem is an error.
Against a fresh local stack the check prints `ok` for the other settings, a warning for encryption, and exits 0.

With `OBJECT_STORAGE_DRIVER=gcs` (PLT-19) the same rows are read from each bucket's Cloud Storage metadata, with the
service's token:

| Setting | `objects` | `exports` |
|---|---|---|
| `exists` | the bucket's metadata answers | the same |
| `versioning` | `versioning.enabled` | off |
| `public_access_block` | public access prevention `enforced`, uniform bucket-level access on | the same |
| `anonymous_access` | an anonymous listing and read get 401 or 403 | the same |
| `encryption` | a default Cloud KMS key (`encryption.defaultKmsKeyName`) | the same |
| `lifecycle` | `Delete` at age 1 under `.uploads/` (what multipart uploads left); `Delete` 35 days after an object becomes non-current | `Delete` at age 1 under `.uploads/`; `Delete` at age 8 |
| `cors` | `PUT`, and nothing else, from `PLATFORM_PUBLIC_URL`'s origin; `responseHeader` with `content-type` and `x-goog-content-length-range` | `PUT` and `GET` from that origin |

With `OBJECT_STORAGE_DRIVER=azure-blob` (PLT-19) most rows are the storage account's, read through Azure Resource
Manager at `OBJECT_STORAGE_AZURE_RESOURCE_ID` with an Entra token for `https://management.azure.com` (the identity needs
`Reader` on the account); the data plane reports neither versioning, public access, lifecycle rules nor the key.
Without the resource id the check reports one `exists` error per container, naming the setting.

| Setting | `objects` | `exports` |
|---|---|---|
| `exists` | the container (Resource Manager) | the same |
| `versioning` | blob versioning on, and blob soft delete off (a delete of every version must be final) | the same: Azure versions a whole account |
| `public_access_block` | the account's `allowBlobPublicAccess` false and `allowSharedKeyAccess` false (only Entra identities reach the data); the container's public access `None` | the same |
| `anonymous_access` | an anonymous listing and read get 401, 403 or 409 | the same |
| `encryption` | a customer-managed key in Key Vault (`Microsoft.Keyvault`, OPS-02) | the same |
| `lifecycle` | a rule deleting blobs under `.uploads/` after 1 day; previous versions deleted after 35 days | `.uploads/` after 1 day; blobs deleted after 8 days and their previous versions after 1 day |
| `cors` | the account's rules (Azure has no container CORS): `PUT` and `GET` from `PLATFORM_PUBLIC_URL`'s origin with the headers `content-type` and `x-ms-blob-type`, and no other origin | the same rule |

With `NEXGILE_CLOUD=oci` the `s3` driver talks to OCI's S3 Compatibility API, which reports neither public access nor
lifecycle rules, so the check reads OCI's own Object Storage API (`GetBucket`, `GetObjectLifecyclePolicy`), signed
with the API key of the OCI CLI's config file (`OCI_CLI_CONFIG_FILE`, default `~/.oci/config`; profile
`OCI_CLI_PROFILE`, default `DEFAULT`). The namespace and region come from `OBJECT_STORAGE_ENDPOINT`
(`<namespace>.compat.objectstorage.<region>.oraclecloud.com`). The key's user needs `inspect buckets` and
`read buckets` on both buckets.

| Setting | `objects` | `exports` |
|---|---|---|
| `exists` | `GetBucket` answers | the same |
| `versioning` | `Enabled` | not enabled |
| `public_access_block` | `publicAccessType` `NoPublicAccess` | the same |
| `anonymous_access` | an anonymous listing and read of the native API are refused (404 `BucketNotFound` for a private bucket) | the same |
| `encryption` | a Vault key (`kmsKeyId`) | the same |
| `lifecycle` | `ABORT` of `multipart-uploads` after 1 day; `DELETE` of `previous-object-versions` after 35 days | `ABORT` after 1 day; `DELETE` of `objects` after 8 days |
| `cors` | OCI has no CORS setting in either API: the check sends the S3 Compatibility endpoint the preflight a browser sends before an upload (`OPTIONS`, `PUT`, `content-type`, from `PLATFORM_PUBLIC_URL`'s origin) and reports whether it is allowed | the same, with `GET` |

### The replica: `check --replication`

`storage.ts check --replication` also reads OPS-06's copy of `objects` in the backup region
([backups.md](backups.md#each-clouds-copies)), with the same credentials
(`apps/platform-api/src/modules/storage/replication-check.ts`). OPS-03 runs it after each staging and production deploy.

| Bucket | Setting | Expected |
|---|---|---|
| `objects` | `replication` | an enabled rule for the whole bucket (no prefix, tag or size filter) copies every new version and its delete markers to `OBJECT_STORAGE_REPLICA_BUCKET` |
| the replica | `versioning` | `Enabled` |
| the replica | `lifecycle` | non-current versions expire after 35 days at most, as in `objects` |

Without `OBJECT_STORAGE_REPLICA_BUCKET` the one line is an error in staging and production, and a warning in
development. The local server has no replication API, so in development a missing rule and a missing lifecycle rule
are warnings too; a replica that does not answer is an error everywhere. On AWS, platform-api's role may read objects'
replication rule and the replica's versioning and lifecycle (`ReadTheReplicationRule`, `ReadTheReplicaSettings` in
`infra/tofu/modules/object-storage/aws`), and no object of the replica. The GCS, Azure and OCI copies (a dual-region
bucket, geo-redundant storage, a replication policy) are checked by OpenTofu's tests; there the command prints a
warning that it did not read them (#580 D).

Against the local stack, with a versioned bucket carrying the 35-day rule as `OBJECT_STORAGE_REPLICA_BUCKET`, it
printed `ok` for the replica's versioning and lifecycle, a warning for the replication rule (none locally), and exited
0 (10 December 2026).

## Scanning uploads

`ObjectScanner` (`scan(object, body)` returning `clean`, `infected` or `unknown`) is called by `storage.verify` for an
upload that passed its checks, when one is passed to the service. None is registered at launch: whether uploads are
scanned is an open decision.

- `infected`: the upload is rejected with `infected` and deleted.
- `unknown`: the attempt fails and runs again; after 2 hours the sweep closes it as `verify_timeout`.

Until scanning is decided, uploads are only ever served as attachments and never executed. SAG-02's text extraction
runs outside platform-api's memory.

## Logs, metrics and audit

- **Metrics:**
  - `storage_objects{class,state}` and `storage_bytes{class}` (gauges, daily);
  - `storage_signed_urls_total{class,method}`;
  - `storage_operation_seconds{op}` and `storage_errors_total{op}` for every store call.
  - OPS-04 alerts when `storage_errors_total` passes 1 percent of operations for 10 minutes.
- **Log events:**
  - `storage_operation_failed`: the operation, the bucket's name, the S3 error code and the duration;
  - `storage_object_rejected`: object id, class and reason;
  - `storage_sweep`, `storage_usage_drift` and `storage_purge`.
  - No log line carries a signed URL, a signature or a credential: store errors hold only an error code, and the
    integration suite checks every line it captured.
- **Audit** (`docs/cloud/audit-log.md`):
  - `object.uploaded` (class, size);
  - `object.rejected` (reason);
  - `object.deleted`;
  - `object.download_url_issued`, for exports only, so ordinary downloads do not flood the log;
  - `storage.org_purged` (counts).

On call, a person's report is followed by object id: the `objects` row (state, class, `ready_at`), the
`object.rejected` audit row with its reason, and the `storage_operation_failed` lines.

## Drivers

`OBJECT_STORAGE_DRIVER` picks one implementation of `ObjectStore`
(`apps/platform-api/src/modules/storage/object-store.ts`). All five pass the same contract tests
(`store-contract.ts`). Two flags of a contract run say what a service cannot check: `verifiesSignatures: false` (an
emulator that takes any signature: fake-gcs-server) skips the refusals of a changed or expired link, and
`bindsUploadLimits: false` (`azure-blob`: a SAS binds no request header) skips the refusal of a longer or mistyped
signed upload, which `storage.verify` rejects instead.

| Driver | Where | Keeps objects in | Signed URLs |
|---|---|---|---|
| `s3` | The local stack (SeaweedFS, OPS-01), staging, production on AWS and OCI. The default | The two buckets | Signed by the S3 service's own scheme (SigV4) |
| `gcs` | Staging and production on Google Cloud (`NEXGILE_CLOUD=gcp`'s default, PLT-19) | The two buckets | V4 signed URLs, signed by the service account through IAM `signBlob` |
| `azure-blob` | Staging and production on Azure (`NEXGILE_CLOUD=azure`'s default, PLT-19) | Two containers of one storage account | User delegation SAS, with a key Azure issues for the Entra identity |
| `fs` | Default when `NEXGILE_ENV=test`; development without the local stack | `OBJECT_STORAGE_FS_DIR/<bucket role>/<key>` (default `apps/platform-api/.data/objects`, ignored by git) | The development route below |
| `memory` | Unit tests and the test processes of `test/helpers/process.ts` | The process's memory; versions in the `objects` role | The development route below |

### What the interface does

- **`put(bucket, key, body, { contentType, sizeBytes? })`** streams the body and returns its size, its SHA-256 (computed
  while it streams) and, in a versioned bucket, the version id.
- **`get(bucket, key, { versionId?, range? })`** returns the bytes as a stream, or `null` for a missing key. A version
  id reads that version; `range: { offset, length }` reads `length` bytes from `offset`, fewer at the end of the
  object, and none from its end on (WEB-14 reads a large object in pieces).
- **`head`** returns the size, content type, ETag and version id, or `null`.
- **`deleteObject`** and **`deletePrefix`** remove every version and delete marker, so a delete is real in the
  versioned bucket. `deletePrefix` works 1,000 keys at a time and can be run again after a crash; it returns how many
  keys and versions it removed.
- **`presignPut`** and **`presignGet`**: see the next section.
- **`check(bucket)`**: whether the bucket answers (see "Startup and readiness").
- **`createMultipart`, `uploadPart`, `completeMultipart`, `abortMultipart`** write an object in parts, one request
  per part, so no request holds more than one part (WEB-14's downloads, written by the service in 5 MiB parts). Parts
  are numbered from 1 to 10,000; every part but the last has at least 5 MiB (S3's rule, which `fs` and `memory` check
  too), and a part is at most 64 MiB (`MULTIPART_MAX_PART_BYTES`). A part whose body has another length than declared
  fails with `PartLengthError`; writing a part again replaces it. Nothing shows under the key until
  `completeMultipart` joins parts 1 to n; a missing or small part, or an upload that is gone, fails with
  `MultipartIncompleteError` and its reason (`part_missing`, `part_too_small`, `upload_gone`). `abortMultipart` drops
  the parts, and an upload that is already gone is fine; the buckets' lifecycle rule also aborts an upload left
  incomplete for a day. On `fs`, parts wait in `<bucket role>/.multipart/<upload id>/`.

Every call has a time limit: 30 seconds for a metadata call, and 60 seconds without a byte for a stream. A call that
runs out, or a service error that is not about the request, fails with `ObjectStoreUnavailableError`; routes answer
503 and jobs retry. The error names the operation and the bucket role, never a URL or a credential.

### Which library does what (`s3`)

Checked on Bun 1.3.10 against SeaweedFS 4.55 (the probe is on #455):

| Operation | Library | Why |
|---|---|---|
| `put` | Bun's `S3Client` (`file(key).writer()`) | Streams a multipart upload without buffering the body |
| `get` (a whole object, a given version too), the startup check | Bun's `fetch` with a URL signed by `@aws-sdk/s3-request-presigner` | Bun 1.3.10 reads a response body off the socket as fast as it comes, whatever its reader takes (`fetch` and `node:http` alike: one GET of a 300 MB object, held after its first chunk, grew the process by 320 MB in a second). So a whole object is read as ranges of 2 MiB (`GET_RANGE_BYTES`), the next one asked for while the reader takes the current one: about two ranges are held at a time. Every range after the first carries `If-Match` with the first one's ETag, so an object written again during the read ends it with `changed` instead of mixing two versions; a range that comes short or long ends it with `short_read` or `long_read`. Through the SDK (its Node HTTP handler), after some 30 to 60 ranged reads in a row an answer never came and the abort signal did not end the wait. The signed URL lives a minute and never leaves the process: it is in no error, reason or log |
| `head`, `list`, deleting versions | `@aws-sdk/client-s3` | Bun's delete on a versioned bucket only adds a delete marker; the SDK's `ListObjectVersions` and `DeleteObjects` with `VersionId` remove the versions. Bun cannot read a given version |
| `presignPut`, `presignGet` | `@aws-sdk/s3-request-presigner` | Bun's `presign` signs only `host`, so it cannot bind the content type and length, nor pin a version |
| `get` with a range | Bun's `fetch` with a signed URL (`Range: bytes=a-b`), one request | A range from the end of the object on answers 416, which the store turns into an empty read. A range is at most what the caller asked for, so Bun reading it ahead holds no more than that |
| `createMultipart`, `completeMultipart`, `abortMultipart` | `@aws-sdk/client-s3` | Bun's writer runs its own multipart upload in one call; WEB-14 needs one part per request. `completeMultipart` lists the parts (`ListParts`) to check them before it joins them |
| `uploadPart` | Bun's `fetch` with a signed `UploadPart` URL (`PUT`) | The part (at most 64 MiB) is gathered into one array first and sent with its exact `Content-Length`: Bun 1.3.10's node:http client, which the SDK uses, stalls on a request body streamed in many small pieces (64 KiB pieces of a 5 MiB part wait until the time limit), and through the SDK a gathered part held more memory with four exports at once. An upload that is gone (`NoSuchUpload`) fails with `MultipartIncompleteError('upload_gone')` |

The presigning client uses `requestChecksumCalculation: 'WHEN_REQUIRED'`, so no checksum of an empty body lands in an
upload URL. Signed URLs use `OBJECT_STORAGE_PUBLIC_ENDPOINT`; every other call uses `OBJECT_STORAGE_ENDPOINT`.

### The `gcs` driver (PLT-19)

`apps/platform-api/src/modules/storage/gcs-store.ts` speaks Cloud Storage's JSON API with Bun's `fetch`; there is no
static key.

- **Credentials.** An access token from the GKE metadata server (the Kubernetes service account's Google service
  account, workload identity), kept until five minutes before it expires; concurrent calls share one token request.
  Signed URLs are signed by that service account with the IAM Credentials `signBlob` call, as Google's libraries do on
  GKE. `OBJECT_STORAGE_GCS_SERVICE_ACCOUNT` names another signing account, `OBJECT_STORAGE_GCS_IAM_ENDPOINT` moves
  `signBlob` (Private Service Connect), and `GCE_METADATA_HOST` moves the metadata server (tests).
- **Roles** (OPS-02 grants them): `roles/storage.objectUser` on both buckets; `roles/iam.serviceAccountTokenCreator`
  on the signing account (for `signBlob`); and `storage.buckets.get` on both buckets for `storage.ts check` (for
  example `roles/storage.legacyBucketReader`).

| Operation | How |
|---|---|
| `put` | An array in one media upload. A stream as a resumable upload in chunks of 8 MiB (`UPLOAD_CHUNK_BYTES`, a multiple of 256 KiB as GCS wants), so about one chunk is held; what the service did not keep of a chunk is sent again. The session URL must be on `OBJECT_STORAGE_ENDPOINT`'s origin, and a failure cancels it. `versionId` is the object's generation |
| `get` | `alt=media`: a range in one request; a whole object as ranges of 2 MiB, every range after the first pinned to the first one's generation (`generation=`), so an object written again during the read ends it with `changed` |
| `head`, `list` | The object's metadata; a listing of current objects |
| `deleteObject`, `deleteKeys`, `deletePrefix` | Every generation is listed (`versions=true`) and deleted by its generation, which deletes it for good in a versioned bucket (a delete without one only makes the object non-current) |
| Multipart | GCS's JSON API has no S3-style parts, and a resumable upload takes its bytes in order only, while parts come in any order and may be written again. Each part is an object `.uploads/<upload id>/p<n>`, next to the upload's `meta` object (its key and type, so an upload id works for its own key only); `completeMultipart` checks the parts, joins them with `compose` (32 at a time, as a tree when there are more) and deletes the folder. The buckets' lifecycle rule deletes what an upload left under `.uploads/` after a day |
| `presignPut`, `presignGet` | V4 signed URLs on the XML API (`gcs-sign.ts`, checked against Google's conformance vectors). See "Signed URLs" |
| `check` | The marker's metadata; a 404 is told apart from a missing bucket by a listing |

Errors carry a GCS error reason (`backendError`, `status_503` …) or a short code (`credentials_metadata_token_status_403`,
`session_elsewhere`), never a URL, a session id, a token or a signature.

**Tests.** `test/gcs-store.test.ts` runs the whole contract against stand-ins for the metadata server, `signBlob` and a
versioned Cloud Storage that checks signatures (`test/helpers/gcp-standin.ts`), and what a real service is not made to
do (expiring and refused tokens, a chunk kept short, a session on another origin, a compose tree).
`test/gcs-store.integration.ts` runs the contract and `storage.ts check` against fake-gcs-server
(`TEST_GCS_EMULATOR_URL`; CI starts it). fake-gcs-server 1.52 takes any signature, expiry, content type and length, and
deletes the live object whatever generation is named, so there the contract runs with `verifiesSignatures: false` and
both buckets are without versions. OPS-17's conformance runs take the whole contract to real Cloud Storage.

### The `azure-blob` driver (PLT-19)

`apps/platform-api/src/modules/storage/azure-blob-store.ts` speaks Azure Blob Storage's REST API (service version
`2023-11-03`) with Bun's `fetch`. A bucket is a container of the storage account `OBJECT_STORAGE_AZURE_ACCOUNT`; the
endpoint is `https://<account>.blob.core.windows.net` unless `OBJECT_STORAGE_ENDPOINT` says otherwise. There is no
account key.

- **Credentials.** Entra Workload ID: AKS writes the pod's projected service account token to
  `AZURE_FEDERATED_TOKEN_FILE`, and the driver exchanges it at Entra (`AZURE_AUTHORITY_HOST`, `AZURE_TENANT_ID`,
  `AZURE_CLIENT_ID`) for an access token, kept until five minutes before it expires; the file is read again for each
  new token, since the kubelet rotates it. Concurrent calls share one token request. Signed URLs use a user delegation
  key Azure issues for that identity, kept for a day (at most 7).
- **Roles** (OPS-02 grants them): blob read, write, delete and `deleteBlobVersion/action` on both containers
  (Storage Blob Data Contributor cannot delete a previous version; OPS-02's role `nexgile-<env>-object-data` has
  those four and nothing else, where Storage Blob Data Owner would also manage the containers), `Storage Blob
  Delegator` on the account (the user delegation key), and `Reader` on the account for `storage.ts check`.

| Operation | How |
|---|---|
| `put` | An array, or a stream that ends within one block, as one `Put Blob`; a longer stream as blocks of 8 MiB (`BLOCK_BYTES`, `Put Block`) joined by `Put Block List`, so about one block is held. A failed stream leaves uncommitted blocks, which Azure drops after 7 days. `versionId` is the blob's version id |
| `get` | A range in one request; a whole blob as ranges of 2 MiB, every range after the first pinned to the first one's ETag (`If-Match`), so a blob written again during the read ends it with `changed` |
| `head`, `list` | The blob's properties; a listing of current blobs |
| `deleteObject`, `deleteKeys`, `deletePrefix` | The blob is deleted (Azure refuses its current version by id and keeps it as a previous version), then every version listed (`include=versions`) is deleted by its id, which deletes it for good with blob soft delete off |
| Multipart | Parts are blocks of the blob itself (`Put Block`; the block id names the upload and the part, so a part written again replaces its block), and `completeMultipart` checks them (`Get Block List`) and commits them with `Put Block List`. The upload's key and type are a small blob `.uploads/<upload id>`, so an upload id works for its own key only and its absence means the upload is gone. An abort deletes it and the uncommitted blocks of a key with no blob yet; the lifecycle rule deletes records left under `.uploads/` after a day |
| `presignPut`, `presignGet` | User delegation SAS (`azure-sas.ts`, checked against Microsoft's `@azure/storage-blob` 12.29.1). See "Signed URLs" |
| `check` | The marker's properties; a missing blob is told apart from a missing container by Azure's error code |

Errors carry an Azure error code (`ServerBusy`, `AuthorizationPermissionMismatch` …) or a short code
(`entra_token_status_401_invalid_client_AADSTS700016`, `federated_token_unreadable`), never a URL, a SAS, a token or a
key.

**Tests.** `test/azure-blob-store.test.ts` runs the whole contract against stand-ins for Entra and a versioned Blob
Storage that checks every SAS field (`test/helpers/azure-standin.ts`), and what a real service is not made to do
(expiring, refused and rotated tokens, a busy service, deletes across listing pages, a blob written again during a
read). `test/azure-blob-store.integration.ts` runs the contract, a two-block streamed put and ObjectsService (a signed
upload and download that Azurite checks; a longer or mistyped upload rejected by `storage.verify`) against Azurite
3.35 over HTTPS (`TEST_AZURITE_URL`, `TEST_AZURITE_CA_FILE`; CI starts it). Azurite keeps no versions, so there the
contract runs without them. `test/cloud-storage-logs.test.ts` checks that no log line of the `gcs` and `azure-blob`
drivers carries a token, a key or a signed URL. OPS-17's conformance runs take the whole contract to real Blob Storage.

## Signed URLs

- **Upload (`presignPut`)** signs the content type and the exact length (`s3`:
  `X-Amz-SignedHeaders=content-length;content-type;host`; `gcs`: `content-type` and
  `x-goog-content-length-range: <n>,<n>`). The browser sends the returned headers with the body. A different type, a
  longer or shorter body, or a use after the expiry is refused by the storage service with 403. `azure-blob` signs a
  SAS for creating and writing that one blob (`sp=cw`, `sr=b`) until the expiry (`spr=https` when the endpoint is https):
  Azure refuses a changed link or a use after the expiry, but a SAS signs no request header, so the type and length
  are checked by `storage.verify` (see "Uploading from a browser"). A URL used again within its lifetime overwrites the object
  (S3 allows this), so a download always pins the version that was checked after the upload ("Downloading").
- **Download (`presignGet`)** always answers as an attachment with the given name and type
  (`response-content-disposition`, `response-content-type`; a SAS's `rscd` and `rsct`), and can pin a version (with
  `azure-blob`, `sr=bv` and `versionid`). The download name is cleaned first:
  no path, no control or bidirectional-override characters, at most 255 characters, `download` when nothing is left.
  The header carries an ASCII `filename` and the full `filename*=UTF-8''…` form:

  ```
  Content-Disposition: attachment; filename="r_sum_.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf
  ```

Logs and errors never carry a signed URL.

### The development route

The `fs` and `memory` drivers sign their own URLs:
`<PLATFORM_PUBLIC_URL>/api/v1/dev/objects/<token>`. The token is the request it allows (method, bucket role, key,
expiry, content type, and the upload's length or the download's name and version) with an HMAC-SHA256 under a key
the store makes when it starts. The route answers like the S3 service:

- `PUT` with a matching token stores the body when its media type and length match, else 403.
- `GET` with a matching token answers the bytes with `Content-Type`, `Content-Disposition`, `Cache-Control: no-store`
  and `X-Content-Type-Options: nosniff`.
- A changed or expired token, or a method the token is not for, gets 403; other methods 405.

The route exists only when the store is `fs` or `memory`. Building the app with such a store outside `development` and
`test` stops startup: `The development objects route /api/v1/dev/objects/:token is refused in production`.

## Settings

The variables are in the configuration table of [platform-api.md](platform-api.md) (`OBJECT_STORAGE_*` and
`PLATFORM_DEFAULT_STORAGE_BYTES_MAX`). The rules startup applies:

- `staging` and `production` accept `s3`, `gcs` and `azure-blob`, and only `https` endpoints.
- `gcs` takes no static key and no replica bucket (workload identity; a dual-region bucket keeps the second copy).
- `azure-blob` takes no static key and no replica bucket (Entra Workload ID; geo-redundant storage keeps the second
  copy). It needs `OBJECT_STORAGE_AZURE_ACCOUNT`, `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and
  `AZURE_FEDERATED_TOKEN_FILE` (AKS sets the last three in a pod labelled `azure.workload.identity/use=true`), and
  `OBJECT_STORAGE_AZURE_RESOURCE_ID`, when set, must name that account. Another driver refuses the
  `OBJECT_STORAGE_AZURE_*` settings.
- `OBJECT_STORAGE_ACCESS_KEY_ID` and `OBJECT_STORAGE_SECRET_ACCESS_KEY` come together or not at all. Neither means the
  provider's default credentials (workload identity, OPS-02). Both can come from `_FILE` variables, and neither is
  ever logged: the startup line shows only `object_storage_access: static` or `provider_default`.
- A replica bucket (`OBJECT_STORAGE_REPLICA_*`, OPS-06) needs its bucket name.
- Any other variable starting with `OBJECT_STORAGE_` stops startup, so a misspelt setting is not ignored.

## Startup and readiness

At startup platform-api reads the key `.nexgile-marker` in both buckets. A missing key is fine: it proves the bucket
answers. A missing bucket, a refused key or no answer stops the process before it listens, with one `fatal` line naming
each bucket that failed, and exit code 1. That is for a setting that is wrong. A store that answers 5xx or 429 has trouble of
its own and comes back by itself: the process then starts, logs `object_storage_away`, does its jobs, and is ready once the store answers
(LST-4). The fatal line:

```json
{"level":"fatal","event":"object_storage_unusable","msg":"Object storage is not usable: the objects bucket \"nexgile-dev-objects\" does not exist. Check the OBJECT_STORAGE_* settings (docs/cloud/object-storage.md).","problems":["the objects bucket \"nexgile-dev-objects\" does not exist"]}
```

`GET /readyz` repeats the same read as the `object_storage` check: `ok` when both buckets answer, `failed` when one
does not, `timeout` when the check runs past the readiness limit (2 seconds). An instance that never reached the store gets no traffic. One
that did stays in rotation while the store is away, and `/readyz` says `failed` with status 200: every instance has the same store, so
the load balancer would have nobody left, and most of the platform works without it (LST-4). What needs a file answers 503
`storage_unavailable`, and the alert `ObjectStorageErrors` pages.

The `fs` and `memory` drivers always pass both checks.

## The local stack

`bun run cloud:dev` (OPS-01, [local-stack.md](local-stack.md)) starts SeaweedFS on port 9500, creates both buckets with
their versioning, CORS and lifecycle rules, and writes every `OBJECT_STORAGE_*` value into `infra/.env.local`. A
platform-api started by the stack therefore uses the `s3` driver against it.

Tests:

- `bun test src/modules/storage` runs the contract on the `memory` and `fs` drivers, the development route, readiness,
  the startup check, the classes, keys and quota, with no storage server.
- `bun run test:platform` runs:
  - `test/objects.integration.ts`: the upload flow, the routes, the read rules, the quota and exports, with the
    in-memory store;
  - `test/storage-lifecycle.integration.ts`: the sweep, usage and deletion hooks on a fake clock, and the scanner hook;
  - `test/object-storage.integration.ts`: the contract, the upload flow, deletion with a replica, `storage.ts check`
    and the sweep, on the `s3` driver against the local server, in scratch buckets it creates and removes. It needs
    the `OBJECT_STORAGE_*` values (source `infra/.env.local`); without them, or without a server, it skips and says
    why. With `NEXGILE_DEV_STACK_TESTS=1` it also stops and restarts the local server's container to check what an
    outage does.

## Trying it

`storage.ts demo` uploads a file the way a browser does and prints what happened (development and test only):

```bash
cd apps/platform-api && bun --env-file=../../infra/.env.local scripts/storage.ts demo --org acme-dev
```

```
object 0195d8a4-… ready
key orgs/<acme id>/dev_demo/0195d8a4-…
listed 1 object under orgs/<acme id>/dev_demo/
download http://127.0.0.1:9500/nexgile-dev-objects/orgs/…?X-Amz-…
```

Opened within 5 minutes, the link downloads `demo.txt` containing `hello from storage.ts demo`; after that the storage
server answers 403. `--as <email>` uploads as another member (default: the organisation's first owner).

## Benchmark

`test/load/storage-bench.ts` measures signing 10,000 upload URLs (p95 at most 5 ms), uploading and verifying one 50 MiB
object (at most 10 s) and one sweep over 100,000 expired objects (under 60 s). It uses scratch buckets on the local
server and a database of its own:

```bash
cd apps/platform-api && TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun --env-file=../../infra/.env.local test/load/storage-bench.ts
```

