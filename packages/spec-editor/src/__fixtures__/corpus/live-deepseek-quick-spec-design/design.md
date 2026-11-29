# Design Document: Export Notes as CSV

## Overview

The feature adds a client-side export flow to the notes list. The client requests note data page by page from a new export endpoint, writes CSV rows incrementally, tracks progress from the number of notes processed versus the total, and triggers a browser download when complete. The server provides an authenticated, paginated export feed scoped to the owning user. This satisfies Requirements 1–5.

## Architecture

- **Notes list UI (client):** adds the "Export CSV" button, progress bar and error message, and orchestrates the export (Requirements 1, 3, 4).
- **CSV builder (client, pure module):** turns note records into CSV lines, including quoting and escaping (Requirement 2).
- **Export API (server):** `GET /api/notes/export?cursor=<c>&limit=<n>` returns a page of the user's notes plus a `nextCursor` and the `total` count (Requirements 1.5, 5.1–5.4).
- **Download helper (client):** builds a `Blob` from the accumulated CSV text and triggers a download with the dated filename (Requirements 2.6, 2.7).

Flow: user clicks Export → client fetches the first page (which returns `total`) → loop fetching pages, appending CSV lines and updating progress → on completion, build Blob and download → on any error or timeout, abort and show error.

## Components and Interfaces

### ExportButton / ExportProgress (React components)

- `onExport(): void` starts the export; disabled while `exportState !== 'idle'`.
- `exportState: 'idle' | 'running' | 'error'`.
- `progress: number` in the range 0–100.
- Renders the error text from Requirement 4.1 and the limit text from Requirement 5.3.

### useNotesExport hook

```
startExport(): Promise<void>
cancel(): void
state: { status, processed, total, error }
```

- Fetches pages until `nextCursor` is null.
- Updates `progress = Math.floor((processed / total) * 100)`; emits an update at least every 500 ms (Requirement 3.2) by throttling state updates.
- Enforces the 120 s timeout with an `AbortController` (Requirement 4.5).
- Cancels and discards output on unmount (Requirement 3.5).
- Guards against concurrent exports with an `isRunning` flag (Requirement 5.4).

### csv.ts (pure functions)

```
toCsvHeader(): string                      // "title,created_date,tags,body"
escapeField(value: string): string         // quote/double-quote escaping
noteToCsvRow(note: Note): string           // one line, ends with "\n"
buildCsvBlob(lines: string[]): Blob        // UTF-8 with BOM
```

- `escapeField` quotes when the value contains `,`, `"`, `\n` or `\r`, doubling internal quotes (Requirement 2.5).
- `noteToCsvRow` formats `created_date` as ISO 8601 UTC (Requirement 2.3) and joins tags with `|` (Requirement 2.4).

### Export API

`GET /api/notes/export?cursor=<string>&limit=<number>`

- Auth required; returns 401 without a valid session (Requirement 5.1).
- Scoped to `ownerId = session.userId`; never returns other users' notes (Requirements 1.5, 5.2).
- `limit` default 500, max 1000.
- Response: `{ notes: Note[], nextCursor: string | null, total: number }`.
- If `total > 50000`, returns HTTP 422 with `{ error: "EXPORT_LIMIT_EXCEEDED" }` (Requirement 5.3).

## Data Models

**Note** (existing): `id`, `ownerId`, `title`, `body`, `tags: string[]`, `createdAt: Date`.

**ExportPage** (API response):
```
{
  notes: Array<{ id, title, body, tags, createdAt }>,
  nextCursor: string | null,
  total: number
}
```

No new persisted entities are introduced; the export is computed on demand.

## Error Handling

- Network or server error on any page → abort the loop, discard accumulated text, set state to `'error'`, show Requirement 4.1 message, re-enable the button (Requirements 4.1–4.3).
- Timeout after 120 s → `AbortController.abort()`, treat as failure (Requirement 4.5).
- `EXPORT_LIMIT_EXCEEDED` (422) → show the limit message (Requirement 5.3).
- Retry always starts a fresh export (Requirement 4.4).
- Unmount or navigation → cancel and discard (Requirement 3.5).

## Testing Strategy

- **Unit tests (csv.ts):** header, ISO date formatting, tag joining, escaping of commas/quotes/newlines, BOM presence (Requirements 2.1–2.6).
- **Unit tests (useNotesExport):** progress calculation, 500 ms throttle, timeout abort, cancellation on unmount, no concurrent runs (Requirements 3.2, 3.5, 4.5, 5.4).
- **API tests:** 401 without session, owner scoping, pagination, 422 over limit (Requirements 5.1–5.3).
- **Component tests:** button disabled while running, error message shown on failure, progress bar hidden after completion (Requirements 1.3, 3.1, 3.4, 4.1–4.2).
- **Integration test:** end-to-end export of a 1,200-note fixture produces a valid CSV with 1,201 lines (Requirements 1.2, 2.2, 3.3).
