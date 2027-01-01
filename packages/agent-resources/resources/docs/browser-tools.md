# Browser Tools

Use `browser_tool` to control built-in browser windows (Chromium) inside Nexgile Code.

> **Quick start:** Run `browser_tool --help` to see all available commands and usage examples.

## Browser usage paths

1. **Primary and only in-session tool surface:** `browser_tool`
2. **Secondary helper CLI:** `bun run browser-tool --help` for command discovery/templates, and `bun run browser-tool parse-url <url>` for safe URL diagnostics outside agent turns

---

## Browser as an Alternative to Source Setup

Use browser workflows when creating a source would add unnecessary overhead for the current task.

**Good fit for browser-first:**
- One-off tasks that don’t need reusable integration
- UI-only workflows where API/MCP coverage is poor
- Fragile source setup/auth cases where user needs results now

**Still prefer sources when:**
- Work is repeatable and automation/reporting is needed
- Team-wide reuse and stable tooling matter

---

## Sites the user has blocked

The user can limit which sites the built-in browser opens (Settings → Browser → Sites: an allow-list and a block-list). Local addresses (`localhost`, `*.localhost`, `127.x.x.x`, `[::1]`) always open, even with an allow-list, unless the block-list names them. A refused site never loads: `navigate` fails with an error such as `Navigation to https://x.example was refused: x.example is blocked by the browser's site block-list (entry "x.example")`, and a link, redirect or pop-up to it shows a "Site blocked" page instead. Do not try to get around the policy (other URLs for the same site, mirrors, caches, `curl`); tell the user which site was refused and that they can change the lists in Settings → Browser → Sites.

---

## Browser sessions

A task can use several browser sessions at once with the optional `session` argument (a letter, then up to 31 letters, digits, `-` or `_`; default `main`). Each session has its own cookies, storage and tabs, so two of them can be signed in as different users:

```text
browser_tool({ command: "navigate https://app.example/login", session: "admin" })
browser_tool({ command: "navigate https://app.example/login", session: "guest" })
```

- `main` shares the browser's saved sign-ins and imported cookies with the user's own browsing; any other session starts empty and its cookies are gone when it closes.
- The user sees the sessions in the Browser panel ("Your browsing", "Task", "Task · admin", …) and can close one. The next call on a closed session starts it again and its result begins with a note such as `The user closed session "admin" in the Browser panel; this call starts it again, empty.`
- If the browser closes unexpectedly during a call, the call fails with `The browser session "admin" was lost (…). Call the tool again to start a new one.` The next call starts over and says so: sign in or set things up again before you check anything that needs them.
- In the cloud, a page whose script runs without an end does not hold you up: after 40 seconds without an answer the script is stopped and the call fails with `The page did not answer for 40 seconds: a script of it ran without an end, and was stopped. …`. Take a fresh `snapshot`, and say what you did last when you report it: it probably started the script.
- Named sessions need the built-in browser. With the user's Chrome as the agent's browser, leave `session` out.

## When the user takes over

The user can take a session over (Take over in the Browser panel) to sign in, solve a check or look around. While they have it, your browser calls on that session wait until they press Give back or send you a message (up to 30 minutes); the next result starts with a note that the page may have changed, so take a fresh `snapshot` before you use earlier refs.

The user can also **Pause** your browser actions on a session (Browser panel). The call under way finishes; your next call waits in front of the browser, and the panel names what it would do. **Step** runs exactly that one call and holds the next, **Resume** lets them all go. A call that waited starts with a note saying it ran because of Step or Resume. After 30 minutes without either it fails: ask the user in the chat to press Step or Resume. Do not try to work around a pause.

When you need the user to do something only they can (sign in through SSO or an authenticator, enter a one-time code, solve a CAPTCHA, judge something), call `browser_request_takeover` with a `reason` (shown to them as written), an optional `timeoutMinutes` (1 to 30, default 10) and the `session`. The Browser panel shows your reason with **Done** and **Skip**:

- **Done**: the result says so and includes a fresh snapshot and the page-health line (what went wrong while they had the page). Continue from that snapshot.
- **Skip**: do not ask again for the same thing; mark what needed it as NOT VERIFIED.
- No answer in time: the session comes back to you (or stays theirs if they are still working in it, and your next call waits).

