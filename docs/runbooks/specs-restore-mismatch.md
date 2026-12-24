---
owner: SPC-06
last_reviewed: 2026-12-24
alerts: [SpecsVersionRestoreMismatch]
---
# A restore did not give the version's text

Status: Proposed with SPC-06 (#476). Alert: `SpecsVersionRestoreMismatch` (page), in
`infra/observability/alerts/specs.yaml`.

## What it means

Restoring a version of a spec document (one document, or a whole spec to a point in time) replaces the live text
through SPC-15's `applyMarkdown` and checks, before anything is stored, that the text it gives has the version's
SHA-256. When it does not, the API changes nothing in that document (a restore of a whole spec applies the "Before
restore" text of the other documents back), records `specs.version.restore_failed` in the audit log, logs
`specs.version.restore_failed` (version id, document id, `before_version_id`, the expected and actual hashes, never
text), counts `specs_version_restores_total{result="mismatch"}`, and answers 500 `restore_mismatch` ("The restore did
not give the version's text and was undone").

People did not lose text: the document is as it was. But the editor's codec turned a text into other bytes,
which is a defect in SPC-15 (`packages/spec-editor`): the same defect can change a document's text on other edits,
for example when an agent or an import writes it. It does not mean the database or the co-editing service is failing;
those have their own alerts.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Restores by result: `sum by (result) (increase(specs_version_restores_total{job="nexgile-platform-api"}[1h]))`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.version.restore_failed"` (the ids and hashes),
  then `| event = "specs.version.restore_undo_failed"` (an undo that failed too) and
  `| event = "specs.collab.materialize_failed"` for the same document.
- The audit log: `specs.version.restore_failed` rows (outcome `failure`) of the organisation, from the admin audit view.

## First 5 minutes

1. One document or many? Group the `specs.version.restore_failed` lines by `document_id`. Many documents in a short
   time, or documents that keep changing on their own, point at a codec defect that a deploy brought in.
2. Was it a whole spec? A `specs.version.restore_undo_failed` line means that another document of the spec was left with
   the version's text: note it for the owner (step 3 of Mitigations).
3. Did a deploy of platform-api or the web app happen in the last hours (a new `@nexgile/spec-editor`)?
4. Find the document from the log line: `select d.id, d.kind, d.revision, d.project_id from spec_documents d where
   d.id = '<document_id>'` and the two versions: `select id, kind, created_at, size_bytes, markdown_sha256 from
   spec_document_versions where id in ('<version_id>', '<before_version_id>')`. Do not copy their text into the
   ticket or a chat: it is customer data.

## Mitigations

- **Documents keep changing, or several documents fail**: turn off `specs.coediting`
  ([kill-switches.md](kill-switches.md#specscoediting)) so that people read the documents and nothing writes them
  through the codec, then roll back the deploy that brought the codec in.
- **One document**: ask the person to stop restoring that version. The document has its text from before the restore.
  With the organisation's consent, reproduce it with the version's text in a local stack, and add that text, or a
  smaller document with the same pattern that has no customer content, to SPC-15's corpus
  (`packages/spec-editor/src/__fixtures__/corpus`, as its `SOURCES.md` says) so `codec.test.ts` and SPC-06's
  `restore.test.ts` fail on it until the codec is fixed.
- **The undo failed too**: restore the "Before restore" version (`before_version_id`) from the History panel as an
  Admin or Owner, or ask the document's Owner to; if that fails as well, keep co-editing off for the organisation and
  call SPC-15's owner.

It is over when `specs_version_restores_total{result="mismatch"}` has not increased for an hour and the documents named
in the log lines have the text their people expect.

## When to escalate

- More than one organisation affected, or documents changing without anyone editing them: keep `specs.coediting` off,
  call the owners of SPC-15 and SPC-06, and follow the incident process.
- A text, a version name or a customer document in a log line, the audit log or a ticket: that is a bug in SPC-06; call
  its owner and keep the request ids.
