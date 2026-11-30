# Object storage

Files that do not belong in PostgreSQL: attachments, uploaded documents, exports, a person's data export. platform-api
keeps them in an S3-compatible object storage service and hands browsers short-lived signed URLs, so file bytes go
straight between the browser and the storage service and never through platform-api (PLT-17).

This page covers the stores and their settings (PLT-17 M1) and the objects, uploads, downloads and the quota (M2).
The lifecycle jobs (expiry, clean-up, the deletion hooks of OPS-07), the bucket settings check and the metrics come
with M3 and extend this page.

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

`dev_demo` exists only in `development` and `test` (`storage.ts demo` and the tests use it). `personal_export` is the
one class that belongs to a person instead of an organisation: its rows have no organisation and its keys are under
`users/<user id>/`.

**Adding a class** (SAG-02 `knowledge`, SPC-17 and SAG-05 `spec_attachment`, SAG-03 `skill_bundle`, WEB-14
`workspace_upload` and `workspace_download`): add its name to `OBJECT_CLASS_NAMES` and its entry to `OBJECT_CLASSES`
in the consumer's own change, with the values its issue gives:

```ts
knowledge: {
  bucket: 'objects',
  owner: 'SAG-02',
  maxBytes: 50 * MiB,                  // a browser upload: at most 480 MiB (one signed PUT)
  contentTypes: ['application/pdf', 'text/markdown', 'text/plain'], // or 'any'; media types without parameters
  uploadedBy: 'browser',               // or 'server' (putFromServer)
  retentionDays: null,                 // null: until deleted
  countsTowardQuota: true,
  canRead: async (ctx, object) => …,   // the consumer's permission rule; every read route applies it
  onReady: async (tx, object) => …,    // optional: runs in the transaction that makes the object ready
},
```

`classes.test.ts` fails for a class without `canRead`, a browser class above 480 MiB, an unknown bucket or a type that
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
   minutes. The browser sets `Content-Length` itself; it is signed too.
2. **The browser** sends the bytes: `fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file })`. The
   storage service refuses (403) another type, another length, and a URL past its expiry.
3. **The browser** calls `POST /api/v1/orgs/:orgId/objects/:objectId/complete`. Only the person who started the
   upload may (everyone else gets 404). A `pending` object becomes `verifying` and one `storage.verify` job is queued
   (`dedupeKey` `storage.verify:<id>`); a second call, also at the same moment, changes nothing and answers the
   current state.
4. **`storage.verify`** reads the stored object's size and type, then streams that version once through SHA-256. A
   match makes the row `ready` (with the version and ETag it checked, and the class's `onReady` in the same
   transaction); otherwise the row is `rejected` with `size_mismatch`, `type_mismatch`, `checksum_mismatch` or
   `missing`, its bytes leave the quota, and the stored object is deleted with every version. A storage service that
   does not answer fails the attempt; the job runs again with PLT-02's backoff and the object stays `verifying`.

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

## Limits and quota

- Each class's size and types; 480 MiB for any browser upload (one signed PUT).
- Per organisation, the bytes of `pending`, `verifying` and `ready` objects of the classes that count, at most
  `PLATFORM_DEFAULT_STORAGE_BYTES_MAX` (10 GiB) until PLT-11 passes its plan limit (a `StorageQuotaPolicy`). The check
  locks the organisation's `storage_usage` row, so two uploads at the same moment cannot both take the last bytes. A
  refusal is 402 `quota_exceeded` with `details: { limitKey: 'storage.bytes.max', limit, used }`. A rejected or
  deleted object frees its bytes in the same transaction.
- Route limits: `complete` and `download-url` 60 a minute per person, the object 120, the usage 60.

## Routes

| Route | Who | Answer |
|---|---|---|
| `POST /api/v1/orgs/:orgId/objects/:objectId/complete` | the person who started the upload; `Idempotency-Key` supported | `{ object: { id, state } }` |
| `GET /api/v1/orgs/:orgId/objects/:objectId` | the class's `canRead` | `{ id, class, fileName, contentType, sizeBytes, state, createdAt }` |
| `GET /api/v1/orgs/:orgId/objects/:objectId/download-url` | the class's `canRead` | `{ url, expiresAt }` |
| `GET /api/v1/me/objects/:objectId/download-url` | the person a personal export belongs to | `{ url, expiresAt }` |
| `GET /api/v1/orgs/:orgId/storage/usage` | owners and admins (`usage.read`) | `{ bytes, limit, byClass: [{ class, bytes, objects }] }` |

Signed out, every route answers 401. No answer carries a bucket name, an endpoint other than the signed URL's, or a
credential.

## Drivers

`OBJECT_STORAGE_DRIVER` picks one implementation of `ObjectStore`
(`apps/platform-api/src/modules/storage/object-store.ts`). All three pass the same contract tests
(`store-contract.ts`).

| Driver | Where | Keeps objects in | Signed URLs |
|---|---|---|---|
| `s3` | The local stack (SeaweedFS, OPS-01), staging, production. The default, and the only one `staging` and `production` accept | The two buckets | Signed by the S3 service's own scheme (SigV4) |
| `fs` | Default when `NEXGILE_ENV=test`; development without the local stack | `OBJECT_STORAGE_FS_DIR/<bucket role>/<key>` (default `apps/platform-api/.data/objects`, ignored by git) | The development route below |
| `memory` | Unit tests and the test processes of `test/helpers/process.ts` | The process's memory; versions in the `objects` role | The development route below |