Never ask the user to type a password or a code into the chat. A detected security check (CAPTCHA, Cloudflare) is handed to the user the same way: your next call waits until they press Done.

## Dialogs, file choosers and pickers

The page's own dialogs and pickers never block you: each one becomes a card in the Browser panel, and a `browser_tool` result tells you about it.

- **`alert`, `confirm`, `prompt` and "Leave this page?"** hold the page until they are answered. A call whose action opens one (a click whose handler calls `confirm()`) returns at once with what the page asks: `The page opened a dialog while running "click @e5": … "Delete the draft?" … call browser_handle_dialog with accept true (OK) or false (Cancel).` While a dialog is open, every other call that needs the page returns `Nothing was done: the page is waiting for an answer to its … dialog` instead of running. Answer with `browser_handle_dialog`:
  - `{ "accept": true }` presses OK (an alert has only OK); `{ "accept": false }` presses Cancel.
  - A prompt takes your answer in `promptText` (`{ "accept": true, "promptText": "Ada" }`); without it, the default answer the page gave is used.
  - "Leave this page?" (`beforeunload`): `true` leaves, `false` stays.
  - The result says what was answered, then the page, the next card if the page opened another one, and the page-health line. The user can also answer from the card when they have taken over.
- **`print()`** opens a card instead of the print dialog; the page does not wait. `browser_handle_dialog` with `accept: true` saves the page as a PDF, laid out as it would print, and says where; `false` closes the request. The user's card offers the same (Save as PDF, Close).
- **A file field** (a click on `<input type="file">`, or its `showPicker()`) opens a file chooser card, and the result ends with `The page asks for a file for "Invoice" … It takes: .pdf, image/*`. Answer with `upload <path> [path2…]` (no ref: absolute paths inside the project folder, the workspace, home or temp; one file unless the field takes several, a folder only when it asks for one) or `upload --cancel`. `upload <ref> <path>` still sets a field's files directly, without a card.
- **A date, week, month, time, date-and-time or colour field, or a list (`<select>`)** opens a picker card instead of the browser's own; the result says which picker, the field's current value and its limits. Answer with `pick <value>`, in the field's format: `pick 2026-11-10` (date), `pick 2026-W46` (week), `pick 2026-11` (month), `pick 13:05` (time), `pick 2026-11-10T13:05` (date and time), `pick #ff8800` (colour), or an option's value or label for a list (`pick "United Kingdom"`; several for a multiple list). `pick --clear` empties the field when it may be empty, `pick --cancel` closes the card. A value outside the field's limits, or a disabled option, fails with the reason.

The user sees the same cards; while you have the page they show that you answer them, and the user can take over to answer themselves.

## Test accounts and saved sign-ins

A project's approved `.nexgile/browser.json` can declare environments (local, dev, staging, preview, production) with test accounts. The file names where each value lives (`secret:staging-admin` in the keychain or, in the cloud, in the workspace, under a name of letters, digits, `.`, `-` and `_`, `env:STAGING_ADMIN_PASSWORD` from the environment or the project's `.env`, `op://…`, `vault:<name>/<key>`, `seed`/`generate`), never the value. The nearest file from the working folder up to the root of its repository applies.

