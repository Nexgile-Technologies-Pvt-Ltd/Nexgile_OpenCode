---
owner: SAG-02
last_reviewed: 2026-12-22
alerts: [SpecsKnowledgeIngestFailing, SpecsKnowledgeExtractUnavailable, SpecsKnowledgeJobsDead]
---
# Knowledge files failing, the extract service down, or knowledge jobs dead

Status: Proposed with SAG-02 (#418). Alerts: `SpecsKnowledgeIngestFailing`, `SpecsKnowledgeExtractUnavailable` and
`SpecsKnowledgeJobsDead` (all ticket), in `infra/observability/alerts/specs-knowledge.yaml`. Kill switch:
`specs.knowledge` ([kill-switches.md](kill-switches.md#specsknowledge)); the inline previews alone:
`specs.knowledge_previews` ([kill-switches.md](kill-switches.md#specsknowledge_previews)); notes opening in the editor
alone: `specs.knowledge_documents` ([kill-switches.md](kill-switches.md#specsknowledge_documents)).

## What it means

People add knowledge files to a spec project, or to the organisation, so that agents and search can read them:
uploads (PDF, Word, Markdown, text and the like, up to `KNOWLEDGE_FILE_MAX_BYTES`; a PDF and a `.docx` up to
`KNOWLEDGE_LARGE_FILE_MAX_BYTES`) and notes written in the web app.
Each version is an object of PLT-17's `knowledge` class. Once the store checked the bytes, the `knowledge.ingest`
job (PLT-02, 3 attempts) converts the file to Markdown, checks the text for secrets, splits it into chunks by heading
and marks it `ready`, when search finds it. A stored chunk holds U+001F after each `<` (`breakTags` in `chunker.ts`), so
PostgreSQL's parser reads no HTML tag in it and `<DatePicker>` is found by its word; search, agents and
`read_knowledge_file` drop it again. Chunks stored before this are read the old way until the file is processed again. The conversion runs where `KNOWLEDGE_EXTRACT_MODE` says: `process` (a
child process of platform-api with no credentials in its environment) or `service` (the extract service,
`extract-service.ts`, at `KNOWLEDGE_EXTRACT_URL`, with no database, storage key or route out).

DRD-11: old Office files (`.doc`, `.xls`, `.ppt`, `.rtf`, OpenDocument) become today's formats with LibreOffice first,
which only the image `knowledge-extract` has ([ADR 0024](../adr/0024-old-office-files.md)). Elsewhere they are refused at the
upload (415, `cannot_read_here`). A saved email needs no such program; when it is `ready`, the job
`knowledge.attachments` makes a file of each file attached to it (`knowledge.attachments_stored` in the log, with numbers only).
Both types alone: the kill switch `specs.knowledge_old_files` ([kill-switches.md](kill-switches.md#specsknowledge_old_files)).

The converter also says what it found while reading (DRD-1, `reading-report.ts`): notes with a code, a count and at most
20 places, kept on the version (`knowledge_versions.reading_report`) with the version of the converter that read it
(`converter_version`; null for one read before this and for a note written in the editor). `no_text`: the file has
no letter and no digit (a scan, or an empty file); `little_text`: a PDF with fewer than 40 letters and digits a page on
average. Such a file is `ready`: it is not an outage, but the agent has little or nothing to read in it. The API and the
extract service can be deployed in either order: an answer without a report is an empty one, and a code the API does not
know yet is left out. After the converter improved, an operator has the files of before read again
([below](#reading-files-again-after-the-converter-improved)).

KB-3: a note written in the editor is a spec document of kind `knowledge` (`knowledge_files.document_id`). Its text is
not converted by `knowledge.ingest`: each new revision the editor stores queues `knowledge.document_index` (once per
5-second bucket of the database's clock, 3 attempts), which checks the document's Markdown for secrets and replaces the
note's chunks with it (`knowledge.document_indexed`, with the status and the number of chunks). While `specs.knowledge`
is off it waits and looks again every 10 minutes (`knowledge.document_index_waiting`). A note written before KB-3 gets
its document the first time it is opened (`knowledge.note_document_created`, audit
`specs.knowledge.note_document_created` with `migrated: true`).

LNG-1.2: a file that is `ready` is found by words at once. Its vectors for the search by meaning follow, from the job
`knowledge.embed` ([below](#vectors-for-the-search-by-meaning)); a file without them is not an error.

A file ends in one of these states; only the first two are outages:

- `failed` / `timeout`, `too_large` or `convert_error`: the conversion took longer than
  `KNOWLEDGE_EXTRACT_TIMEOUT_MS`, gave more than `KNOWLEDGE_EXTRACT_MAX_CHARS` characters or used more than
  `KNOWLEDGE_EXTRACT_MAX_RSS_MB`, or the converter could not read the file (an image whose header does not give its size
  is damaged, and fails the same way). An extract service that does not answer
  fails the job's attempt instead, and after the third attempt the file ends `convert_error`. People see the file as
  Failed with Retry; it stays downloadable.
- `failed` / `upload_rejected`: the store refused the upload (its type or size did not match).
- `failed` / `needs_password`, `wrong_password` or `rights_protected`: the file is locked
  ([below](#files-with-a-password)). Not an outage, and not counted by `SpecsKnowledgeIngestFailing`.
- `refused`: the text holds more secrets than are hidden, or the organisation refuses every file with one
  ([Hidden lines](#hidden-lines); `refused_reason` is the rule and the line, never the value), or it holds
  personal data the organisation's rules do not allow (`personal_data:0`; the bytes are deleted).
  Nothing of it is searchable. That is the check working, not an outage.
- `held`: the file holds personal data and waits for a person's decision ([Personal data](#personal-data)). Not an
  outage either.

- **`SpecsKnowledgeIngestFailing`**: more than 20% of the ingests that finished in the last hour (at least 10) ended
  `failed`. Usually one kind of file the converter cannot read, a converter that got slower, or caps set too low.
- **`SpecsKnowledgeExtractUnavailable`**: in `service` mode, the extract service answered an error (5xx, 401) or did
  not answer for more than 5% of the files sent in the last 30 minutes. New files stay Processing while their jobs
  are retried; search keeps working on the files already ready.
- **`SpecsKnowledgeJobsDead`**: a `knowledge.ingest`, `knowledge.purge`, `knowledge.document_index`,
  `knowledge.reconvert`, `knowledge.recognise` or `knowledge.transcribe` job failed its last attempt in the last hour. A dead purge matters most: a deleted file's bytes must leave the store within 24 hours of the delete.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Finished ingests: `sum by (status) (increase(knowledge_ingest_total{job="nexgile-platform-api"}[1h]))` (`ready`,
  `refused`, `failed`).
- What reading found: `sum by (code) (increase(knowledge_reading_notes_total{job="nexgile-platform-api"}[1d]))`, each
  code once a file.
- Files read again: `sum by (result) (increase(knowledge_reconvert_total{job="nexgile-platform-api"}[1h]))`
  (`converted`; `kept`: the file could not be read again and keeps its text; `skipped`: it changed meanwhile;
  `postponed`: the converter or the store did not answer, so it is tried again).
- Scanned pages: `sum by (result) (increase(knowledge_recognised_pages_total{job="nexgile-platform-api"}[1h]))` (`read`;
  `unsure`: under 60 % sure; `empty`: no text on it; `failed`: too slow, too large or broken), and
  `histogram_quantile(0.95, sum by (le) (rate(knowledge_recognise_page_seconds_bucket[1h])))`, the seconds of one page.
- Recorded meetings: runs, `sum by (result) (increase(knowledge_recordings_total{job="nexgile-platform-api"}[1h]))` (`written`;
  `continues`: the next run goes on; `waiting`: for the switch or the speech models; `failed`; `skipped`), and the seconds that a
  minute of a recording takes, `histogram_quantile(0.5, sum by (le) (rate(knowledge_recording_pace_seconds_bucket[1h])))`
  (12 to 14 with two processors).
- Conversion time: `histogram_quantile(0.95, sum by (le, content_type) (rate(knowledge_ingest_seconds_bucket[1h])))`.
- The extract service: `sum by (result) (increase(knowledge_extract_requests_total{job="nexgile-platform-api"}[30m]))`
  (`ok`, `refused` for a 422 with a reason, `error`).
- Waiting and dead jobs: `sum by (kind) (jobs_queue_depth{kind=~"knowledge\\..+"})` and
  `sum by (kind) (increase(jobs_dead_total{kind=~"knowledge\\..+"}[1h]))`.
- Search: `histogram_quantile(0.95, sum by (le, route) (rate(knowledge_search_seconds_bucket[10m])))`, and the size
  of the index, `max(knowledge_chunks)`. Whether questions are answered by meaning too:
  `sum by (route, result) (increase(knowledge_search_meaning_total[1h]))` (`used`; `slow`: the question's vector took more
  than 300 ms; `unavailable`: the model did not answer. After the last two the answer came from the words alone).
- Vectors: passages that wait, `max(knowledge_passages_waiting)`; computed,
  `sum by (result) (increase(knowledge_embed_passages_total[1h]))` (`stored`; `none`: the model gave no vector); seconds a
  passage, `histogram_quantile(0.5, sum by (le) (rate(knowledge_embed_seconds_bucket[1h])))`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event =~ "knowledge\\..*"`. Lines hold ids, counts and reason
  codes, never a file name (names can hold personal data) or its text:
  - `knowledge.ingest_started` (`file_id`, `version`, `content_type`, `attempt`),
    `knowledge.ingest_finished` (`status`, `reason`, `duration_ms`, `chars`, `chunks`, and `reading_notes`, the codes of
    the reading report when it has any),
    `knowledge.ingest_refused` (`rule`, `line`), `knowledge.ingest_gave_up` (`error`, after the last attempt),
    `knowledge.ingest_waiting` (the kill switch is off), `knowledge.ingest_skipped`;
  - `knowledge.reconvert_started` (the command: `organisations`, `files`), `knowledge.reconvert_finished` (one run:
    `status`, the four counts above, `duration_ms`), `knowledge.reconvert_kept` (`file_id`, `reason`, and `rule` and
    `line` when the secret check refused the new text), `knowledge.reconvert_postponed` (`file_id`, `error`),
    `knowledge.reconvert_waiting` (`switch_off` or `busy`), `knowledge.reconvert_gave_up`; `knowledge.reconverted` for
    each file at level debug;
  - `knowledge.embedded` (one run of the job: `passages`, `without`, `files`, `ended`), `knowledge.embed_without`
    (`file_id`, `passages`: the model gave them no vector) and `knowledge.embed_unavailable` (`reason`, once in ten
    minutes);
  - `knowledge.transcribed` (one run over a recorded meeting: `status`, `from_seconds`, `done_seconds`, `duration_ms`),
    `knowledge.transcribe_gave_up` (nobody could write it down three times), `knowledge.transcribe_due` (`queued`, `deleted`) and
    `knowledge.transcribe_skipped`;
  - `knowledge.pictures_stored` (DRD-8: a file's text has the confirmed descriptions of its pictures; `file_id`,
    `version`, `described`, `chunks`), `knowledge.pictures_kept` (`reason`: the file could not be read again and keeps its
    text; the description waits for the next conversion);
  - `knowledge.file_added`, `knowledge.file_deleted`, `knowledge.purge_finished` (`objects`), `knowledge.purge_skipped`;
  - `knowledge.extract_unisolated` (once at start-up: `process` mode outside development and test),
    `knowledge.chunks_count_failed`; the worker's `job_failed` and `job_dead` lines for `knowledge.*` kinds.
- The extract service's own logs: `knowledge.extract_service_started` at start-up, or the reason it refused to start
  (`extract service: refusing to start …`). It logs nothing per file.

## Personal data

DSI-6: before a version's text is indexed, `knowledge.ingest` looks for personal data in the file's own bytes and in its
converted text ([personal-data.md](../specs/personal-data.md)). `knowledge_versions.personal_data` is the state:

| State | Meaning |
| --- | --- |
| null | nobody looked: stored before DSI-6, or while `specs.personal_data` was off; the review job reads it |
| `clear` | none was found |
| `held` | waits for a decision; no download, preview or search; deleted 7 days after `personal_data_at` |
| `hide` | decided: the ingest job writes the file without the values |
| `hidden` | only the file without the values is stored |
| `kept` | a person kept the values, with a reason in `personal_data_decision` and in the audit log |
| `listed` | found in a file or note that was stored already; it stays readable until someone decides |
| `refused` | by the organisation's rules; `object_id` is null, the bytes are gone |
| `unread` | stored before, and it cannot be read |

- **Logs**: `knowledge.personal_data_hidden` (`kinds`, `columns_left_out`, `objects_deleted`),
  `knowledge.personal_data_expired` (a version nobody decided about was deleted), `knowledge.personal_data_reviewed` (one
  run of the review: `clear`, `listed`, `unread`, `skipped`, `postponed`), `knowledge.personal_data_postponed` (the
  converter did not answer, or `older_converter`). They hold ids, kinds and counts.
- **A person says that a file is stuck**: `held` is not stuck. The Knowledge page has **Decide…** for the people who may
  change the files, and says how many files wait. Nobody else can decide, an operator neither.
- **`older_converter` in the logs**: the extract service is older than the API and does not know the check. Files stay
  Processing until it is deployed; nothing is stored unchecked.
- **A person needs a deleted file back**: the bytes are deleted from the store with the decision, so that they are nowhere.
  They upload the file again.
- **The review of old files is slow**: it reads one file at a time in the places uploads are converted in, for at most 4
  minutes of every 10. `select count(*) from knowledge_versions where personal_data is null` (as the organisation) says
  how many are left; an image is null until the text in it was read.
- **It marks too much, or damages a file**: turn off `specs.personal_data`
  ([kill-switches.md](kill-switches.md#specspersonal_data)) and open an issue with the kind and the shape of the value,
  never the value itself.

## Scanned pages

DRD-5 ([ADR 0022](../adr/0022-text-recognition.md)): a PDF with pages that are pictures becomes `ready` at once, with a note
that text is missing. `knowledge.ingest` keeps each of its pages in `knowledge_pages` and queues `knowledge.recognise`
`{ fileId, version }`, which has the extract service read the scanned ones and puts the file's text together again every 10
seconds and at the end. An image is read in the same way. The version stays the same, and no picture of a page is stored.

- **One run** reads for 60 seconds, then queues the next one, so that several files take turns. A worker does one run at a
  time, after every other job that is due, and in no conversion place: an upload never waits for a scan. A page takes 2 to 4
  seconds of one processor.
- **At most 300 scanned pages of a file** are read (`KNOWLEDGE_OCR_MAX_PAGES`); the note names the pages that are missing.
- **States of a page**: `text` (the file has it), `waiting`, `read`, `failed`, `left_out`. As the organisation: `select
  state, count(*), round(avg(confidence)) from knowledge_pages where file_id = '<id>' group by 1`. Never copy `text`,
  `read_text` or `corrected_text`.
- **Corrections** (DRD-5.3): a person's text of a page stands in `corrected_text`, beside what was read, and `revision` counts
  its changes. The audit entry `specs.knowledge.page_corrected` names the file, the version and the page, never the words. The job
  `knowledge.page_texts` `{ fileId, version }` then puts the file's text together again, within seconds. A conversion of the same
  version keeps the corrections; a new version starts without them and says so (`corrections_dropped`).
- **Logs**: `knowledge.recognised` (one run: `status`, `read`, `unsure`, `empty`, `failed`, `duration_ms`),
  `knowledge.recognise_refused` (`rule`, `page`), `knowledge.recognise_failed` (the file cannot be opened: `reason`,
  `pages`), `knowledge.recognise_gave_up` (the extract service did not answer three times), `knowledge.recognise_due`
  (`files` that were queued again), `knowledge.recognise_skipped`. They hold ids, counts and codes.
- **Pages wait and nothing reads them**: `knowledge.recognise_due` looks every 10 minutes for files whose pages wait and that
  have no job, so an outage of the extract service or a `specs.knowledge_scans` that was off needs no action. If it goes on,
  look at [the extract service](#the-extract-service).
- **A secret on a scanned page** is hidden before the page is stored ([Hidden lines](#hidden-lines)). Too many of them refuse the
  file (`refused_reason` is `rule:line@page`). **Personal data** makes it `held` with one question after the last page. In a version that is older than 24 hours personal data
  is `listed` instead, so that nobody loses a file they work with. Images that were read while `specs.personal_data` was off are
  not looked at again.
- **Files from before DRD-5** are read once `bun run admin knowledge reconvert` was run
  ([below](#reading-files-again-after-the-converter-improved)). For a large organisation this is hours of work for the extract
  service: start with one organisation.
- **It takes too much of the extract service, or reads badly**: turn off `specs.knowledge_scans`
  ([kill-switches.md](kill-switches.md#specsknowledge_scans)).

## Recorded meetings

DRD-14 ([ADR 0029](../adr/0029-recorded-meetings.md)), off until `specs.knowledge_recordings` is on for an organisation. A
recording is an object of the class `knowledge_recording`, which nobody can open before its text is there. `knowledge.ingest`
queues `knowledge.transcribe` `{ fileId, version }`, which has the extract service (or a child process in `process` mode) write
it down five minutes at a time. Each part is stored in `knowledge_recording_parts`, so a run that stops loses one part. At the
end the transcript takes the recording's place in the same version, `knowledge.ingest` reads it like any text, and the
recording is deleted, unless the organisation keeps recordings (`knowledge_recordings.object_id` is where it is then).

- **One run** takes no further part after 10 minutes and queues the next one. A worker writes down one recording at a time,
  after every other job that is due. A minute of sound takes 12 to 14 seconds of two processors.
- **It waits, and nobody writes it down**: `knowledge.transcribe_due` looks every 10 minutes for recordings without a job, so an
  outage or a flag that was off needs no action. If it goes on, ask `GET <KNOWLEDGE_EXTRACT_URL>/healthz`: `"recordings":false`
  means that the service has no speech models. It runs `platform-api`, or an image that was built without `--build-arg
  SPEECH=parakeet`. New uploads answer 415 (`cannot_write_down_here`) meanwhile. platform-api asks again within a minute.
- **After 7 days** a recording that nobody wrote down, or that failed, is deleted (audit `specs.knowledge.recording_deleted`
  with `waited: true`), and its file says so.
- **`timeout`**: five minutes of it took longer than `KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS` (20 minutes): the machine is too
  small or too busy. **`too_large`**: the process needed more than `KNOWLEDGE_SPEECH_MAX_RSS_MB` (2560; 1.4 GB is usual).
- **The image**: `NEXGILE_IMAGE_EXTRACT=<image> bash infra/api/extract-smoke-test.sh` writes a recording of half a minute down in
  it, without a network.
- **Somebody did not agree after all**: delete the file (its recording goes with it, within minutes). Who said that everyone
  agreed is in the audit log (`specs.knowledge.recording_agreed`).
- **Never copy** `knowledge_recording_parts.lines`: it is what people said.
- **It takes too much of the service, or writes nonsense**: turn it off
  ([kill-switches.md](kill-switches.md#specsknowledge_recordings)).

## Forwarded emails

SRC-13 ([ADR 0030](../adr/0030-incoming-mail.md)), off until `specs.knowledge_mail` is on for an organisation. Cloudflare gives each
email to our mail Worker, which posts it to `POST /api/v1/webhooks/mail`. An email that is taken is stored like an upload, by the person
who sent it, and `knowledge.ingest` reads it. `sum by (result) (increase(knowledge_mails_total[1h]))` says what became of them:

- `stored`; `known`: it arrived a second time, and is there already.
- `spf_failed`, `dkim_failed`, `dmarc_failed`: the address in `From` is forged, or their mail server changed. `not_proven`: nothing
  failed, and nothing proves the address. `sent_to_others`: only a signature proves it, and the project's address is not in what was
  signed (a mailbox rule redirected it, or somebody sent an old email again). Nobody can let a single sender through; they upload the email instead.
- `no_results`: Cloudflare did not write `Authentication-Results: mx.cloudflare.net` on top of the email. Nobody can send emails in
  until it does, or until `sender.ts` knows its new name.
- `unknown_address`: no project has that address (any more). `switched_off`: the flag is off for the organisation. `not_a_member`, `may_not_add`: the
  sender is nobody who may add files there. `automatic`: an out-of-office answer or a newsletter. `over_day`: 50 emails of one person
  in 24 hours. `too_large`, `full`, `type_off`: as with an upload.
- `busy`: more than 60 emails a minute for the organisation. These are not refused: their servers try again.
- **Nothing arrives at all**: 401 in the API's log for this route means that the Worker's `MAIL_SECRET` is not
  `PLATFORM_INBOUND_MAIL_SECRET`. The senders' servers try again for some days, so emails are not lost when it is put right soon.
- **A log line, a metric and the audit log never hold** an address, a subject or the project's address. Ask the person when they sent
  it, and compare the time.
- **Somebody spams an address**: the refusals cost nothing, and at most 60 emails a minute are looked at for an organisation. A project's Owner or
  Admin gives it another address.

## Threads from Slack and Microsoft Teams

SRC-13 ([connect-slack.md](../specs/connect-slack.md), [connect-teams.md](../specs/connect-teams.md)), off until
`specs.knowledge_threads` is on for an organisation. Slack calls `POST /api/v1/webhooks/slack`, and Teams `POST /api/v1/webhooks/teams`,
when somebody chooses **Save to Specs**, and once more when they picked a project. The log lines name the chat in `from`. The thread
itself is read by the sync of the project's source of the kind `slack` or `teams`. `sum by (result) (increase(knowledge_thread_messages_total[1h]))`:

- `asked`, `saved`, `again`: the dialog was opened, the thread was saved, or it was there already and is read again.
- `refused` (401): Slack: nobody's signing secret fits. The log line `knowledge.thread_message` has the `reason`: `invalid`, the secret of the
  connection is not the one of the app, and an Owner or Admin enters it again under **Replace sign-in**; `unknown`, no connection to that
  workspace; `too_old`, the message is older than five minutes, or our clock is wrong; `missing`, `malformed`, `not_ours`: somebody else calls
  the address.
  Teams: `invalid`, the token is not one that Microsoft signed for this address; `unknown`, no connection with this app in this tenant,
  such as one whose app in Teams names another client ID; `keys_unread`, Microsoft's keys at `login.botframework.com` cannot be read
  from here, so nobody can say whether a message is Microsoft's; the others as for Slack.
  A wrong secret and a wrong token are in the audit log of the organisation, once a minute at most (`specs.knowledge.thread_refused`).
- `failed`: the chat did not answer in time (Slack waits three seconds for us, Teams five), or refused the sign-in; the person was told to try again.
- `dropped`: more than 120 messages a minute for one connection.
- `not_in_channel`, `not_a_member`, `no_address`, `other_workspace`, `no_project`, `direct_message` and the others: the person read why. Nothing is broken.
- **A thread is saved and no file comes**: as for any source, `knowledge_sync_runs` of its source says why. `knowledge_threads` has the
  row with `due` until a run read it.
- **Files of Slack that nobody can read**: the app has no `channels:read` or `groups:read`. The card of the connection names what is missing.
- **Files of Teams that nobody can read, or that go away**: the app was taken away from the team or from a private or shared channel, or
  its owner did not agree to all three rights. Teams gives them in each team, so the card of the connection cannot name them: a person
  who saves a thread there reads that the app was not added.
- **It goes slowly**: Slack lets the app read some 50 threads a minute. An app that was made elsewhere and only installed in the
  workspace gets 1 a minute: the customer makes the app in their own workspace. Microsoft lets an app read far more.
- **Somebody took back what they wrote**: the file follows with the next run, and earlier versions are deleted with it. At once: **Sync now**
  on the source. A quote in a requirement stays; [removed-files.md](../specs/removed-files.md) is the way for legal reasons.
- **A log line, a metric and the audit log never hold** a word of a thread, a name, an address, or the name of a channel.

## First 5 minutes

1. Find the files: from a person's report (the file id, as `GET /api/v1/orgs/<org>/knowledge` lists it) or from the
   logs: `| event = "knowledge.ingest_finished" | status =
   "failed"`. In the database, as the organisation: `begin; set local app.org_id = '<org>'; select f.id,
   f.project_id, f.status, f.failed_reason, f.refused_reason, f.current_version, v.content_type, v.size_bytes,
   f.updated_at from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version =
   f.current_version where f.id = '<id>'; rollback;`. Do not copy the file's name into a ticket.
2. Which reason dominates? Group the `knowledge.ingest_finished` lines by `reason` and the started lines by
   `content_type`:
   - one content type with `convert_error`: a converter bug for that format (a library update, an unusual file);
   - `timeout` or `too_large` across types: the converter got slower or bigger, or the caps are too low for the files
     people have (compare `knowledge_ingest_seconds` with `KNOWLEDGE_EXTRACT_TIMEOUT_MS`);
   - `convert_error` with `knowledge.ingest_gave_up` lines: the converter did not answer three times, so read the
     extract service section below.
3. One organisation or many? Group the lines by `org_id`. One organisation usually means its files; many point at
   the converter, the extract service or a deploy.
4. Did a deploy of platform-api or of the extract service happen in the last hour?
5. For `SpecsKnowledgeJobsDead`: `begin; set local app.org_id = '<org>'; select id, kind, payload, attempts,
   last_error, finished_at from jobs where kind like 'knowledge.%' and status = 'dead' order by finished_at desc limit
   20; rollback;` (the `org_id` of the `job_dead` line names the organisation).

## Very long files

DRD-12. A PDF is read page by page, and a long Word file, Markdown file or text in parts of about a million characters
(`file-parts.ts`, `long-files.ts`). The converter answers each part as soon as it has it, and the time, text and memory limits hold for each
of them. `knowledge.ingest` keeps the parts in `knowledge_parts` every 5 seconds; after 60 seconds it queues itself again and
gives its place to others (`knowledge.ingest_continues` in the log, with `parts` and `total`). A run that stopped is followed
by one that starts after the last part that was kept. The rows go when the file is ready, refused, held or failed.

- **A file stays Processing for long**: is it moving? `select file_id, version, max(part), max(total), max(created_at) from
  knowledge_parts group by 1, 2`, as the organisation. When the numbers stand still, look for a job of the file: `select status, attempts,
  last_error, run_at from jobs where kind like 'knowledge.ingest%' and payload->>'fileId' = '<id>' order by created_at desc limit 3`. Never copy
  `markdown` into a ticket.
- **Files with the note `pages_left_out`**: a page or part is damaged (it costs no time), stopped the converter twice (`timeout`,
  `too_large`), or comes after `KNOWLEDGE_LARGE_FILE_MAX_CHARS`. More than 20 that stop the converter fail the file with that reason.
- **Memory**: an instance reads one file over 50 MB at a time. It holds the file's bytes itself (up to
  `KNOWLEDGE_LARGE_FILE_MAX_BYTES`), and the converter up to `KNOWLEDGE_EXTRACT_MAX_RSS_MB` beside it: a scan of 194 MB took
  801 MB there, a PDF of 172 MB with 450 pictures 442 MB. On a small machine lower the large limit first.
- **A deploy**: platform-api and the extract service can be deployed in either order. An extract service from before DRD-12
  answers 404 to `/v1/extract-parts`, and gets the whole file as before; one that is older also refuses a file over
  `KNOWLEDGE_FILE_MAX_BYTES` (413), so deploy it first.
- **Turn it off**: `specs.knowledge_long_files` ([kill-switches.md](kill-switches.md#specsknowledge_long_files)).

## Copies that say nearly the same

REG-2. `knowledge.compare` runs every 15 seconds in the worker, for at most a minute. It takes the ready files whose
`knowledge_files.compared_version` is not the one of `knowledge/copies/fingerprint.ts`, newest change first: files from before the
update, new texts and files that moved. For each it writes 128 numbers of the text into `knowledge_fingerprints` (the text cannot be read back
from them) and the files that agree into `knowledge_similar_files`. Comparing one file with 10,000 others takes well under a second.

- **Files are not compared**: how many wait? `select count(*) from knowledge_files where status = 'ready' and compared_version <= 0`,
  as the organisation (below 0: the numbers are written, the files that agree not yet). It must fall from minute to minute. When it stands still, look at the job: `select status, attempts, last_error,
  run_at from jobs where kind = 'knowledge.compare' order by created_at desc limit 3`.
- **An agent does not quote a file that people see**: somebody said that another file replaces it. `select id, superseded_by,
  superseded_at from knowledge_files where superseded_by is not null`, as the organisation; the audit log has
  `specs.knowledge.copies_decided`. A person with the right to change the file presses **Let it count again**.
- **Files are together that have nothing to do with each other**, or copies are not found: note the ids and the agreement
  (`select * from knowledge_similar_files where file_id = '<id>' or other_id = '<id>'`), never the text. **They all count** takes the
  group away for these files. The limits are in `knowledge/copies/groups.ts`.
- **Compare everything again**, after a change to the way texts are compared: raise `FINGERPRINT_VERSION`; the job does the rest.
- **Turn it off**: `specs.knowledge_copies` ([kill-switches.md](kill-switches.md#specsknowledge_copies)).

## Drafts and replaced files

REG-3. What a file says of itself is found where its text is written (`knowledge/states/find.ts`, `readState`), and again after it
gets another name. The job `knowledge.states` does this for files from before, newest change first. What a person says is
in `state_set` and the columns beside it, what a source says in `state_words` and `state_source`; `document_state` is what holds of
the two. Words that were only found (`state_found`) are a proposal and never set `document_state`.

- **Files from before have no badge**: how many wait? `select count(*) from knowledge_files where status = 'ready' and state_read = 0`,
  as the organisation. It must fall from minute to minute. When it stands still, look at the job: `select status, attempts,
  last_error, run_at from jobs where kind = 'knowledge.states' order by created_at desc limit 3`.
- **A badge that is wrong**: `select state_found, state_found_place, state_set, state_set_version, state_source, state_word from
  knowledge_files where id = '<id>'` says where it comes from. A person takes away what was found with **Not a draft**. When one
  phrase is wrong for many files, change `find.ts`, add the phrase to its test, and raise `STATE_READ_VERSION`: every file is
  read again, and what people said stays.
- **A SharePoint file or a Confluence page has no state**: look at `state_words` of the file. Empty means that the source gave no word:
  the library has no approval, or the token of Confluence Cloud may not read page statuses (`config ->> 'readsStates'` of
  `knowledge_connections` is `false` then; **Check now** looks again). A word that is there and does nothing has no meaning
  here: an Owner or Admin says it under **Settings, Connections, States**.
- **The approval states of SharePoint are not read at all**: Microsoft Graph may refuse to answer the column `_ModerationStatus`
  (HTTP 400). The source then goes on without it, for the rest of the run, and tries again in the next one.
- **Turn it off**: `specs.knowledge_states` ([kill-switches.md](kill-switches.md#specsknowledge_states)).

## Sources of a changed file

TRC-2. Where a new text is written, the old one goes to `knowledge_version_texts` and the file gets `sources_due_at` when a requirement quotes it (`knowledge/version-texts.ts`).
The job `knowledge.source_changed` runs every 15 seconds in the worker, for at most a minute, takes these files, longest waiting first,
and writes what became of each passage into `requirement_source_files`. It logs `knowledge.source_changes` with the number of files and
of sources that are the same, changed and gone, never a word of them.

- **A change is not found**: does the file wait? `select status, sources_due_at from knowledge_files where id = '<id>'`, as the organisation. It
  must be `ready` first. When many wait (`select count(*), min(sources_due_at) from knowledge_files where status = 'ready' and sources_due_at is
  not null`), look at the job: `select status, attempts, last_error, run_at from jobs where kind = 'knowledge.source_changed' order by created_at desc limit 3`.
- **`knowledge.source_changes_failed` in the log**: one file could not be compared; every run tries it again, and the others go on.
- **A passage is said to have changed that says the same**: `select state, read_better, now_file_id, now_version, changed_at from requirement_source_files where
  source_id = '<id>'`. `read_better`: only the text was read again. `now_file_id` is another file: a person said that it counts instead.
- **Nobody was told of a change**: `select told_at from requirement_source_files where source_id = '<id>'` is set when the notification
  `specs.source.changed` was made, for the author of the spec and the people who may approve, once a day for a file; never for `read_better`.
- **An approval is refused with `changed_sources`**: the spec's policy asks that each changed source is looked at. The page Sources
  to check of the project lists them (`…/sources-to-check?document=<id>`).
- **Compare a file again**: `update knowledge_files set sources_due_at = now() where id = '<id>'`, as the organisation. It is safe at any time.
- **Turn it off**: `specs.source_changes` ([kill-switches.md](kill-switches.md#specssource_changes)).

## Files that had to be deleted

SRC-19 ([removed-files.md](../specs/removed-files.md)). A file goes by the rule of its source (`knowledge.remove_gone`, after each sync, when a rule is set,
and every ten minutes from `knowledge.removals_due`), or because an Owner or Admin deleted it for legal reasons. Its row, versions and
search text go in that transaction, with the words quoted from it. The texts of its versions stay in `knowledge_version_texts` until the job
`knowledge.removal` has looked where they are quoted. Then they go, `knowledge.purge` deletes the bytes, and the row in
`knowledge_removals` says `removed`. Logs: `knowledge.gone_removed`, `knowledge.file_erased`, `knowledge.removal_finished`,
`knowledge.removals_restarted` (a job was lost and started again): ids and numbers, never a name.

- **An entry of Removed files stays "Being deleted"**: `select id, state, tries, taken_until, asked_at from knowledge_removals where state =
  'removing' order by asked_at`, as the organisation. After four tries the look for quotes is given up, the text goes, and `places_state` is `unknown`.
  Look at the job: `select status, attempts, last_error, run_at from jobs where kind = 'knowledge.removal' order by created_at desc limit 3`.
- **A file that is gone at its source is not deleted**: `select f.source_state, f.source_missing, f.source_gone_at, s.delete_after_days, s.state from
  knowledge_files f join knowledge_sources s on s.id = f.source_id where f.id = '<id>'`. It goes when it is `withdrawn`, the days since `source_gone_at` are over, a
  sync ended after them (`s.synced_at`; not for a rule of 0 days), the source is `active` or `paused`, and no sync of it is open. `asked`: many files are gone at once, and an Owner or Admin has to answer first.
- **Files were deleted that are still at the source**: turn off `specs.knowledge_removals` at once
  ([kill-switches.md](kill-switches.md#specsknowledge_removals)). A sync with everything copies them again as new files; what was quoted from them stays gone.
- **A file does not come although it is at the source**: was it deleted for legal reasons? A sync leaves it out without a word. `select count(*) from
  knowledge_never_copied`, as the organisation, says how many originals there are. They cannot be read back from the table: it holds checksums. To let
  one be copied again, an Owner asks for it in writing; then delete its row by `removal_id`, with a reviewer.
- **After a restore of the database** such files are back: [backups.md](backups.md#a-restore-brings-deleted-files-back).
- **Deleting takes long on a large organisation**: the look reads every text of the organisation once for as many removed files as
  have 6 MB of text together, and a run ends after a while and queues the next one.

## Withdrawn files

TRC-3. `source_state` is `withdrawn`, since `withdrawn_at` and with `withdrawn_reason`, for a file whose original is gone, or that a person
marked (`withdrawn_by`, `withdrawn_note`; such a file has no `source_id`). The end of a sync asks the source for the reason
(`whyGone` of the connector) of 200 files at most and for 20 seconds. The job `knowledge.source_changed` tells people within 15 seconds and
sets `withdrawn_told_at`; after `no_access` it waits for 7 days. A file that is back keeps its `withdrawn_*` columns until that job closed
what was asked.

- **A file is said to be withdrawn whose original is there**: `select source_state, withdrawn_at, withdrawn_reason, withdrawn_told_at, source_url from knowledge_files
  where id = '<id>'`, as the organisation. `out_of_scope`: the folders, labels or dates chosen for the source leave it out. `no_access`: the account
  of the connection may not open it; somebody gives the right back at the source, and the next sync does the rest. Never set the
  columns by hand: the next full sync says it again.
- **No reason is shown**: the source did not answer in time, or it is a script's, which cannot say why. The file is withdrawn all the same.
- **Nobody was told**: `withdrawn_told_at` is null while it waits. Look at the job as in [the section above](#sources-of-a-changed-file);
  `knowledge.withdrawals_failed` in the log names the organisation, and the next run tries again.
- **An agent quotes an old rule as if it held**: `withdrawn_at` of that file must be set. The tools leave withdrawn files out unless they are asked for
  them (`includeWithdrawn`), and then each answer names the date.
- **Turn it off**: `specs.knowledge_withdrawals` ([kill-switches.md](kill-switches.md#specsknowledge_withdrawals)).

## Who may read a copied file

SRC-6. The files of a source with the rule `source` are read by who may open them there ([knowledge.md](../specs/knowledge.md#how-the-people-of-the-source-are-found)).
`knowledge_files.access_state` is `mirrored` with a list of readers, or `unknown`, which nobody reads. `access_checked_at` is as of when
that holds. As the organisation, with `files: 'platform'`, or as an operator:

```sql
select access_state, access_reason, count(*), min(access_checked_at) from knowledge_files where source_id = '<id>' and status <> 'deleted' group by 1, 2;
select state, readers_rule, readers_next_at, wait_until from knowledge_sources where id = '<id>';
```

- **"I cannot find a file that I can open in SharePoint."** Look at `access_reason` first. `mirrored`: the person is matched by the
  confirmed address of their account with the address or the sign-in name there; a group counts when its people could be read.
  A person who was given a right there is found here with the next reading of the file, within 24 hours, or when anybody who may read
  it asks. **Check now** at the connection reads all closed files again at once, and the people of groups that we were not told before.
- **One file, or many of the same kind, are closed.** `access_reason` says why, and **Settings**, **Files nobody can read** shows the
  organisation's Admins the same with what to do. `select access_reason, count(*) from knowledge_files where access_state = 'unknown' group by 1`
  as an operator is the whole platform's. `only_anyone_link` and `nobody_named` are as they should be. **`unknown_kind`** is a kind of
  permission that has no rule: the log line `knowledge.permission_kind_unknown` names the kind, never a person. Give it a row in
  `connectors/reader-rules.ts` and in the table of [knowledge-sources.md](../specs/knowledge-sources.md#who-reads-the-copy); a test compares both.
- **A file that is shared with the whole company has no readers**: with `company_unread` the right is missing; with `nobody_named` for
  many such files at once look whether the kill switch `specs.knowledge_company_readers` is off. The people of the company are one group for a source, read once in 45 minutes at most.
- **`no_right` for all files of a source**: the app is not shown who reads. **Settings**, **Connections** names the missing right. In
  Google Drive the account is a Viewer in place of a Contributor; `groups_unread` there is the admin role Groups Reader, the Admin SDK API
  that is not turned on, or a group of another company, whose people Google tells nobody.
- **`check_failed`, or many 503 `readers_not_checked`**: the source does not answer. Log lines: `knowledge.readers_checked` (one for each
  source an answer waited for: `result` is `read`, `late`, `stopped` or `off`, with the time in `ms`), `knowledge.readers_read` (a run
  of the daily reading: `outcome` and the connector's `code`), `knowledge.readers_closed` (files closed after a day). The connection has
  the problem in `last_error_code`.
- **Answers are slow by 2 seconds**: the source is slow. After an answer that waited in vain, this process does not wait for it again for
  10 seconds, and the daily reading takes over what was missing. If it goes on, `specs.knowledge_source_permissions` ends the asking; read
  [what that closes](kill-switches.md#specsknowledge_source_permissions) first.
- **A source is never due** (`readers_next_at` is null with the rule `source`): set nothing by hand. **Sync now** or **Check** makes it due.
- **Somebody reads what they may not open there**: choose "Only people you choose" at the source, which holds at once, and then find out
  why: `knowledge_list_readers` with `knowledge_principals` says by which person or group they are let in, and in which layer.
  Addresses are personal data: do not copy them into a ticket.

## A connection whose access ends

SRC-9. `knowledge.connections_due` (every hour) queues a check of each connection that was not checked for 20 hours, was refused since, or did not
answer an hour ago (`knowledge.connection_check`), and tells of the ends that come near. `access_ended_at` is since when the document system lets a
connection in no more: the end date that passed, or when it was first refused. As the organisation, or as an operator:

```sql
select id, kind, state, last_error_code, last_checked_at, credential_expires_at, access_ended_at from knowledge_connections where org_id = '<org>';
select user_id, dedupe_key, created_at from notifications where org_id = '<org>' and type = 'knowledge.connection_ending' order by created_at desc limit 20;
```

- **"Nobody told us that the secret ended."** `credential_expires_at` is null: no end was typed, and the systems do not tell us one. The
  refusal is told once, after a check found the same. The card says who looks after the connection; that person and the Owners are told.
- **Files say "Not checked since"**: `access_ended_at` is set. They close 7 days after it (`access_reason` is then `access_ended`), unless their
  permissions were older than a day when the access ended. **Replace sign-in** or **Check now** ends that at once when the system lets us in.
- **`knowledge.connection_tell_failed`** in the log names a connection whose people could not be told; the next hour tries again.
- **`last_checked_at` is days old for all connections**: look at the queue for `knowledge.connections_due` and `knowledge.connection_check`.
- **Turn it off**: `specs.knowledge_connection_care`; read [what that closes](kill-switches.md#specsknowledge_connection_care) first.

## Files that stay at their source

SRC-11. A connected source with `originals = 'at_source'` keeps the text of its files and no bytes: such a version has no object, and
`knowledge_versions.original_ref` holds the id of its original. Whoever needs the bytes (the first conversion, scanned pages, an image for
the agent) reads them at the source for that moment (`originals.ts`). As the organisation, or as an operator:

```sql
select id, kind, state, originals, originals_at, wait_until from knowledge_sources where org_id = '<org>' and originals = 'at_source';
select f.status, f.failed_reason, count(*), sum(v.size_bytes) as there, sum(v.text_bytes) as here, count(v.object_id) as copies_left
  from knowledge_files f join knowledge_versions v on v.file_id = f.id where f.source_id = '<source>' and f.status <> 'deleted' group by 1, 2;
```

- **Files are Failed with `source_unavailable`**: the source gave no original for 8 hours, or refused it three times. The next sync asks for up
  to 500 of them again. Look at the connection first ([below](#a-connection-to-a-document-system-does-not-work)).
- **`knowledge.original_away`** in the log says why an original could not be read: `waiting` (the source asked for time), `unavailable`,
  `changed` (another version is there; the next sync brings it) or `gone`. **`knowledge.original_read`** says that one was read,
  with its bytes and never its name. Many of them for one source mean that something needs originals again and again: look for files whose
  conversion fails.
- **`copies_left` stays above 0 after an Admin chose "Keep only the text"**: the job `knowledge.let_originals_go` deletes 100 copies a
  transaction. `select * from jobs where kind = 'knowledge.let_originals_go' and org_id = '<org>'` says how far it is. It stops
  by itself when the source copies again.
- **"I cannot open the file."** The document system refused the person: they need access there. Nexgile hands on none.
- **An improved converter** reads the files of such a source after a sync by itself, 5,000 a day; nobody starts it. The job is
  `knowledge.reconvert` with a `sourceId`.
- **Turn it off** for new sources: [`specs.knowledge_text_only`](kill-switches.md#specsknowledge_text_only).

## Files that hold for a time

TRC-4. `valid_from` and `valid_to` of `knowledge_files` are what counts: a person's word (`valid_set_at`, `valid_set_by`), else the source's
(`valid_source_from`, `valid_source_to`). `valid_found_*` is what the file's own first page names; it only shows as a question.
`requirement_sources` has the same for one passage, which counts instead of its file's while `valid_set_at` is set. Which day it
is follows from `settings->>'timeZone'` of the organisation, else UTC. The job `knowledge.validity` (worker, every hour) tells people 30 days before
the last day and on the day after it, and notes that in `valid_told_to` and `valid_told_step`; `knowledge.validity_read` (every minute)
reads the files from before.

- **The days of a file are wrong**: `select valid_from, valid_to, valid_set_at, valid_source_from, valid_source_to, valid_found_words from knowledge_files
  where id = '<id>'`, as the organisation. Set by a person: they change it, or press **Undo**. From the source: look at the column there, and
  at `valid_from_column` and `valid_to_column` of `knowledge_connections`. A day that is one off comes from a site outside UTC-10 to
  UTC+13: a person sets the days of such files.
- **No file has a day from the columns**: `valid_columns_at` is when the names changed. The next full run has to be over
  (`knowledge_sync_runs`). When SharePoint does not know one of the names, the library's files are copied without days: compare the names
  with the address of the column's settings.
- **It ends a day too early or too late**: look at the time zone under Settings > General.
- **Nobody was told**: `valid_told_step` is null while it waits. `knowledge.validity_failed` in the log names the organisation, and the next run
  tries again. The list Sources to check does not wait for the job.
- **An agent uses a rule that is over**: `valid_to` of that file must be set; days that the text names count only once a person took them.
- **Turn it off**: `specs.knowledge_validity` ([kill-switches.md](kill-switches.md#specsknowledge_validity)).

## Who keeps a file

TRC-5. `owner_user_id` and `owner_label` of `knowledge_files` are what counts: a person's word (`owner_set_at`, `owner_set_by`), else the source's
(`owner_source_user_id`, `owner_source_label`). `owner_source_ref` is what the source names its owner by: `person:<id there>`, or `team` for
the team of a SharePoint site. A sync only writes that down. At the end of each good run the connector is asked whose accounts these
are (`owners/look-up.ts`): at most 200 people and for 60 seconds, those never asked about first. A person without an account here and the
team are asked about again after a day, a member after 30 days. An address is compared with `users.primary_email` of the members and
dropped; it is in no column and no log line.

- **A file has no owner**: `select owner_source_ref, owner_source_label, owner_source_at, owner_set_at from knowledge_files where id = '<id>'`, as the
  organisation. `owner_source_at` is null: nobody was asked yet, or the source did not let us. For Confluence Cloud the token needs
  `read:confluence-user`; for SharePoint the app must be able to read the site's list of people, which `Sites.Selected` with `read` allows.
  `knowledge.owners_unfinished` in the log has the source and a code; the next run goes on with the rest.
- **The owner is a name and not the member**: the address there is hidden (Atlassian's default), is another one than here, or is not confirmed here.
  A person names the owner on the file.
- **A question went to the wrong person**: `select reason, to_user_id, owner_label, asked_at, reminders from source_questions where thread_id = '<id>'`.
  Whom a question went to is never changed afterwards: resolve the comment and ask again.
- **No reminders**: the job `specs.source_questions.remind` (worker, every hour, from 06:00 UTC on). `specs.source_questions.remind_failed` names the
  organisation and the project. Whoever may not comment in the project any more is not reminded.
- **Turn it off**: `specs.knowledge_owners` ([kill-switches.md](kill-switches.md#specsknowledge_owners)).

## Levels, and words the agent does not get

SRC-16. The level of a file is `trust_set` of `knowledge_files` while it holds, else `trust` of its source, else `working`. `approved`
holds only while `trust_set_version` is `current_version`; a change of the text without a new version (a note, a corrected page, the
words for a picture) empties `trust_set_version`. The other two levels hold for every version.

- **A file does not count as approved any more**: `select trust_set, trust_set_version, current_version, trust_set_at from knowledge_files where id = '<id>'`,
  as the organisation. The text changed since. An Owner or Admin looks at it and gives the level again; do not set it by hand.
- **Who approved it**: the audit actions `specs.knowledge.trust_set` and `specs.knowledge.source_trust_set`. That an approval ended because the text
  changed has no entry of its own; the file's new version has.
- **An ordinary sentence is left out**: `select ordinal, left_out from knowledge_chunks where file_id = '<id>' and left_out is not null` says why
  (`speaks_to_ai`, `unseen`). These are the customer's words: do not copy them into a ticket. For `speaks_to_ai` the list is
  `knowledge/left-out/patterns.ts`; its test has sentences that must not match, so add this one there. There is no way to show one
  sentence to agents. The customer can write it without speaking to a machine.
- **`unseen`, and the words are plain to see**: the converter took a colour for the one behind the words (`convert/*-unseen.ts`). Ask for
  the kind of file and where the words stand.
- **Files from before the release** are read this way after `bun run admin knowledge reconvert`. Notes written here are read with their next edit.
- **How many files have such words**: `knowledge_reading_notes_total{code="addresses_ai"}`. Many at once from one source: ask the organisation
  whether somebody writes them there.
- **Turn it off**: `specs.knowledge_trust` and `specs.knowledge_left_out` ([kill-switches.md](kill-switches.md#specsknowledge_trust)).

## Confidentiality labels

SRC-15 ([confidentiality-labels.md](../specs/confidentiality-labels.md)). A file has labels from three sides: `label_id` (a person),
`source_label_ids` (its source) and `inner_label_ids` (its own bytes). `knowledge_labels.rule` is what an Owner or Admin decided; null means
`knowledge_label_settings.default_rule` (`search_only` without a row). The policies `kept_from_model` take files away from a transaction that
reads for a model (`app.model`). As the organisation:

```sql
select origin, name, rule, connections, position, external_id from knowledge_labels where org_id = '<org>' order by origin, name;
select f.id, f.status, f.refused_reason, f.label_id, f.source_label_ids, f.inner_label_ids from knowledge_files f where f.id = '<file>';
select id, kept_files, given_files, agent_model from spec_agent_chat_messages where id = '<answer>';
```

- **"The agent does not find a file that I can see."** Look at the file's labels and their rules first. A label with `rule` null waits for a
  decision. `connections` has ids of `org_ai_connections`, or `nexgile`; the answer's `agent_model` says on which one it ran. `unknown` is a
  program from outside, or a workspace: it gets only what every model may get.
- **"The agent got a file it should not have."** Take it seriously: note the answer's id and look at `given_files`, `agent_model`
  and the audit actions `specs.knowledge.label_changed` and `specs.knowledge.label_set`. A rule holds from the next question on, and not for
  an answer from before. A file that has no label here had none at its source when it was last listed, or was read before labels were
  read ([below](#reading-files-again-after-the-converter-improved)).
- **Labels of SharePoint are missing** for a whole library (`source_label_ids` is `{}` for each of its files): the library has no sensitivity
  labels, or Microsoft Graph refused the column of the label (`_DisplayName`). Then the list is asked for without it, the sync goes on, and
  the labels inside the files still count. A listing of changes that began before names no label either: the next full one does.
- **Files are Refused with `label:0`**: their label says "Do not copy", and their contents are gone for good (`specs.knowledge.label_contents_removed`). After
  another rule, the next full sync brings those of a source back. Uploaded files have to be uploaded again.
- **Contents are still here after "Do not copy"**: the job `knowledge.label_contents` removes them, 25 files a transaction, and
  logs `knowledge.label_contents_removed` with their number. As the organisation:
  `select status, attempts, last_error from jobs where kind = 'knowledge.label_contents'`. Reading as a person is refused at once, before the job ran.
- **Many labels come from a wiki**: somebody ticked **Count every label of Confluence pages**. After 500 labels the rest count as
  **All other labels** (`external_id` `*`).
- **Turn reading labels off**: [`specs.knowledge_labels`](kill-switches.md#specsknowledge_labels). The rules in place hold on.

## The text of a file and its passages

TRC-6. `GET …/knowledge/:fileId/text` reads the passages of the current version from `knowledge_chunks`, and those of an earlier one from
`knowledge_version_texts`. `knowledge_chunks.page` is the page a passage starts on; null for a file read before that release, until it is
read again (**Retry** on its row, or its next version). `knowledge_passages` holds what answers of the agent cite: the headings
and the words, by which a passage is looked for again in every version.

- **The wrong place is marked, or none**: `select version, heading_path, quote from knowledge_passages where id = '<passage of the address>'`, as
  the organisation. No row: the id is of a source of a requirement (`requirement_sources`), or it is not kept any more. The words are looked for as
  `findQuote` does it: spaces, hyphens at line ends and quotation marks do not count; where they stand twice, the headings decide.
- **A PDF opens at its first page**: `select count(*), count(page) from knowledge_chunks where file_id = '<id>'` says whether it has pages.
- **"It could not be marked on the page itself"**: the page is a scan, or the PDF stores its words in another order. Nothing is wrong.
- **A value that was hidden is in a passage**: hiding values masks `knowledge_passages` in the same transaction. If one is still there, delete
  its row: the chip then says that the passage is not kept.
- **Turn it off**: `specs.knowledge_passages` ([kill-switches.md](kill-switches.md#specsknowledge_passages)).

## The map of a long file

TRC-8 ([what people see](../specs/knowledge.md#the-map-of-a-long-file)). The outline is made from `knowledge_chunks` each time it is asked for, and stored nowhere.
The id of a section is `<reading>:<first part>-<last part>`: the parts are `knowledge_chunks.ordinal`, and the reading is the id of the
file's first part, which is another one each time the file is read. `knowledge_chapters` holds the sentence of each chapter, for one reading.
`knowledge_reads` holds the parts that an answer or a job has opened so far; its rows go when the answer or the job ends, and what an
answer read then stands in `spec_agent_chat_messages.knowledge_read`.

- **No sentences**: `select status, error_code, error_detail, created_at from agent_jobs where kind = 'describe_chapters' and org_id = '<org>' order by created_at desc`.
  No row: no agent looked at the outline of the file yet, its text has at most 100,000 characters or one chapter,
  `specs.knowledge_chapters` is off, or the job was refused (no AI connection, the daily limit): `knowledge_chapters_not_described` in the
  log says why, and the next look tries again. After a job that failed it is tried again a day later at the earliest.
- **A sentence is wrong**: delete the file's rows in `knowledge_chapters`. They are written again at the next look at the outline.
- **"The file was read anew since that section was named"**: that is right after a new version, **Read again** or hidden values. The agent asks for the
  outline again.
- **An answer names a chapter as not read that it quotes**: it knew the passage from the search or from its prompt, and did not open the chapter.
- **Turn it off**: `specs.knowledge_outline`, or only the sentences: `specs.knowledge_chapters` ([kill-switches.md](kill-switches.md#specsknowledge_outline)).

## Files with a password

DRD-13. A PDF or an Office file that needs a password ends `failed` / `needs_password`. A person enters it (`specs.knowledge.unlock`),
and the platform-api instance that got the request converts the file itself: a job's payload is a row of the database, and
a password must be in none. It goes to the converter before the file's bytes, on the standard input of the process or in
the body of `POST /v1/extract-locked`, never in an argument, a header or an environment. The audit log has
`specs.knowledge.password_entered` with the file and the version.

- **A file stays Processing after a password was entered**: the instance that converted it is gone. The job queued for it
  15 minutes after the password was entered ends it `needs_password`, and people enter it again. An instance that is
  stopped in order gives its files back at once.
- **`knowledge.unlock_retried` in the log**: the extract service did not answer; the instance tries three times with the
  password it holds, then asks again.
- **A deploy**: platform-api and the extract service can be deployed in either order. An extract service from before
  DRD-13 answers 404 to `/v1/extract-locked`, and the file asks for its password again.
- **Nobody can get a password back from us.** To look into one file, ask the person for an unlocked copy.

## Hidden lines

Lines that look like a secret are hidden and the rest of the file is read (DRD-9,
[knowledge.md](../specs/knowledge.md#lines-that-look-like-a-secret)). The text says `[line hidden: looks like a secret]` instead.

- **Where to look**: the note `hidden_lines` in the version's `reading_report`, `knowledge_pages.hidden_lines` for a page, and the
  audit action `specs.knowledge.lines_hidden`. They hold the rule and the line, never the value. The metric
  `knowledge_reading_notes_total{code="hidden_lines"}` counts the files.
- **A person says that a normal line is hidden**: the line has the shape of one of the rules in
  `packages/shared/src/artifacts/secret-patterns.ts`, which the audit entry names. There is no way to show one line; a better rule needs a
  release, and then `bun run admin knowledge reconvert` after `KNOWLEDGE_CONVERTER_VERSION` went up.
- **A secret was found in a chunk, a log line or an answer all the same**: treat it as an incident. The person changes the secret first,
  then deletes the file; the chunks go with it at once.
- **Files that were refused before this release** stay refused until a person presses **Retry**.

## Mitigations

- **One file fails**: a person with the right to manage it (an Editor of the project, an owner or admin for the
  organisation's files) presses Retry, or `POST /api/v1/orgs/<org>/knowledge/<fileId>/retry`; it converts the current
  version again. Retry answers 409 `conflict` for a file that is not failed (`not_failed`) or whose upload never
  arrived (`not_stored`: upload the file again instead). A file that was refused for a secret can be retried too: it is
  read when the organisation turned **Refuse files with secrets** off meanwhile, and refused again otherwise. One that was refused for its
  personal data cannot: its bytes are gone.
- **A converter bug for one format**: roll back the deploy that brought it, then Retry the files (they keep their
  bytes). Until then the people affected can upload the text as a note.
- **Caps too low**: raise `KNOWLEDGE_EXTRACT_TIMEOUT_MS`, `KNOWLEDGE_EXTRACT_MAX_CHARS`,
  `KNOWLEDGE_LARGE_FILE_MAX_CHARS` or `KNOWLEDGE_EXTRACT_MAX_RSS_MB` (environment variables of platform-api, and of the extract service in `service`
  mode; [limits.md](../cloud/limits.md)) and restart; then Retry the files.
- **Folders misbehave** (KB-2: a folder change is slow, or folders end up in a wrong shape): turn
  `specs.knowledge_folders` off (`bun run admin flags kill specs.knowledge_folders …`,
  [kill-switches.md](kill-switches.md#specsknowledge_folders)). Folders keep showing and files can still be taken out
  of them; nothing else about the files changes. A folder that will not delete holds files or folders (409
  `folder_not_empty` with their counts): the person moves them out first.
- **Copying from a connected system misbehaves** (SRC-5): [knowledge-sync.md](knowledge-sync.md).
- **Knowledge misbehaves everywhere** (wrong files in search, a converter that endangers the service): turn the kill
  switch off, `bun run admin flags kill specs.knowledge …`. Uploads, notes and Retry answer 403 `feature_disabled`, and
  files waiting for conversion stay Processing (the job looks again every 10 minutes). Reading, search, download and
  delete keep working, so people can still remove a file.

### The extract service

- Is it up? `GET <KNOWLEDGE_EXTRACT_URL>/healthz` from a platform-api task answers 200. If it does not answer, follow
  OPS-02's service runbook for the `api-service` instance that runs it (restart, scale, its own logs).
- Old Office files are refused though the service runs (415, `cannot_read_here`): `GET <KNOWLEDGE_EXTRACT_URL>/healthz` says
  `"oldOffice":false`. It runs the image `platform-api`. Deploy `knowledge-extract` for it, the same Dockerfile with
  LibreOffice: `docker build -f infra/Dockerfile.api --build-arg OFFICE=libreoffice --build-arg SPEECH=parakeet …`, with the command
  `bun src/knowledge/extract-service.ts`. platform-api asks again within a minute.
- Every old Office file ends `convert_error` or `timeout` and files of other types do not: LibreOffice does not start in
  the image. `NEXGILE_IMAGE_EXTRACT=<image> bash infra/api/extract-smoke-test.sh` shows it. Until it is mended, turn
  `specs.knowledge_old_files` off, so that people hear it at the upload.
- `result="error"` with 401: platform-api's `KNOWLEDGE_EXTRACT_TOKEN` and the service's differ (a token rotated on one
  side only). Set the same token on both and restart the service, then platform-api.
- The service refuses to start (`refusing to start with platform credentials` in its log, exit code 78): its
  environment holds a database URL, an
  `OBJECT_STORAGE_*` variable or a platform key, copied from platform-api's. Remove them; the service must never hold
  them.
- The service (or platform-api in `process` mode) refuses to start with `KNOWLEDGE_OCR_LANGUAGES: there is no
  <code>.traineddata`: a language of scanned pages has no file. Put the file into the folder that
  `KNOWLEDGE_OCR_LANGUAGE_DIR` names, or take the code out of the list.
- While the service is down, files wait in Processing and their jobs are retried; the ones that used up their three
  attempts end `convert_error`. Once it answers again, Retry those files: find them with `select id from
  knowledge_files where status = 'failed' and failed_reason = 'convert_error' and updated_at > '<start of the
  outage>'` as each organisation, and send Retry for each.
- Falling back to `process` mode (`KNOWLEDGE_EXTRACT_MODE=process`) works, but converts files inside platform-api's
  network: only for a short outage, with the security owner's agreement, and switched back once the service runs.

### Vectors for the search by meaning

The job `knowledge.embed` runs on the worker every 15 seconds, for up to 50. It computes the passages of the file that
changed last and still misses vectors, 16 at a time, and marks the file (`knowledge_files.vectors_model`) when it has all
of them. Of the files of the last day those with up to 64 passages come first, then those with up to 256 and 1,024, so that
nothing short waits behind a manual. Files older than 15 minutes get `KNOWLEDGE_EMBED_FILL_PERCENT` of the time. The model runs in processes of its own,
at most two beside a service that has it: one for passages, at a low priority and ended a minute after the last one, and
one for questions.

- `knowledge_passages_waiting` stays above 0 and does not fall: look at the job's lines. `ended: "time"` means it is
  working and there is more to do: about half a second of two processor cores a passage, twice that at 50 %. No lines at
  all: is the switch `specs.knowledge_meaning` off, does the start-up line say `knowledge_embed: off` (no model) or
  `vector_missing` ([database.md](../cloud/database.md#search-by-meaning))?
- `knowledge.embed_unavailable`, by its `reason`: `too little memory is free to start the model` (under 800 MB: give the
  machine more memory, or run the model in the extract service), `the model could not be started` or `loaded` (the files in
  `KNOWLEDGE_EMBED_MODEL_DIR`: `bun run models:fetch <folder>` checks and repairs them), `the extract service answered …` or
  `did not answer` (is it up, and has it the same token and a model? 503 is no model). The next run tries again by itself;
  nothing is lost and nothing has to be repeated.
- `knowledge.embed_without` for many passages: the model's process ends while it computes them. Is it above its memory cap
  (`KNOWLEDGE_EMBED_MAX_RSS_MB`)? The passages stay found by words; reading the file again (Retry, or a new version) asks for
  them once more.
- The machine is slow since the update: files from before are being filled in. Lower `KNOWLEDGE_EMBED_FILL_PERCENT` (5 leaves
  95 % of the time free), or `kill specs.knowledge_meaning` for the working day.
- `knowledge_search_meaning_total` has many `slow`: the processor is busy, and questions wait for it. A question takes about
  25 ms alone and up to 125 ms beside passages and conversions. Lower `KNOWLEDGE_EMBED_FILL_PERCENT`, or give the machine
  more processor. Many `unavailable`: see `knowledge.embed_unavailable` above. People get answers either way.
- People say the search finds things that have nothing to do with their question: a question without an answer finds what is
  nearest to it. The least similarity is `LEAST_SIMILARITY` in `apps/platform-api/src/knowledge/meaning.ts`; before you change it,
  run `bun scripts/knowledge-search-eval.ts --check` (it prints how many of its 60 questions find their passage, and how many of
  20 without an answer find nothing). `kill specs.knowledge_meaning` gives an organisation the search by words alone.
- The database's log has `knowledge_search_meaning: …` as a warning: that search answered from the words. In an organisation with
  more than 10,000 passages it needs the index `knowledge_chunk_vectors_near_384`; without it, or while it is not valid, nothing is
  found by meaning. The next run of the migrations builds it ([database.md](../cloud/database.md#search-by-meaning)).
- How far is it, as an organisation: `select count(*) filter (where vectors_model is null) as waiting, count(*) from
  knowledge_files where status = 'ready';`.

### Reading files again after the converter improved

A change of the converter that gives a file another text or report raises `KNOWLEDGE_CONVERTER_VERSION`
(`reading-report.ts`). New uploads are read by the new converter; a file of before keeps its text until someone uploads
it again or an operator starts the job `knowledge.reconvert` (DRD-1, `reconvert.ts`). This is work for a quiet hour, not
for an incident.

1. Deploy the new release of platform-api and, in `service` mode, of the extract service. While the service is the
   older one the job changes nothing: it logs `knowledge.reconvert_postponed` with `error: older_converter` and waits.
2. See how many files there are, in one organisation or in all: `bun run admin knowledge reconvert --all` prints the
   numbers and starts nothing.
3. Start with one organisation: `bun run admin knowledge reconvert --org <slug>`. It prints the number, then queues the
   job. When its files look right, `bun run admin knowledge reconvert --all --yes` queues one job for each organisation
   that has files left, their first runs spread by one second a file.
4. Follow it with the query "Files read again" above. The same command prints 0 files when it is done.

- **What it takes**: the Ready files whose current version an older converter read, but not those that
  [stay at their source](#files-that-stay-at-their-source): they are read again after a sync, without a command. Not notes of the editor, not Failed
  or Refused files (Retry reads a failed one with the new converter). An image of before DRD-5 is not converted: the text in it is
  read by `knowledge.recognise`. Scanned pages that were read already keep their text and are not read again.
- **What people see**: a file is Ready all the time, and search finds its old text until the new one is stored. The
  file list's "updated" time does not change.
- **One run** reads up to 50 files, starts none after 4 minutes, and queues the next. It waits for the same
  conversion places as uploads (`KNOWLEDGE_INGEST_CONCURRENCY`) and one instance runs one at a time, so uploads go on.
- **A file that cannot be read any more**, or whose new text holds what looks like a secret, keeps its earlier text and
  shows the note "This file could not be read again after an improvement". It is not tried again until the next version
  of the converter. A person uploads it again, or removes it.
- **The converter or the store does not answer**: after three such files in a row the run stops, and the next one comes
  after 10 minutes, then 20, 40, 80 and 160. When none of these runs read a file, the job ends with
  `knowledge.reconvert_gave_up`. Fix the converter ([the extract service](#the-extract-service)), then start the command
  again: it goes on with the files that are left.
- **To stop it**: `begin; set local app.org_id = '<org>'; delete from jobs where kind = 'knowledge.reconvert' and status
  = 'queued'; commit;` once for each organisation. The files read so far stay as they are. The kill switch
  `specs.knowledge` makes it wait too, but it also stops uploads.
- Starting it twice does no harm: an organisation whose job is queued or running gets no second one.

### A connection to a document system does not work

The connection of an organisation to SharePoint, Google Drive, Notion, Confluence, Jira or Slack (SRC-2, SRC-12, SRC-13, JSY-1) says itself what is wrong: its state and
`last_error_code`. As the organisation: `select id, kind, state, last_error_code, last_checked_at, credential_expires_at
from knowledge_connections; rollback;`. Do not copy its name, `config` or the credential's column into a ticket. The log
lines `knowledge.connection_checked`, `knowledge.connection_refused` and `knowledge.connection_state` have the same words.

- **`credential_expired`, `credential_refused`, `certificate_unknown`**: the customer's administrator makes a new
  credential, and an Owner or Admin enters it. We cannot renew it: it is the customer's.
- **`app_unknown`, `tenant_unknown`, `rights_missing`, `places_closed`**: a right was taken away, or never given. The
  guides for the administrator say each step: [SharePoint](../specs/connect-sharepoint.md),
  [Google Drive](../specs/connect-google-drive.md), [Notion](../specs/connect-notion.md),
  [Confluence](../specs/connect-confluence.md), [Jira](../specs/connect-jira.md), [Slack](../specs/connect-slack.md). The app shows them without an account at
  `/guides/connect-sharepoint`, `/guides/connect-google-drive`, `/guides/connect-notion`, `/guides/connect-confluence`, `/guides/connect-jira` and `/guides/connect-slack`. The connection's card names what is missing and which place is closed.
- **`api_disabled`** (Google Drive): the Google Drive API is off in the customer's project of Google Cloud. **`policy_blocked`**: a
  rule of their Google administrator refuses the account. Both are theirs to change; the guide names where.
- **`client_credentials_off`** (Linear): the customer's app may not sign in by itself. An admin of their workspace turns on **Client credentials tokens** in the settings of the app
  ([the guide](../specs/connect-linear.md#make-the-app)). **`other_workspace`** (Linear, Slack): what was entered belongs to another workspace than the one that is connected.
- **A shared drive is missing in the list**: the account is not a member of it. The drives are read from Google each time and
  are not entered by anybody; `config` holds only the first 50 for the card.
- **`places_closed`** (Notion): nothing is shared with the connection. **`personal_token`** (Notion, Slack): somebody entered a person's own token,
  which we refuse. A page that is missing in the list is found by opening the page it is in: Notion's search may leave one out.
- **A first sync of Notion takes hours**: it lets one connection ask 180 or 600 times in a minute, by its plan, and each page is one
  question. The run waits as long as Notion says and goes on by itself; in `knowledge_source_nodes` the rows of the source
  whose `asked_in` is their `listing` are done.
- **"This connection could do more than read"** on its card: the customer's app or account has a right we never ask for.
  Nothing is broken, and we do not use it. Their administrator takes it away; the next check then ends the warning.
- **`knowledge.connection_looked_at`**: a sync was refused, or let in again, and the connection looked at its sites once
  more. Its card then says which place is closed.
- **`not_mcp`** (a system over MCP, [other-systems.md](../specs/other-systems.md)): what answers at the address speaks no MCP over HTTP: a web page, an
  old server that knows SSE only, or a sign-in page before it. [The guide](../specs/connect-mcp.md) says what the server needs.
- **`version_too_old`**: the customer's Confluence Data Center is older than 7.18 and has no list we can read to its end.
  They upgrade it; nothing on our side helps.
- **`unreachable`, `too_many_requests`** in one organisation: its document system. In many at once: Microsoft's or
  Atlassian's status page first, then our own way out of the network.
- **`address_private`** (`knowledge.connection_ssrf_refused`): someone gave an address that leads into a private network.
  Nothing was called. A Confluence that only the customer's network reaches needs the relay (SRC-10).
- **`relay_unpaired`, `relay_away`, `relay_outdated`, `host_not_listed`** (a relay, SRC-10): as the organisation, `select version, paired_at,
  last_seen_at, code_expires_at, refused->>'reason' from relays where connection_id = '<id>'; rollback;`. Do not copy `sources` into a ticket: it has names. `relay_away`
  comes after an hour of silence: the program does not run, or its way out on port 443 is closed. Their IT runs `nexgile-relay check`, which says which
  of the two. Nothing is lost: orders are written again when it is back. `host_not_listed`: their file does not allow a server; only they can change that.
- **A relay is heard of and nothing is copied**: `select kind, state, tries, created_at from relay_orders where relay_id = '<id>'; rollback;`. A row
  that is `waiting` for minutes: the relay asks with no free hands, or the switch `specs.knowledge_relay` is off. One that is `taken` is given again after 90 seconds
  without a word. The log lines `relay.*` have ids and codes, and the relay's own log has the same words.
- **Git through a relay does not work** (RPO-9, `cloud.git_relay`): Git prints the reason in the workspace, and the same words are on the repository's connection. `select
  kind, state, tries, created_at from relay_orders where relay_id = '<id>' and kind like 'git%'; rollback;` as the organisation: a `git_write` that is `taken` is a push on its way
  and is never given again. A clone that ends with "was cut" is started again by whoever wants it. Do not copy `relays.git_hosts` into a ticket: it has
  addresses of the customer's network. `relays.trackers` has them too.
- **Tickets of a Jira behind a relay do not come, or changes do not get there**: the card of the Jira's connection has the reason. `relay_away`, `relay_unpaired` and
  `relay_outdated` are as above. `relay_credential_refused`: Jira does not let the token in the relay's file in. `not_on_relay`: the file names this Jira no more, or
  with another address. `places_closed`: the file lists none of the chosen projects. `relay_writes_off`: the file has no `write` for the project. Only their IT can change
  these, and copying and sending go on by themselves after it. `refused->>'reason'` of the relay is `project_not_listed` or `write_not_allowed` for a request that
  it turned down.
- **Approved specs do not get to a Confluence behind a relay**: the card of the place under **Places to publish to** has the reason, with the same words. `not_on_relay`: the file
  names this space no more under `publish`, or with another address. `place_read_only`: the account in the file may not add pages. `refused->>'reason'` of the relay is
  `space_not_listed` for a request about another space. While nobody answers, a spec is tried every hour for about three days; **Check now** on the place, once it answers, makes
  all of them due at once.
- **401 of a relay** (`relay_requests_refused_total` by reason): `relay_unknown` is one whose connection was removed, or that another relay took the place of; the
  program asks again every 30 seconds until somebody stops it.
  `clock` mends itself. `signature_invalid` in number, or `replayed`, is somebody else: tell the security owner.
- **Many tries of one organisation** end by themselves at 20 an hour
  ([limits.md](../cloud/limits.md)).
- **"Count failed" or "Not started"** at a source (`state = 'preview'` in `knowledge_sources`, SRC-4.2): somebody chose a
  place, and its files are only counted. `select state, error_code, listed, next_step_at, waiting_until from
  knowledge_sync_runs where source_id = '<id>'` says how far it is. A count gives up after 3 tries, and with
  `too_many_files` once it found twice what one source may have. The Admin counts again or discards it; after 24 hours the
  job `knowledge.sync_due` deletes it (`knowledge.preview_expired`). No file is copied before somebody starts it.
- **A removed connection leaves files behind** although the person chose to delete them: the job
  `knowledge.source_remove` deletes them, 50 in a transaction. `select id, state from knowledge_sources where state =
  'removing'` lists the sources that are not done; a dead job is run again as below. For a Jira it is `trackers.remove` and
  `select id, state from tracker_projects where state = 'removing'` ([../specs/jira.md](../specs/jira.md#for-operators)).

### Dead jobs

- **`knowledge.purge`** (a deleted file whose bytes are still stored): read `last_error`. A store outage resolves
  itself; once the store answers, queue the job again as the organisation: `begin; set local app.org_id = '<org>';
  update jobs set status = 'queued', attempts = 0, run_at = now(), last_error = null, finished_at = null where kind =
  'knowledge.purge' and status = 'dead' and payload->>'fileId' = '<fileId>'; commit;`. The job checks the file is
  still deleted, deletes its versions' objects and rows, and purges the stored bytes; `knowledge.purge_finished`
  shows the count. A second run finds nothing and does nothing.
- **`knowledge.ingest`**: the file stays Processing. Read `last_error`; once the cause is fixed, queue it the same way
  (`kind = 'knowledge.ingest'`), or let a person press Retry after the file is marked failed.
- **`knowledge.document_index`** (KB-3, a note of the editor stays Processing or keeps text it no longer has): read
  `last_error`; once the cause is fixed, queue it the same way (`kind = 'knowledge.document_index'`). The note's next
  edit queues a new one too. The job reads the document as it is when it runs, so a second run does no harm.
- **`knowledge.reconvert`** (DRD-1, files keep the text of an older converter): read `last_error`; once the cause is
  fixed, start the command again ([above](#reading-files-again-after-the-converter-improved)). It goes on with the files
  that are left.
- **`knowledge.recognise`** and **`knowledge.transcribe`**: nothing to do. The next look at what waits, within 10 minutes, queues
  a new one. When that dies too, read `last_error`.

It is over when the failed share stays under 20% for an hour, the extract service's errors under 5% for 30 minutes,
no knowledge job is dead, and the files people reported are Ready (or Refused for a secret).

## When to escalate

- The extract service down for more than an hour, or failing together with other OPS-02 services: raise it with the
  owner of OPS-02's deployment.
- File text or names in a log line, an audit row or a metric label, a refused file's secret shown anywhere, a file
  found by people of another project or organisation, or a deleted file still stored after 24 hours: that is a bug in
  SAG-02 and possibly a personal data breach. Turn `specs.knowledge` off, call the owner of SAG-02 and follow
  [security-incident.md](security-incident.md) (and [data-breach.md](data-breach.md) for personal data).
- An HTML preview that runs a script, submits a form, moves the app's page or reads the app's cookies, or a preview
  of a file the person may not read (KB-1.3): turn `specs.knowledge_previews` off, then escalate as above.