### What the interface does

- **`put(bucket, key, body, { contentType, sizeBytes? })`** streams the body and returns its size, its SHA-256 (computed
  while it streams) and, in a versioned bucket, the version id.
- **`get(bucket, key, { versionId? })`** returns the bytes as a stream, or `null` for a missing key. A version id reads
  that version.
- **`head`** returns the size, content type, ETag and version id, or `null`.
- **`deleteObject`** and **`deletePrefix`** remove every version and delete marker, so a delete is real in the
  versioned bucket. `deletePrefix` works 1,000 keys at a time and can be run again after a crash; it returns how many
  keys and versions it removed.
- **`presignPut`** and **`presignGet`**: see the next section.
- **`check(bucket)`**: whether the bucket answers (see "Startup and readiness").

Every call has a time limit: 30 seconds for a metadata call, and 60 seconds without a byte for a stream. A call that
runs out, or a service error that is not about the request, fails with `ObjectStoreUnavailableError`; routes answer
503 and jobs retry. The error names the operation and the bucket role, never a URL or a credential.

### Which library does what (`s3`)

Checked on Bun 1.3.10 against SeaweedFS 4.55 (the probe is on #455):

| Operation | Library | Why |
|---|---|---|
| `put` | Bun's `S3Client` (`file(key).writer()`) | Streams a multipart upload without buffering the body |
| `get`, `head`, `list`, deleting versions | `@aws-sdk/client-s3` | Bun's delete on a versioned bucket only adds a delete marker; the SDK's `ListObjectVersions` and `DeleteObjects` with `VersionId` remove the versions. Bun cannot read a given version |
| `presignPut`, `presignGet` | `@aws-sdk/s3-request-presigner` | Bun's `presign` signs only `host`, so it cannot bind the content type and length, nor pin a version |

The presigning client uses `requestChecksumCalculation: 'WHEN_REQUIRED'`, so no checksum of an empty body lands in an
upload URL. Signed URLs use `OBJECT_STORAGE_PUBLIC_ENDPOINT`; every other call uses `OBJECT_STORAGE_ENDPOINT`.

## Signed URLs

- **Upload (`presignPut`)** signs the content type and the exact length (`X-Amz-SignedHeaders=content-length;content-type;host`).
  The browser sends the returned headers with the body. A different type, a longer or shorter body, or a use after
  the expiry is refused by the storage service with 403. A URL used again within its lifetime overwrites the object
  (S3 allows this), so a download always pins the version that was checked after the upload ("Downloading").
- **Download (`presignGet`)** always answers as an attachment with the given name and type
  (`response-content-disposition`, `response-content-type`), and can pin a version. The download name is cleaned first:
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

- `staging` and `production` accept only `s3`, and only `https` endpoints.
- `OBJECT_STORAGE_ACCESS_KEY_ID` and `OBJECT_STORAGE_SECRET_ACCESS_KEY` come together or not at all. Neither means the
  provider's default credentials (workload identity, OPS-02). Both can come from `_FILE` variables, and neither is
  ever logged: the startup line shows only `object_storage_access: static` or `provider_default`.
- A replica bucket (`OBJECT_STORAGE_REPLICA_*`, OPS-06) needs its bucket name.
- Any other variable starting with `OBJECT_STORAGE_` stops startup, so a misspelt setting is not ignored.

## Startup and readiness

At startup platform-api reads the key `.nexgile-marker` in both buckets. A missing key is fine: it proves the bucket
answers. A missing bucket, a refused key or no answer stops the process before it listens, with one `fatal` line naming
each bucket that failed, and exit code 1:

```json
{"level":"fatal","event":"object_storage_unusable","msg":"Object storage is not usable: the objects bucket \"nexgile-dev-objects\" does not exist. Check the OBJECT_STORAGE_* settings (docs/cloud/object-storage.md).","problems":["the objects bucket \"nexgile-dev-objects\" does not exist"]}
```

`GET /readyz` repeats the same read as the `object_storage` check: `ok` when both buckets answer, `failed` when one
does not, `timeout` when the check runs past the readiness limit (2 seconds). A store that cannot be reached therefore
takes the instance out of rotation without restarting it.

The `fs` and `memory` drivers always pass both checks.

## The local stack

`bun run cloud:dev` (OPS-01, [local-stack.md](local-stack.md)) starts SeaweedFS on port 9500, creates both buckets with
their versioning, CORS and lifecycle rules, and writes every `OBJECT_STORAGE_*` value into `infra/.env.local`. A
platform-api started by the stack therefore uses the `s3` driver against it.

Tests:

- `bun test src/modules/storage` runs the contract on the `memory` and `fs` drivers, the development route, readiness,
  the startup check, the classes, keys and quota, with no storage server.
- `bun run test:platform` runs `test/objects.integration.ts` (the upload flow, the routes, the read rules, the quota
  and exports, with the in-memory store) and `test/object-storage.integration.ts`: the same contract and upload flow
  on the `s3` driver against the local server, in two scratch buckets it creates and removes. The latter needs the
  `OBJECT_STORAGE_*` values (source `infra/.env.local`); without them, or without a server, it skips and says why.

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

