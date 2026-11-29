# Implementation Plan

- [ ] 1. Add the export API endpoint
  - Create `GET /api/notes/export` with `cursor` and `limit` params (default 500, max 1000).
  - Scope the query to `session.userId`; return 401 without a session.
  - Return `{ notes, nextCursor, total }`; return 422 `EXPORT_LIMIT_EXCEEDED` when `total > 50000`.
  - Write API tests for auth, owner scoping, pagination and the limit case.
  - _Requirements: 1.5, 5.1, 5.2, 5.3_

- [ ] 2. Implement the CSV builder module
  - Add `toCsvHeader`, `escapeField`, `noteToCsvRow`, `buildCsvBlob` in `csv.ts`.
  - Format `createdAt` as ISO 8601 UTC; join tags with `|`; quote fields containing comma, quote or newline; add UTF-8 BOM.
  - Write unit tests covering header, date format, tag join, escaping and BOM.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

- [ ] 3. Implement the useNotesExport hook
  - Fetch pages until `nextCursor` is null, appending rows via `csv.ts`.
  - Track `processed`/`total` and compute progress; throttle updates to at least every 500 ms.
  - Enforce the 120 s timeout with `AbortController`; cancel and discard on unmount; block concurrent runs.
  - Write unit tests for progress, throttle, timeout, cancellation and concurrency guard.
  - _Requirements: 3.2, 3.3, 3.5, 4.5, 5.4_
  - _Depends: 1, 2_

- [ ] 4. Add the download helper
  - Build a `Blob` from accumulated lines and trigger a download named `notes-export-YYYY-MM-DD.csv` (UTC date).
  - Write a unit test for the generated filename.
  - _Requirements: 2.6, 2.7_
  - _Depends: 2_

- [ ] 5. Wire the export UI into the notes list
  - Add the "Export CSV" button, disabled while running; handle the zero-notes case (header-only file).
  - Show the progress bar while running and hide it after completion or failure.
  - Show the error message on failure and the limit message on 422; re-enable the button on failure.
  - Write component tests for button state, progress visibility and error display.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 3.1, 3.4, 4.1, 4.2, 4.3, 4.4, 5.3_
  - _Depends: 3, 4_

- [ ] 6. End-to-end export integration test
  - Export a 1,200-note fixture and assert the CSV has 1,201 lines and valid quoting.
  - _Requirements: 1.2, 2.2, 3.3_
  - _Depends: 5_

- [ ]* 7. Document the export feature
  - Add a short user-facing note on the export button and file format to the help docs.
  - _Requirements: 1.1, 2.1_
  - _Depends: 5_
</quickspec>