- **Sign in by name.** Your first `navigate` result lists the names, `<ENVIRONMENT>_<ACCOUNT>_<FIELD>`: `STAGING_ADMIN_EMAIL`, `STAGING_ADMIN_PASSWORD`, `STAGING_ADMIN_OTP` (an authenticator's current code). Pass the NAME as the text: `type STAGING_ADMIN_PASSWORD` into the focused field, or `fill @e3 STAGING_ADMIN_PASSWORD`. The browser types the value, only on that environment's pages (elsewhere nothing is typed and the call fails), and every later result shows `[STAGING_ADMIN_PASSWORD]` wherever the page echoes it. An email or user name written in the file is shown as it is.
- **Never ask the user for a password or a code** that a name covers. A name of a file the user has not approved fills nothing: the error says so, and they approve it in Settings > Browser.
- **Saved sign-ins.** After a sign-in goes through, the user may keep it (cookies and site storage in the keychain for 30 days; never for production). The next browser session of that name on that environment opens with it, and its `navigate` result says so. If the site asks you to sign in anyway, the saved one no longer works: sign in as usual, and the user is offered to save the new one.

## Journeys: Record test and `run_journeys`

A journey is a Playwright test saved in the chat's `e2e` folder (`e2e/<name>.spec.ts`). The user records one with **Record test** in the Browser panel (Record workflow, next to it, saves a skill instead), or you write one. Write it with relative addresses (`page.goto('/login')`) and read accounts from `process.env.E2E_<ACCOUNT>_<FIELD>` (`E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`, `E2E_ADMIN_OTP_KEY`): never a password, a code or a fill name such as `STAGING_ADMIN_PASSWORD`. Tag a journey `@smoke` to let it run in production, `@seed` when it needs seed data (local and dev only).

To have the user show you a journey once and keep it, call `browser_request_takeover` with `record: true`, a `reason` saying what to do in the page ("Sign in as the admin and open Billing, then press Done") and a `name` (the file becomes `e2e/<name>.spec.ts`). The Browser panel shows your reason and records what they do, as Record test does; Done saves the test in the chat's folder and your result names the file and gives its code, Skip drops it. A recording they are still making when your time runs out is waited for, up to 30 minutes. Rerun it with `run_journeys` before you call it passing.

A journey passes only when `run_journeys` reruns it: it runs the files with the project's own Playwright Test (in Chromium, or each of `browsers`: chromium, firefox, webkit; on each of `devices`) in each environment of `.nexgile/browser.json` (each one's address as `baseURL`, its test accounts as the `E2E_` variables), with no retries, and returns the grid with each failure, page health per journey, and what was not checked. A `toHaveScreenshot` without a baseline yet is "not checked", never failed; pass `update_baselines: true` only to make a baseline you were asked for. If `@playwright/test` is not installed in the folder, tell the user; never install it or a browser yourself.

Every journey keeps its proof: the final screenshot, a trace and a video, in the run folder the result names (failures list theirs). An environment's `network` settings (basic-auth gate, untrusted certificates, client certificates, proxy) apply to its reruns as they do to the browser. A rerun in a production environment runs only `@smoke` journeys and asks the user first, in every permission mode. In Tester mode the final screenshots of passing journeys come back with the result (as text for a model that cannot see images), so you can check each page looks right.

## Page health

Every `browser_tool` result that reaches a page ends with one line saying what went wrong on the session's page since the previous result, so you see an error an action caused without asking for `console` or `network`:

```
Page health since the last step: no errors.
Page health since the last step: 1 console error, 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500).
Page health since the last step: no errors, 1 request blocked by the site rules (https://ads.example.com/x.js).
```

- **What it counts:** console lines at level error (warnings do not count), uncaught page errors, and failed requests: a response of 400 or more, or a request that got no response (`net::ERR_CONNECTION_REFUSED`). A failed request is counted once, never again as the console error Chrome logs for it.
- **What it names apart:** a request the site rules refused is listed as blocked, never as a failed request. A failed response your own mock gave, or one that failed because the session was offline, is listed as not counted, marked `(mocked)` or `(offline)`.
- **What it leaves out:** the icon a browser asks a page's server for on its own (`/favicon.ico`).
- **Its shape:** at most five requests are named per list, then `and N more`; a request on the page's own origin is named by path and query; the line is at most 600 characters.
- **Each session has its own count**, and each result starts it again. An error thrown after a result returned is told in the next result. `browser_request_takeover`'s answer ends with the same line: what happened while the user had the page. Results that reach no page (`--help`, `windows`, `release`, `close`, `hide`) have no line.
- **Page speed:** when the page's Largest Contentful Paint, Cumulative Layout Shift or Interaction to Next Paint is not good (web-vitals' thresholds: LCP 2.5 s / 4 s, CLS 0.1 / 0.25, INP 200 ms / 500 ms), the line ends with a sentence such as `Page speed of /slow (measured in this browser, not a real device or network): LCP 4.5 s (poor), CLS 0.27 (poor).`, once per page load when a metric first leaves "good" and again only when its rating changes. All good says nothing.

