# Object storage

Files that do not belong in PostgreSQL: attachments, uploaded documents, exports, a person's data export. platform-api
keeps them in an S3-compatible object storage service and hands browsers short-lived signed URLs, so file bytes go
straight between the browser and the storage service and never through platform-api (PLT-17).

This page covers the stores and their settings (PLT-17 M1). The `objects` table, the classes, the upload and download
routes and the lifecycle jobs come with PLT-17's later milestones and extend this page.

## Buckets

Two buckets, one per role. Modules name the role (`objects` or `exports`), never the bucket.

| Role | Variable | Local stack | Versioning | Holds |
|---|---|---|---|---|
| `objects` | `OBJECT_STORAGE_BUCKET` | `nexgile-dev-objects` | on | Lasting objects; OPS-06 replicates this bucket |
| `exports` | `OBJECT_STORAGE_EXPORTS_BUCKET` | `nexgile-dev-exports` | off | Short-lived objects such as exports; not replicated |

The two must be different buckets; startup refuses the same name for both. With `NEXGILE_ENV=test` the defaults are
`nexgile-test-objects` and `nexgile-test-exports`, so the local database password (`nexgile-dev`) never shows in test
output.

Keys are built by platform-api from ids only: `orgs/<org id>/<class>/<object id>`, or
`users/<user id>/personal_export/<object id>` for a person's own export. A store refuses any other character than
`a–z 0–9 _ . / -`, and `.` or `..` segments, so a file name a person typed never reaches a key. Deleting by prefix needs at
least the owner (`orgs/<id>/`).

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
  (S3 allows this), so a download always pins the version that was checked after the upload (PLT-17 M2).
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

- `bun test src/modules/storage` runs the contract on the `memory` and `fs` drivers, the development route, readiness
  and the startup check, with no storage server.
- `bun run test:platform` also runs `test/object-storage.integration.ts`: the same contract on the `s3` driver against
  the local server, in two scratch buckets it creates and removes. It needs the `OBJECT_STORAGE_*` values (source
  `infra/.env.local`); without them, or without a server, it skips and says why.
