# HTML artifacts (`html`)

An `html` artifact is a page: a report, a comparison, an explainer, a small tool, a tracker, a dashboard drawn by hand. It runs in a sandboxed frame with no network, follows the reader's light or dark theme, and must work at phone width. It is the richest type: its quickstart carries the design brief, this guide and the page contract; the artifacts guide (`~/.nexgile/docs/artifacts.md`) has the rest, such as the design guide, the process and the kit.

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

Link a style, then `kit:ui.css`, and set `<body class="ui">`. Every class reads the style's tokens, so it looks right in light and dark. The templates show each in use.

Icons: `kit:icons.js` (`<i data-lucide="calendar">`, then `lucide.createIcons()` once). Tabs, toggle groups, sortable tables, the modal and toasts: `kit:ui.js`. Markup: "Forms, interaction and icons" in the artifacts guide.

| Group | Classes |
| --- | --- |
| Layout | `ui-container` (`--narrow`, `--wide`; holds the side gutter), `ui-section` (`--tight`, `--alt`, `--accent`), `ui-section-head` (`--center`), `ui-grid` (`style="--cols: 3"`), `ui-grid-auto` (`style="--min: 240px"`), `ui-split`, `ui-sidebar-layout`, `ui-stack` (`--gap`), `ui-row` (`--between`), `ui-motif` with `ui-motif-mesh`, `ui-motif-glow`, `ui-motif-grid` or `ui-motif-dots`, `ui-rise` (a short entrance, only with reduced motion off) |
| Type | `ui-eyebrow` (`ui-eyebrow--muted`), `ui-display`, `ui-h1`, `ui-h2`, `ui-h3`, `ui-h4`, `ui-lead`, `ui-muted`, `ui-small`, `ui-num`, `ui-mono`, `ui-gradient-text`, `ui-gradient` (a hero gradient ground), `ui-highlight`, `ui-accent-text`, `ui-prose` (long text), `ui-measure` |
| Navigation, heroes | `ui-nav` (`--bar`, `--floating`, `--inverse`) with `ui-brand`, `ui-brand-mark`, `ui-nav-links`; `ui-hero` (`--center`, `--banner`, `--inverse`) with `ui-hero-copy`, `ui-hero-actions`, `ui-hero-media` (an inline SVG), `ui-hero-stats` |
| Surfaces | `ui-card` (`--raised`, `--flat`, `--tinted`, `--well`, `--glass`, `--accent`, `--hero`) with `ui-card-head`, `ui-card-title`; `ui-panel`; `ui-callout` (`data-tone`) with `ui-callout-title` |
| KPIs | `ui-kpis` (a row that wraps evenly) of `ui-kpi` (`--accent`, `--tinted`, `--bar`, `--hero`, `--ring`) with `ui-kpi-label`, `ui-kpi-value` (a unit in `<small>`), `ui-kpi-foot`; `ui-delta` (`data-trend="up"`/`"down"`, `data-tone="good"`/`"bad"`); `ui-spark` (an SVG, `viewBox="0 0 100 30" preserveAspectRatio="none"`, paths `ui-spark-line`, `ui-spark-area`, `ui-spark-dot` only in an unstretched SVG); `ui-ring` (`style="--value: 72"`); `ui-progress` (`--value`, `data-tone`); `ui-stat-band`; `ui-bars` |
| Content | `ui-feature`, `ui-steps` (numbered `ol`), `ui-timeline` (`li` with `data-state="done"`/`"todo"`, `ui-timeline-when`), `ui-roadmap` (`data-state="done"`/`"now"`), `ui-pricing` of `ui-price-card` (`is-featured`) with `ui-price`, `ui-checklist` (`--cons` for drawbacks), `ui-quote` (a `figure` with `blockquote` and `figcaption`), `ui-faq` (a `dl` of `div`s) |
| Data | `ui-table-wrap` around `ui-table` (`td.num`; `--zebra`, `--compact`, `--sortable` with a `ui-sort` button in each sortable `th`), `ui-chart` (`--chart-height`), `ui-legend` (`li style="--swatch: var(--chart-1)"`), `ui-figure` |
| Controls | `ui-btn` (`--primary`, `--soft`, `--ghost`, `--inverse`, `--sm`), `ui-badge` (`data-tone` good, warn, bad, neutral; `--dot`, `--outline`), `ui-chip`, `ui-icon` (`--sm`, `--solid`, holding `<i data-lucide>` or an inline SVG), `ui-avatar`, `ui-avatars` |
| Forms | `ui-form`, `ui-field` (`--required`) with a `label` or `ui-label`, the control, `ui-hint`, `ui-error`; `ui-input`, `ui-textarea`, `ui-select`, `ui-range`, `ui-input-group` with `ui-input-addon`; `ui-checkbox`, `ui-radio`, `ui-switch` (a `label` around its input); `ui-fieldset` |
| Choice, navigation | `ui-segmented` (`button aria-pressed`), `ui-tabs` (ARIA as `.kit-tabs`), `ui-accordion` (`details`, `ui-accordion-body`), `ui-breadcrumb`, `ui-pagination` (`aria-current="page"`) |
| Feedback | `ui-notice` (`data-tone`, `ui-notice-body`, `ui-notice-close`), `ui-toasts` (`--inline`) of `ui-toast`, `ui-empty` (`ui-empty-title`), `ui-skeleton` (`--text`, `--block`, `--circle`), `ui-spinner`, `ui-steps--progress` |
| Overlays | `ui-modal` on a `<dialog>` (`ui-modal-head`, `ui-modal-title`, `ui-modal-body`, `ui-modal-foot`), `ui-tooltip` with `ui-tooltip-text` (`--start`, `--end`) |
| Footer, helpers | `ui-footer`, `ui-divider`, `ui-center`, `ui-mt-0`, `ui-mt-2`, `ui-mt-4`, `ui-mt-6`, `ui-mt-8`, `ui-visually-hidden` |

