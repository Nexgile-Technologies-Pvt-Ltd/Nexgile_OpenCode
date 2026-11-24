# HTML artifacts (`html`)

An `html` artifact is a page: a report, a comparison, an explainer, a small tool, a tracker, a dashboard drawn by hand. It runs in a sandboxed frame with no network, follows the reader's light or dark theme, and must work at phone width. Its quickstart carries the design brief, this guide and the page contract; the artifacts guide (`~/.nexgile/docs/artifacts.md`) has the rest: the design guide, the process, the kit.

## Content format

One complete, standalone HTML document with its CSS and JavaScript inline. Libraries and fonts come from the bundled kit (`kit:` addresses); images are `data:` URIs. At most 5 MB.

A page that needs data that changes (a live dashboard, a tracker fed by a schedule) reads it from the page's data store through the data bridge described in `~/.nexgile/docs/pages.md`.

## Rules

- Keep the page contract: tokens in light and dark, an explicit body background, a 16 px side gutter, nothing wider than 390 px except in its own scrolling box, nothing from the network, no dialogs, no printing.
- Start from the closest designed template (`create_artifact { type: "html", template: "<template>" }` returns it; the list is in the artifacts guide under "Design styles and templates") on the design style that suits the subject, and replace every word and number with the request's own.
- On a design style the page's own `<style>` holds only its layout: the style sets every token. Override a token only when the subject needs it, on `:root` with its value for dark in both dark blocks. A page without a style writes its design plan as the `:root` block first.
- Complete at rest: everything meant to be read shows once loaded, without a click, a hover or a scroll.
- A page without scripts is static. Add JavaScript only when the reader does something with the page (filters, inputs, a chart drawn by a kit library).
- After the app's one look, fix every finding in one update. No second look.

## Components (kit:ui.css)

Link a style, then `kit:ui.css`, and set `<body class="ui">`. Every class reads the style's tokens, light and dark; the templates show each in use.

Icons: `kit:icons.js` (`<i data-lucide="calendar">`, then `lucide.createIcons()` once). Tabs, toggle groups, sortable tables, the modal, toasts: `kit:ui.js`. Markup: "Forms, interaction and icons" in the artifacts guide.

