# Push documents in with a script

A script can keep a project's knowledge files, or the organisation's own, in step with documents that live somewhere
else: a nightly export, a wiki, a shared folder (SRC-1). It runs with an API token, sends only what changed, and each
file keeps the address of its original. This page is for the person who writes that script. The files themselves are
described in [knowledge.md](knowledge.md), tokens in [api-tokens.md](../cloud/api-tokens.md), and the service in the
"Knowledge files" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#knowledge-files).

## What you need

- **An API token with `knowledge:write`.** Make it under **Settings, API tokens**. Add `knowledge:read` if the script also
  searches or downloads.
  - A *personal token* has your own rights. To push to a project you need to be its Editor, Admin or Owner.
  - A *service token* has its own role and keeps working when its maker leaves. To push it needs the role `admin`, which
    reaches every project's files and the organisation's own. An `editor` or `viewer` service token only reads, and only
    projects that the whole organisation sees.
- **The ids** of the organisation and the project. `GET /api/v1/orgs` with the token answers its organisation. For the
  project, sign in to the web app and open `<the app's address>/api/v1/orgs/<organisation id>/spec-projects` in the same
  browser: it lists your projects with their ids. The organisation's own files need no project.
- **An id for each document that never changes**, such as its row or page id. A path works too, but then a moved document
  counts as a new one.

Everyone who sees a project's files sees the ones a script pushed. The permissions a document has at its source are not
taken over: push only what every reader of the project may read.

## How a run works

1. **Once: make a source**, the place the documents come from.
   `POST /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-sources` with `{ "name": "Company handbook" }`. The page
   shows this name on every file. Keep the `source.id` of the answer.
2. **Say what you have**, up to 20 documents a request: `POST …/spec-projects/:projectId/knowledge` with their names,
   sizes, SHA-256 checksums and `source`. The answer has every file, and an entry in `uploads` for each one whose bytes
   are wanted.
3. **Send those bytes** with `PUT` to the entry's `url`, with the entry's `headers`.
4. **Complete each upload**: `POST /api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/complete`. The bytes are
   checked, the text is read, and search finds it within about a minute.
5. **After a full run, say which documents are still there**: `POST /api/v1/orgs/:orgId/knowledge-sources/:sourceId/seen`
   with every id. Files that are not named are marked **No longer at the source**. They are not deleted.

For the organisation's own files, leave `/spec-projects/:projectId` out of the paths.

## One document of a request

```json
{
  "name": "Travel policy.pdf",
  "contentType": "application/pdf",
  "sizeBytes": 48213,
  "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "folderPath": ["Policies", "2026"],
  "source": {
    "sourceId": "01a2273d-97a2-7000-9e62-918f72541c90",
    "externalId": "page-4711",
    "url": "https://wiki.example.com/pages/4711",
    "version": "12",
    "modifiedAt": "2026-12-01T08:30:00.000Z"
  }
}
```

| Field | What it does |
| --- | --- |
| `externalId` | Finds the file. 1 to 500 characters, compared exactly. The same id always means the same file, whatever its name or folder. |
| `name` | The file's name, 1 to 255 characters without `/` or `\`. Another name renames the file. When another file has the name already, this one becomes `Travel policy (2).pdf`; it takes the plain name once that is free. |
| `sha256` | Lower-case hex. When the file has these bytes already, nothing is uploaded and no version is added. |
| `folderPath` | Folders from the top. Missing ones are made. Folders go five levels deep: the names past the fourth are joined into one (`E - F - G`). An empty list takes the file out of its folders. Without it, a new file is in no folder and a known one stays where it is. |
| `url` | The original's address, `https` only and without a user name or password. The page links to it. |
| `version`, `modifiedAt` | Which version of the original this is, and when it was changed there (UTC, with `Z`). |
| `description` | Only for an image: what it shows, its searchable text. |

`url` that is left out keeps the address the file has, and `null` clears it. The same goes for `version` and
`modifiedAt` while the bytes are the same; a new version starts without them. Every file of a request has a `source`, or
none has.

## What each answer means

| Answer | What it means | What to do |
| --- | --- | --- |
| 201, `unchanged: true` | The file has these bytes. Its name, folder, address and version were brought up to date. | Nothing. |
| 201, an entry in `uploads` | The bytes are wanted: a new file, a changed one, or one whose earlier upload never arrived. | `PUT` them within 15 minutes, then complete. A later run asks again for one that was missed. |
| 400 `validation_failed` | A field is wrong. `details` names it, such as `body.files.3.source.url`. | Correct that document. Nothing of the request was changed. |
| 401 | The token is wrong, was revoked or has expired. | Make a new one. |
| 403 `forbidden` with `requiredScopes` | The token lacks the scope. | Make a token with `knowledge:write`. |
| 403 `forbidden` | The token's person or role may read here and not write. | See [What you need](#what-you-need). |
| 403 `feature_disabled` | An operator turned this off for now. | Try again later. |
| 404 | The project, the source or the file is not there, or the token may not see it. | Check the ids. A source belongs to one project, or to the organisation. |
| 409 `source_managed` (`details.reason`) | A connection keeps this source, not a script. | Make a source of your own. |
| 413, 415 | The file is too large, or of a type that is not taken. | Leave it out ([sizes and types](knowledge.md#adding-files)). |
| 422 `limit_reached` | `details.limit` names what is full: files, bytes, folders or sources. | Delete what is not needed. |
| 429 | Too many files or requests this hour. | Wait the seconds that `Retry-After` says, then send the same request again. |

A request is done whole or not at all: after a 4xx answer to a push, none of its files was changed.

## Limits

- 20 documents a request, and 600 files an hour for each source. Files whose bytes are here already do not count.
- 240 upload requests an hour, so one run can ask about 4,800 documents an hour.
- 50 sources a project, and 50 for the organisation's own files. 10,000 ids in one `seen` request.
- The limits of all knowledge files hold too ([limits.md](../cloud/limits.md)).

## When documents go away, and changes by hand

- **A document is gone at the source**: `seen` marks its file, which people and agents can still read. To remove the
  copy, `DELETE /api/v1/orgs/:orgId/knowledge-sources/:sourceId/files?externalId=<id>`. A document that comes back is
  current again with the next `seen` or push.
- **Do not send `seen` after a run that stopped half way**: every document it did not reach would be marked.
- **On the page** a file with a source is not renamed, replaced or moved to another project, because the next run would
  undo it. It can be put in a folder, retried and deleted. A deleted one comes back with the next run while its
  document is still sent.
- **Deleting the source** (`DELETE …/knowledge-sources/:sourceId`) keeps its files, as files without a source.
