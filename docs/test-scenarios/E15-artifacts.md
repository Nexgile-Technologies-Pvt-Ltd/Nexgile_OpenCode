# E15. Artifacts

Test scenarios for the artifacts epic (#233, ART-01 to ART-51, issues #234 to #284). See [README.md](README.md) for how to run them and what each result means. Each lane adds its issue's section when the issue lands.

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