| Group | Classes |
| --- | --- |
| Layout | `ui-container` (`--narrow`, `--wide`; holds the side gutter), `ui-section` (`--tight`, `--alt`, `--accent`), `ui-section-head` (`--center`), `ui-grid` (`style="--cols: 3"`), `ui-grid-auto` (`style="--min: 240px"`), `ui-split`, `ui-sidebar-layout`, `ui-stack` (`--gap`), `ui-row` (`--between`), `ui-motif` with `ui-motif-mesh`, `ui-motif-glow`, `ui-motif-grid` or `ui-motif-dots`, `ui-rise` (an entrance, only with reduced motion off) |
| Type | `ui-eyebrow` (`ui-eyebrow--muted`), `ui-display`, `ui-h1`, `ui-h2`, `ui-h3`, `ui-h4`, `ui-lead`, `ui-muted`, `ui-small`, `ui-num`, `ui-mono`, `ui-gradient-text`, `ui-gradient` (a hero gradient ground), `ui-highlight`, `ui-accent-text`, `ui-prose` (long text), `ui-measure` |
| Navigation, heroes | `ui-nav` (`--bar`, `--floating`, `--inverse`) with `ui-brand`, `ui-brand-mark`, `ui-nav-links`; `ui-hero` (`--center`, `--banner`, `--inverse`) with `ui-hero-copy`, `ui-hero-actions`, `ui-hero-media` (an inline SVG), `ui-hero-stats` |
| Surfaces | `ui-card` (`--raised`, `--flat`, `--tinted`, `--well`, `--glass`, `--accent`, `--hero`) with `ui-card-head`, `ui-card-title`; `ui-panel`; `ui-callout` (`data-tone`) with `ui-callout-title` |
| KPIs | `ui-kpis` (a row that wraps evenly) of `ui-kpi` (`--accent`, `--tinted`, `--bar`, `--hero`, `--ring`) with `ui-kpi-label`, `ui-kpi-value` (a unit in `<small>`), `ui-kpi-foot`; `ui-delta` (`data-trend="up"`/`"down"`, `data-tone="good"`/`"bad"`); `ui-spark` (an SVG, `viewBox="0 0 100 30" preserveAspectRatio="none"`, paths `ui-spark-line`, `ui-spark-area`, `ui-spark-dot` only in an unstretched SVG); `ui-ring` (`style="--value: 72"`); `ui-progress` (`--value`, `data-tone`); `ui-stat-band`; `ui-bars` |
| Content | `ui-feature`, `ui-steps` (numbered `ol`), `ui-timeline` (`li` with `data-state="done"`/`"todo"`, `ui-timeline-when`), `ui-roadmap` (`data-state="done"`/`"now"`), `ui-pricing` of `ui-price-card` (`is-featured`) with `ui-price`, `ui-checklist` (`--cons` for drawbacks), `ui-quote` (a `figure` with `blockquote` and `figcaption`), `ui-faq` (a `dl` of `div`s) |
| Data | `ui-table-wrap` around `ui-table` (`td.num`; `--zebra`, `--compact`, `--sortable` with a `ui-sort` button in each sortable `th`), `ui-chart` (`--chart-height`), `ui-legend` (`li style="--swatch: var(--chart-1)"`), `ui-figure`, `ui-chart-tip` |
| Controls | `ui-btn` (`--primary`, `--soft`, `--ghost`, `--inverse`, `--sm`), `ui-badge` (`data-tone` good, warn, bad, neutral; `--dot`, `--outline`), `ui-chip`, `ui-icon` (`--sm`, `--solid`, holding `<i data-lucide>` or an inline SVG), `ui-avatar`, `ui-avatars` |
| Forms | `ui-form`, `ui-field` (`--required`) with a `label` or `ui-label`, the control, `ui-hint`, `ui-error`; `ui-input`, `ui-textarea`, `ui-select`, `ui-range`, `ui-input-group` with `ui-input-addon`; `ui-checkbox`, `ui-radio`, `ui-switch` (a `label` around its input); `ui-fieldset` |
| Choice, navigation | `ui-segmented` (`button aria-pressed`), `ui-tabs` (ARIA as `.kit-tabs`), `ui-accordion` (`details`, `ui-accordion-body`), `ui-breadcrumb`, `ui-pagination` (`aria-current="page"`) |
| Feedback | `ui-notice` (`data-tone`, `ui-notice-body`, `ui-notice-close`), `ui-toasts` (`--inline`) of `ui-toast`, `ui-empty` (`ui-empty-title`), `ui-skeleton` (`--text`, `--block`, `--circle`), `ui-spinner`, `ui-steps--progress` |
| Overlays | `ui-modal` on a `<dialog>` (`ui-modal-head`, `ui-modal-title`, `ui-modal-body`, `ui-modal-foot`), `ui-tooltip` with `ui-tooltip-text` (`--start`, `--end`), `ui-popover` |
| Footer, helpers | `ui-footer`, `ui-divider`, `ui-center`, `ui-mt-0`, `ui-mt-2`, `ui-mt-4`, `ui-mt-6`, `ui-mt-8`, `ui-visually-hidden` |

## Capabilities: a page that keeps what people enter

A page can save itself (a checklist, a form), offer files, keep rows, read the project's files and ask the AI model. Declare what it uses in its head, and the viewer gives it `window.nexgile`:

```html
<meta name="nexgile-capabilities" content="artifact downloads">
```

- `await nexgile.artifact.read()` gives `{ html, version, name }`, never asked. `await nexgile.artifact.publish(html)` saves the next version (at most 5 MB), written by the person; with no argument it saves the page as it is now, so keep state in the markup (`checked`, `value` or text attributes, not only properties). Asked once; the view then draws the new version.
- `await nexgile.downloads.offer({ name, mime, bytes })` shows a Save dialog for one file (`bytes`: a string, an ArrayBuffer, a typed array or a Blob, at most 50 MB). Asked once, then a dialog per file.
- A refusal rejects with an error `code`: `not_granted` (the person said no: keep working read-only, say what it needs), `not_declared`, `cancelled`, `stale` (reload), `busy`, `rate_limited`, `too_large`, `refused` (a credential, a password form, or what the page contract forbids), `disabled` (Settings), `unavailable`.
- Call what asks from a click or a change, never on load or a timer: opening a page asks nothing.
- `window.nexgile` exists only in the viewer: check `if (window.nexgile)` and work without it (a card, an export, the render check).