An uncaught page error, or a failed request to the app's own address, on a screen you are checking means that screen does not work as it should, unless the task expects that error. Use `console` and `network` for the full lists. The user sees the same issues in the Browser panel's issues list, and can send them to you from there.

---

## Core workflow

If you're unsure which window to use, run:

```text
browser_tool({ command: "windows" })
```

Recommended flow:
1. `open` — ensure browser window exists (background by default)
2. `navigate <url>` — load a URL
3. `snapshot` — inspect accessible elements and get refs (`@e1`, `@e2`, ...)
4. `find <query>` — quickly narrow to matching refs by keyword
5. `click` / `fill` / `select` — interact using refs
6. `screenshot --annotated` (or `screenshot-region`) — visual verification when needed

---

## `browser_tool` command examples

```text
browser_tool({ command: "--help" })
browser_tool({ command: "open" })
browser_tool({ command: "open --foreground" })
browser_tool({ command: "navigate https://example.com" })
browser_tool({ command: "snapshot" })
browser_tool({ command: "find login button" })
browser_tool({ command: "click @e12" })
browser_tool({ command: "click-at 350 200" })
browser_tool({ command: "drag 100 200 300 400" })
browser_tool({ command: "fill @e5 Berlin" })
browser_tool({ command: "type Hello World" })
browser_tool({ command: "select @e3 optionValue" })
browser_tool({ command: "select @e75 CNAME --assert-text Target --timeout 3000" })
browser_tool({ command: "upload @e3 /absolute/path/to/file.pdf" })
browser_tool({ command: "set-clipboard Name\tAge\nAlice\t30" })
browser_tool({ command: "get-clipboard" })
browser_tool({ command: "paste Name\tAge\nAlice\t30" })
browser_tool({ command: "scroll down 800" })
browser_tool({ command: "evaluate document.title" })
browser_tool({ command: "console 50 warn" })
browser_tool({ command: "screenshot" })
browser_tool({ command: "screenshot --annotated" })
browser_tool({ command: "screenshot-region --ref @e12 --padding 8" })
browser_tool({ command: "window-resize 1280 720" })
browser_tool({ command: "network 50 failed" })
browser_tool({ command: "wait network-idle 8000" })
browser_tool({ command: "key Enter" })
browser_tool({ command: "downloads wait 15000" })
browser_tool({ command: "focus" })
browser_tool({ command: "windows" })
browser_tool({ command: "release" })
browser_tool({ command: "hide" })
browser_tool({ command: "close" })
```

The wrapper validates commands and returns actionable errors when arguments are missing or invalid.

It also returns rich execution feedback for most commands, including before/after state where available (scroll positions, active element, URL/title transitions, resize clamping, request/error summaries, and window ownership/visibility details).

You can batch commands with semicolons, for example:
`fill @e1 Berlin; fill @e2 Paris; click @e3`

Batches run left-to-right and stop automatically after navigation commands (`navigate`, `click`, `back`, `forward`) so refs don’t go stale silently.

### Quoting and escaping

A quote at the start of an argument (`fill @e5 "Hello world"`, `wait text 'welcome back' 5000`) groups text up to the same quote followed by a space, `;` or the end of the command, and both quotes are removed. Any other quote is literal text, so `fill @e5 Don't do this` and `fill @e5 'Don't do this'` both fill `Don't do this`.

Semicolons inside quotes are treated as literal text (not batch separators):
- `fill @e1 "a;b;c"; click @e2`
- `screenshot-region --selector "div[data-x='a;b']" --padding 8`
- `screenshot-region --selector div[data-x='a;b']` (quotes inside an argument are kept)

Use backslash escaping when needed:
- `\;` for a literal semicolon outside quotes
- `\"` or `\'` for a literal quote character

