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

## #236 [ART-03] The Library keeps versions of a file saved or delivered again

**Acceptance criteria**

- A thread scripted to deliver `report.md` twice with different text shows one Library row with v2 and two entries under Versions; opening v1 shows the first text.
- Delivering identical content again does not add a version.
- Restore v1 creates v3 equal to v1.
- A library written by the current release loads with every item at v1 and nothing lost (migration unit test on a fixture `library.json`).
- The 21st version prunes v2, keeps v1 and v21.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 236.1 | A thread delivers `report.md`, is asked to change it, and delivers it again | One Library row, badge "v2"; Versions lists v2 (Current) and v1 with date and size | e2e project-thread-library (ART-03) |
| 236.2 | Versions → Open v1 | v1 opens in the app (ART-02 preview) with the first text | e2e project-thread-library (ART-03) |
| 236.3 | The thread reports the file again unchanged | No version added (same sha256); still v2 | e2e project-thread-library (ART-03); unit library.test.ts › identical content adds no version |
| 236.4 | Versions → Restore v1 | A new v3 equal to v1, "Restored from v1"; toast "Restored v1 of "report.md" as v3"; v1 and v2 stay | e2e project-thread-library (ART-03); unit › Restore v1 creates v3 |
| 236.5 | The first report's card after the second report | Its Delivered row shows "v1" and opens v1; the second report's row opens v2 | e2e project-thread-library (ART-03); unit deliverables.test.ts (ART-03) |
| 236.6 | A session saves the same file again with `project_library_save` | A new version; the tool says "as version N; earlier versions are kept"; the same content says no new version was added | unit library.test.ts, project-library.test.ts |
| 236.7 | 21 versions | v2 is pruned (its folder deleted), v1 and v21 kept, 20 in all | unit library.test.ts › the 21st version prunes v2 |
| 236.8 | A library.json from before versions (files, a produced file, a folder) | Every item lists at v1, nothing lost; the next delivery makes v2 and keeps the old copy as v1 | unit library.test.ts › a library written before versions |
| 236.9 | Earlier versions are not in a session's file list | They live in `projects/<slug>/library-versions/<id>/v<n>/`, outside assets/; the prompt manifest lists only the current copy | unit library.test.ts |
| 236.10 | Remove the row | Its versions folder is deleted too | unit library.test.ts › Remove deletes the versions |
| 236.11 | Import from project | Copies the current version only, as v1 | unit library.test.ts › Import from project |
| 236.12 | Replace on a produced row | Refused with "… adds a new version, and earlier versions are kept." | unit library.test.ts |
| 236.13 | Corner: a delivered version was pruned | The old report's row says "File no longer available" | unit deliverables.test.ts › is missing when the delivered version was pruned |
| 236.14 | Restore an unknown version / the current one | Refused "Version N of … is no longer kept." / nothing added | unit library.test.ts |
| 236.15 | A real model (DeepSeek): a thread writes `summary.md`, the person asks it to change it, it reports again | v2 in the Library; v1 opens the first text; Restore v1 makes v3; light and dark | manual, Linux, 2026-11-19 |

**End-to-end tests (real app)**

- Versions in the Library and on report cards (`e2e/project-thread-library.e2e.ts`, ART-03 test)

**Unit and integration tests**

- `packages/shared/src/projects/__tests__/library.test.ts` (ART-03: versions)
- `packages/shared/src/projects/__tests__/deliverables.test.ts` (ART-03)
- `packages/session-tools-core/src/handlers/project-library.test.ts`

## #238 [ART-05] A rendered Preview for any HTML file the agent writes

**Acceptance criteria**