### Rows a page keeps (`db`)

A tracker, a log or a sign-up sheet keeps its records as rows beside the page, not in its HTML: declare `db` and change rows, not the page.

- `await nexgile.db.list(collection)` gives `[{ id, data, updatedAt, by }]` (oldest first; `by` is `user` or `agent`); `await nexgile.db.get(collection, id)` gives one row's data or `null`. Never asked.
- `const stop = await nexgile.db.watch(collection, rows => draw(rows))` calls `draw` with the rows now and after every change (this page, another view, the agent). Draw from it, not from your own copy.
- `await nexgile.db.add(collection, data)` gives `{ id }`; `set(collection, id, data)`, `update(collection, id, fields)` (merges top-level fields) and `delete(collection, id)`. Asked once, at the first write. A row change makes no version.
- Limits: JSON only, a row 64 KB, all rows 4 MB, 64 collections named with 1 to 64 letters, digits, `_`, `-` or `.` (not first). Over a limit: `too_large`; no such row: `not_found`; a credential: `refused`.
- You use the same rows with `read_rows` and `write_rows` (all ops or none). Add the first rows with `write_rows` after `create_artifact`, never on load (no "if the list is empty, add the examples"): the first write asks the person, so the page would open on that question; the render check reports it.
- An export shows the rows as they were, read-only: writes reject with `read_only`.

### Project files (`files`)

Declare `files` to read the project's folder (of the chat or thread that made the page; a thread's worktree), read-only:

- `await nexgile.files.list({ path, recursive })` gives `{ path, entries: [{ path, name, kind, size }], truncated }` (at most 5,000; `recursive` skips hidden, `node_modules` and build folders).
- `await nexgile.files.read(path, { offset, length })` gives `{ path, size, offset, truncated, bytes }` (a `Uint8Array`, at most 1 MiB per call; text: `new TextDecoder().decode(bytes)`).
- Asked once. `.env` files, keys, credentials and anything under `keys/`, `private/`, `secrets/` or `.ssh/` answer `not_found` and are not listed, also through a link, as is anything outside the folder. No folder here: `unavailable`.

### The AI model (`ai`)

A summariser or a quiz maker asks the person's model: declare `ai`, then `await nexgile.ai.complete({ prompt, system, maxTokens })` gives `{ text }`. Text in, text out: no tools, files, web or history. A prompt at most 32 KB, `maxTokens` at most 4,000, 10 calls a minute and 200 a day. Asked once, at the first call. Show the answer with `textContent`. No model, an export or the render check: `unavailable`; the model failed: `failed`.

```js
ask.onclick = async () => {
  try { out.textContent = (await nexgile.ai.complete({ prompt: 'Summarise in 3 bullets:\n' + notes.value, maxTokens: 300 })).text; }
  catch (e) { out.textContent = e.code === 'not_granted' ? 'Allow the AI model in Permissions.' : 'Not now: ' + e.code; }
};
```

## Examples

### 1. A comparison that recommends

"Compare three CI providers for a 40-person team" → `comparison-options`: a one-sentence recommendation on top, a column per provider (monthly price at the team's usage, build minutes, macOS runners, self-hosting), "Why we picked it" under the winner, and the raw figures in a table dated when the prices were read.

### 2. A post-mortem report

"Write up yesterday's checkout outage" → `report-findings`: a summary band (47 minutes, 3,120 failed orders, the root cause in one line), a timeline with real times, the request path drawn with the failing hop marked, and actions with owners in a table.

### 3. A small tool

"A calculator for the seats we need at each tier" → labelled inputs with stable ids on the left, the result and its breakdown on the right, opened with a realistic example marked as one, recalculating as inputs change.
