# E10. Office outputs, browser and computer use

Test scenarios for issues #70 to #76. See [README.md](README.md) for how to run them and what each result means.

## #70 [E10-1] Excel output with working formulas, formatting and charts

**Audit result:** ✅ Pass (Linux). Windows run lacked `uv` on PATH (environment).

**Acceptance criteria**

- `xlsx-tool` writes working formulas that calculate when the file opens (CW-13). Today it writes strings, numbers and booleans only.
- It supports cell formatting.
- It creates charts.
- Every checklist row listed above (CW-13) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 70.1 | Agent builds an Excel workbook with formulas, formatting and charts | Formulas compute when opened; charts present | e2e excel-output (CW-13) |
| 70.2 | Corner: `uv` missing on PATH (seen in the Windows audit) | Bundled uv is used; a clear error if none | Environment: needs the bundled uv (Windows result owned by the "Fix the 13 UI gap candidates" thread) |

**End-to-end tests (real app)**

- the agent builds an Excel workbook with working formulas, formatting and charts (CW-13) (`e2e/excel-output.e2e.ts`)

## #71 [E10-2] Office add-ins for Excel and PowerPoint linked to the desktop app

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"; real Office on macOS/Windows is manual.

**Acceptance criteria**

- Add-ins for Excel and PowerPoint connect to the desktop app, with context shared across the apps (CW-18).
- Every checklist row listed above (CW-18) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 71.1 | Excel and PowerPoint add-ins connect to the app and share context | Both documents visible to the agent | e2e office-addins (CW-18) |
| 71.2 | Corner: wrong pairing codes | Rate-limited; token stored as a hash only | unit office.test.ts › pairs with the one-time code… / limits wrong pairing codes |
| 71.3 | Corner: other Host names / cross-site origins | Refused | unit office.test.ts › refuses other Host names and cross-site origins |
| 71.4 | Corner: trusting the certificate fails | Shows the command to run | unit office.test.ts › reports the command to run when trusting fails (Windows "Trust certificate" result owned by the "Fix the 13 UI gap candidates" thread) |
| 71.5 | Real Office on macOS and Windows | Add-in loads in Office | Manual on macOS/Windows (not testable from Linux CI here) |

**End-to-end tests (real app)**

