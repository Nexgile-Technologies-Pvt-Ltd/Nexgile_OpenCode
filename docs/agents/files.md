# Files

A run can begin with a file: an invoice as a PDF, a photo of a damaged parcel, a table. The file comes in first and gets a number. The Runtime looks into it, and then a start names the number in its input. An agent [reads its text](agent-step.md#a-file-in-the-input), also when it is [a scan or a photo](#scans-and-photos), and a person can open it wherever the case names it.

This is a [new part of an area](runtime.md#new-parts-of-an-area): it is there when an administrator has [turned it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings of the area have `features: [files]`. Without it, there is nothing at the addresses for handing in files, and a field with `format: file` takes any text, as before.

The code is `packages/agent-runtime/src/files`, for scans and photos `packages/agent-runtime/src/recognition` with `packages/text-recognition`, and the routes stand in `apps/agent-runtime/src/routes/files.ts`.

## A field for a file

```yaml
input:
  type: object
  properties:
    invoice: { type: string, format: file, title: Invoice, types: [application/pdf, "image/*"], max_bytes: 10000000 }
    papers: { type: array, maxItems: 30, items: { type: string, format: file } }
  required: [invoice]
```

| In the field | Meaning |
| --- | --- |
| `types` | The kinds that are taken, as media types; `image/*` takes every picture. Without it, every file that holds no program is taken |
| `max_bytes` | The largest file, up to 104857600 (100 MB). Without it 25 MB, or as much as the area takes when that is more than 50 MB. [The area](#how-large-files-can-be) has the last word: a field never gets a larger file than the area takes, which is 50 MB until somebody changes it |

What a file is, the Runtime finds in its content. Neither its name nor what the sender says about it counts: a program that is called `invoice.pdf` is refused as a program, and a PDF without an ending is a PDF. A drawing (SVG) and a web page can hold a program, so `image/*` does not take a drawing; name `image/svg+xml` when you want one. A file that is two kinds at once, such as a PDF that is a ZIP too, is always refused, because two programs would read two different things in it.

## Hand in a file

```sh
FILE=$(curl -X POST "$RUNTIME/api/v1/areas/finance/files?name=invoice.pdf" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/octet-stream" --data-binary @invoice.pdf | jq -r .id)
curl -X POST "$RUNTIME/api/v1/areas/finance/workflows/refund/runs" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d "{ \"input\": { \"invoice\": \"$FILE\" } }"
```

Who may start something in the area may hand in files: an operator, a builder, a person with a role that [a start is open to](starts.md#for-people-who-are-no-operators), and whoever may [talk with an agent](conversations.md#files-in-a-message). A file belongs to who handed it in. Nobody else can begin a run with it, and nobody else hears that it is there.

| Request, below `/api/v1/areas/<area>/files` | What it does |
| --- | --- |
| `POST ?name=…` | Takes in a file, or its first bytes. The body is the file itself. `size` is that of the whole file, when not all of it comes at once, and `digest` its SHA-256: when something else arrives, it is refused |
| `PATCH /<file>?from=…` | Takes the bytes that begin at this place |
| `GET /<file>` | What the file is, and how much of it is here |
| `GET /<file>/content` | The file itself, to be saved |
| `DELETE /<file>` | Deletes a file that no run has begun with |

**Over a line that breaks.** Begin with `size` and no bytes, and send the file in pieces. Everything that has arrived stays, also when the line breaks in the middle of a piece or the program stops. `GET` says as `received` how much is here, and `PATCH` goes on there. A piece that is sent twice is no harm; one that leaves a gap is refused with `other_place`, and the answer says where to go on.

The answer to the last bytes waits up to ten seconds for the look into the file:

| Field | Meaning |
| --- | --- |
| `id` | The number for the input of the start |
| `state` | `coming`: not all of it is here. `waiting`: all of it is here, and nobody has looked into it yet. `ready`: a run can begin with it. `refused`: nobody gets it, and its bytes are deleted |
| `type` | What it is, by its content |
| `problem` | Why it was refused: `virus`, `two_kinds`, `changed` (another digest than you said), `not_looked_at`, `not_taken` (the program for viruses does not take it) or `lost`, each with a sentence |
| `hasPassword` | A password is needed to open it. It is taken all the same. [Somebody types the password in](locked-files.md), or nobody reads it |
| `lock` | `null` for a file that came without a password. Else whether it is `closed`, `partly` or `open`, how it was opened, and whether you may open it ([locked-files.md](locked-files.md#for-programs)) |
| `lookedBy` | The program that found no virus in it. Null: nobody has looked for viruses |
| `until` | When it is deleted if no run begins with it. Null: a run has |

| `error.reason` | Status | What to do |
| --- | --- | --- |
| `file_empty`, `file_name` | 400 | Send a file with something in it, under a name that is one |
| `file_too_large` | 413 | It has more than [the area takes](#how-large-files-can-be), which is 50 MB until somebody changes it. Send less |
| `more_than_said` | 400 | More bytes came than `size` said. Begin with a new file |
| `other_place` | 409 | Go on at `received` |
| `area_full` | 409 | The files of the area take [all the room](#how-much-room-they-take) that its settings give them |
| `too_many_files` | 429 | You have 200 files or 2 GB here that no run has begun with. Start the runs, or delete some |
| `file_used` | 409 | A run has begun with it, so it belongs to its case now |
| `file_not_ready` | 409 | Nobody has looked into it yet, or it was refused |
| `file_lost` | 404 | Its bytes are not in the object store any more. Whoever runs the Runtime can look in the backup |

## How large files can be

An area takes files of up to 50 MB. An administrator changes that on the page **Files**, in the card **How much this area takes**, or you write it into the settings file:

```yaml
areas:
  engineering:
    features: [files]
    fileSizes: { file: 100, start: 500 }   # in MB
```

| | Without it | The most | Meaning |
| --- | --- | --- | --- |
| `file` | 50 | 100 | One file, wherever it comes from: a form, a program, an event, a system, an agent of another company |
| `start` | Nobody counts; 500 where `file` is more than 50 | 500 | All files of one start together. It is at least `file` |

What stands in the settings file is the most that a person can choose on the page. A change holds within five seconds for every file that comes from then on, needs no second administrator, and stands in the record of the area. Files that are here stay. A field of a form asks for less with [`max_bytes`](#a-field-for-a-file), and never gets more. An area that says nothing refuses 51 MB as it always did.

A larger file is handed in [by a link](#a-link-to-a-larger-file).

[Files of connected systems](#how-large-they-can-be) go up to 100 MB too, where the system takes that much.

**What stays at 50 MB:** a file in an [answer to a question](approvals.md), and a file that the Runtime [makes itself](written-files.md). **What stays at 25 MB:** what comes in by a [chat program](conversations.md).

### What it takes to read one

The Runtime never has a large file in its memory. It lies in the object store in parts of 1 MB, and the process that reads it asks for the places that it needs. Measured on one machine with 4 processors, each file made for this test:

| Kind | Size | What is in it | Memory of the process that reads | Time |
| --- | --- | --- | --- | --- |
| PDF | 100 MB | 2,000 pages of text | 264 MB | 2 s |
| Scan (PDF) | 100 MB | 500 pages of pictures | 228 MB, and what [reads the pictures](#scans-and-photos) | 1 s, and the reading of its pages |
| Excel | 33 MB | 1 million rows | 186 MB | 10 s |
| CSV | 100 MB | 1.3 million rows | 159 MB | 5 s |
| Word | 100 MB | 400 pages with pictures | 197 MB | 1 s |
| PowerPoint | 100 MB | 300 slides with pictures | 129 MB | 1 s |
| ZIP | 100 MB | 40 PDFs | 277 MB | 8 s |
| Email | 100 MB | a PDF as its attachment | 280 MB | 3 s |

The page **Files** in the Console says the same under **Kinds and sizes**, with some room, and tests hold those numbers. The program itself grows by less than 30 MB meanwhile. At most three such processes run at once, and of files with 25 MB or more only two, so that a small file never waits for large ones alone. Ten files of 100 MB that came in and were read together took 490 to 540 MB more than the program had before. So [plan 1 GB for them](sizing.md) in an area with large files. An agent gets the text of a file in pieces and never the whole of a large one, and hears what is missing. Of a table it gets the first 100,000 cells: for one with a million rows, let a step [take the rows that are needed](reshape-data.md#only-the-rows-that-are-needed), and give the agent these.

**What a table cannot do.** A question to the rows of a file is answered from at most 200,000 rows, because all of them have to be compared. With more, it is refused with that reason. In a workflow, a step can [take the rows that are needed](reshape-data.md#only-the-rows-that-are-needed) out of a table of any length.

**In front of the Runtime.** The Console and the [four libraries](program-libraries.md#files) send a file in pieces of 1 MB, which every proxy lets through. Only a program that sends a whole file in one request, or [a start with its files](#a-start-with-its-files-in-one-request), needs [a proxy that takes that much](runtime.md#behind-a-proxy).

## A link to a larger file

Some files are larger than any area takes: a table of 3 GB, or a drawing that nobody wants to copy. Whoever hands in such a file says where it lies, in a system that the area knows. The file stays there. The Runtime reads the parts that it needs, and nobody has to copy the rest.

### Say from where

An administrator does it on the page **Files**, in the card **Larger files by a link**, or you write it into the settings file:

```yaml
areas:
  engineering:
    features: [files, connections] # "connections" is for the sign-in of AWS
    connections:
      plans-store: { kind: http, settings: { url: "https://plans.s3.eu-central-1.amazonaws.com", sign_in: { aws: { region: eu-central-1, service: s3, access: machine } } } }
    linkPlaces:
      plans: { title: "Store · Plans", connection: plans-store, below: "halls" }
```

| Part of a place | Meaning |
| --- | --- |
| `title` | What people call it. They choose it in a form, and read it wherever the file is named |
| `connection` | A [connection](connections.md) of the area to one of the systems below. Its account reads the files. Where each person signs in, it is the account of the person who hands in the file, and events and programs cannot use the place |
| `below` | The folder. No file outside of it is handed in. SharePoint, Google Drive and Box need it: the address that the browser shows when the folder is open. For a store that speaks HTTP it is the way from the address of the connection |
| `looksItself` | The system looks for viruses itself. An area with [a program for viruses](#look-for-viruses) can look at no file that stays there, so it takes one only when an administrator says this |

**Whoever may start a workflow here can let it read every file below this folder that the account may read.** So name a folder of which all of them may know everything. To lead a place to another folder or connection, or to believe a system that it looks for viruses, needs a second administrator; so does adding a place that says `looksItself`. A change holds within five seconds, and a run that has begun with a file cannot read it any more when its place is taken away. An area has 20 places at most.

| System | Connection | How it is asked |
| --- | --- | --- |
| SharePoint, OneDrive | the app Microsoft 365, or [a source of documents](document-systems.md) | Microsoft Graph, with `cTag` as the version of the content |
| Google Drive | the app Google Workspace, or a source of documents | Drive, with `headRevisionId`. A document of Google itself has no parts: hand in the file that it exports |
| Box | the app Box | Its API, with the version of the file |
| Amazon S3, and every server that gives parts | [`http`](http.md) | `HEAD` and `GET` with `Range`. The server has to say how large the file is and which version (`ETag` or `Last-Modified`), and to answer `Range` with 206 |

### Hand one in

In a form and in a conversation, **Hand in a link** stands beside the place where files are dropped, and opens by itself when a file is too large. A program does it in one request, and names the number in the input of a start as that of every other file:

```sh
FILE=$(curl -X POST "$RUNTIME/api/v1/areas/engineering/files/links" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{ "place": "plans", "path": "Hall 2/measurements.csv" }' | jq -r .id)
```

`path` is the way to the file below the folder of the place, or its whole address. The [libraries for programs](program-libraries.md#files) have it as `linkFile`. An event names it in the place of the file:

```json
{ "measurements": { "link": { "place": "plans", "path": "Hall 2/measurements.csv" } } }
```

A file that is no larger than the area takes comes in as a copy, and is from then on as every other one: `linked.stays` is `false`. Only a larger one stays where it is. A field takes a link to any size when it takes the largest files there are (`max_bytes: 104857600`). With a smaller number, that number holds for a link too.

| Answer | `reason` | Why |
| --- | --- | --- |
| 422 | `link_not_there` | Nothing lies there, or the account may not see it |
| 422 | `link_not_below` | It lies outside of the folder of the place |
| 422 | `link_not_a_file`, `link_not_one` | It is a folder, or more than one file has this name |
| 422 | `link_not_allowed`, `link_no_sign_in`, `link_virus` | The system does not give it to this account, nobody is signed in, or the system has found a virus in it |
| 422 | `link_only_whole`, `link_no_version` | The system gives no parts, or does not say which version it gives |
| 422 | `link_not_looked_at` | It would stay there, and this area takes no file without a look for viruses |
| 400 | `place_unknown` | The area has no place of this name |
| 422 | `link_wrong_place` | The connection of the place leads nowhere |
| 503 | `link_away` | The system gives no answer within 15 seconds, or a person holds the connection back. Ask again after `Retry-After` |

The sender of an event with a refused link reads the same sentence, with the code `file_wrong`. While the system is away, the event is answered with 503 and `files_wait`.

### What is read, and what is not

- **An agent and a step read it as they read a file that is here**: a table row by row, a PDF page by page, one document out of an archive. At most 256 MB come over the line for one reading. What needs more is not read, and the case says so. A PDF has at most 2 GB. Of an email, a picture, JSON and the files of old Office programs, a program needs every byte at once, so such a file has at most 100 MB.
- **It is the same file to the end.** Before the first part and after the last one, the system says which version it has. When somebody has changed the file meanwhile, nobody reads a mixture of two: the reading ends, and the case says that somebody has changed the file.
- **While the system is away, the run waits** and goes on when it is back, as with every [system that gives no answer](runtime.md). It waits as well while a person [holds the connection back](stops.md).
- **The bytes do not leave this way.** The Runtime does not send such a file to another system, puts it on no workbench and gives nobody its bytes. Each of them says where the file lies instead. A knowledge base takes no link.
- **The record** has the place, the way, the version and the size of the file in `file.given`, and no digest, because nobody has read all of it. When files are deleted, what the Runtime knows of the way goes too; the file in the other system stays.

## In the Console

The [form that starts a run](console.md#starts) has a place for each file: drop it there, choose it, or take a photo on a phone. The page sends it in pieces and goes on by itself after a break, and the run can be started when all files were looked into.

**When the page is closed in the middle,** the browser asks first. What has arrived stays for a day. Somebody who opens the form again in the same tab, or loads the page again, and chooses the same file once more goes on behind that, and the row says so: "A part of it was here already. It went on at 94 MB." In another tab or browser the file begins anew. The tab remembers the name, the size and the time of the file and the number that the Runtime gave it, never what stands in it, and forgets them when it is closed.

## A start with its files in one request

For a small program, one request is enough: a form (`multipart/form-data`) with the input as JSON in its part `input`, and each file under the name of its field.

```sh
curl -X POST "$RUNTIME/api/v1/areas/finance/workflows/refund/runs/with-files" -H "Authorization: Bearer $KEY" \
  -H "Idempotency-Key: 4711" --form-string 'input={"invoiceId": "inv-7", "amount": "80.00"}' \
  -F invoice=@invoice.pdf -F papers=@one.pdf -F papers=@two.pdf
```

- A field in a group is named with its way, such as `sender.letter`. Files for a list have the same name, and stand in the list in the order in which they come. Without a part `input`, the workflow gets the files alone.
- When the package or the start has to be named, `package` and `trigger` are parts too, as in [the other request](starts.md#a-person-or-a-program-over-the-api).
- Everything else is as if the files had come in before: the same look into each of them, the same refusals, and the same answer. When no new run begins, the files of the request are deleted.
- One request brings 50 files and 120 MB at most. When the line breaks, all of it has to be sent again. So send large files [by themselves](#hand-in-a-file).

`form_broken` (400) says that the form cannot be read, and why.

## An event with a file

An [event of another system](starts.md#an-event-of-another-system) can bring its files. In the place of the file stands its address, or the file itself:

```json
{ "invoice": { "url": "https://files.example.com/invoices/A-17.pdf", "name": "A-17.pdf" },
  "papers": ["https://files.example.com/invoices/A-17-note.pdf", { "base64": "JVBERi0xLjcK…", "name": "letter.pdf" }] }
```

| In the place of a file | What the Runtime does |
| --- | --- |
| `"https://…"`, or `{ "url", "name", "digest" }` | Fetches the file. Without a `name` it takes the one that the other system gives with it, or the end of the address |
| `{ "base64", "name", "digest" }` | Takes the file as it stands there: 5 MB at most |
| `{ "link": { "place", "path" } }` | Takes the file [by a link](#a-link-to-a-larger-file) in a system that the area knows |
| `"file-…"` | Takes the file that the same access key has handed in before |

With `digest`, the SHA-256 of the file, it is refused when something else arrives. One event brings 50 files at most.

**Only from where you say.** Whoever sends events could name any address, also one inside your network. So nothing is fetched unless an administrator names the [connections](http.md) for it. An address is fetched when it lies below that of such a connection, with the sign-in of that connection, and never when it leads to another server:

```yaml
areas:
  finance:
    connections:
      archive: { kind: http, settings: { url: "https://files.example.com/invoices", sign_in: bearer }, secret: { env: ARCHIVE_KEY } }
    files:
      from: [archive]
```

The connection has the kind `http`, and is not one for which each person signs in: nobody stands behind an event.

The Runtime answers the event when the files are here and somebody has looked into them. When the other system is away, or the program for viruses is, the answer is 503 with `files_wait`: nothing has begun, and the sender sends the event again, as every sender of webhooks does. The same event again gives the same run, and its files are not fetched a second time.

## What a start says about its files

A start with a file that does not fit is refused like every [wrong input](starts.md#a-person-or-a-program-over-the-api): `input_wrong` with the field, a sentence, and one of these codes.

| `code` | Why |
| --- | --- |
| `file_unknown` | You gave no such file here, or its time is over |
| `file_not_whole` | Not all of its bytes are here |
| `file_refused` | The look into it found something; the sentence says what |
| `file_used` | Another run has begun with it. A file begins one run: send it again for another one |
| `file_kind` | By its content it is of a kind that the field does not take |
| `file_too_large` | It is larger than `max_bytes`, or as base64 than 5 MB |
| `file_empty` | There is nothing in it |
| `file_wrong` | What stands in the place of the file is none, or the workflow has no field of this name for a file |
| `file_twice` | Two files came for a field that takes one |
| `file_not_allowed` | An event names an address from which this area fetches no files |
| `file_not_fetched` | An event names an address that did not give the file. The sentence says why, with a word such as `not_found` |
| `too_many_files` | An event brings more than 50 files, or 200 lie here that no run has begun with |

What an event was refused for, its sender reads in the answer and an operator in the [list of what has to be repaired](runtime.md#what-an-operator-has-to-repair). The address of the file stands in neither, because it can hold a key.

While a file waits for the program that looks for viruses, the start is answered with 503 and `files_wait`. Send it again after the seconds in `Retry-After`. The same start again, with the same `Idempotency-Key`, gives the same run.

## Look for viruses

The Runtime knows no viruses. It asks the program of your company that does, for every file that somebody hands in and for every file in an answer:

```yaml
areas:
  finance:
    features: [files]
    files:
      viruses:
        clamd: tcp://clamav.example.com:3310   # or unix:///run/clamav/clamd.ctl
        # icap: icap://scan.example.com:1344/avscan
        whileAway: wait
      keepUnusedHours: 24
      from: [archive]          # where events may fetch files
    connections:
      archive: { kind: http, settings: { url: https://archive.example.com, sign_in: { header: X-Api-Key } }, secret: { env: ARCHIVE_KEY } }
```

| Setting | Meaning |
| --- | --- |
| `clamd` | [ClamAV](https://docs.clamav.net), over its own protocol. Its `StreamMaxLength` and `MaxFileSize` have to be at least as large as the [largest file of the area](#how-large-files-can-be): both are 100 MB in ClamAV 1.x, less in older ones. Set `AlertExceedsMax yes` too. Without it ClamAV calls a file clean of which it has not looked at everything, such as an archive with more in it than `MaxScanSize`; with it, that file is refused as `not_taken` |
| `icap` | Any other program that speaks ICAP (RFC 3507), as most products for companies do. The address has the name of its service, `icaps://` for a line with a certificate |
| `name` | What people read as its name, such as "Virus check of IT". Without it "ClamAV" or "ICAP" |
| `whileAway` | While the program gives no answer, files `wait` for it, or it is said at once that they are refused (`refuse`). **No file goes on without a look, whatever stands here** |
| `links` | For how many `minutes` a system may fetch a file [by a link](#links-to-a-file): 1 to 60. Without it, no system gets a link |
| `keepUnusedHours` | So long a file stays that no run has begun with: 1 to 720, 24 without it |
| `look` | The letter head and the slides for [what is written without a template](written-files.md#the-look-of-the-company) |
| `from` | The connections below whose address [an event](#an-event-with-a-file) may name a file. Without it none is fetched |

Without `viruses` nobody looks, and every page and every answer about a file says so. The program is asked once at the start of the Runtime; when it does not answer, the log says [`virus_scanner_away`](log.md#files-and-documents).

A file with a virus is refused, its bytes are deleted, and no agent and no person gets it. The [list of what has to be repaired](runtime.md#what-an-operator-has-to-repair) has it as `files.virus`, and the record of the area says who handed it in, its digest and what was found. While the program is away, the list has `files.scanner_away`.

**What this cannot do.** Such a program finds what it knows. A new virus passes, and so does one inside a file with a password, until [somebody opens it with the password](locked-files.md): then the program looks into it. The Runtime opens no file on the machine of a person: it gives it to be saved, as bytes, and shows none of it in a page of its own.

## What an agent reads of a file

In an area with `files` among its `features`, an agent gets the text of every file that Specs reads, and both products read a file with the same program (`packages/file-readers`), so its text is the same in both. In an area without it, an agent gets the text of PDF, Word, web pages, Markdown, CSV and text, as before.

| File | What the agent gets |
| --- | --- |
| Excel (`.xlsx`, `.xlsm`) | Every sheet by its name, with the number of each row. Values as a person sees them: dates, amounts, percentages. The value of a formula with the formula beside it, and `(not calculated)` where a program wrote the file without calculating; joined cells in each of their places, comments, the text of drawings, and for each chart its title and which cells it shows |
| PowerPoint (`.pptx`) | Every slide in its order, with its title, its tables, its comments and the notes of the speaker. Each chart as its title and a table of its numbers, up to 500 points |
| Word (`.docx`) | Headings with their numbers, tables, headers, footnotes, comments, and what somebody deleted or inserted and nobody accepted yet. Boxes of a form, ticked `☒` or not `☐`, and the chosen entry of a list. What a program filled into a template, and a page or a document that a report program put into the text. Each chart as its title and a table of its numbers |
| Emails (`.eml`, `.msg`) | Who wrote to whom, when and about what, the text [as a person sees it who opens the email](old-mails.md#the-page-comes-first), and then each attached file, as one in an archive |
| Archives (`.zip`) | Each file in it, by its way in the archive, such as `photos/receipt 1.jpg`, read as if it had come alone. See [below](#archives-and-emails-with-files) |
| PDF | Its pages with their numbers. Arabic and Hebrew stand in the order in which a person reads them, and a word that a line breaks is whole again, with the stroke that belongs to it. Letters that stand apart, as in many headings, are words again. [A form that is filled in, and notes on a page](#forms-notes-and-signatures-in-a-pdf), stand at their places. [Files that are attached to it](#files-attached-to-a-pdf) follow behind its text. Pages that are pictures are [recognised](#scans-and-photos) |
| Web pages, Markdown, CSV, text, drawings of processes (`.vsdx`, `.drawio`), transcripts (`.vtt`, `.srt`) | Their text. Of a drawing, its boxes and arrows |
| Old files (`.doc`, `.xls`, `.ppt`) and `.rtf`, `.odt`, `.ods`, `.odp` | The same as of the files of today, where the installation has the [service that opens them](#files-of-old-office-programs). Without it, the agent hears that somebody has to save the file in a new format |

- **What was not read is said.** Behind the text, the agent hears in sentences what is missing: `2 pictures have no text here`, `1 file in it opens only with a password, and was not read: "secret.pdf"`, `These are missing: Sheet "Orders" from row 40,000 (120,000 cells)`. It also hears what a person would not see at once, such as a hidden sheet, and which words were left out because nobody sees them, such as white ones on white. So an agent does not take a part for the whole.
- **A file that cannot be read has a reason:** it needs a password, it is damaged, it is not what its name says, or nothing here reads this kind. The agent hears the reason, and gets no text. With the password it [is read like every other](locked-files.md).
- **Each part of a long table has the names of its columns above its rows.** When they are long, they are shortened together, to 1,000 letters. A table with more columns than that has room for is cut between its columns, and every part begins with the first cells of its rows, which say what the row is about. A title above the table can have several cells, such as a day at the right: the names are in the row below it that is at least twice as full and stands over values.
- **A tick is a tick.** People who make a list of prices or a form in Word or Excel write a tick as the letter `ü` in a font of signs, such as Wingdings, and a box as `o`. An agent gets what a person sees: `| Support at night | ✗ | ✓ |` and not `| Support at night | û | ü |`, `☑ Express ☐ Standard`, `≤ 3 μm`. This holds for Word, Excel, PowerPoint and PDF, also for what is printed from them. A whole sentence in such a font stays a sentence, because nobody means the signs then. A sign that nothing here knows stays as it is in the file.
- **A sheet that is protected against changes** is read as a whole: everybody who opens it can read it. Only a file that opens with a password is not read, until [somebody types the password in](locked-files.md).
- **Nothing in a file runs.** Macros are not started, links to other files and to the internet are not followed, and a cell that says `=1+1` as a text stays that text.
- **A table can go to a step instead of an agent:** its rows become a list whose fields have their kinds, and no model takes part ([the rows of an Excel or CSV file](reshape-data.md#the-rows-of-an-excel-or-csv-file)).
- **It goes the same way as every text from outside:** through the [content checks](content-checks.md) of the area, with the same limits for length, and never into the log.
- **How long it takes:** a tenth of a second to a second for most files. A file is read in a process of its own that has no secret, and that ends after 60 seconds or 1 GB of memory. The agent hears then that the file is too large.

The record of the run has `file.read` once for each file that an agent has got: how many sheets, rows, slides or pages are in it, what was missing, or why there was no text. It has numbers there, no word of the file and no name of a file in an archive. In the Console, the tab Files of a run shows it as a line: `4 sheets, 212 rows, formulas read as values`, or `7 files inside · 1 file has a password`. Files with something for a person to look at, such as one with a password, say **Look**.

### Files that an agent opens

The text of a file that stands in the input of an agent is in its first message. A file that comes while the agent works, with the answer of one of its tools, stands in that answer as a number only. For these, the agent has the tool `open-file`: it is there when the output of one of its reads, actions or helpers has a field of the `format: file`, and nothing has to be written into the package for it.

- **It opens files of its own case**, by the number in the answer. For any other number the agent hears that there is no such file.
- **A long file comes in parts** of up to 40,000 characters. Behind each part stands with which one it goes on, so an agent can read a long contract to its end. Each part counts for the limits of the agent as every text that it reads.
- **The content checks look at it** as at every text from outside. When the area does not let the file in, the agent hears why and goes on without it. The next change in a system waits for a person when an order to a model stands in the file.
- **Pictures** come as the words that were [recognised](#scans-and-photos) in them. When a model has to see the picture itself, hand the file to an agent as its input ([a model that can see](#a-model-that-can-see)).
- **A judge** of the [quality](quality.md) reads what the agent has opened, so it does not take the content of a file for made up.
- **In a conversation**, a line says `Opens a file…`, and then the name of the file.

### Forms, notes and signatures in a PDF

What somebody fills in, draws or writes on a PDF is no part of its own text. An agent gets it at its place on the page:

| On the page | What the agent gets |
| --- | --- |
| A field of a form | `Name [filled in: Rosa Winter]` behind its question, or `[empty]`. Under a heading of its own, in the line below it. A password is `[filled in: ****]` |
| A box to tick, or one choice of several | `☒ Electric car` and `☐ Motorbike`. The sign always stands before its words. In a table with a column for Yes and one for No: `Do you smoke? ☐ (Yes) ☒ (No)` |
| A digital signature | `[signed: Digitally signed by Rosa Winter …]` with the words that the page shows, or `[not signed]` |
| Words that somebody typed over the page, a stamp, a line of a pen | `[added: Paid on 3 January]`, `[stamp: APPROVED]`, `[drawn by hand]` |
| A comment | `400 EUR [Comment on "400 EUR": We said 350 on the phone] [Reply: Yes, take 350]`, without the names of the people |
| Words that somebody crossed out, and others in their place | `[struck out: 60 days] [inserted: 14 days]` |

- **The agent hears what the signs say,** and how many there are, such as `The file is a form in which 5 fields are filled in`.
- **Nobody checks a signature.** The agent hears that too. Let a person or a program for signatures check it where a decision depends on it.
- **What the page does not show,** such as a hidden field or a hidden comment, is left out and counted. An answer cannot pretend to be a sign: brackets in `] [signed: Hugo]` become round ones.
- **On a scan with fields over it,** the answers stand below the recognised words, with the names of the fields.
- **A person who looks at the page** in the Console sees the answers, the ticks and the stamps on it.
- **Not read:** forms that only programs of Adobe show (XFA). Their page says "Please wait...". Somebody has to print them as a PDF first.

### Files attached to a PDF

A PDF can have files with it, such as the data of an electronic invoice (`factur-x.xml`), the tables of a tender, or a whole folder that somebody has saved as one PDF. An agent reads the PDF first and then each file, as those of [an email](#archives-and-emails-with-files), and hears it: `Attached to this PDF are 3 files.`

- **Where a file is attached to a place on a page,** with a pin or a paper clip, stands `[attached file: prices.csv]` in the text of that page.
- **The text of a file has the file's name in front,** such as `[factur-x.xml, Line 1]`, and the pages of the PDF stay `[Page 1]`.
- **What is not read is named:** a file of a kind that nothing here reads, such as a drawing of a building, one with [a password](locked-files.md), one that is only a link to a place on somebody's computer, and one that becomes too large when it is unpacked. The text of the PDF and the other files are read all the same.
- **Photos, scans and PDFs among them** are [recognised](#scans-and-photos). In the Console, a person chooses in the tab Files whether they look at the PDF itself or at one of these.
- **A file that the page does not show,** because its sign is hidden, is counted as hidden text and not read.
- **In an area without `files` among its `features`,** the agent hears only the names.

### Archives, and emails with files

An agent that gets `claim.zip` gets the text of every file in it, in the order of the archive. Before each text stands the way of the file, and behind the last one a sentence for everything that was not read: `1 file in it opens only with a password, and was not read: "secret.pdf"`. An email is read first, and then the files that are attached to it.

**A screenshot that somebody has put into the text of an email** is one of its files. The agent reads in the text where it stands, `[Picture: image001.png, attached]`, and the words in it are [recognised](#scans-and-photos) like those of a photo. Small ones, such as the logo of a signature and the signs of its networks, are left out. Mails and tickets that an agent reads in a system say it [in the same way](old-mails.md#a-picture-that-somebody-has-pasted).

What a mail program packs around an email is opened:

- **A digital signature** (S/MIME or PGP). Many companies sign each email, and then a file `smime.p7m` can hold all of it. The agent gets the text and the files. Nobody checks here whether the signature is right.
- **`winmail.dat`**, in which Outlook sends files to other programs. The agent gets the files that are in it, and the text with its tables where the email itself holds only the words.
- **The text of Outlook.** An email that is saved from Outlook (`.msg`) keeps its page only in a packed form that no other program writes. It is opened, so the agent gets the tables, the links, the lists and what is struck out. A screenshot, an Excel sheet or a file that somebody has put between two lines is one of its files, and the text says where it stands. Where the packed form is damaged, the plain text counts.
- **An invitation, or the answer to one.** The agent hears the day, the time with its time zone and the place, and [who comes, who does not, and which other time is proposed](invitations.md).
- **An encrypted email** cannot be opened here. The agent hears that it is encrypted.

- **Photos and scans in it** are [recognised](#scans-and-photos) like others, and shown to a model that can see, where the area says so. In the Console a person chooses in the tab Files which file of the archive they look at, and corrects a word there.
- **One file that cannot be read** is named with its reason, and all others are read: one with a password that [nobody has typed in](locked-files.md), one that is damaged, one of a kind that nothing here reads. A file that brings its reader down does not end the reading of the others.
- **An archive in an archive** is opened. A third one in that is not, and then nothing of the whole archive is read.

An archive is refused as a whole, in under a second and without unpacking it, when one of these is true. The agent hears which:

| What | Limit |
| --- | --- |
| All files in it together, unpacked | 1 GB more than the archive itself has. The archive says how large its files are, and a file that is larger than it says is damaged |
| Entries | 10,000 |
| Archives in archives | 2 |
| The way of a file | No `..`, and no beginning with `/` or with a drive such as `C:`. A second file with the same way gets a number |

**On an email,** only the archive is refused. The agent reads what the email says and its other files, and hears that this archive was not opened.

These limits do not refuse the archive. What is beyond them is named as not read: a file with more than 100 MB, files after the 200th, and what is left when three minutes are over.

The same readers work for the documents of a [knowledge base](knowledge-bases.md), for files on [SharePoint](sharepoint.md), and for the [documents of a package](knowledge.md#documents-of-a-package) in Studio.

### Files of old Office programs

LibreOffice opens them and turns them into today's format, which is then read like any other file. It is a large program, and a file can be made to take such a program over. So it is not in the image of the Runtime, but in a service of its own, from the image `agent-office` ([ADR 0024](../adr/0024-old-office-files.md)). The service has the key that the Runtime sends and no other secret, no right and no way out of its machine. It gets the bytes of a file and gives back its text. It keeps neither, and its log has the kind of a file, its size and how long it took. An XML file in the form of Excel or Word 2003 goes the same way: many programs write their tables so and call them `.xls`. The same service makes the PDFs of [files that a workflow writes](written-files.md#pdf).

**In a cluster**, the [chart of the Runtime](install.md) brings it:

1. Make a key, and put it into the Secret with the files of the Runtime:

   ```sh
   openssl rand -hex 32 > office-key
   kubectl create secret generic agents-files --from-file=ledgerly-key --from-file=release.pub --from-file=office-key --dry-run=client -o yaml | kubectl apply -f -
   ```

2. Name the service in `runtime.yaml`. `agents` is the name of the installation:

   ```yaml
   office:
     address: http://agents-office:4170
     # inside of the cluster, and only the Runtime reaches this port
     requireTls: false
     key: { file: /run/secrets/agents/office-key }
   ```

3. Turn it on in `my-values.yaml`: `office: { enabled: true, keySecret: { name: agents-files } }`. `replicas` and `atOnce` say how many files are opened at the same time. A file takes a second or two, a processor and up to 1 GB of memory.
4. `helm upgrade agents ./nexgile-agents --values my-values.yaml --set-file settings=runtime.yaml --wait`, and look at it:

   ```sh
   kubectl exec deployment/agents -- nexgile-agent-runtime office state
   ```

**On a machine with Docker**, write `/etc/nexgile-agents/office.yaml` with `key: { env: OFFICE_KEY }`, and start the service in a network that leads nowhere else. The Runtime is in that network too, beside its own:

```sh
docker network create --internal office
docker run --detach --name office --network office --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --env OFFICE_KEY --env NEXGILE_AGENTS_LISTEN=0.0.0.0:4170 --volume /etc/nexgile-agents/office.yaml:/etc/nexgile-agents/office.yaml:ro \
  registry.example.com/nexgile/agent-office@sha256:… office serve
```

The variable `NEXGILE_AGENTS_LISTEN` tells the health check of the image which port to ask. In the settings of the Runtime, the address is `http://office:4170`.

**To try it on one machine** with a copy of this repository: `docker compose -f infra/agent-runtime/compose.yaml -f infra/agent-runtime/compose.office.yaml up`.

| Setting in `office.yaml` | What it is |
| --- | --- |
| `key` (secret) | The Runtime sends it with each file. At least 32 characters |
| `oldKey` (secret) | The one before. It counts as well, [while the key is changed](change-secrets.md#the-keys-of-the-services-beside-the-runtime) |
| `listen` | `127.0.0.1:4170` without it. In a container `0.0.0.0:4170` |
| `atOnce` | So many files at the same time: 2 without it, at most 32. As many again wait, and the next one is told to come back |

| Command | What it does |
| --- | --- |
| `office serve` | The service. It takes its settings from `--settings`, or from the file that `NEXGILE_AGENTS_OFFICE_SETTINGS` names, or from `/etc/nexgile-agents/office.yaml` |
| `office check` | Reads these settings and says everything that is wrong with them |
| `office state` | Asks the service that the settings of the Runtime name: its version, how many files it opens now and how many wait |
| `office try <file>` | Prints the text of a file as an agent gets it, and what was not read |
| `office print <file> <pdf>` | Writes a file of Word, Excel or PowerPoint as a PDF, as a [step of a workflow](written-files.md#pdf) gets it |

- **While the service is away,** no work is lost: a run that needs an old file or a PDF waits and goes on by itself, a document of a knowledge base stays "waiting", and all other files are read. Operators see it under [what they have to repair](runtime.md#what-an-operator-has-to-repair), until the service answers again.
- **While the disk for temporary files is full** where the service runs, the same holds, and the operators read that it is the disk. LibreOffice needs up to ten times the size of a file there, for a moment. No file is called damaged because of it, and none is read without a part that had no room.
- **A file that brings the service down** three times in a row is given up. The agent hears that it cannot be read.
- **Without `office` in the settings,** the Runtime takes the LibreOffice of its own machine, where there is one. That is for the machine of a developer: beside the Runtime, a file that takes LibreOffice over finds its secrets.

## Scans and photos

Many papers come as a picture: a scan of a contract, a fax, a photo of a delivery note. In an area that has this part on, a program on your own machine recognises the text in them when an agent needs it. Nothing is sent to anybody for that.

- **What is read:** PNG, JPEG, WebP, GIF, BMP, TIFF with all its pages (as fax machines and archives write it), photos of phones (HEIC, also those with 48 million dots), and every page of a PDF that is a picture. In a PDF of both kinds, the written pages stay as they are, and the recognised ones stand between them in their order.
- **How it is put right first:** a page that lies on its side or stands on its head, one that is a few degrees askew, a shadow, a dark photo. The page lies as its text lies, whatever a stamp on it does: where the post room stamps "received" on an invoice, a little askew, the page is not turned with the frame of the stamp. Columns are read one after the other, and a table keeps its rows, with ` | ` between two cells.
- **What is not sure is told.** The program reads every page twice in different ways. A word on which both agree is sure. Then it looks for ink that is in no word, such as a digit that is alone in the column of a table, and reads these places by themselves. The number of an account (IBAN) proves itself: when all its words fit its two check digits, they are sure, and the letter O that stands there for a zero is written as one, also where one zero was read as both (`DE0O2`). When two places could have been read so, a person is asked, because the wrong one of them can hide a wrong digit. Every other one is named behind its line as `[not sure: 640.00]`, and the agent hears that it must not rely on it. Of 40 made-up scans and photos, 119 of 120 fields (number, date, sum) were right and sure, and no wrong one was called sure.
- **What nobody can read is no text.** Handwriting, a photo without words, or one that is too dark or blurred: the agent hears that a person has to look, and gets none of the guessed words.
- **What is recognised goes through the same [content checks](content-checks.md)** as every text from outside. An IBAN in a photo gets a sign in its place, and an order to the model that somebody wrote on a paper makes the next action wait for a person.

The documents of a [knowledge base](knowledge-bases.md#scans-and-photos-in-a-base) are read in the same way.

In the record of the run, [`file.read`](#what-an-agent-reads-of-a-file) says for such a file how many pages and words were recognised, how many words are not sure, and how many pages nobody could read. The words lie in the database, encrypted with the key of the case, and go with [its personal data](record.md#delete-the-personal-data-of-one-case). The [search for a person](record.md) looks into them too, and the copy of a case has them as `file-text`.

```yaml
areas:
  finance:
    features: [files]
    files:
      pictures:
        languages: [eng, deu, fra]
        languageFolder: ./languages
        toModels: checked
```

| Setting | Meaning |
| --- | --- |
| `languages` | In what the papers are written, 1 to 10 of the [codes of the recognition program](https://github.com/tesseract-ocr/tessdata_best). Without it English and German (`eng`, `deu`), which come with the Runtime. Each more one makes a page slower |
| `languageFolder` | Where `fra.traineddata` lies for every language that does not come with the Runtime. The start of the Runtime says when one is missing |
| `toModels` | Which pages a [model that can see](#a-model-that-can-see) gets as pictures too: `off` (without it), `checked` or `all` |

**How long it takes.** 3 to 6 seconds for an A4 page at 300 dots an inch on one processor. Two pages are read at the same time, each in a process of its own that has no secret, and ends after 90 seconds or 1 GB of memory. Such a page counts as not read, and the others go on. A page is read once: a second agent, a step that is tried again and a second copy of the Runtime get what was kept. So change `languages` before the papers come: a page that was read stays as it is.

### A long scan

Of each file 30 pages that are pictures are read, and in an area that [takes more than 50 MB for a file](#how-large-files-can-be) 500. The rest is named as not read, so the agent never takes the part for the whole.

With five pages or more that nobody has read yet, the run does not hold a worker while they are read:

1. The step says which pages it needs, and the run waits. It takes no memory meanwhile, and a stop, a new version or a restart of the Runtime does it no harm.
2. Every copy of the Runtime reads pages of it, eight of one file before the next file has its turn. Each page is kept as soon as it is read, so after a crash only the pages go again that somebody had in hand.
3. When all are read, the run goes on by itself. A stop holds the reading too, whether it is one of the run, of its workflow, of its version or of the area: a page that is begun comes to its end, no other one is begun for this run, and those that are read stay. When the run is ended, its other pages are left. When the time of the run is over before all pages are read, the run ends as overdue and says so.

Whoever looks sees how far it is: the page of the run says "Reading "plans-hall-2.pdf"", "Page 212 of 640" and that the run waits, with a bar, and so does the answer in a [conversation](conversations.md). The lists of runs say the same in one line. For a program, `waitsFor` of `GET /runs/{run}` has an entry with `about: file` and `pages: { read, of }`, and an answer of a conversation has `reads`. Who may not see the values of the run sees the numbers without the name of the file.

### Several documents in one scan

Somebody lays the post of a morning into the scanner, and one file comes out of it with five invoices. To an agent this is one text. It can take the amount of the first invoice and the account of the second, and both stand in "the file".

So a program looks where one document ends and the next one begins. No model is asked, and it is always on, also for a PDF that is no scan. It goes by what the pages say:

- **how they count themselves**: "Page 1 of 2", "Seite 1 von 2", "Strona 1 z 2" and the same in about 25 languages, and "1/2" in a line of its own. When the count begins again, a new document does;
- **the number of the document**: of an invoice, of a credit note, and in a pile without both of a delivery note. Another number is another document. `RE-2O27-O8I5` of a scan is `RE-2027-0815`, a word for the kind of invoice may stand before it ("Faktura VAT nr", "Facture d'acompte n°", "Abschlagsrechnung Nr."), and a telephone number behind "Questions about this invoice:" is none. A pile that went through the scanner the other way round counts down, and is understood.

Then the agent reads at the top of the file how many documents lie in it and on which pages each one stands, and in the text it reads at each first page that another document begins there. A page that a document counts and that is not in the file is named too: "page 2 of 3 is not in this file". In the list **Files** of the run it says "5 documents", and "Look" where a page is missing.

**When it mixes two of them all the same**, nothing is done yet. Before an action, the gateway holds each value of it that says by itself where it is from against the pages of each document: amounts, accounts, email addresses, the number of the document and other numbers of five signs or more. Where no single document has them all:

1. **The agent hears it first**, with the pages: "amount" on page 1, "account" on page 2. It can take all of it from one of them. In the record this is the refusal `mixed_papers`. When an agent gives the values in its answer and a step behind it acts, it hears the same about its answer.
2. **What it asks for again all the same, a person decides**, and what a step of the workflow asks for, they decide at once. The page of the request says above the buttons which value stands on which pages, and so do the cards in Slack, Teams and an email. The role is the one that the action names for its approval, or the owner of the action where it asks nobody.

When all of it stands in one document and a person is asked anyway, the page says above the file on which page that is, so nobody looks for it.

**When it forgets one of them**, nobody would notice: four invoices are booked, and the fifth lies in the scan. So the ledger keeps with each action out of which document its values are, and the agent hears behind the answer of each action what is left: "Nothing was done yet with 2 of them: page 3; pages 4 to 5". It goes on with those that belong to its task, and says in its answer which ones it leaves, and why. An agent that gives a list instead, with a row for each invoice, hears once which documents no row is from. Nobody stops it there, because a delivery note behind an invoice is left by right.

Whoever checks the case reads the same in the tab **Files** of the run: "5 documents, one behind the other · nothing was done yet with 2 of them", and in the opened file the pages of those two, each with a button that leads there. An action that was taken back, and one that did not happen after all, count as not done. What an earlier run of the case has done counts. While no action has used any of them, nothing is said, and also for a file of more than 300 documents and for an archive with several piles in it.

Nothing is asked about:

- a list, such as the payments of a week, of which each row is out of another document. What stands above the rows has to be in the same one as each of them;
- a value that a business system has said in this case, such as the account of the supplier in the ERP;
- a value of which the first document names none of its own, such as the number of the delivery note behind an invoice;
- days, names and sentences, and amounts of fewer than three digits. They stand on many papers by chance.

**What to do for a pile.** A start for each invoice is better than one for the pile, because each one gets its own run, its own limits and its own key. Where your scanner can cut a pile at blank sheets or at a barcode, let it. Where it cannot, give the agent a list as its output with a row for each document, and let the steps behind it work on each row by itself, with [`each`](interpreter.md#what-each-kind-does).

**What it does not see:** two letters without a number and without a count of their pages are one document. So are two invoices that lie on one page. A document of other kinds, such as a contract, is found only by the count of its pages. And a page whose text nobody could read belongs to the document before it.

### A person says what a word is

**Where:** the page of a run has the tab **Files**, and the page of an approval the button **Look at the pages** at each file of the run that holds pages. The page of a question has it at each file that the text of the question names, so whoever is asked whether the numbers are right puts a wrong one right on the photo itself.

- **What came in** stands on the left, with what was read in each file: `Text recognised, 98% sure · 1 word to check`. **Look** marks a file with a word to check or a page that nobody could read. The first such file is open.
- **The page** stands beside it, upright. A dashed line is around each word that is not sure. A press on a word shows it large, with the field in which the person writes what stands there. The words to check are buttons above the page too, so all of it works with the keyboard, and **The text of this page** finds every other word by a few letters.
- **Values that the agents used**, and on the page of an approval the values with which the action would be done: a press on `amount 500.01` shows the part of the page where 500,01 stands, and marks it in the page. Amounts and days are found in the way in which each country writes them. Two things are left out: a value that stands nowhere on the page, or in more than six places; and short numbers such as 12, when none of the longer values stands on the page, because they stand there by chance.

A word that was not sure can be put right. From then on every agent of the case reads what the person has said, and hears no more that the word is not sure. The person can also say that it was read rightly, or that no word stands there.

| Route | What it does |
| --- | --- |
| `GET …/runs/{run}/files` | The files of the case of a run, those of an answer too. Whoever may read the values of a case gets them. Everybody else who may look at the run gets `hidden`, how many more there are, and the page says so. `recognised` says of each how many pictures were read, how many words, and how many of them are not sure |
| `GET …/files/{file}/pages` and `…/pages/{page}` | The pages that were read, with `count`, how many the file has, and the words of one: text, place, `isSure`, and `corrected` with who, when and what the program had read |
| `GET …/files/{file}/pages/{page}/picture?side=2000` | The page as a picture (WebP). It is drawn anew, so the place and the phone that a photo names inside do not go along. They stay in the file itself: whoever loads it, and a system to which an agent sends it on, gets it as it was handed in |
| `POST …/files/{file}/pages/{page}/words/{word}` with `{"was": "l2", "since": null, "now": "12"}` | What stands there. `was` and `since` are the word and its `corrected.at` as the person has seen them. When somebody was faster, the answer is 409 `word_changed`, and nothing is changed |

An operator may do that, and whoever is asked about the file in an approval or a question; an access key may not. The record of the run gets `file.corrected`: who, which word, what it was and what it is now. The words themselves go with the personal data of the case, and that somebody corrected one stays. What an agent has done before the correction does not change: start the step again if it has to.

### A model that can see

A stamp, a ticked box, a drawing or the form of a table says something that no text has. When you switch it on, a model that takes pictures gets the page itself beside the text that was read. Every page counts at the vendor, so this is off until an administrator writes `toModels`:

| `toModels` | What a model gets as a picture |
| --- | --- |
| `off` | Nothing. It has the text |
| `checked` | The pages that a program has read. When the area [keeps something from its models](content-checks.md#what-an-area-chooses), such as the number of an account, the page goes with black places: what is hidden in the text is black in the picture, and so is every word that is not sure, because nobody can say whether it belongs to such a number. A page that nobody can read is not sent then. Where the area keeps nothing from its models, nothing is black and those pages go too |
| `all` | Those that nobody can read too, such as handwriting, and words that are not sure. What the area hides from its models is still black where a program could read it |

- **Which model:** the Runtime knows of the usual models whether they take pictures. For another one, write [`sees: true`](models.md#pictures) beside it. Each model of a list gets what it can use: one that sees gets the pictures, and the next one the text alone.
- **What goes along:** at most 8 pages of all files of a step, the first ones, each as a JPEG of 1,568 dots on its longer side, upright, and without the place and the phone that a photo names inside. The pictures are made for each call and are never kept: neither the record nor what a step has saved holds one.
- **What it costs:** a budget counts each picture with the most that its vendor counts for one. When a limit or a budget does not allow the pictures, the call goes out without them. No step ends because of its pictures.
- **A page that nobody can read can hold an order to the model.** So when a model has got one, the next action of the run that changes something waits for a person, as with every [hidden order](content-checks.md#marks-for-hidden-orders).
- **What the record says:** `file.shown`, once for each file of a step: which pages went to a model as pictures, on which of them no program could read what stands there, and how many words were black.

**What a black place does not cover.** The program covers words that it has recognised. A signature, a face, a logo or a note by hand beside the print is no word for it, so a model sees them. In an area in which nobody outside may see those, leave `toModels` off.

**What it does not do.** Of one file, 30 such pages are read, or 500 in an area that takes large files ([a long scan](#a-long-scan)), and the agent hears which ones were left out. A TIFF that holds JPEG pictures is not opened, and neither is a picture with more than 80 million dots.

### Everything on a page

A program that reads print reads the words of a scan. A note by hand, a formula, the values of a chart, a table without lines, a stamp and a signature say something too. The Runtime can look for them, page by page. What it finds stands in the text of the file as an agent gets it, each kind marked, such as `[written by hand] You can send it back within 14 days.` An agent hears that the values of a chart are read from a picture and not exact, and which parts are not sure.

**How much is read** has three levels:

| Level | What it does |
| --- | --- |
| `text` | The words, as before. This holds when nobody says anything |
| `everything` | Everything on each page that is a picture |
| `itself` | Everything on those pages on which words are not sure, or on which something stands that is no word. The others stay as they are, and cost nothing |

Who says it: the field for a file (`reading: itself` beside `types` and `max_bytes`), or the knowledge base. Where neither says it, the setting `pageReading` of the area does. A person can say it [for one file](#see-and-put-right-what-was-found), and that comes before all of them. When a knowledge base gets another level, its scans are read again. Another level of the area counts for the pages that are read from then on.

| `pageReading` | Meaning |
| --- | --- |
| `level` | `text` (without it), `everything` or `itself` |
| `by` | Who reads the pages. `here` (without it): small models on the machine of the Runtime, so nothing leaves it. The name of a role, such as `main`: [the model of the area](models.md) with that role, which has to take pictures and to have a price. The name of a [service](#a-service-that-reads-pages), such as `azure-document-intelligence` |
| `sends` | For a model or a service, in an area that [keeps something from its models](content-checks.md#what-an-area-chooses). `checked` (without it): a page on which something stands that no program could read stays here, because a hidden value can stand there. `all`: it goes too. What a program could read and the area hides is black in the picture either way |
| `moneyOfDay`, `moneyOfFile` | The most that the pages of a day, and those of one file, may cost at a model or a service, in US dollars. `5.00` and `2.00` without them. The most that a page can cost is set aside before it is sent. When the money of a day is used up, the pages wait for the next day |
| `pagesOfFile` | So many pages of a file are read with everything on them, 1 to 1,000. 100 without it |
| `atOnce` | So many pages go to a model or a service at the same time, 1 to 10. 4 without it. The machine of the Runtime reads one after the other |

It takes a second administrator to let a model or a service read the pages in place of this machine, and to send the pages of `all`.

**The small models** come with the image, in `/app/models/page-reader-1`. Whoever runs the Runtime names the folder in the settings file, as `readerFolder` under `pictures`. In a checkout of the repository, `bun run models:fetch pages` loads them into `infra/.data/models/page-reader-1`. A page takes 4 to 10 seconds on four processors.

**When a reader is away**, or the money of the day is used up, the run goes on with the words alone. The page waits, and is read as soon as that is possible: after a minute first, then later and later. A document of a knowledge base waits in the same way, and is searched with its words until then. A page is read once. What a person has put right stays when it is read again.

**When somebody stops the area**, the pages that are being read come to their end, and no other page is sent to anybody. The page of the file says so. The others are read first once the stop is lifted. The printed words of a page are read by this machine alone, so they are read all the same.

The record of the run has `file.page_read` for each page: who has read it, how many parts were found and how many of them are not sure, what it has cost, and why nothing was read. The parts themselves lie encrypted in the database and go with the personal data of the case. They pass the same [checks of texts](content-checks.md) as every other text of a file: an order to the model in a note by hand is marked like one in an email.

### See and put right what was found

**What was found, beside the picture** leads from the pages of a file, on a run or in the inbox, to a page of its own: `/areas/<area>/file/<file>/<page>` in the Console. On the left lies the picture with a coloured frame around each part, and on the right stands what it says and how sure it is. A press on one shows the other. Below it stands who has read the page, what left the network for it, and what it cost.

- **Put right** opens the part, large, with fields for its text, its cells, its values or its day. **Save** says that it stands there so, and **Nothing stands there** takes it away. Agents read it so from then on. It stays when the page is read again, and what was read before is still there to be opened. When somebody else was faster, or the page was read again meanwhile, nothing is saved, and the page shows what holds now.
- **How much is read** of this one file is chosen at the top: **Text**, **Everything on the page** or **By itself**. The page says before how many pages that are and what they cost at most. With **Text**, what was found stays with the file and nobody gets it, until somebody chooses more.
- **Read this page once more** asks for this page alone, also in a file of which only the words are read.

Operators of the area and people who are asked about the run may do all of this, in the time in which they may correct a word. Auditors only look. The record of the run has `file.piece_corrected` with what stood there before and after, and `file.reading_asked` with the level or the page, each with the name of the person.

Over the API, `GET /files/{file}/pages` has `reading` for the file and `found` for each page, `GET /files/{file}/pages/{page}` has the parts under `everything` with their places in dots of the picture, and these three change something:

| Route | Body | Answer |
| --- | --- | --- |
| `POST /files/{file}/pages/{page}/pieces/{piece}` | `was` and `since` as the page has them, and `now`: the part as it stands there, or `null` | `409` with `piece_changed` when it is another one by now |
| `PUT /files/{file}/reading` | `level` and `was` | `pages`: so many are read next. `409` with `reading_changed` when it is another level by now |
| `POST /files/{file}/pages/{page}/read` | none | `pages`. `409` with `too_many_pages` or `no_reader` |

### Choose who reads, try it and measure it

**How pages of scans and photos are read** on the page **Files** of the Console leads to a page of its own: `/areas/<area>/page-reading`. It says how much is read, who reads the pages, where they go for it, what a day and a file may cost, and what this day has cost so far. Builders, operators, auditors and administrators see it. Only administrators change something there.

- **Change** writes the setting `pageReading` as a form. When a second administrator has to agree, the page says who has asked for the change, and leads to it.
- **Who could read them** lists this machine, each model that sees, and the three services, each with where the pages go and what one costs at most. What is missing stands there too, such as the price of a model.
- **Try it with a made-up page** sends one page that nobody of your company has written, and says how much of it was found, how long it took and what it cost. It changes nothing. A service can be tried before it is connected, with what stands in the form. The page counts for the money of the day.
- **Connect** and **Take it away** write the setting `pageServices.<service>`. The key is chosen among the secrets of the area, or named by its place in a key service. A secret that somebody else has typed in goes to the service only after a second administrator has agreed.
- **Measure it** gives whoever reads the pages now 20, 50 or 200 made-up pages with known answers: notes by hand, tables, formulas, charts, stamps, signatures, boxes to tick, and empty and dirty pages. The page says before what that costs at most. It goes on in the background, also when the Runtime starts again in the middle, and waits while the area is stopped. **Stop measuring** ends it. One goes on at a time in an area.

**How well it reads** then shows for each kind how much was right: words by hand that are the same, fields of tables, formulas, values of charts within 5 percent, the words and the day of stamps, signatures there or not, and boxes. It also counts the words that the reader made up on empty and dirty pages. The numbers stand beside each page of a file too, as long as the same reader reads. The last 20 measurements are kept.

The reader on this machine got this on the 200 pages: handwriting 91 percent, tables 99, formulas 92, charts 98, stamps 97, signatures 96, boxes 92, and no made-up word. Your scans are other ones, so a look at some of them says more than these numbers.

| Route | What it does | Who |
| --- | --- | --- |
| `GET /api/v1/areas/<area>/page-reading` | All of this: the setting, the reader, the choices, the services and the measurements | Builder, operator, auditor, administrator |
| `POST …/page-reading/try` | One made-up page: `by`, and `settings` for a service that is not saved. `problem` says why nothing was read | Administrator, as a person |
| `POST …/page-reading/tests` | Begins a measurement of `pages`, 10 to 200. `409` with `running` or `no_reader` | Administrator, as a person |
| `POST …/page-reading/tests/<test>/stop` | Ends it | Administrator, as a person |

The record of the area has `page_reading.test_begun`, `page_reading.test_stopped` and `page_reading.tested`, with the reader, the numbers and the cost.

### A service that reads pages

An area can let one of three services of other companies read its pages: Azure Document Intelligence, Google Document AI or Amazon Textract. The setting `pageServices.<service>` connects one. It says yes to pictures of pages that leave your network, and this yes stands in the record with the reason and the name of whoever gave it. Nothing goes to the service before `pageReading` names it, which takes a second administrator.

```json
{
  "address": "https://acme.cognitiveservices.azure.com",
  "signIn": "key",
  "key": { "named": "page-key" },
  "extras": ["formulas"],
  "priceOf1000": "16.00",
  "pagesLeaveTheNetwork": true
}
```

| Setting | Azure Document Intelligence | Google Document AI | Amazon Textract |
| --- | --- | --- | --- |
| Name | `azure-document-intelligence` | `google-document-ai` | `amazon-textract` |
| Where it is | `address`, that of your resource | `place` with `project`, `region` (`eu`, `us` or another one), `processor`, and `version` if you want one | `place` with `region`, such as `eu-central-1` |
| `signIn` | `key`, `machine` or `workload` | `key` (a service account) or `machine` | `key` (an access key and its secret) or `machine` |
| What it finds | Handwriting, tables, boxes to tick | Handwriting, and tables with a processor for forms | Handwriting, tables, signatures |
| `extras`, which can cost more | `formulas` | `formulas` or `ticks`, one of them | `ticks` |

- **The key** is a [named secret](named-secrets.md) of the area (`{ "named": "page-key" }`) or lies in a key service (`vault`, `aws`, `azure`, `google`). The setting never holds it. A new value of a named secret is tried at the service first, with a small empty page.
- **`machine` and `workload`**: the Runtime signs in as what it is in the cloud, without a key. Whoever runs the Runtime allows that with `connectionHosts` in the settings file.
- **`priceOf1000`** is what your vendor takes for 1,000 pages with these extras, in US dollars. The limits of money count with it, so look at your contract: a price that is too low lets more pages through than you want.
- **What goes there:** the picture of the page, upright, as a JPEG with at most 2,600 dots on its longer side, and nothing else: no name of the file, no number of the run. The rules of the area for its models *and* for systems outside hold for it.
- **What it does not know**, such as stamps and charts, the small models of this machine look for, where they are there.
- **To forbid it**, write the services that an area may use into the settings file. Then no page of the area can say more:

```yaml
areas:
  finance:
    files:
      pictures:
        services: []   # none. [azure-document-intelligence] allows that one alone. Without it, each of the three
```

The three were tried with made-up services that refuse what the documents of their vendors say is refused, and not yet with a real account. [The local stack](local-stack.md#the-made-up-page-readers) has them, to try all of this without one.

## Files in an answer

When the area has this part on, a file that a person gives [with an answer](approvals.md#questions) is looked into in the same way: its kind by its content, and viruses. `file_refused` and `file_not_looked_at` say that it was not taken.

## Files that go to a system, and that come from one

A read or an action can hand a file of the case to its system, and get files back. In the package, both are fields of the `format: file`. In the input of a call and in its answer stand only the numbers of the files; the Runtime moves the bytes.

- **It goes out** when the connection opens files: the guide of each kind of connection says whether it does ([over HTTP](http.md#files), [in ServiceNow, in SharePoint and over SFTP](file-places.md), [to your own functions](workers.md#files)). Files come from all of these, and from [the tools of an MCP server](mcp.md#files-in-an-answer). Where the call only says what a file is called, how large it is or what its digest is, nothing of the content leaves, and `file.sent` is not written. Any file of the case can go: one with which the run began, one that a person gave with an answer, one that an agent made, and one that came from another system. The number of a file that this case does not have is refused with `bad_input`, before anybody is asked.
- **What stands in a file leaves with it.** So where the [content checks](content-checks.md) of an area do something with what goes to a system, they look at the name and the text of the file too. When they refuse something in it, the call is refused. When they ask, a person decides about the action, and a read is refused. **What they only hide in a text cannot be hidden in a file,** so there a person decides too: the approval names the file and says what was found, by kind and number. An area that wants such files to leave without a question sets the kind to `note` or `let_through` for `to_system`.
- **What stands on none of its pages leaves too:** changes that nobody has accepted, comments, hidden sheets, the notes of a speaker. When the file goes to somebody outside the company, [a person hears of it first](more-than-its-pages.md), in each area and without a setting.
- **A file that nobody can read as a whole**, such as a photo, or one with a text of more than 2,000,000 characters, waits for a person where the checks refuse something or ask about it. Where they only hide, it goes out, and the record says that nobody could look into it.
- **It comes in** as every other file: its kind by its content, and viruses. It belongs to the case then, and later steps, agents and systems get it by its number. An agent whose own tool has brought it [opens it](#files-that-an-agent-opens). `types` and `max_bytes` of its field hold for it too. One that cannot be taken is left out of a list, and the answer says why. A field that may be empty stays empty. A read whose answer cannot be without the file ends with `file_not_kept`.
- **The same file has the same number.** When a read brings the same bytes again in the same run, nothing is kept twice, and the check whether something has changed since sees that nothing has.
- **The record** has `file.sent` for each file before it leaves, with the connection, the name, the size and the SHA-256, and `file.came` for each one that came. `file.placed` says where a file is now, by the word of the system: the folder, or the table and the number of the record, its name there and its address. `file.taken_away` says that an action has taken one away there. What the area hides is hidden in these too.
- **On the page of a run**, below its files, stands where they went: "Put into SharePoint, folder Claims/2026, at 09:12", with a way to the page over there. A person opens it with their own account.
- **When something fails while a file is on its way,** the rules of every call hold, and no file is in the other system twice ([The same work is done once](gateway.md#the-same-work-is-done-once)). When the line breaks after 80 of 90 MB, a system that knows our key gets everything once more. With another one the Runtime looks whether the file is there, and the run ends when it is not. When the system says that a file is too large, nothing is sent again, and the run says what the system said. A [stop](stops.md) lets the file that is on its way arrive, and sends nothing new.
- **A database of the Runtime that is away for a moment** ends no run. The time for which it holds a file up, 5 minutes at most, does not count as a part of the 30 seconds that a system has for a read, or of the 60 for an action.

### How large they can be

As much as [the area takes](#how-large-files-can-be): 50 MB as it comes, and up to 100 MB. A large file goes part by part in both directions, so it does not fill the memory of the Runtime. Some systems take less, and the step says so before anything leaves:

| System | It comes from there | It goes there |
| --- | --- | --- |
| Box, Dropbox, Google Drive, OneDrive, SharePoint and the entries of its lists | 100 MB | 100 MB. Box gets one above 50 MB in parts, and nobody sees it there before the last one |
| [SFTP, ServiceNow, SharePoint](file-places.md), and [your own API](http.md#files) | 100 MB | 100 MB |
| Jira, Confluence | 100 MB | 100 MB, or what their administrators allow |
| Asana, ClickUp, Trello, Linear | 100 MB | 100 MB, or what your plan with them allows. Linear gets none |
| Notion | 100 MB | 20 MB |
| GitHub: a file of a release, what a workflow has made | 100 MB | 100 MB, of a release only |
| GitHub: a file of a branch | 50 MB | 50 MB for one commit |
| Salesforce | 100 MB | 20 MB, because it wants the file as a text |
| Slack, Contentful, a video for YouTube, a document for LinkedIn | - | 100 MB |
| Mails of Microsoft 365 and Gmail, Docusign | What a mail or an envelope holds | 25 MB together |
| Dynamics 365, SAP | 20 MB | 20 MB for Dynamics 365. SAP gets none |
| [Tools of an MCP server](mcp.md#files-in-an-answer) | 50 MB, because it comes as a text | - |
| [Chat programs](conversations.md) | 25 MB, or what the program gives | What the program takes |

A document that Google makes out of its own ones (Word, Excel, PowerPoint, PDF) ends at 10 MB: Google sets that limit.

### Links to a file

Some systems take no bytes. They want an address, and fetch the file by themselves: a signature service, a printing house, a transcription. For these, a call over HTTP can say `link` of a file:

```yaml
call:
  method: POST
  path: /envelopes
  body: { title: "${input.contract.name}", documentUrl: "${input.contract.link}" }
```

**It is off until the area allows it.** Whoever has such a link has the file, without a sign-in. So whoever runs the Runtime writes it into the settings, with the minutes for which a link holds:

```yaml
areas:
  finance:
    features: [files]
    files:
      links: { minutes: 10 }
```

Without this, a call that needs a link is not made, and the run says `no_links`.

- **A link opens one file, for some minutes, and nothing else.** Its address is `https://tools.example.com/agents/api/v1/file-links/finance.<43 characters>/file.pdf`. Nobody can guess it, and it says nothing about the case: also the name of the file is not in it, because an address is written into many logs. The file comes with its name in `Content-Disposition`, its type, and its SHA-256 in `Repr-Digest`.
- **The system has to reach the Runtime** at the `address` of its settings. When it is outside of your network, let the paths below `/api/v1/file-links/` through, and nothing else.
- **All rules hold as when the bytes leave with the call:** the content checks look into the file, a person decides where they want one, and `file.sent` is in the record, with `until`, the end of the link. The link is made right before the call.
- **Each time that it is opened** stands in the record as `file.fetched`. On the page of a run stands whether the system has fetched its file, and when. A request that only asks how large the file is (`HEAD`) is no fetch.
- **It opens nothing** after its time, after 20 times, when the run was ended by a person, while somebody holds the connection or the area, and when the setting is taken away. All of these get the same answer, 404, as an address that never was one.
- **The link is kept nowhere.** The database has its SHA-256, and the log has only that a file was fetched. When the system says the link back in its answer, `[link]` stands in its place, for the record, for an agent and for later steps.
- **When an answer was lost and the call is sent again,** it has the same link, and the time of it begins anew. So a system that knows a repeat by its key sees the same request.

A connection by link is worth its risk only where the system has no other way. Send the bytes wherever it takes them.

## Files that agents and workflows make

How somebody looks at such a file before it leaves the company, and compares two versions of it, is on the page [Files that a workflow or an agent writes](written-files.md#looking-at-a-file-before-it-leaves).

An agent that [calculates with code](calculate.md#charts-and-tables) can draw a chart and write a table. Such a file belongs to the case like one that somebody gave to it, after the same look into it. Where the pages name who gave a file, they say "made by a program of the agent". Its first rows, when it is a table, come from `GET /api/v1/areas/<area>/files/<file>/table`.

A workflow [writes files from its data](written-files.md) with a step: a letter from a template of the package, a table, a note. The pages say "written by the workflow from the template".

Where words of an agent stand in a file, [the file says so itself](written-by-ai.md), in its properties.

## Who can open a file

- Until a run begins with it: who handed it in.
- Afterwards: who sees [what the run began with](database.md#who-reads-what-was-read), whoever decides about an action of the run, whoever is asked a question that names the file, and an access key that sees the runs of the area.
- A file that a program, an agent or a step has made of what was read with the [own access of a person](person-access.md): this person and auditors. Whoever decides about an action opens it only when the action itself gets this file, and whoever is asked when the question names it. The page of an approval names every other one without a link, and says why.

An action rests on the files as it rests on what the run has read. So the page of an approval has a list **The files it began with**, and a stand-in sees it once they are asked. The decision keeps the name and the SHA-256 of each. When an approver must not see a file, let the workflow start another one for the part that they decide about, and leave the file out of its input: a run that another one has started shows only the files that its own input names. An input of more than 64 KB names none.

The record of the run has `file.made` for each file of an agent, `file.written` for each one of a step and each [picture that a model has made](pictures.md), `file.not_written` for each [draft of JSON that did not fit](written-files.md#json), and `file.given` for each one that somebody gave, behind its beginning: the field, the name, the kind, the size, the SHA-256 and the program that looked for viruses. So it can be shown later that the file in your archive is the one with which the run began.

## Where the bytes lie, and how long

In the object store, in parts of 1 MB, each encrypted with a key of the file. That key lies in the database, encrypted with the [encryption key](change-secrets.md#the-encryption-key) of the Runtime. So whoever has the object store alone, or the database alone, reads nothing.

A file with which a run began stays as long as the record of the run, or for the [shorter time](#how-long-files-stay) that the area or the package says. When [the personal data of the case is deleted](record.md#delete-the-personal-data-of-one-case), its bytes, its name and its SHA-256 go too. The record keeps that there was a file, of which kind and how large.

## All files of an area

"Where are files with bank data that are older than 90 days?" The page **Files** of the Console answers it, for operators and auditors. It has every file that came into the area or was written in it, the newest first: those of people, programs, events and systems, those that came with an answer, those of a knowledge base, and those that agents and workflows wrote.

| Column | What it says |
| --- | --- |
| Name | What it is called. Marks beside it: written by an agent, or by a workflow with words of an agent, held for a legal case, personal data was found in it, the same file is in other cases too |
| Case | The case that has it, with a link to its run |
| Who | The person, the access key, the system, the agent or the workflow |
| Size, Age | How large it is, and since when it is here |
| Kept until | The day on which it goes, or why nobody can say one: the case is not over, a hold, a knowledge base |

- **Look for** letters of a name, the beginning of the key of a case, or the name of a person. **Filter** by kind, by "came in" or "written", by age, and by what is held or has personal data.
- **Personal data** is what the [content checks](content-checks.md) found when an agent read the file, by its kind and never the value. A file that no agent has read has no mark, and that does not mean that nothing is in it. Of the kinds, it knows those for which the rules of the area, the package or the organization look.
- **"Did one of our agents write a file that you have?"** Choose the file, and the page says whether and where it was written. The file stays on your computer: [Did one of our agents write this?](written-by-ai.md#did-one-of-our-agents-write-this)
- **As a list** (CSV) it holds every file that fits, not only the page, written as [your spreadsheet](console.md#a-file-in-your-spreadsheet) takes it. A name that begins with `=` starts no formula in a spreadsheet.
- **Names and sizes, not more.** Whoever may not [open a file](#who-can-open-a-file), such as one that somebody sent to an agent in a conversation, sees that it is there and cannot open it.

### How long files stay

`fileDays: 90` in the [settings of the area](runtime.md), or the page Files: 90 days after the end of a case its files go, and the record of the case stays. The end of a case is the end of its last run. Without it, a file stays as long as the record of its run (`recordDays`), and that is also the longest: no setting keeps a file for longer than its record.

- **A package may ask for less time**, with [`keep_files: 30d`](package-format.md) in its head, and never for more. The shorter time holds.
- **A shorter time holds one week later**, and so does the first one of an area. A longer one, or none, holds at once. So you have a week to see a mistake. The page says from which day on it holds.
- **An administrator** changes it on the page, with a reason. When the settings file says a time, the Console can only make it shorter, and a longer one than now needs [a second administrator](area-settings.md).
- **Once an hour** the Runtime deletes what is past its time. Files of a try go after 30 days with the try, files that nobody has used after 24 hours, and those of a knowledge base when somebody takes them out of it.

### Delete files

An operator picks files, says why, and deletes them. It cannot be undone.

- **What goes:** the bytes in the object store, the key of the file, the PDF that was made of it, what was read on its pages, and what the engine kept of the steps of the case, because the text of a file stands there. A test looks for the bytes and for the text in the object store and in every table, before and after.
- **What stays:** the case and its record. `file.deleted` in it says which file, how large it was, who deleted it, when and why; after its time it says so, with the days. The name in it is personal data of the case and goes with it. The record of the area has one line `files.deleted` for each time, with the number of the files and a digest over them. What the agent wrote with the help of the file, such as the sum of an invoice, belongs to the case and stays; so do values that the area [hides](content-checks.md) until [the personal data of the case is deleted](record.md#delete-the-personal-data-of-one-case).
- **What cannot go stays, and the answer says why:** the case is not over, there is a hold on it, a knowledge base has the file, or it belongs to a try. The others go.
- **The same file in two cases** lies there twice, once for each. Deleting one leaves the other, and the page says in how many other cases it is. It counts up to 100, and then says "at least 100".
- **When the object store is away,** nobody can open the file any more, the list says "still being deleted", and it is tried again every minute until the bytes are gone. The [list of what has to be repaired](runtime.md#what-an-operator-has-to-repair) has it as `files.not_deleted`.
- **A failed run cannot go on** after a file of its case was deleted, also not when an operator lets its step try again.

It does not reach copies from before: a backup of the database or of the object store, and what a system got by an action. Set for how long you keep backups.

### Hold a case for a legal case

An operator puts a hold on a case, with a reason such as the number of the court file. From then on nothing deletes its files, its record and its personal data: not a person by hand, not the time of the files or of the records, not `record forget`, which names the files that stay, and not the person whose [conversation](conversations.md) it is, who reads why. The database itself refuses it, so an older program beside this one cannot do it either. Work on the case goes on.

The page lists every hold with who put it, when and why, and an operator ends it with a reason. What is past its time then goes within an hour. After a [restore from a backup](restore.md#what-else-is-older-now) the Runtime puts every hold again that came after the copy. Until the area is open, no time deletes anything. What agents [remember](memory.md#what-has-to-stay-for-a-legal-case) has a hold of its own, which stands in the same list.

### How much room they take

The page says how many files there are and how large they are together. With `files: { spaceGb: 100 }` in the [settings file](runtime.md) of the area there is a limit, counted in GB of 1,000,000,000 bytes. From 80 % on the page says so, and the list of what has to be repaired has `files.space`. When it is full, people, programs, events and knowledge bases hand in no more files (`area_full`, 409) until some are deleted or the limit is higher. **Runs go on:** what they write, what they fetch, and what people give with an answer still comes in. With several Runtimes, each counts for up to half a minute without the files that came in by the others.

### Over the API

| Route | What it does | Who |
| --- | --- | --- |
| `GET /api/v1/areas/<area>/files` | The list: `search`, `kind`, `origin`, `olderThanDays`, `only`, a file that you have by its `sha256` or its [`mark`](written-by-ai.md), or some files by their numbers with `ids`, page by page with `before`, or all as `format=csv` | Operator, auditor |
| `GET …/files-space` | How many there are, their size, the limit, and for how long they stay | Operator, auditor, administrator |
| `POST …/files/deletions` | Deletes up to 200 of them: `{ files, reason }` | Operator, as a person |
| `GET …/holds`, `POST …/holds`, `POST …/holds/<hold>/end` | The holds: what there is, put one on a case, end one | Operator, auditor to read |

With a million files in an area, a page of the list takes less than half a second.

## How many at once

Files are taken in and given out as they come and never lie whole in the memory. Measured with the real program: 50 files of 25 MB at the same moment took 190 MB of memory more, and all were there and looked into after 8 seconds. When all 50 were saved again at the same moment, it was 230 MB. Two files of 50 MB that came from one system and went to another one took 30 to 95 MB more than two small ones, as a form, as the bare bytes, as Base64 or by a link, with the look of the rules into them (`apps/agent-runtime/scripts/measure-files.ts`). Of each program, twelve senders are heard at the same time and four files are looked into; the others wait for their turn. When the program was killed twelve times while 50 files came in and runs began with them, no file was lost or damaged, and each case had one run.