`evaluate` is the exception: everything after the word is the script, exactly as you wrote it (its quotes, backslashes and spacing), up to the first `;` outside the script's strings, brackets, regular expressions and comments. So `evaluate document.title + ' | ' + location.href` and `evaluate (() => { const n = 2; return n * 21 })()` run as written, and `evaluate document.title; screenshot` is still two commands. Write `\;` for a `;` between two statements at the top of a script. A script wrapped whole in quotes (`evaluate "document.title"`) has those quotes removed, as before. When a script does not compile or throws, the result names the error: `The script did not run: SyntaxError: …` or `The script threw: TypeError: …`.

Array mode (`["fill", "@e5", "any \"text\"; here"]`) skips this parsing entirely.

---

## Key commands

### `open [--foreground|-f]`
Create or reuse the session browser window.
- Default: opens in background
- `--foreground` / `-f`: focuses in foreground

### `snapshot`
Returns an accessibility tree with refs and element metadata.

### `find <query>`
Performs keyword search over the snapshot accessibility nodes (`role`, `name`, `value`, `description`) and returns matching refs.

### `click <ref> [waitFor] [timeoutMs]`
Click an element ref from `snapshot`. Optional wait modes: `none`, `navigation`, `network-idle`.

### `click-at <x> <y>`
Click at raw pixel coordinates. Use this for **canvas-based UIs** (e.g., Google Sheets cells, map elements, chart data points) where `snapshot` can't produce element refs. Get coordinates from `screenshot` or `screenshot-region`.

### `drag <x1> <y1> <x2> <y2>`
Drag from pixel coordinates (x1, y1) to (x2, y2). Performs mousedown, interpolated mousemove events, and mouseup. Use this for:
- Moving charts or objects in canvas-based UIs (e.g., Google Sheets charts)
- Reordering items via drag-and-drop
- Resizing elements by dragging handles
- Drawing or selecting regions

Get coordinates from `screenshot` or `screenshot --annotated`.

### `fill <ref> <value>` / `select <ref> <value> [--assert-text <text>] [--assert-value <value>] [--timeout <ms>]`
Fill text inputs or select dropdown values. Requires an element ref from `snapshot`.

Enter passwords with `fill`, not `type` or `paste`: for a password field the result shows only the value's length, and once the call succeeds the session transcript shows your command with the value replaced by `[password: N characters]`.

For modern React/portal combobox UIs, `select` now performs additional verification and may return a warning when interaction succeeds but form state does not appear to mutate.

Useful flags:
- `--assert-text <text>`: verify downstream UI mutation (for example field label changes to `Target`)
- `--assert-value <value>`: verify selected control reflects expected value
- `--timeout <ms>`: verification timeout (default 2000ms)

### `upload <ref> <path> [path2...]` / `upload <path> [path2...]` / `upload --cancel`
Attach local file(s) to a file input (`<input type="file">`) using a ref from `snapshot`. Without a ref, answers the file chooser card the page opened (see "Dialogs, file choosers and pickers"); `--cancel` cancels it.

Notes:
- Use absolute file paths.
- Multiple files are supported: `upload @e3 /path/a.pdf /path/b.jpg`
- Files must exist and pass safety validation (sensitive paths are blocked).

### `pick <value> [value2...]` / `pick --clear` / `pick --cancel`
Answers the picker card a date, week, month, time, date-and-time, colour or list field opened, in the field's own format (`pick 2026-11-10`, `pick "United Kingdom"`). See "Dialogs, file choosers and pickers".

### `type <text>`
Type text character-by-character into the **currently focused element** without needing a ref. Use this when:
- The target is a canvas-based input (no DOM ref available)
- You've already focused an element via `click` or `click-at`
- The application uses a custom input mechanism

Difference from `fill`: `fill` focuses a ref and replaces its value. `type` sends keystrokes to whatever is currently focused.

### `set-clipboard <text>` / `get-clipboard`
Read or write the page clipboard programmatically.
- `set-clipboard` writes text and interprets common escape sequences:
  - `\t` → tab
  - `\n` → newline
  - `\r` → carriage return
  - `\\` → literal backslash
- Unknown escapes are preserved literally (example: `\\x` stays `\\x`)
- `get-clipboard` reads the current clipboard text content as raw text (tabs/newlines are returned as actual characters)

