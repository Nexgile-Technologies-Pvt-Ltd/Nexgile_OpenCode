# Push documents in with a script

A script can keep a project's knowledge files, or the organisation's own, in step with documents that live somewhere
else: a nightly export, a wiki, a shared folder (SRC-1). It runs with an API token, sends only what changed, and each
file keeps the address of its original. This page is for the person who writes that script. The files themselves are
described in [knowledge.md](knowledge.md), tokens in [api-tokens.md](../cloud/api-tokens.md), and the service in the
"Knowledge files" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#knowledge-files).

## What you need

- **An API token with `knowledge:write`.** Add `knowledge:read` if the script also searches or downloads.
  - A *personal token* has your own rights. Make it on your account's page, under **API tokens**. To push to a project you
    need to be its Editor, Admin or Owner.
  - A *service token* is made by an Admin or Owner under the organisation's **Settings, API tokens**. It has its own role
    and keeps working when its maker leaves. To push it needs the role `admin`, which reaches every project's files and
    the organisation's own. An `editor` or `viewer` service token only reads, and only projects that the whole
    organisation sees.
- **The ids** of the organisation and the project. `GET /api/v1/orgs` with the token answers its organisation. For the
  project, sign in to the web app and open `<the app's address>/api/v1/orgs/<organisation id>/spec-projects` in the same
  browser: it lists your projects with their ids. The organisation's own files need no project.
- **An id for each document that never changes**, such as its row or page id. A path works too, but then a moved document
  counts as a new one.