## Capabilities: a page that keeps what people enter

A checklist, a sign-up sheet, a form or a document edited in place can save itself, a page can offer files to download, keep rows and read the project's files. Declare what it uses in its head, and the viewer gives it `window.nexgile`:

```html
<meta name="nexgile-capabilities" content="artifact downloads">
```

- `await nexgile.artifact.read()` gives `{ html, version, name }`: the page as saved. Never asked.
- `await nexgile.artifact.publish(html)` saves the page as the next version, written by the person. With no argument it saves the page as it is now (`<!doctype html>` and the root element), so keep state in the markup: set the `checked`, `value` or text attributes, not only the properties. The person is asked once, the first time; the view then draws the new version.
- `await nexgile.downloads.offer({ name, mime, bytes })` shows a Save dialog for one file (`bytes` is a string, an ArrayBuffer, a typed array or a Blob, at most 50 MB). Asked once, then a dialog per file.
- A refusal rejects with an error whose `code` says why: `not_granted` (the person said no: keep the page working read-only and say what saving would need), `not_declared`, `cancelled`, `stale` (a newer version was saved: reload), `busy`, `rate_limited`, `too_large`, `refused` (a credential, a form that sends a password away, or what the page contract does not allow: a dialog, a script from outside the kit), `disabled` (turned off in Settings), `unavailable`.
- Call `publish` and `offer` from a click or a change, never on load: opening a page asks nothing. Save after the person's change, not on a timer. `read` may run on load.
- `window.nexgile` is only there in the viewer: check `if (window.nexgile)` and keep the page working without it (a card, an export, the render check).
- Publish at most 5 MB. Calls are limited per minute.

### Rows a page keeps (`db`)

A tracker, a log or a sign-up sheet keeps its records as rows beside the page, not in its HTML: declare `db` and change rows instead of saving the page.

```html
<meta name="nexgile-capabilities" content="db">
```

- `await nexgile.db.list(collection)` gives `[{ id, data, updatedAt, by }]` (oldest first; `by` is `user` or `agent`); `await nexgile.db.get(collection, id)` gives one row's data or `null`. Never asked.
- `const stop = await nexgile.db.watch(collection, rows => draw(rows))` calls `draw` with the rows now and again after every change, from this page, another open view or the agent. Draw from it, not from your own copy.
- `await nexgile.db.add(collection, data)` gives `{ id }`; `set(collection, id, data)`, `update(collection, id, fields)` (merges top-level fields) and `delete(collection, id)`. The person is asked once, at the first write. A row change makes no version.
- Limits: JSON values only, a row at most 64 KB, all rows at most 4 MB, at most 64 collections; names are 1 to 64 letters, digits, `_`, `-` or `.` (not first). Over a limit the call rejects with `too_large`; a missing row to update with `not_found`; nothing that looks like a credential is kept (`refused`).
- You read and change the same rows with `read_rows` and `write_rows` (all ops or none). Add the first rows with `write_rows` after `create_artifact`, not in the HTML. Never write rows as the page loads (no "if the list is empty, add the examples"): the first write asks the person to allow saving, so the page would open on that question with its list empty. The render check reports a page that does.
- An export shows the rows as they were, read-only: writes reject with `read_only`.

### Project files (`files`)

Declare `files` to read the project's folder (the folder of the chat, project chat or thread that made the page; a thread's is its worktree), read-only:

- `await nexgile.files.list({ path, recursive })` gives `{ path, entries: [{ path, name, kind, size }], truncated }` (at most 5,000 entries; `recursive` skips hidden, `node_modules`, `dist` and similar folders).
- `await nexgile.files.read(path, { offset, length })` gives `{ path, size, offset, truncated, bytes }` (a `Uint8Array`, at most 1 MiB per call; read on with `offset`). Decode text with `new TextDecoder().decode(bytes)`.
- Asked once, at first use. `.env` files, keys and certificates, credentials and anything under `keys/`, `private/`, `secrets/` or `.ssh/` answer as missing (`not_found`) and are left out of listings, also when a link leads to them; so does anything outside the folder. With no folder on this computer the call rejects with `unavailable`.

## Examples

### 1. A comparison that recommends

"Compare three CI providers for a 40-person team" → the `comparison-options` template: a one-sentence recommendation at the top, one column per provider with price per month at the team's real usage, build minutes, macOS runners and self-hosted support, a "Why we picked it" note under the winner, and a table of the raw figures with the date the prices were read.

### 2. A post-mortem report

"Write up yesterday's checkout outage for the team" → the `report-findings` template: a summary band (duration 47 minutes, 3,120 failed orders, root cause in one line), a timeline as an ordered list with real times, a diagram of the request path with the failing hop marked, and actions with owners in a table.

### 3. A small tool

"A calculator for how many seats we need at each tier" → an interactive page: inputs with labels and stable ids on the left, the result and its breakdown on the right, opened with a realistic example already filled in and marked as an example, recalculating as the inputs change.