### `paste <text>`
Convenience command: writes text to clipboard then triggers Ctrl+V (or Cmd+V on Mac). Equivalent to `set-clipboard <text>` followed by `key v meta`/`key v control`. Escape handling is identical to `set-clipboard`, which makes TSV-style bulk data entry reliable.

### `screenshot` / `screenshot --annotated` / `screenshot-region ...`
Capture full-window or targeted screenshots. `--annotated` overlays `@eN` labels on interactive elements for easier ref debugging.

- `screenshot --full` takes the whole scrollable page. A page over 2000 px tall or wide comes back as several images, in order (each at most 2000 px a side, so you see it at full size); the result says which part of the page each shows, and what a very long page left out (at most 8 parts). A phone or tablet stays one while it is taken: its page is scrolled and taken a screen at a time.
- `--scale device` keeps the device's own pixels (sharper, larger); the default, `css`, gives CSS pixels, the same as `click-at` coordinates.
- `--name <name>` (such as `--name checkout-page`) keeps the picture as `<time>-<name>.<ext>` with the browser's step files, outside the project; the result gives its path and the step opens it.

A model that cannot see images (a custom endpoint's model with image input off) never gets the picture: the screenshot is saved in the session's folder for the person (the result names the file), and the result says it was not shown to you. Judge the page from `snapshot` and its page-health line then, and never say what a screenshot shows. The chat says once that screens are checked as text only.

### Checking a page you changed (Code, Debug, Dev and UI Designer modes)
With **Settings → Browser → Check UI changes in the browser** on, these modes open each page they changed before they finish: they reuse a running dev server (else the `local` environment of `.nexgile/browser.json`, else the project's dev script), read each result's page-health line, look at a viewport screenshot of each changed page (as a phone too when it has a phone layout) when the model sees images, fix what a screenshot shows and look again, and end the completion with a "Checked in the browser:" list of the pages they opened and what they saw.

### `console`, `network`, `wait`, `downloads`
Debug runtime issues, requests, synchronization points, and download progress.

`downloads` output includes the resolved local `savePath` when available so you can reference the downloaded file directly.

### `focus [windowId]` / `windows`
Manage and inspect browser window ownership and visibility.

### Devices, media and offline: `navigate --device`, `device`, `emulate-media`, `network-state`
Check how a page looks and works on a phone, in dark mode or offline.

- `navigate <url> --device phone` opens the page as a phone: a Pixel 7's mobile browser, 412×839 CSS pixels at 2.625 pixel density, touch (`(pointer: coarse)` matches) and its Android user agent. `--device tablet` is a Galaxy Tab S9 (640×1024, 2.5, touch). `--device desktop` gives the session the panel's size again. Use a session of its own for the phone (`browser_tool` with `session: "phone"`) when you compare it with the desktop. It is still the browser: an app for Android runs on a phone of the workspace with `phone_tool`, where that tool is offered.
- `device <phone|tablet|desktop>` moves the session to another device and reloads the page. Cookies, storage and sign-ins are kept, so a signed-in user stays signed in. The Browser panel shows the device ("Phone · Pixel 7") and draws its screen at the device's size, scaled down when the panel is smaller; screenshots are the device's whole screen.
- `window-resize` is refused while the session is a phone or tablet: run `device desktop` first.
- `emulate-media --color-scheme dark` emulates CSS media features: `--color-scheme light|dark`, `--reduced-motion reduce|no-preference`, `--forced-colors active|none`, `--contrast more|no-preference`, `--media screen|print`. A value of `default` gives one back to the page; `emulate-media reset` gives back all.
- `network-state offline` makes every request of the session fail and `navigator.onLine` false. Set it back with `network-state online` when the check is done.

### Recording: `start-video`, `video-chapter`, `stop-video`, `start-tracing`, `stop-tracing`
Record what you do when the user asks for a demo, a bug reproduction or proof that a flow works.

- `start-video [gif|webm] [--name <file>] [--fps <n>] [--size <w>x<h>]` starts a recording of the page, a GIF by default. A GIF draws each step's caption ("Click “Sign in”") under the picture. Size defaults to at most 1280 × 800 (GIF 800 × 600), frames to 10 per second (GIF 4).
- `video-chapter <title> [--description <text>] [--duration <ms>]` holds a chapter card over the page (2 s by default, at most 10 s). Add one per stage of a video.
- `stop-video` saves the file and a `<file>.json` beside it with the chapters, captions and page. The result gives the path, and the step in the Browser panel links the file.
- While the user has taken over the browser (or you asked them to), nothing is recorded: the recording goes on when they give it back. The user can stop your recording from the Browser panel; `stop-video` then tells you where it was saved.
- `start-tracing` keeps every later step with a picture of the page, with the network requests and console messages. `stop-tracing` writes a folder with `index.html` (a viewer that replays the steps), `trace.har` (HAR 1.2), `steps.json`, `console.json` and the pictures. This is OpenCode's equivalent of a Playwright trace: there is no Playwright trace zip.

Recordings and traces are saved under `~/.nexgile-opencode/browser/artifacts/<session>/`.

### Mocks: `route`, `route-list`, `unroute`
Check an error, empty or offline state the requirement describes without changing the app.

- `route <pattern> [--status <n>] [--body <text>] [--content-type <type>]` answers matching requests with that response. The pattern is for one site: give it in full (`http://127.0.0.1:4780/api/**`) or start it with `**` or `/` for the current page's site (`**/api/items`). Playwright's globs: `*` within a path part, `**` across parts, `{a,b}` either. The status is 200 to 599 (default 200). A route answers the page's own requests (`fetch`, XHR, scripts, images, styles), not page or frame loads and not CORS preflights. It only answers requests the site rules allow; it never changes a request's headers and never sends one on, so `--header` is refused. The page gets the route's status, body and type (readable by the page's site, with credentials); a mocked `fetch` reports a `nexgile-mock://` address as its `response.url`.
- From then on the session bar shows **Mocked**, and every result ends with `Mocked in this session: …` before the page-health line. The page-health line lists mocked answers as `GET /api/items 500 (mocked)` and never counts them.
- `route-list` lists the routes and whether the network is offline; `unroute [pattern]` removes one pattern's routes, or all.
- With `network-state offline` (above) every request fails as with no network, and a route still answers its own; such failures are listed as `(offline)` and never counted.
- Do not use `evaluate` to replace `fetch`, `XMLHttpRequest` or `WebSocket`: it is refused, because the page would show an answer the app never gave. Use `route`.

### `check-accessibility [selector]`
Runs axe-core's WCAG 2.2 A and AA rules on the page, or on the part a CSS selector names (`main`, `#checkout`). axe-core ships with the app, so it works offline. Each failed rule is listed worst first (critical, serious, moderate, minor) with its WCAG level, success criteria and up to five elements. Frames inside the page are not checked.

### Verifying and locators: `verify-element`, `verify-text`, `verify-list`, `verify-value`, `generate-locator`
- `verify-element <role> <name>` checks an element is visible, by its role and name as `snapshot` shows them (`verify-element button "Sign in"`).
- `verify-text <text>` checks the text is visible on the page.
- `verify-list <ref> <item> [item…]` checks a list shows every item; `verify-value <ref> <textbox|checkbox|radio|combobox|slider> <value>` checks a field's value (`true`/`false` for a checkbox or radio).
- A failed check is an error that says what the page shows instead.
- `generate-locator <ref>` gives a Playwright locator for a test: a test id, then role and name, label, placeholder, alt text or text (`page.getByRole('button', { name: 'Sign in' })`).

### Forms, the mouse and drops: `fill-form`, `hover`, `mouse-*`, `drop`
- `fill-form @e1=alice @e2=true @e3=France` fills several fields at once: a checkbox or radio takes `true` or `false`, a combobox an option, anything else text. In array mode it also takes the fields as JSON: `["fill-form", "[{\"target\":\"@e1\",\"type\":\"textbox\",\"value\":\"alice\"}]"]`.
- `hover <ref>` moves the mouse over an element (menus, tooltips).
- `mouse-move <x> <y>`, `mouse-click <x> <y> [left|right|middle] [--count n] [--delay ms]`, `mouse-down [button]`, `mouse-up [button]` and `mouse-wheel <deltaX> <deltaY>` use the mouse at a point of the viewport, in CSS pixels as in a screenshot of the viewport: for a canvas, a map or a custom widget the snapshot cannot name. Prefer `click <ref>` everywhere else.
- `drop <ref> --path <file> [--data <mime>=<value>]` drops files from the workspace, or data, on an element as if dragged in from outside the page.

### `network-request <n> [part]` / `tabs`
`network` numbers each request (`#12`); `network-request 12` gives that request in full (request and response headers and bodies), or one part: `request-headers`, `request-body`, `response-headers`, `response-body`. A response body is kept only while the browser is driven by you and the page still holds it.

`tabs` lists the browser pages of this chat (one per browser session), `tabs select <n>` shows one and `tabs close <n>` closes one. A new page is a new browser session: pass another `session` name.

### Lifecycle commands
- `release` — dismiss agent overlay, keep window visible for user
- `hide` — hide window but preserve session state
- `close` — close and destroy window

---

## Common validation errors

- `Missing command...` → pass a command string (try `--help`)
- `Unknown browser_tool command ...` → typo/unsupported verb; check help
- `...requires ...` → required argument is missing for that command
- `...must be numbers` → numeric argument parse failed

---

## Secondary helper: `browser-tool parse-url`

Use this for safe URL debugging in Plan without running a generic interpreter snippet:

```bash
bun run browser-tool parse-url https://example.com/path?q=1#hash
bun run browser-tool parse-url file:///Users/me/Desktop/report.html
```

Output is deterministic JSON (`href`, `protocol`, `host`, `hostname`, `pathname`, `search`, `hash`, `origin`, plus `basename` for `file://` URLs).

---

## Behavior notes

- Browser tools are allowed in **Plan** by default.
- Before first browser tool usage, the agent must read this guide (`~/.nexgile-opencode/docs/browser-tools.md`).
- Closing browser UI via OS controls may hide the window; use `browser_tool close` for explicit teardown.

---

## Recipe: Canvas-based UIs (Google Sheets, etc.)

Canvas-based web apps (Google Sheets, Google Docs, some map/chart UIs) render content as pixels on `<canvas>` — individual cells or elements are not DOM nodes and won't appear in `snapshot`. Use these patterns instead:

### Google Sheets workflow

```text
# 1. Navigate and wait for load
navigate https://docs.google.com/spreadsheets/d/{id}/edit
wait selector [aria-label="Name Box"] 10000

# 2. Navigate to a cell via Name Box (a DOM element — snapshot finds it)
snapshot
click @nameBoxRef
type A1
key Enter

# 3. Edit a cell
key F2
type Hello World
key Enter

# 4. Bulk write via TSV clipboard paste
snapshot
click @nameBoxRef
type A1
key Enter
paste Name\tAge\tCity\nAlice\t30\tNYC\nBob\t25\tLA

# 5. Read data via clipboard
key a meta           # Select all (Cmd+A)
key c meta           # Copy (Cmd+C)
get-clipboard        # Returns TSV string

# 6. Click a canvas cell by coordinates (from screenshot)
click-at 350 200

# 7. Move a chart by dragging (coordinates from screenshot)
drag 400 300 100 50

# 8. Read data via export URL (no editing needed)
navigate https://docs.google.com/spreadsheets/d/{id}/export?format=csv&gid=0
```

### Key principles for canvas UIs
- **Name Box and formula bar are DOM elements** — `snapshot` can find them
- **Cells are canvas pixels** — use `click-at` or keyboard navigation, not `click`
- **Charts and objects are moveable** — use `drag` to reposition elements on the canvas
- **Keyboard shortcuts are more reliable than clicking** — use `key` for navigation
- **Clipboard TSV is the fastest bulk data path** — `paste` with tab-separated values
- **Export URLs work with session cookies** — no API key needed for reads

---

## Troubleshooting

### "Browser window controls are not available"
The desktop browser manager isn’t wired for this runtime/session. Ensure you’re in the Electron desktop app and session is initialized.

### "Element @eX not found"
Refs are stale. Re-run `snapshot` and use fresh refs.

### Interaction feels flaky
Wait for page readiness and retry using:
`open` → `snapshot` → interaction