Everyone who sees a project's files sees the ones a script pushed. The permissions a document has at its source are not
taken over: push only what every reader of the project may read. (A
[connected source](knowledge.md#who-reads-the-copies) can take them over.)

## How a run works

[A ready script](#a-ready-script) does all of this for a folder of documents.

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
   with every id. Files that are not named are marked as **withdrawn**. They are not deleted.

For the organisation's own files, leave `/spec-projects/:projectId` out of the paths.

## A ready script

Both scripts push a folder with everything under it, and do the same: they make the source on the first run, send what
changed, and say at the end which documents are gone. The path in the folder is each document's id and its folder on
the page. Take the one you prefer, and change how it finds documents, ids and addresses to fit your own source.

| Variable | What it holds |
| --- | --- |
| `NEXGILE_URL` | The app's address, such as `https://app.example.com`, without a `/` at the end. |
| `NEXGILE_TOKEN` | The API token. Keep it where your other secrets are, not in the script. |
| `NEXGILE_ORG` | The organisation's id. |
| `NEXGILE_PROJECT` | The project's id. Leave it out for the organisation's own files. |
| `SOURCE_NAME` | The source's name on the page. `Handbook` when it is left out. |
| `DOCUMENTS_URL` | Where people open the originals, with a `/` at the end, such as `https://docs.example.com/handbook/`. The path in the folder is added to it. Leave it out when they have no address. |

A run prints one line, such as `50 documents: 3 sent, 47 unchanged, 1 no longer there`. When a document was
[deleted for legal reasons](removed-files.md#delete-for-legal-reasons), it leaves that one out and says how many there were.
An empty file counts as not there: it has nothing to read. A run ends with an error, and marks nothing as gone, when a
document is refused or the folder has no documents. Run it again after that: it sends only what is still missing.

To run it every night at two, put a line like this in the crontab of a machine that sees the documents, with the
variables in a file that only its user can read:

```text
0 2 * * * set -a; . /etc/nexgile-push.env; bash /opt/nexgile/push-folder.sh /srv/handbook
```

### TypeScript: `push-folder.ts`

```ts
// Pushes a folder of documents to Nexgile Knowledge. Run it every night: node push-folder.ts ./handbook
// Needs Node.js 22.18 or later (or Bun), and no package.
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, sep } from 'node:path'

const { NEXGILE_URL, NEXGILE_TOKEN, NEXGILE_ORG, NEXGILE_PROJECT, SOURCE_NAME = 'Handbook', DOCUMENTS_URL } = process.env
const folder = process.argv[2]
if (!NEXGILE_URL || !NEXGILE_TOKEN || !NEXGILE_ORG || !folder) throw new Error('Set NEXGILE_URL, NEXGILE_TOKEN and NEXGILE_ORG, and name a folder')

const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.rtf': 'application/rtf',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.msg': 'application/vnd.ms-outlook',
  '.eml': 'message/rfc822',
  '.vtt': 'text/vtt',
  '.srt': 'application/x-subrip',
  '.vsdx': 'application/vnd.ms-visio.drawing.main+xml',
  '.drawio': 'application/vnd.jgraph.mxfile',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.html': 'text/html',
}

const org = `${NEXGILE_URL}/api/v1/orgs/${NEXGILE_ORG}`
const place = NEXGILE_PROJECT ? `${org}/spec-projects/${NEXGILE_PROJECT}` : org

/**
 * One request with the token. Waits and repeats when the answer is 429. Documents that were deleted for legal reasons are
 * never copied again: the answer is then `{ stayAway }` with their places in the request. Any other refusal ends the run.
 */
async function api(method: string, url: string, body?: unknown): Promise<any> {
  for (;;) {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${NEXGILE_TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (res.status === 429) {
      const seconds = Number(res.headers.get('Retry-After') ?? 60)
      console.log(`Too many requests: waiting ${seconds} s`)
      await new Promise((done) => setTimeout(done, seconds * 1000))
      continue
    }
    if (!res.ok) {
      const text = await res.text()
      if (res.status === 409) {
        const { details } = JSON.parse(text).error
        if (details?.reason === 'deleted_for_legal_reasons') return { stayAway: details.files }
      }
      throw new Error(`${method} ${url}: ${res.status} ${text}`)
    }
    return res.status === 204 ? null : res.json()
  }
}

// The documents: the path in the folder is the id of each
const paths: string[] = []
for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !TYPES[extname(entry.name).toLowerCase()]) continue
  const path = join(entry.parentPath, entry.name)
  // An empty file has nothing to read and would be refused: it counts as not there
  if ((await stat(path)).size > 0) paths.push(path)
}
paths.sort()
// An empty folder is more likely a drive that is not there than a source without documents
if (paths.length === 0) throw new Error(`No documents in ${folder}: nothing was changed`)
const idOf = (path: string) => relative(folder, path).split(sep).join('/')

// 1. The source: made on the first run, found by its name on every later one
const { sources } = await api('GET', `${place}/knowledge-sources`)
const source =
  sources.find((s: any) => s.name.toLowerCase() === SOURCE_NAME.toLowerCase()) ??
  (await api('POST', `${place}/knowledge-sources`, { name: SOURCE_NAME })).source

const count = { sent: 0, unchanged: 0, leftOut: 0 }
for (let at = 0; at < paths.length; at += 20) {
  // 2. Say what there is, 20 documents a request
  let batch = await Promise.all(
    paths.slice(at, at + 20).map(async (path) => {
      const bytes = await readFile(path)
      const id = idOf(path)
      const parents = dirname(id) === '.' ? [] : dirname(id).split('/')
      const file = {
        name: basename(path),
        contentType: TYPES[extname(path).toLowerCase()],
        sizeBytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        folderPath: parents,
        source: {
          sourceId: source.id,
          externalId: id,
          modifiedAt: (await stat(path)).mtime.toISOString(),
          ...(DOCUMENTS_URL ? { url: new URL(id.split('/').map(encodeURIComponent).join('/'), DOCUMENTS_URL).href } : {}),
        },
      }
      return { bytes, file }
    }),
  )
  const push = () => api('POST', `${place}/knowledge`, { files: batch.map((b) => b.file) })
  let answer = await push()
  if (answer.stayAway) {
    const { stayAway } = answer
    batch = batch.filter((_, i) => !stayAway.includes(i))
    count.leftOut += stayAway.length
    if (batch.length === 0) continue
    answer = await push()
  }

  // 3. Send the bytes that are wanted, and say that each upload is complete
  for (const upload of answer.uploads) {
    const { bytes } = batch[answer.files.findIndex((f: any) => f.id === upload.fileId)]
    const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })
    if (!put.ok) throw new Error(`PUT: ${put.status}`)
    await api('POST', `${org}/knowledge/${upload.fileId}/versions/${upload.version}/complete`)
    count.sent++
  }
  count.unchanged += answer.files.filter((f: any) => f.unchanged).length
}

// 4. Every document was read, so the ones that are not named are gone
const seen = await api('POST', `${org}/knowledge-sources/${source.id}/seen`, { externalIds: paths.map(idOf) })
console.log(`${paths.length} documents: ${count.sent} sent, ${count.unchanged} unchanged, ${seen.withdrawn} no longer there${count.leftOut > 0 ? `, ${count.leftOut} deleted here for legal reasons` : ''}`)
```

### Shell: `push-folder.sh`

```bash
#!/usr/bin/env bash
# Pushes a folder of documents to Nexgile Knowledge. Run it every night: bash push-folder.sh ./handbook
# Needs Linux with bash 4.4 or later, curl and jq.
set -euo pipefail

: "${NEXGILE_URL:?}" "${NEXGILE_TOKEN:?}" "${NEXGILE_ORG:?}"
folder=${1:?Name a folder}
folder=${folder%/}
source_name=${SOURCE_NAME:-Handbook}
org="$NEXGILE_URL/api/v1/orgs/$NEXGILE_ORG"
place="$org${NEXGILE_PROJECT:+/spec-projects/$NEXGILE_PROJECT}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# One request with the token: its answer is in $tmp/answer. Waits and repeats when the answer is 429. Returns 1 when
# documents of the request were deleted for legal reasons, which are never copied again; any other refusal ends the run.
# The token goes through a file handle, so it is not in the list of processes.
api() {
  local status wait
  while true; do
    status=$(curl -sS -o "$tmp/answer" -D "$tmp/headers" -w '%{http_code}' \
      -K <(printf 'header = "Authorization: Bearer %s"\n' "$NEXGILE_TOKEN") \
      -X "$1" ${3:+-H 'Content-Type: application/json' --data-binary "@$3"} "$2")
    case $status in
      2*) return ;;
      429)
        wait=$(tr -d '\r' <"$tmp/headers" | awk 'tolower($1) == "retry-after:" { print $2 }')
        echo "Too many requests: waiting ${wait:-60} s"
        sleep "${wait:-60}"
        ;;
      *)
        if [ "$status" = 409 ] && jq -e '.error.details.reason == "deleted_for_legal_reasons"' "$tmp/answer" >"$tmp/reason"; then return 1; fi
        echo "$1 $2: $status $(cat "$tmp/answer")" >&2
        exit 1
        ;;
    esac
  done
}

type_of() {
  case ${1,,} in
    *.pdf) echo application/pdf ;;
    *.docx) echo application/vnd.openxmlformats-officedocument.wordprocessingml.document ;;
    *.pptx) echo application/vnd.openxmlformats-officedocument.presentationml.presentation ;;
    *.xlsx) echo application/vnd.openxmlformats-officedocument.spreadsheetml.sheet ;;
    *.doc) echo application/msword ;;
    *.xls) echo application/vnd.ms-excel ;;
    *.ppt) echo application/vnd.ms-powerpoint ;;
    *.rtf) echo application/rtf ;;
    *.odt) echo application/vnd.oasis.opendocument.text ;;
    *.ods) echo application/vnd.oasis.opendocument.spreadsheet ;;
    *.odp) echo application/vnd.oasis.opendocument.presentation ;;
    *.msg) echo application/vnd.ms-outlook ;;
    *.eml) echo message/rfc822 ;;
    *.vtt) echo text/vtt ;;
    *.srt) echo application/x-subrip ;;
    *.vsdx) echo application/vnd.ms-visio.drawing.main+xml ;;
    *.drawio) echo application/vnd.jgraph.mxfile ;;
    *.csv) echo text/csv ;;
    *.md) echo text/markdown ;;
    *.txt) echo text/plain ;;
    *.html) echo text/html ;;
  esac
}

# The documents: the path in the folder is the id of each. An empty file has nothing to read and would be refused: it
# counts as not there
paths=()
while IFS= read -r -d '' path; do
  if [ -n "$(type_of "$path")" ]; then paths+=("$path"); fi
done < <(find "$folder" -type f -size +0c -print0 | sort -z)
# An empty folder is more likely a drive that is not there than a source without documents
if [ ${#paths[@]} -eq 0 ]; then
  echo "No documents in $folder: nothing was changed" >&2
  exit 1
fi

# 1. The source: made on the first run, found by its name on every later one
source_id() { jq -r --arg name "$source_name" '[.sources[] | select((.name | ascii_downcase) == ($name | ascii_downcase)) | .id][0] // empty' "$tmp/answer"; }
api GET "$place/knowledge-sources"
source=$(source_id)
if [ -z "$source" ]; then
  jq -n --arg name "$source_name" '{name: $name}' >"$tmp/body"
  api POST "$place/knowledge-sources" "$tmp/body"
  source=$(jq -r .source.id "$tmp/answer")
fi

sent=0
unchanged=0
left_out=0
: >"$tmp/all"
for ((at = 0; at < ${#paths[@]}; at += 20)); do
  # 2. Say what there is, 20 documents a request
  batch=("${paths[@]:at:20}")
  : >"$tmp/files"
  for path in "${batch[@]}"; do
    jq -n --arg id "${path#"$folder"/}" --arg type "$(type_of "$path")" --arg source "$source" --arg base "${DOCUMENTS_URL:-}" \
      --argjson size "$(wc -c <"$path")" --arg sha256 "$(sha256sum <"$path" | cut -d' ' -f1)" \
      --arg modified "$(date -u -r "$path" +%Y-%m-%dT%H:%M:%SZ)" '
      ($id | split("/")) as $parts
      | {
          name: $parts[-1], contentType: $type, sizeBytes: $size, sha256: $sha256, folderPath: $parts[:-1],
          source: ({ sourceId: $source, externalId: $id, modifiedAt: $modified }
            + if $base == "" then {} else { url: ($base + ($parts | map(@uri) | join("/"))) } end)
        }' >>"$tmp/files"
  done
  cat "$tmp/files" >>"$tmp/all"
  jq -s '{files: .}' "$tmp/files" >"$tmp/body"
  if ! api POST "$place/knowledge" "$tmp/body"; then
    # The answer names the places of those that stay away: send the rest
    mapfile -t stay_away < <(jq -r '.error.details.files[]' "$tmp/answer")
    for i in "${stay_away[@]}"; do unset "batch[$i]"; done
    left_out=$((left_out + ${#stay_away[@]}))
    if [ ${#batch[@]} -eq 0 ]; then continue; fi
    batch=("${batch[@]}")
    jq --slurpfile answer "$tmp/answer" '.files |= [to_entries[] | select(.key as $i | $answer[0].error.details.files | index($i) | not) | .value]' "$tmp/body" >"$tmp/rest"
    api POST "$place/knowledge" "$tmp/rest"
  fi
  cp "$tmp/answer" "$tmp/push"
  unchanged=$((unchanged + $(jq '[.files[] | select(.unchanged)] | length' "$tmp/push")))

  # 3. Send the bytes that are wanted, and say that each upload is complete
  for ((i = 0; i < $(jq '.uploads | length' "$tmp/push"); i++)); do
    jq --argjson i "$i" '.uploads[$i]' "$tmp/push" >"$tmp/upload"
    file=$(jq -r .fileId "$tmp/upload")
    path=${batch[$(jq --arg file "$file" '[.files[].id] | index($file)' "$tmp/push")]}
    jq -r '.headers | to_entries[] | "\(.key): \(.value)"' "$tmp/upload" >"$tmp/upload-headers"
    curl -sS --fail -o /dev/null -X PUT -H "@$tmp/upload-headers" --data-binary "@$path" "$(jq -r .url "$tmp/upload")"
    api POST "$org/knowledge/$file/versions/$(jq .version "$tmp/upload")/complete"
    sent=$((sent + 1))
  done
done

# 4. Every document was read, so the ones that are not named are gone
jq -s '{externalIds: map(.source.externalId)}' "$tmp/all" >"$tmp/body"
api POST "$org/knowledge-sources/$source/seen" "$tmp/body"
echo "${#paths[@]} documents: $sent sent, $unchanged unchanged, $(jq .withdrawn "$tmp/answer") no longer there$([ "$left_out" -eq 0 ] || echo ", $left_out deleted here for legal reasons")"
```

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
| 409 `deleted_for_legal_reasons` (`details.reason`) | An Owner or Admin of the organisation [deleted these documents for legal reasons](removed-files.md#delete-for-legal-reasons). They are never copied again. `details.files` has their places in the request, from 0. | Send the request again without them. Delete them where they come from too. |
| 409 `source_managed` (`details.reason`) | A connection keeps this source, not a script. | Make a source of your own. |
| 409 `source_not_synced` (`details.reason`) | **Sync now**, `syncEveryMinutes` and `deleteAfterDays` are for a connection's source. | Run the script instead. |
| 413, 415 | The file is too large, or of a type that is not taken. | Leave it out ([sizes and types](knowledge.md#adding-files)). |
| 422 `limit_reached` | `details.limit` names what is full: files, bytes, folders or sources. | Delete what is not needed. |
| 429 | Too many files or requests this hour. | Wait the seconds that `Retry-After` says, then send the same request again. |

A request is done whole or not at all: after a 4xx answer to a push, none of its files was changed.

## Personal data

Each document is looked at for personal data before anyone can read it, by the organisation's rules
([personal-data.md](personal-data.md)). A script has nobody to ask:

- a kind under **Ask the person** or **Refuse**: the file shows **Refused** in the list with the kinds that were found, and
  its bytes are deleted. The next run does not send the same bytes again while the rules stay as they are. When the rules
  change, or the document does, it is asked for again.
- a kind under **Always hide**: the file is stored with the values hidden. The next run finds the original unchanged by its
  checksum and sends nothing.

A complete run therefore still ends well: `POST …/complete` answers as for any file, and `GET …/knowledge/:fileId` says
`refused` afterwards, with `personalData` holding the kinds and their numbers. A note that is made with a token
(`POST …/knowledge/notes`) answers 422 `personal_data_refused` instead, with `details.found`; `keepPersonalData`, the
reason a person gives, does not count there.

If an organisation synchronises customer lists on purpose, an Owner sets those kinds to **Always hide** or **Don't look for
them** first.

## Limits

- 20 documents a request, and 600 files an hour for each source. Files whose bytes are here already do not count.
- 240 upload requests an hour, at most 120 of them in a minute, so one run can ask about 4,800 documents an hour.
- 50 sources a project, and 50 for the organisation's own files. 10,000 ids in one `seen` request.
- The limits of all knowledge files hold too ([limits.md](../cloud/limits.md)).

## What people and agents see

- **On the Knowledge page**, a file with a source says "From Company handbook, changed there on 1 Dec 2026, 08:30", with
  **Open the original**, which opens the address in a new tab without telling that site where the person came from.
  Only an `https` address is a link. A search result says it too.
- **How much its files count** when another one says something else: **Working material** at first. An Owner or Admin of the
  organisation changes that on the Knowledge page under **Filled by a program**, never the script
  ([knowledge.md](knowledge.md#how-much-a-source-counts)).
- **Agents** get the source's name and the original's address with each passage and file
  ([knowledge.md](knowledge.md#what-agents-can-see)), so an answer can point to the original. An address that holds
  something shaped like a secret, such as a signed link, is left out there and in search results. The file's row on
  the page still links to it, so better push addresses without one.

## When documents go away, and changes by hand

- **A document is gone at the source**: `seen` marks its file as withdrawn. It does not count any more, but can still be found and read
  ([knowledge.md](knowledge.md#withdrawn-files)); a document that is named again counts again. To remove the
  copy, `DELETE /api/v1/orgs/:orgId/knowledge-sources/:sourceId/files?externalId=<id>`. A document that comes back is
  current again with the next `seen` or push. What quotes such a file keeps the words; the way to take them out too is
  [Delete for legal reasons](removed-files.md).
- **The source's row** under **Filled by a program** on the Knowledge page says when the last `seen` came, and how many files
  are no longer at the source: look there when you want to know whether the script still runs.
- **Do not send `seen` after a run that stopped half way**: every document it did not reach would be marked.
- **On the page** a file with a source is not renamed, replaced or moved to another project, because the next run would
  undo it. It can be put in a folder, retried and deleted. A deleted one comes back with the next run while its
  document is still sent.
- **Deleting the source** (`DELETE …/knowledge-sources/:sourceId`) keeps its files, as files without a source.

## Who reads the copy

A script says nothing about readers, so everyone who sees the project's files sees what it pushed. A
[connected source](knowledge.md#who-reads-the-copies) with **The same people as in SharePoint** (or Google Drive, or Confluence) asks there who can open each
file, and so does a thread that was saved from Slack or Microsoft Teams. This table is what each kind of permission does here (SRC-7). The code has the same table, and a test compares both.

| What the source says | Where | Who reads the copy here |
| --- | --- | --- |
| A person | All | The person who has the same address here and has confirmed it. |
| A guest | SharePoint, Google Drive, Confluence, Slack, Microsoft Teams | The guest, once they have an account here with the same address. |
| A group | All but Slack and Microsoft Teams | The people in it. They are read once for all files of a source, and again at least every 24 hours. |
| A group in a group | All but Confluence Cloud, Slack and Microsoft Teams | The people of both, at most 10 levels deep and 50,000 people. Beyond that, and when groups are in each other in a ring, nobody reads the file. |
| A group that a rule fills (dynamic group) | SharePoint, Google Drive | Who is in it today. It is read again at least every 24 hours. |
| The owners of a group | SharePoint | Nobody by this alone. An owner who is also a member comes in with the members. |
| A link for certain people | SharePoint | These people. |
| A link for people in the company | SharePoint, Google Drive | Every member of the company in Microsoft 365, or of the domain in Google Workspace, who has an account here. Guests do not come in. |
| The whole company as a member of a group | Google Drive | Every member of the company in Google Workspace who has an account here. Guests do not come in. |
| A target audience | Google Drive | Nobody by this alone, because Google does not tell who is in it. The file keeps its other readers. |
| A link for anyone who has it | SharePoint, Google Drive | Nobody by the link, because it is not a list of people. The file keeps its other readers. |
| A link for people who have access already | SharePoint | Nobody by the link. The file keeps its other readers. |
| "Everyone except external users" | SharePoint | Every member of the company in Microsoft 365 who has an account here. Guests do not come in. |
| "Everyone" and "All users" | SharePoint | The same. Guests do not come in by this either. |
| Access to the name of a folder only (limited access), or to a published page | Google Drive | Nobody by this alone. |
| An app or a system account | SharePoint, Google Drive, Slack | Nobody. |
| Access without an account (anonymous access) | Confluence | Every member of the project. Everyone in the organisation, when the file is one of the organisation. We open the space without signing in to see whether it is so. |
| "All Confluence users" | Confluence Cloud | Every person with access to the Confluence site who has an account here. |
| "All Confluence admins" and project admins of Jira | Confluence Cloud | Nobody by this alone. |
| "Everyone", "Authenticated Users" and "Domain Users" of Windows | SharePoint Server, file share | Every account of the company in Active Directory that is not turned off and has an account here with the same address. |
| A group or an account of the server itself, such as Administrators, Users or SYSTEM | SharePoint Server, file share | Nobody by this alone, because Active Directory does not say who is in it. |
| A denial | File share | The people it names do not come in by the entries after it, as in Windows. When we cannot tell who they are, nobody comes in by those. |
| The members of a channel | Slack, Microsoft Teams | The people in the channel of the thread, guests too. They are read once for all threads of the channel, and again at least every 24 hours. |
| A public channel | Slack | Also every full member of the workspace who has an account here, because each of them may open the channel. Guests come in only as members of it. |
| A person of another company in a shared channel | Slack, Microsoft Teams | Nobody by this alone, because their workspace or tenant is not the one that is connected. |
| Anything else | All | Nobody reads the file. An Admin finds it under "Files nobody can read". |

Some things that this table means in practice:

- **A person is found by their address**, which they have confirmed here. Who has no account in this organisation reads nothing
  here, whatever they may open there.
- **A link for people in the company** opens a file in Microsoft 365 and Google Drive only for who has the link. Here nobody has links, so every member
  of the company finds the file. Is that too many? Remove the link there, or choose the people yourself.
- **"Every member of the company"** needs one more right of the connection, `User.Read.All` in SharePoint, `Users > Read` in Google
  Workspace and `read:content-details:confluence` in Confluence Cloud. Without it these rows let nobody in, and everything else works.
- **A file with no reader left is closed**, never opened to all. An Owner or Admin finds it under **Settings**,
  **Files nobody can read**, with the reason.