- Excel and PowerPoint add-ins connect to the app and share context across the apps (CW-18) (`e2e/office-addins.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/office/__tests__/office.test.ts` (22 tests): makes a CA and a localhost certificate that verify; creates the CA and localhost certificate once, with private keys for the user only; renews the localhost certificate near expiry but keeps the trusted CA; replaces a damaged certificate; describes a task pane add-in for each app on the bridge port; builds the trust command for each platform; reports the command to run when trusting fails; sideloads into the Office containers on macOS; registers the manifests in the WEF developer key on Windows; points to Office on the web elsewhere; serves the task pane, icons and manifests over trusted HTTPS; refuses other Host names and cross-site origins; pairs with the one-time code and stores only a hash of the token; limits wrong pairing codes; requires a token for the document API; shares each document context with the agent and the other documents; runs agent actions through the long poll and returns the add-in result; explains which document is missing; reads the .pptx for insert_pptx so the add-in gets the bytes; starts a chat for the document with its context, and shows the conversation; disconnecting a document signs its add-in out; reports a port that is taken
- `packages/session-tools-core/src/handlers/office.test.ts` (8 tests): explain how to set up the add-ins when the bridge is off; list documents, with a hint when none is connected; pass the trimmed documentId to getContext; reject unknown actions and missing fields before a round trip; send the action with its parameters to the bridge; report bridge errors with the app name; are offered only with includeOffice; block the changing tools in Explore mode but allow reading

## #72 [E10-3] Slide and design canvas outputs

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The agent can produce slides and designs on a canvas (CW-19). Today there are Pages, Mermaid diagrams, data tables and HTML preview, but no slide or design canvas.
- Every checklist row listed above (CW-19) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 72.1 | Agent slide deck with presenter, notes, PowerPoint export; a design canvas | Rendered and exported | e2e canvas-outputs (CW-19) |
| 72.2 | Corner: non-hex colors, bad JSON path, missing images | Problems reported with their path; placeholder for missing images | unit canvas.test.ts › accepts only hex colors / reports problems with their JSON path / draws charts, shapes, tables |

**End-to-end tests (real app)**

- renders an agent slide deck with presenter, notes and PowerPoint export, and a design canvas (CW-19) (`e2e/canvas-outputs.e2e.ts`)

**Unit and integration tests**

- `packages/ui/src/components/canvas/__tests__/canvas.test.ts` (15 tests): compiles a deck into 16:9 frames with layouts expanded into elements; infers layouts from the fields a slide has; uses 4:3 sizes, themes and custom theme overrides; compiles designs from frames, presets or a single flat frame; accepts only hex colors; reports problems with their JSON path; treats { src } as a reference to a spec file; lists local images to resolve and makes safe file names; renders frames as standalone SVG with escaped text; draws charts, shapes, tables and a placeholder for missing images; renders one element at the origin for rasterizing; picks readable axis ticks and compact labels; writes a package with one slide per frame, notes and native shapes; embeds rasters for charts and images as pictures; scales design frames of other sizes into the first frame size and escapes text

## #73 [E10-5] Computer use: let the agent operate desktop apps

**Audit result:** ⏳ Other thread. Fails on Linux too (typing into the target app). Owned by the thread "Fix the 13 UI gap candidates". xdotool now installed in CI.

**Acceptance criteria**

- The agent operates desktop apps through screen capture and input control (CW-47).
- A background-window mode and a "Full control" option (CW-48).
- Per-app permission prompts, an app blocklist, and screenshots (CW-49).
- The agent prefers connectors first, then the browser, then the screen (CW-50).
- Works on macOS and Windows first.
- Every checklist row listed above (CW-47, CW-48, CW-49, CW-50) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 73.1 | Settings, order of preference (connectors > browser > screen), per-app prompt, blocklist, a real desktop app | As described | e2e computer-use (typing result owned by the "Fix the 13 UI gap candidates" thread) |
| 73.2 | Corner: a blocklisted app with a saved "Always allow" | Blocklist wins | unit computer-use.test.ts › blocklist beats session and saved grants (CW-49) |
| 73.3 | Corner: coordinates outside the window; the user keeps typing in background mode | Rejected; gives up instead of fighting the user | unit computer-use.test.ts › rejects coordinates outside the window / gives up when the user keeps typing |
| 73.4 | Linux needs xdotool | Installed in CI now (was missing) | FIXED this audit: .github/workflows/test.yml |
| 73.5 | macOS Accessibility / Screen Recording, Windows input | Works with the OS permissions | Manual on macOS/Windows (not testable from Linux CI here) |

**End-to-end tests (real app)**

- computer use: settings, order of preference, per-app prompt, blocklist and a real desktop app (`e2e/computer-use.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/computer-use/__tests__/computer-use.test.ts` (23 tests): matches app names case-insensitively, ignoring .app/.exe; blocklist beats session and saved grants (CW-49); finds the target window by id, name, prefix or title; settings default to off, background mode and the sensitive-app blocklist; refuses everything while computer use is off; lists apps with their status and marks blocked ones without window details; asks once per app; "Allow" lasts for the session (CW-49); "Always allow" saves the app; "Deny" blocks it for the session; blocked apps fail without a prompt (CW-49); background mode: window-relative input, waits for the user, gives focus and pointer back (CW-48); background mode: gives up when the user keeps typing; background mode: every input names its app; the entire screen needs a once-per-session OK; rejects coordinates outside the window; full control: screen coordinates checked against the frontmost app, no give-back (CW-48); full control: focus brings the window forward; validates action arguments before acting; parses requests and rejects unknown actions; saves screenshots to the session folder and links them for the transcript (CW-49); turns failures into error results; recognises the tool name with or without a namespace; computer_use is offered only when turned on, and its description puts it last; Explore mode allows looking but not input; the system prompt carries the order of preference only while computer use is on
- `apps/electron/src/main/__tests__/computer-use-drivers.test.ts` (7 tests): parses modifiers and keys with aliases; rejects unknown or multiple keys; Linux: xdotool keysyms; macOS: System Events statements; Windows: virtual-key codes; reads --shell variables and WM_CLASS; intersects a window with the screen
- `packages/server-core/src/sessions/computer-use-permissions.test.ts` (4 tests): emits a computer_use permission request and resolves with the answer; maps Allow to once and Deny to deny; leaves other permission requests to the agent; denies open prompts when the session stops

## #74 [E10-6] Import cookies into the built-in browser from Chrome, Edge or Firefox

**Audit result:** ✅ Pass (Linux). Windows run hit a locked Chrome profile (environment).

**Acceptance criteria**

- The user can import cookies from Chrome, Edge or Firefox into the built-in browser (CW-52).
- Every checklist row listed above (CW-52) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 74.1 | Import cookies from Chrome and Firefox into the built-in browser | Chosen sites only | e2e browser-cookie-import (CW-52) |
| 74.2 | Corner: Keychain refuses / app-bound (Chrome 127+) cookies on Windows / profile deleted | Reported clearly, nothing half-imported | unit cookie-import.test.ts › reports no-key… / says app-bound… / reports a profile that no longer exists |
| 74.3 | Corner: Chrome profile locked while Chrome runs (seen in the Windows audit) | Clear message asking to close Chrome | Environment-dependent; Linux passes |

**End-to-end tests (real app)**

- imports cookies from Chrome and Firefox into the built-in browser (CW-52) (`e2e/browser-cookie-import.e2e.ts`)

**Unit and integration tests**

- `apps/electron/src/main/browser-cookie-import/__tests__/cookie-import.test.ts` (16 tests): lists Chrome, Edge and Firefox profiles on Linux with their display names; looks in the macOS and Windows locations; returns nothing when no browser is installed; decrypts Linux v10 and v11 values, with and without the host digest, and keeps attributes; decrypts macOS values with the Keychain password; reports no-key when the Keychain refuses; decrypts Windows AES-GCM values with the DPAPI key and skips app-bound (v20) values; says app-bound when every value is app-bound; imports only the chosen sites; counts cookies the built-in browser refuses; reports a profile that no longer exists; imports plain values, reads millisecond expiries, and leaves out containers and expired cookies; normalizes typed sites; matches a site and its subdomains only; reads Firefox expiries in seconds and milliseconds; builds the URL Electron needs

## #75 [E10-7] Option to drive the user's own Chrome through an extension

**Audit result:** 🔧 Fixed. See #16: the site policy now applies in the user's Chrome.

**Acceptance criteria**

- The user can choose their own Chrome, through an extension, instead of the built-in browser for agent browsing (CW-53).
- Every checklist row listed above (CW-53) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 75.1 | Pair the user's Chrome with the extension; the agent opens, reads and clicks a page there | Happens in Chrome, not the built-in browser | e2e chrome-extension › the agent browses in the user's own Chrome… (CW-53) |
| 75.2 | Corner: wrong pairing code, web page or other extension connecting | Refused (origin check) | unit chrome-extension.test.ts › refuses a wrong code / refuses web pages and other extensions |
| 75.3 | Corner: the site block-list / allow-list (issue #16) when the agent uses Chrome | Refused before navigating; redirects, history and forms that land on a refused site are left | FIXED this audit: NEW e2e chrome-extension › the site block-list also applies… + NEW unit chrome-extension.test.ts › refuses a blocked site before opening it / leaves a page a redirect landed on when it is refused |

**End-to-end tests (real app)**

- the agent browses in the user's own Chrome through the extension (CW-53) (`e2e/chrome-extension.e2e.ts`)
- the site block-list also applies when the agent uses the user's Chrome (CW-54 with CW-53) (`e2e/chrome-extension.e2e.ts`)

**Unit and integration tests**

- `apps/electron/src/main/chrome-extension/__tests__/chrome-extension.test.ts` (15 tests): accepts the extension with the right code and reports the connection; refuses a wrong code; refuses web pages and other extensions (origin check); drops the paired Chrome when the code changes; sends requests and returns answers and errors; says how to connect when Chrome is not connected; opens its own tab, navigates, reads the page and follows tab events; normalizes addresses like the built-in browser; refuses a blocked site before opening it, with the built-in browser's wording; refuses a site that is not on the allow-list, and opens one that is; the block-list wins over the allow-list; leaves a page a redirect landed on when it is refused; checks history navigation too; leaves a refused page the tab reached on its own (a form, a script); does not check the app's own and non-web pages, nor anything without a policy

## #76 [E10-8] Workflow recording in the browser

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The user can record a workflow in the browser for the agent to repeat (CW-55).
- Every checklist row listed above (CW-55) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 76.1 | Record a browser workflow; the agent repeats it | Saved as a skill with numbered steps | e2e browser-workflow-recording (CW-55) |
| 76.2 | Corner: password fields | Never written; only "a password is needed" | unit workflow-recorder.test.ts › never writes a password, only that one is needed |
| 76.3 | Corner: name clash with an existing skill | Own folder, never replaces another skill | unit workflow-recorder.test.ts › is saved in its own folder without replacing another skill |

**End-to-end tests (real app)**

- records a workflow in the browser and the agent repeats it (CW-55) (`e2e/browser-workflow-recording.e2e.ts`)

**Unit and integration tests**

- `apps/electron/src/main/browser-workflow-recorder/__tests__/workflow-recorder.test.ts` (12 tests): keeps the final value typed in a field; treats a page change right after a click as part of the click; ignores reloads, folds redirects and skips non-web pages; says each step the way the agent should repeat it; never writes a password, only that one is needed; is a skill with a name, a description and numbered steps; describes itself when the user gave no description; is saved in its own folder without replacing another skill; makes folder names from any name; collects what the page reports and the pages it goes to; stops when the tab closes, and one recording at a time; accepts only well-formed steps
