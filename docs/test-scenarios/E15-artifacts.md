# E15. Artifacts

Test scenarios for the artifacts epic (#233, ART-01 to ART-51, issues #234 to #284). See [README.md](README.md) for how to run them and what each result means. Each lane adds its issue's section when the issue lands.

## #234 [ART-01] A document a thread delivers is not shown on its report card

**Acceptance criteria**

- A thread scripted to deliver `summary.md`, `page.html` and `chart.png` shows three rows on its report card, each with name, icon and size.
- Opening `summary.md` shows rendered Markdown (headings, tables, Mermaid) inside the app, not the system editor.
- Opening `page.html` renders it in a sandboxed frame; a `fetch()` in the page fails (no network).
- A missing delivered file shows the row with "File no longer available" and no crash.
- Rows are keyboard reachable and have accessible names ("Open summary.md").

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 234.1 | A thread reports `delivered: [out/summary.md, out/page.html, out/chart.png]` | The report card's **Delivered** list has three rows: type icon, name, size, Open | e2e artifacts-delivered-row |
| 234.2 | Open `summary.md` | Rendered in the app: heading, table, Mermaid drawn as a diagram | e2e artifacts-delivered-row |
| 234.3 | Open `page.html` | Sandboxed frame (`allow-scripts`, no `allow-same-origin`); the page's `fetch()` fails and it cannot reach the app window; View source shows the code | e2e artifacts-delivered-row |
| 234.4 | Open `chart.png` | The image viewer | e2e artifacts-delivered-row |
| 234.5 | The Library copy of `summary.md` is removed, then the window reloads | Its row says "File no longer available", no Open; the other rows still open | e2e artifacts-delivered-row |
| 234.6 | Keyboard and screen readers | Each Open is a focusable button named "Open <file>"; Enter opens; axe finds nothing on the list | e2e artifacts-delivered-row |
| 234.7 | The thread pane | Shows the same Delivered list for the thread's latest report | e2e artifacts-delivered-row |
| 234.8 | The card opens the copy the report delivered | `report.deliveredCopies` (set by the app, never by the model) names the Library item; reports written before it match by thread and source path | unit deliverables.test.ts |
| 234.9 | Corner: Windows paths (`docs\summary.md`, `C:\wt\…`) | Matched to the right copy | unit deliverables.test.ts › matches Windows paths |
| 234.10 | Corner: the same file listed twice | One row | unit deliverables.test.ts › lists each delivered file once |
| 234.11 | A real model (DeepSeek) in a project: a thread writes `summary.md` and lists it as delivered | The card shows the row; Open renders it; looks right in light and dark | manual, Linux, 2026-11-19 |
| 234.12 | Regression: THR-19 Library row for a delivered file | Still listed "From thread …" | e2e project-thread-library |

**End-to-end tests (real app)**

- Delivered rows on the report card and in the thread pane (`e2e/artifacts-delivered-row.e2e.ts`)
- THR-19 Library tab (`e2e/project-thread-library.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/projects/__tests__/deliverables.test.ts`

## #235 [ART-02] The Library opens an HTML deliverable as source code, and Office files leave the app

**Acceptance criteria**

- A Library `report.html` opens rendered; **View source** shows the code; a `fetch()` inside the page fails (no network).
- A script in the HTML cannot reach `window.electronAPI` or the parent frame.
- A `.docx` with two headings and a table, an `.xlsx` with two sheets and a `.pptx` with three slides each preview inside the app; **Open in system app** still works.
- A file that cannot be converted shows a designed error state with **Open in system app**, never a blank pane.
- Opening a `.ts` file from a chat link still opens the code viewer.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 235.1 | Library → Open `report.html` | Rendered in a sandboxed frame (own opaque origin, no-network policy); View source shows the code | e2e artifacts-library-open |
| 235.2 | The page's script reads `window.electronAPI`, `parent.document`, `top.location` and calls `fetch()` | `undefined` / blocked / blocked / fails; no request leaves the app | e2e artifacts-library-open |
| 235.3 | Library → Open `.docx`, `.xlsx`, `.pptx` | Headings and table; both sheets as grids; three slides in order; Open in system app opens the file | e2e artifacts-library-open + unit office-preview.test.ts |
| 235.4 | Corner: a `.docx` that is not a Word file | "Can't preview this file" with Open in system app | e2e artifacts-library-open + unit office-preview.test.ts › a file that is not an Office document |
| 235.5 | Corner: text inside a document that looks like HTML or script | Shown as text, never run | unit office-preview.test.ts › escapes text |
| 235.6 | Corner: a formula with no saved value | The formula shows (`=B2*2`), not an empty cell | unit office-preview.test.ts › an Excel workbook |
| 235.7 | Corner: the same file opened twice | Converted once (cached by sha256) | unit office-preview.test.ts › caches by digest |
| 235.8 | Corner: Windows paths, dots in folder names | Classified by the file's own extension | unit deliverable-classification.test.ts |
| 235.9 | Regression: `.html` / `.ts` links in a chat | Still open in the code viewer | unit deliverable-classification.test.ts › leaves chat links alone |

**End-to-end tests (real app)**

- Library opens HTML rendered (sandboxed, no network) and Office files in the app (`e2e/artifacts-library-open.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/services/office-preview.test.ts`
- `packages/ui/src/lib/__tests__/deliverable-classification.test.ts`