- A scripted turn that writes `site/index.html` (with `site/style.css`) in a coding session shows Preview; it renders with the stylesheet applied.
- An image referenced as `../secret.png` (outside the file's folder) does not load.
- A `fetch('https://example.com')` in the page fails and the request log has no such request.
- A turn that writes 7 HTML files shows 5 buttons and "+2 more".
- UI Designer previews (ART-04) still get exactly one Preview button, not two.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 238.1 | A turn writes `site/index.html` and `site/style.css` | One button "Preview index.html" (CSS is no page); axe finds nothing on the buttons | e2e outputs-preview |
| 238.2 | Preview | Sandboxed frame (`allow-scripts`, no `allow-same-origin`); the stylesheet applies; `logo.png` next to the page loads through `nexgile-preview://<grant>/` | e2e outputs-preview |
| 238.3 | The page shows `../secret.png` | Fails to load: the grant reaches nothing above the page's folder | e2e outputs-preview; unit html-preview-request.test.ts |
| 238.4 | The page calls `fetch('https://example.com/')` | Fails ("blocked"); no request to example.com in the window's request log | e2e outputs-preview |
| 238.5 | View source / Open in browser | The source shows; the header button reads "Open in browser" and opens the file with the system's default app | e2e outputs-preview |
| 238.6 | The file changed after the turn | The preview shows the turn's text with "This page changed after this turn…"; **Show current** shows the file now | e2e outputs-preview |
| 238.7 | A turn writes 7 pages | 5 buttons and "+2 more" listing the other two; each opens its page | e2e outputs-preview |
| 238.8 | UI Designer writes `agent_generated/ui-preview/login-screen.html` | Exactly one Preview button (`data-ui-preview`), opening as before | e2e specialist-modes; unit ui-preview-files.test.ts |
| 238.9 | Corner: the same page as `C:\work\site\index.html` and `C:/work/site/index.html` | One button | unit ui-preview-files.test.ts |
| 238.10 | Corner: the turn only edited a page it did not write, or an edit did not match | The preview shows the file as it is now, with no "changed" note (the turn's text is not known) | unit ui-preview-files.test.ts |
| 238.11 | Corner: encoded `..`, `%5c`, an absolute path, a link leading out of the folder, `.env`, an unknown grant, POST | Refused (404/405) | unit html-preview-request.test.ts |
| 238.12 | A link inside the page (`about.html`) is clicked | It does not navigate the app window (url-safety blocks `nexgile-preview:`) | unit url-safety.test.ts |
| 238.13 | Regression: ART-02 Library HTML preview | Still sandboxed with no network; its folder's files load too | e2e artifacts-library-open, artifacts-delivered-row |
| 238.14 | A real model (DeepSeek) in a coding session: "make a one-page HTML site in site/" | Preview renders the page with `style.css` applied (stylesheet from `nexgile-preview://`); light and dark | manual, Linux, 2026-11-19 |

**End-to-end tests (real app)**

- Preview for pages a turn writes (`e2e/outputs-preview.e2e.ts`)
- UI Designer preview still one button (`e2e/specialist-modes.e2e.ts`)

**Unit and integration tests**

- `packages/ui/src/components/chat/__tests__/ui-preview-files.test.ts`
- `packages/ui/src/components/overlay/__tests__/html-preview-frame.test.ts`
- `apps/electron/src/main/__tests__/html-preview-request.test.ts`
- `packages/shared/src/utils/__tests__/url-safety.test.ts`

## #249 [ART-16] The artifact viewer: full page view with header, theme switch, zoom, fullscreen and renderer registry

**Acceptance criteria**

- Opening a seeded artifact of each registered type shows the header and content; an unknown type shows the designed state.
- An agent update while the viewer is open updates it within 1 s without losing scroll; viewing v1 while v2 lands shows the banner.
- Rename from the header persists and shows everywhere (gallery, card).
- Delete asks for confirmation; after delete, the route shows "This artifact was deleted" and links to the gallery.
- Every header control has an accessible name and is keyboard reachable; axe passes in light and dark.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 249.1 | Open an artifact of each of the 10 types | Header with name and "v1 of 1"; a registered type draws its content, any other shows "Can't show this type" with Download | e2e artifacts-viewer › every type opens |
| 249.2 | An update lands while following the latest | "v2 of 2" within 1 s, no banner | e2e artifacts-viewer › a live update shows in place |
| 249.3 | An update lands while viewing v1 | "Version 3 is newer" + Show latest; Show latest goes to v3 | e2e artifacts-viewer › a live update shows in place |
| 249.4 | Scrolled down when an update lands | Scroll position kept | e2e artifacts-viewer › the scroll position survives (runs once a doc renderer is registered, #250) |
| 249.5 | Rename from the header | Stored, shown in the header and the list | e2e artifacts-viewer › rename persists |
| 249.6 | Delete → Cancel, then Delete → Delete | Nothing deleted, then "This artifact was deleted" with Back to artifacts | e2e artifacts-viewer › rename persists; delete confirms |
| 249.7 | Tab through the header; arrows on the version control; Esc in fullscreen | Every control reached in order; arrows move versions; Esc leaves fullscreen | e2e artifacts-viewer › header controls |
| 249.8 | axe on the viewer in the artifact's light and dark | No violations | e2e artifacts-viewer › header controls |
| 249.9 | Corner: a version over 5 MB, a missing version file | "Too large to show" with Download; "Version N can't be read" | unit artifact-view-model.test.ts |
| 249.10 | Corner: route `artifacts/../x`, `artifacts/a/v/0` | Not an artifact route | unit route-parser-artifacts.test.ts |
| 249.11 | Corner: a renderer registered after the viewer opened | The viewer re-renders with it | unit renderer-registry.test.ts |

**End-to-end tests (real app)**

- `e2e/artifacts-viewer.e2e.ts` (5 tests)

**Unit and integration tests**

- `packages/ui/src/components/artifacts/__tests__/renderer-registry.test.ts`
- `apps/electron/src/renderer/components/artifacts/__tests__/artifact-view-model.test.ts`
- `apps/electron/src/shared/__tests__/route-parser-artifacts.test.ts`

## #254 ART-21: An artifact card in the chat for every artifact a turn makes or changes

**Acceptance criteria**

- After a scripted `create_artifact`, the card appears under the reply with name, type and preview; Open opens it in the side panel (ART-22).
- After a scripted `update_artifact`, a second card shows "Version 2"; the first still opens v1.
- Reload and app restart keep both cards.
- A turn that creates two artifacts shows two cards.
- Deleting the artifact turns both cards into "Deleted".
- Session export to Markdown includes the card titles and the doc's text.
- Works on the Pi backend (scripted run with Pi).

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 254.1 | The agent creates a doc | One card: "Launch plan", "Document · Created", description, first lines as preview | e2e artifacts-chat-card |
| 254.2 | Tab to the card, Enter | Opens the artifact at the card's version | e2e artifacts-chat-card |
| 254.3 | The agent updates it | Second card "Document · Version 2"; first card "v1 · newer v2 available" and still opens v1 | e2e artifacts-chat-card |
| 254.4 | One turn creates two artifacts | Two cards under that reply, in call order | e2e artifacts-chat-card |
| 254.5 | Reload; restart the app and open the chat | All four cards, same states | e2e artifacts-chat-card |
| 254.6 | Delete the artifact | Both of its cards "Deleted", no actions; other cards unchanged | e2e artifacts-chat-card |
| 254.7 | Export the chat as Markdown | "**Artifact: [Launch plan](nexgilecode://artifacts/<id>/v/1)** · Document, created" plus the doc's text, the code as a code block, a note for visual types | e2e artifacts-chat-card; unit markdown-export-artifacts.test.ts |
| 254.8 | The card's menu | Copy, Download as, exporters, Show in Artifacts, Rename; arrow keys move | e2e artifacts-chat-card |
| 254.9 | axe on the cards | No violations | e2e artifacts-chat-card |
| 254.10 | Corner: a create then two updates of one artifact in one turn | One card, the last version, still "created" | unit turn-artifact-cards.test.ts |
| 254.11 | Corner: the call still running | "Writing…" card with the name from its input; a type-only guide call and failed calls show no card | unit turn-artifact-cards.test.ts |
| 254.12 | Corner: pruning old versions | Versions a card shows are kept (referenced as `chat:<session>:<message>`) | unit tool-callbacks.test.ts › chat card version references |
| 254.13 | Corner: the card's version file is gone | "This version cannot be read." | ArtifactCard unreadable state |

**End-to-end tests (real app)**

- `e2e/artifacts-chat-card.e2e.ts`

**Unit and integration tests**

- `packages/ui/src/components/chat/__tests__/turn-artifact-cards.test.ts`
- `packages/shared/src/sessions/__tests__/markdown-export-artifacts.test.ts`
- `packages/server-core/src/artifacts/__tests__/tool-callbacks.test.ts` (chat card version references)

## #250 [ART-17] Doc and code artifacts: document renderer with contents, and code renderer

**Acceptance criteria**

- A 3,000-word doc with 30 headings, two tables, a Mermaid block and a formula renders in under 1 s after open; the contents list jumps to each heading.
- Copy places the raw Markdown on the clipboard; Download saves `<name>.md`.
- A 2,000-line `code` artifact scrolls smoothly (no long task over 50 ms in the trace) and downloads with its extension.
- Both render correctly in light and dark (baselines) and pass axe.
- Invalid Mermaid inside a doc shows its error and source, not a blank block.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 250.1 | A scripted agent calls `create_artifact` for a doc and a `bash` code artifact | Both are stored with their type, name and language | e2e artifacts-doc-code |
| 250.2 | Open the 3,000-word doc | Title, byline (date, author, version), summary; drawn to its last heading in under 1 s; two tables, the formula and the diagram show | e2e artifacts-doc-code |
| 250.3 | Click **Section 17** in the contents list | The heading is at the top of the view, has focus and is marked current (`aria-current="location"`) | e2e artifacts-doc-code |
| 250.4 | A link written in the doc, `[the risks](#risks)` | Scrolls to that heading in the doc, not the app's URL | unit doc-contents.test.tsx |
| 250.5 | Narrow view (390 px) | The contents list folds into a **Contents** menu at the top of the page | harness screenshot doc-light-390 |
| 250.6 | **Copy** and **Download** on the doc | The clipboard and the saved `<name>.md` hold the raw Markdown | e2e artifacts-doc-code |
| 250.7 | Open the 2,000-line script and scroll it to the end | Language badge "bash", "2000 lines", line numbers; no long task over 50 ms; the last line is drawn | e2e artifacts-doc-code |
| 250.8 | **Copy** and **Download** on the script | The clipboard holds the source; the file is saved as `.sh` | e2e artifacts-doc-code |
| 250.9 | **Wrap lines** | Long lines wrap; off again, the view scrolls sideways | harness |
| 250.10 | Theme colours that fall under 4.5:1 on the artifact's paper (github-light red, github-dark comments) | Nudged toward black or white until they read, keeping their hue | unit code-tokens.test.ts |
| 250.11 | Language names and aliases (`bash`, `py`, `.ts`, `Dockerfile`, unknown) | `.sh`, `.py`, `.ts`, `Dockerfile`, `.txt` | unit code-extensions.test.ts, renderer-registry.test.ts |
| 250.12 | Source text with `<`, `&` and quotes | Shown as written, never as HTML | unit code-tokens.test.ts › codeChunkHtml |
| 250.13 | A doc whose Mermaid block does not parse | "This diagram has an error and could not be drawn", the parser's line and the source; the text after it still shows | e2e artifacts-doc-code |
| 250.14 | Light and dark, with the viewer's theme switch | Paper, ink, tables, code and diagrams follow the artifact's theme, not the app's; axe finds nothing; baselines match | e2e artifacts-doc-code |
| 250.15 | The live update keeps the scroll position (ART-16) | Passes now that `doc` is registered | e2e artifacts-viewer |

**End-to-end tests (real app)**

- `e2e/artifacts-doc-code.e2e.ts`

**Unit and integration tests**

- `packages/ui/src/components/artifacts/renderers/__tests__/` (`doc-contents`, `code-extensions`, `code-tokens`)
- `packages/ui/src/components/artifacts/__tests__/renderer-registry.test.ts`

## #251 [ART-18] HTML, SVG and Mermaid artifacts in one sandboxed viewer

**Acceptance criteria**

- An SVG containing `<script>` and `onload` renders with both removed; no dialog, no console error (unit test on the sanitiser + e2e).
- An `html` artifact cannot read `window.parent`, `localStorage` of the app, or `window.electronAPI` (e2e probes each). *Waits for ART-10 #243.*
- An `html` artifact with a live data store updates after `write_artifact_data` while open. *Waits for ART-10 #243.*
- Invalid Mermaid in `create_artifact` returns the validation error and stores nothing; invalid Mermaid in an old version shows the error and source.
- Mermaid and SVG follow the theme switch.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 251.1 | An SVG with `<script>`, `onload` and `onclick` | Drawn without them in a frame with `sandbox=""` and a no-network CSP; a note says what was removed; no dialog, no console error, nothing fetched | e2e artifacts-visual, unit svg.test.ts |
| 251.2 | Outside links, `javascript:`, `<foreignObject>`, `@import`, CSS `url()`, `xml:base`, entities and DOCTYPEs | Removed or kept inert | unit svg.test.ts |
| 251.3 | An SVG that does not parse | The designed invalid state with the parser's message and the source | unit svg.test.ts |
| 251.4 | **Fit** and **100%** | Fit fills the well's width; 100% draws it at its own size | e2e artifacts-visual |
| 251.5 | A scripted agent calls `create_artifact` with Mermaid that does not parse | The tool returns "The Mermaid diagram does not parse … Check it with mermaid_validate"; nothing is stored; the valid retry is stored | e2e artifacts-visual |
| 251.6 | A stored Mermaid version that does not parse | The error and its source, never a blank block | e2e artifacts-visual |
| 251.7 | **Source** and **Diagram** | The source with highlighting; back to the picture | e2e artifacts-visual |
| 251.8 | The viewer's theme switch | The SVG's frame and ink and the diagram's colours change with it; axe finds nothing; baselines match | e2e artifacts-visual |
| 251.9 | The diagram renderer's Google Fonts `@import` | Taken out, in chats too: an artifact loads nothing from the network | unit mermaid-font-imports.test.ts, e2e artifacts-visual |
| 251.10 | Export hooks for ART-36 | `mermaidExportSvg` (colours written in, cleaned) and `svgToPng` | unit mermaid-export.test.ts, svg-frame.test.ts |
| 251.11 | `html` artifacts (pages as artifacts) | Not built yet: waits for ART-10 #243 | |

**End-to-end tests (real app)**

- `e2e/artifacts-visual.e2e.ts`

**Unit and integration tests**

- `packages/shared/src/artifacts/__tests__/svg.test.ts`
- `packages/ui/src/components/artifacts/renderers/__tests__/` (`svg-frame`, `mermaid-export`)
- `packages/ui/src/components/markdown/__tests__/mermaid-font-imports.test.ts`

## #255 ART-22: The artifact side panel beside the chat, with the open artifact sent to the agent

**Acceptance criteria**

- Clicking a card opens the panel with the same content as the full page.
- With the panel on "Launch plan v3", the request the fake server receives includes its id and version; removing the chip removes it.
- Resizing persists across reload; `Ctrl/Cmd+\` toggles; Esc closes.
- At 800 px wide the panel opens as an overlay sheet.
- A scripted update while open shows v4 in place.
- The composer keeps focus when an artifact opens automatically.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 255.1 | The agent creates a doc (setting "Open new artifacts in the side panel" on, the default) | The panel opens beside the chat at v1; the composer keeps the keyboard | e2e artifacts-side-panel |
| 255.2 | The panel's header | Name, "v1 of 1" arrows, Copy, Download, Open full page, Close artifact; no toolbar | e2e artifacts-side-panel |
| 255.3 | Send a message with the panel open | The turn's message has `<open_artifact id version name />`; the chip reads "Looking at: Launch plan v1" | e2e artifacts-side-panel; unit open-artifact.test.ts |
| 255.4 | The agent updates the artifact while it is open | "v2 of 2" in place; the chip follows to v2 | e2e artifacts-side-panel |
| 255.5 | Remove the chip, send again | No `open_artifact` in that turn's message; reopening the same artifact keeps it removed, another artifact brings it back | e2e artifacts-side-panel; unit artifact-panel.test.ts |
| 255.6 | Ctrl/Cmd+\ twice | Hides, then shows the panel (Split Editor Right wins while the editor has a tab) | e2e artifacts-side-panel |
| 255.7 | Esc with the focus in the panel | The panel closes and the composer gets the keyboard; a menu or the rename field takes Esc first | e2e artifacts-side-panel |
| 255.8 | Open an older card | The panel at that version with "Version 2 is newer"; the panel gets the keyboard | e2e artifacts-side-panel |
| 255.9 | Open full page from the panel | The full page view at the same version with the same content | e2e artifacts-side-panel |
| 255.10 | Drag the edge 100 px left, reload, open again | 620 px (default 520), kept in `nexgile.artifactPanel.width` | e2e artifacts-side-panel |
| 255.11 | Window 800 px wide | The panel is a sheet over the transcript (absolute, right edge) | e2e artifacts-side-panel |
| 255.12 | axe on the panel | No violations | e2e artifacts-side-panel |
| 255.13 | Corner: a name with quotes or `</system-reminder>` | Escaped in the note; malformed ids or versions send nothing | unit open-artifact.test.ts |
| 255.14 | Corner: the artifact is deleted while open | "This artifact was deleted" with Close; no chip | ArtifactView gone state |

**End-to-end tests (real app)**

- `e2e/artifacts-side-panel.e2e.ts`
- `e2e/artifacts-chat-card.e2e.ts` (Enter on a card opens the panel)

**Unit and integration tests**

- `packages/shared/src/artifacts/__tests__/open-artifact.test.ts`
- `apps/electron/src/renderer/atoms/__tests__/artifact-panel.test.ts`
