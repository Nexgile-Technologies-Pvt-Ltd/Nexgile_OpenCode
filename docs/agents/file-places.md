# Files in ServiceNow, in SharePoint and on a server

This page says how an agent and a workflow fetch a file that stands beside a record of ServiceNow, in a folder of SharePoint or on a server that speaks SFTP, and how they put one there. All three take the same calls. For a system with a REST interface of its own, see [the files of HTTP](http.md#files).

A file that goes out passes everything that every other action passes: the policies, the limits, the approval of a person, the [content rules](content-rules.md) and the record. A file in which a rule would hide something is not sent, or a person decides, as [the rules of files](files.md#files-that-go-to-a-system-and-that-come-from-one) say.

Files need `files` among the `features` of the area ([files.md](files.md)).

## The calls

| Call | It | ServiceNow | SharePoint | SFTP |
| --- | --- | --- | --- | --- |
| `files_in` | lists the files of a place, the newest first | of a record | of a folder | of a folder |
| `fetch` | fetches one file | yes | yes | yes |
| `put` | puts a file there | yes | yes | yes |
| `make_folder` | makes a folder, and the folders above it | no | yes | yes |
| `remove_file` | takes a file away, never a folder | yes | yes | yes |

`files_in` and `fetch` stand in a read, the other three in an action.

```yaml
# ontology/reads/last-contract.yaml, shortened
connection: contracts            # of the kind sharepoint
call: { fetch: "Contracts/${input.supplier}/Contract.pdf" }
output:
  type: object
  properties:
    file: { type: string, title: The contract, format: file, types: [application/pdf], max_bytes: 25000000 }
    name: { type: string, title: Its name }
  required: [file, name]
```

```yaml
# ontology/actions/add-to-ticket.yaml, shortened
connection: tickets              # of the kind servicenow
call:
  put: "${input.comparison}"     # a field of the input with "format: file"
  into: { table: incident, record: "${input.ticket}" }
  name: "Comparison ${input.supplier}.docx"
  when_there: both
key_sent_as: none
check: { read: look-at-ticket, with: { ticket: "${input.ticket}", name: "Comparison" }, expect: "len(${output}) > 0" }
```

- **A place** is a folder, `Claims/2026`, or a record of ServiceNow, `{ table, record }`. `record` is the `sys_id`, not the number that people see: read it first with a [read of the table](servicenow.md#a-read). `/` is the folder that the settings of the connection name. Nothing outside of it can be reached.
- **A folder that is not there** gives an empty list in `files_in`. `put` makes it.
- **A value inside a path names one folder.** A supplier who is called `A/B` ends the call, so that nobody's file lands in the folder of the supplier `A`. A value that stands alone, `into: "${input.folder}"`, may name several.
- **`fetch` and `remove_file`** take the `id` that a list or an action gave, or the path of the file in a folder. Beside a record the name is enough too, and then it is the newest file with that name. For ServiceNow, `from` names the record: a file of another record is as one that is not there.
- **`named`** looks for a name. `*` stands for any signs, and small and capital letters are the same.
- **`limit`** is at most 50. When there are more files, the answer is marked as "there are more".

**The output** takes what it needs of these fields:

| Field | A read | An action | |
| --- | --- | --- | --- |
| `file` | yes | | The file itself, with `format: file`. In a list, every file is fetched with it, so ask for it only with a small `limit` |
| `id`, `name` | yes | yes | The number over there, and the name over there |
| `size`, `sha256` | yes | yes | `sha256` only when the bytes were fetched or sent |
| `folder` | yes | yes | Not in ServiceNow |
| `address` | yes | yes | Where a person opens it. Not over SFTP |
| `type`, `changed_at` | yes | | |
| `version` | yes | yes | In SharePoint |
| `whole` | yes | | `false`: somebody over there [still writes it](#a-file-that-is-still-being-written). In ServiceNow and in SharePoint it is always `true` |
| `is_new` | | yes | `false`: the same file was there already |

`types` and `max_bytes` of the field hold for a file that comes. Without `max_bytes` it is 25 MB, and it is never more than [as much as the area takes](files.md#how-large-files-can-be): 50 MB until somebody changes it. Large files go part by part in both directions and do not fill the memory of the Runtime.

## A name that is there already

`when_there` says what happens then.

| `when_there` | It | ServiceNow | SharePoint | SFTP |
| --- | --- | --- | --- | --- |
| `refuse` | sends nothing, and the step ends with the code `exists`. So it is without `when_there` | yes | yes | yes |
| `rename` | calls the new one `Contract (2).pdf` | yes | yes | yes |
| `replace` | puts it in the place of the other. SharePoint keeps that one as an older version, a server does not | no | yes | yes |
| `both` | puts it beside the other, with the same name | yes | no | no |

**The same file is never put there twice.** None of these systems takes a key with a file, so `key_sent_as` is `none`, and the Runtime knows a file by its name and its bytes. When the very same file is there already, nothing is sent and the step says so. After a broken line, a stop of the Runtime or a second start of the same step, it looks there first.

## Names

A sign that the system does not take becomes `_`, and a note in the record says so. The step gives the name that the file has over there.

| | Signs that it does not take | Longest name |
| --- | --- | --- |
| ServiceNow | none | 100 characters |
| SharePoint | `" * : < > ? \|` and names such as `CON`, `.lock` or `~$…`. No point and no space at the end | 255 characters |
| SFTP | none | 255 bytes |

In all three, `/`, `\` and signs that nobody sees become `_`. A name that is too long loses letters before its ending.

## ServiceNow

The files of a record go over the [Attachment API](https://www.servicenow.com/docs/r/zurich/api-reference/rest-apis/c_AttachmentAPI.html) (read on 28 December 2026). The connection is the one of [servicenow.md](servicenow.md#connect-an-instance), and there is nothing to add. The account needs the right to read the record, and to write it for `put` and `remove_file`.

- ServiceNow itself says how large a file may be (`com.glide.attachment.max_size`) and which endings it takes (`glide.attachment.extensions`). What it refuses is said in the step.
- The Runtime asks for the digest of the file that arrived. An instance that gives none, or not yet, is asked for the bytes instead.

## SharePoint

Files are put and fetched with the account of the person for whom the agent works, as [the documents are read](sharepoint.md). So `access: person` is needed, and a workflow that starts by itself, at a time or by an event, has no person: a step of it cannot use this connection. One account for a program is the work of another task ([#2012](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2012)).

Write the folder into the settings of the connection, below which all files stay:

```yaml
contracts:
  kind: sharepoint
  settings:
    sites: [https://example.sharepoint.com/sites/legal]
    files:
      folder: https://example.sharepoint.com/sites/legal/Shared%20Documents/Claims
      may_write: true            # without it, files are only listed and fetched
    sign_in:
      person:
        authorize_url: https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/authorize
        token_url: https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/token
        client_id: <id of the application>
        scope: offline_access Sites.ReadWrite.All
        client_in: body
  secret: { env: CONTRACTS_CLIENT }
```

- `folder` is a library, `…/Shared%20Documents`, or a folder in one. It is in one of the `sites`. Copy the address out of the browser and leave out `/Forms/AllItems.aspx`.
- To write, the application at Microsoft needs the **delegated** permission `Sites.ReadWrite.All` or `Files.ReadWrite.All`. The person still gets no more rights than they have. Without `may_write`, a scope that could write is refused.
- A file goes up in parts of 5 MB ([Microsoft Graph](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession), read on 28 December 2026). It stands in the folder only when the last part is there, so nobody finds half a file.
- SharePoint writes the fields of a library into Word, Excel and PowerPoint files that arrive. Such a file has other bytes there than here, and a note says so.
- A file that somebody has open or has checked out is not replaced. The case [waits until they are done](gateway.md#when-somebody-has-it-open), for a day at most.

## SFTP

A server that takes and gives files over SSH, as banks, printers and old systems have it. In the area:

```yaml
archive:
  kind: sftp
  settings:
    host: sftp.example.com
    port: 22                     # without it, 22
    user: nexgile
    host_key: "SHA256:<43 signs>"
    sign_in: key                 # or password, which it is without this line
    folder: /claims
    may_write: true              # without it, files are only listed and fetched
    at_once: 4                   # calls at the same time; without it, 4
    done_sign: "{name}.ok"       # the three below: see "A file that is still being written"
    unfinished: [.part, .writing]
    quiet_seconds: 120
  secret: { file: /run/secrets/archive-key }
```

| Setting | What it says |
| --- | --- |
| `host_key` | The fingerprint of the key of the server. Whoever runs the server knows it: `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` prints it. Without it nobody could tell the server from another machine that answers in its place, so it is needed. While a server changes its key, `next_host_key` holds the new one beside the old one |
| `sign_in`, `secret` | With `password`, the secret is the password. With `key`, it is the private key as `ssh-keygen` or `openssl` writes it: OpenSSH, PEM or PKCS#8. For a key with a password of its own, the secret is `{ "private_key": "…", "private_key_password": "…" }` |
| `folder` | All files stay below it, also when a link on the server leads elsewhere: such a file is not fetched, and nothing is put there. It has to be there already |

- **A file appears whole.** It arrives as `.nexgile-<16 signs>.part` and gets its name when all bytes are there. So a program that looks into the folder never takes half a file. When the Runtime stops for good in the middle, such a file can stay: it is of no use and can go.
- **To replace a file**, OpenSSH puts the new one in its place in one step. A server that cannot do that gets the old one named `….old` for a moment, and the next try sets it back when the line broke there.
- The line goes straight to the server, as the one to a [database](databases.md) does. The proxy of the setting `network` is only for HTTP.
- The commands of SSH are not used: there is no shell, no `scp` and no port that is passed on.

### A file that is still being written

A bank, a cash register or an old system for orders often writes a file part by part in its place. For 40 MB over a slow line that takes minutes. A server for SFTP shows such a file from its first byte on, with the size of that moment, and says nowhere that more is coming. Whoever fetches it then gets the first 600 of 1,000 payments, and nothing looks wrong. So a file is taken only when it is whole.

**Without any setting, the Runtime looks twice.** A file that was changed in the last ten minutes is looked at again after three seconds, and every file once more when its last byte has come. When its size or its time has changed, nothing of it is used.

**Better is what the two sides agree.** Ask whoever writes the files what they do, and say it in the settings of the connection:

| Setting | What it says | When it is right |
| --- | --- | --- |
| `done_sign` | The name of a second file that comes behind the first one and says that it is whole. `{name}.ok` is `payments.csv.ok` for `payments.csv`, and `{stem}.ok` is `payments.ok` | Always, when the other side can do it. It is the only way that also notices a program that broke off in the middle |
| `unfinished` | The endings that a file has until it is whole. Without this setting, these are `.filepart`, `.part`, `.partial` and `.tmp`. An empty list, `[]`, means that there are none | When the other side gives a file its right name at the end, as most programs for SFTP can |
| `quiet_seconds` | For so many seconds nobody may have changed a file, 5 to 86,400 | When the other side can do neither. Take more than the longest break that it makes. The clocks of the two machines should not differ by more |

**What happens with a file that is not whole:**

- **`fetch` waits.** The step has not failed: the case asks again after some seconds, then every minute, and after an hour every 2.5 to 5 minutes, for 7 days at most. That uses up none of the tries of `retry`. The page of the run says what it waits for. A `deadline` of the workflow makes the wait shorter.
- **`files_in` leaves it out**, and a note of the step names it with its reason. A workflow that goes over all files of a folder takes the others, and this one the next time. A list with the field `file` leaves out an empty file in the same way, so one that somebody has forgotten there holds up none of the others.
- **With the field `whole` in the output**, a list without `file` shows it too, with `whole: false`. Without `whole` and `file`, a list goes only by what the settings say, and does not look twice.

**The sign of a file** is in no list, and it goes together with its file: `remove_file` takes the sign away first and then the file. A sign that stays alone would say of the next file with this name that it is whole from its first byte on. For the same reason a sign that is older than its file counts as none. When `{stem}.ok` belongs to `payments.csv` and `payments.pdf`, it goes with the last of the two.

**A file that is put there** gets its sign too, after its own name, and it is an empty file. So the other side can wait for it in the same way, and a package needs no action of its own for that.

Two things stay open. Without any of the settings, a program that stands still for longer than three seconds while the Runtime looks, and that writes nothing until the last byte was fetched, is not noticed. Neither is one that has died in the middle.

## A file that has changed since

A workflow fetches `payments.csv`, books what is in it, and takes the file away. Meanwhile the bank has put the next `payments.csv` there, or a colleague has written one line more into the document. Nobody has read that, and with the removal it would be gone. So the Runtime remembers what was in each file when the run read it or put it there, and looks again before it does anything that loses a content:

| Call | Before it, the Runtime looks | When something else is there now |
| --- | --- | --- |
| `remove_file` | Always | Nothing is taken away |
| `put` with `when_there: replace` | When a file with this name is there | Nothing is put there, and the file stays as it is |
| `put` with `rename`, `both` or `stop` | Not needed: these lose nothing | |

**How a package names the file makes no difference**: by the `id` of a list, or by its path from the input. The read needs no `object`, and there is nothing to set. What counts is the content: a file with the same bytes and another date is the same file. It goes by what the run has read or put there, and only when it has done neither by what a list has shown.

**The step is refused with `data_changed`.** After it, the workflow goes on as after [any other change](observations.md): when the run has changed nothing outside since the read, it reads again by itself and decides anew. Otherwise `on_failure` is asked. When the removal is the last step, and everything is booked already, `on_failure: continue` is right: the file that is there now stays for the next run.

```yaml
# the end of a workflow that collects files, shortened
- { id: take, title: Take it away, kind: action, action: take-payment, with: { name: "${input.name}" }, on_failure: continue }
```

- **When an action is taken back** (`undo`), the same holds. A document that the run has put there, and in which somebody has written since, stays. The record of the run says why.
- **After a lost answer** the Runtime looks whether the removal has happened. When another file has the name now, it has, and a note says that the other file stays.
- **SharePoint** looks once more itself: the removal carries the version of the file ([`if-match`](https://learn.microsoft.com/en-us/graph/api/driveitem-delete?view=graph-rest-1.0), read on 1 January 2027), so there is no moment in between. What counts as a change is the [`cTag`](https://learn.microsoft.com/en-us/graph/api/resources/driveitem?view=graph-rest-1.0) of the file. A new column or a new right does not change it. In a file of Word, Excel or PowerPoint it can: SharePoint writes some columns into the file itself. Then its bytes are others, and the step reads again.
- **ServiceNow** never changes a file beside a record: one with the same name is another file with another number. So a removal by the number means exactly this file, and a removal by the name is refused when a newer one has come.
- **A server for SFTP** knows no version. The Runtime goes by the size and the time of the file, and reads its bytes again when only the time is different. Two things stay open there: the time has whole seconds, so another file of the same size in the same second looks the same. And between the last look and the removal there are some milliseconds in which nobody notices a change, because the protocol has no removal under a condition. Whoever must rule that out lets the other side give each file a name of its own.

The Runtime keeps this with the run, for as long as the run is there, and it goes with the [personal data of the case](personal-data.md). It is a digest of the name, and of the bytes or the version, never the name or the content itself. A file that the run has never met is taken away as the package says: then nobody claims to have read it. What another run has read does not count, unless one has started the other.

## In the kits

```ts
const putComparison = action('put-comparison', {
  connection: 'contracts',
  call: ({ input }) => ({ put: input.comparison, into: input.folder, whenThere: 'rename' }),
  input: { folder: text(), comparison: file() },
  keySentAs: 'none',
  // …
})
```

```python
put_comparison = action(
    "put-comparison",
    connection=contracts,
    call=call.put(lambda c: c.input.comparison, lambda c: c.input.folder, when_there="rename"),
    input={"folder": data.text(), "comparison": data.file()},
    key_sent_as="none",
    # …
)
```

Python has `call.files`, `call.fetch`, `call.put`, `call.make_folder`, `call.remove_file`, and `call.record(table, id)` for a place in ServiceNow.

## Try it

- **The test of a connection** ([connections.md](connections.md#the-test)) signs in and lists the folder. It puts nothing there.
- **The tests of a package** have the files of SharePoint and of a server [in the test itself](tests.md#files-that-stand-somewhere), and need no server.
- The example package [`contract-changes`](../../packages/agent-spec/fixtures/v1/contract-changes) uses all three: it fetches the last contract from SharePoint, compares it with the new one, puts the comparison into a folder and beside the ticket, and hands the contract to the archive.
- `bun infra/dev/fake-sftp.ts` is [a made-up server for SFTP](local-stack.md#a-server-for-files) on this machine.

**What was tried.** SFTP was tried against OpenSSH 9 with passwords, RSA, ECDSA and Ed25519 keys and files of up to 50 MB. ServiceNow and SharePoint were tried with made-up services that follow the pages of their makers, and not yet with a real account.

## What is not there

- Files of other places have a connector or a task of their own: a system of [the catalogue](ready-connections.md), [Google Drive](google-workspace.md), and what has a REST interface over [HTTP](http.md#files).
- A folder is never taken away, and a file is never moved: fetch it, put it there, take the old one away.
- FTP and FTPS are not spoken: they are no part of SSH, and FTP sends passwords that everybody on the line can read.
