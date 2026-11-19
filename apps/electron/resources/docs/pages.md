# Pages

Pages are persistent, self-hosted HTML mini apps stored in the workspace and rendered inside the app (sidebar → **Pages**). Use them for dashboards, reports, trackers, and small tools that should outlive the conversation — optionally auto-refreshed on a schedule and exportable as a self-contained HTML file or a PDF.

## Folder layout (managed — do not edit directly)

```
{workspace}/pages/{slug}/
├── page.json          # config/manifest (watcher trigger — always written LAST)
├── index.html         # the page content (sha256 digest tracked in page.json)
└── data/
    ├── store.sqlite   # internal store (scripts only — never read this)
    └── snapshot.json  # the ONLY data artifact pages/hosts read
```

Always use the session tools (`create_page`, `update_page`, `write_page_data`, `delete_page`) instead of file tools. They keep content digests, grants, the config watcher, and open renders consistent. `list_pages` / `get_page` are read-only and return absolute paths when you do need to Read something (e.g. `data.snapshotPath`).

## Choosing a kind

| Kind | Sandbox | Use for |
|------|---------|---------|
| `static` | no JS | fixed documents, formatted reports |
| `interactive` | JS + forms | calculators, explorers, tools |
| `live` | JS + receives snapshot updates while open | dashboards fed by refresh scripts or `write_page_data` |

## Data model

Each page has a small data store with two shapes:

- **kv** — `key → any JSON value` (objects/arrays fine). For current values: settings, latest totals, status objects.
- **series** — named timeseries of `{ t: epoch ms, v: number }` points. For anything charted over time. `(series, t)` writes are idempotent upserts, so re-running a write is safe.

`write_page_data` applies one transactional patch and regenerates `data/snapshot.json`:

```
write_page_data({
  slug: "build-health",
  set: { summary: { total: 42, failing: 3 }, updatedBy: "agent" },
  delete: ["obsolete_key"],
  appendSeries: { "ci.duration_ms": [{ v: 84213 }, { t: 1756165200000, v: 79544 }] },
  pruneSeries: { "ci.duration_ms": 1748000000000 }
})
```

The snapshot the page receives looks like:

```json
{
  "version": 1,
  "generatedAt": 1756191234567,
  "kv": { "summary": { "total": 42, "failing": 3 } },
  "series": { "ci.duration_ms": [ { "t": 1756165200000, "v": 79544 } ] }
}
```

Series are ascending by `t`, capped at the newest 1000 points per series. The store itself is bounded too: at most **1000 kv keys** and **100 distinct series** per page — a write that would exceed either limit fails whole (rolled back) with a clear error. Design keys/series as stable names you update, not as ever-growing sets (put lists inside one kv value; don't mint `item-<id>` keys or per-day series names).

## Authoring page HTML

Rules that make pages work everywhere (the app's sandbox AND exported copies):

1. **One full standalone HTML document.** Inline your own CSS and JS. No external requests of any kind — the app and exported copies block all network access, so CDN scripts, Google Fonts or fetch() calls would break them. For charts, maths, diagrams, code highlighting and fonts, load the bundled kit by name (`kit:chart.js`, `kit:fonts/fraunces.css`; see **The offline kit** below): the app serves it offline and an export puts it into the file.
2. **Data arrives via the bridge, not fetch.** The host injects the data snapshot through `postMessage`; `live` pages get replacement snapshots automatically whenever the data changes.
3. **The iframe is opaque-origin** (`sandbox` without `allow-same-origin`): no cookies, no localStorage, no parent DOM access. Keep state in JS variables.

### The offline kit

THE BUNDLED KIT (libraries and fonts, offline):
Nothing loads from the network: a CDN script, Google Fonts or any http(s) address is blocked, and the page shows without it. What a page needs beyond its own inline `<style>` and `<script>` comes from the kit that ships with Nexgile Code, named with `kit:` exactly as written here: the app serves the file by that name, and an export puts it into the page. Each library is pinned to the version shown, so write code for that version. Load a library only when it does real work: most pages need none.
- Tokens and components: `<link rel="stylesheet" href="kit:kit.css">`. Colour tokens (--kit-bg, --kit-surface, --kit-text, --kit-muted, --kit-border, --kit-accent, --kit-good, --kit-warn, --kit-bad, --kit-info) for light and dark, keyed to prefers-color-scheme and data-theme, and components: .kit-table inside .kit-table-wrap (td.num for figures), .kit-tiles of .kit-tile (.kit-tile-label, .kit-tile-value, .kit-tile-note) for metric tiles, .kit-pill for a status, ol.kit-timeline, .kit-callout (.kit-callout-title), and .kit-tabs with role="tablist", "tab" and "tabpanel" (your script sets aria-selected and hidden). data-tone="good", "warn", "bad" or "info" picks a semantic colour. Set the --kit-* tokens on your own :root to give them the page's design.
- Charts: `<script src="kit:chart.js"></script>`, Chart.js 4.5.1 (global Chart): new Chart(canvas, { type, data, options }), the canvas inside a box with a set height; take the chart's colours from the page's tokens (getComputedStyle).
- Diagrams: `<script src="kit:mermaid.js"></script>`, Mermaid 11.10.0 (global mermaid): each diagram's source in `<pre class="mermaid">`, then mermaid.initialize({ startOnLoad: true }) (theme: "dark" on a dark page).
- Maths: `<link rel="stylesheet" href="kit:katex.css">` and `<script src="kit:katex.js"></script>`, KaTeX 0.16.33 (global katex): katex.render("E = mc^2", element). Add `<script src="kit:katex-auto-render.js"></script>` and call renderMathInElement(document.body) to typeset $$…$$, \(…\) and \[…\] written in the text.
- Code: `<link rel="stylesheet" href="kit:highlight.css">` and `<script src="kit:highlight.js"></script>`, highlight.js 11.12.0 with the common languages (global hljs): `<pre><code class="language-ts">…</code></pre>`, then hljs.highlightAll().
- Fonts, twelve open-licence families as woff2 (Latin): one `<link rel="stylesheet" href="kit:fonts/<family>.css">` per family used, then font-family with exactly the stack given:
  Display: Fraunces (kit:fonts/fraunces.css): "Fraunces", Georgia, "Times New Roman", serif. Instrument Serif (kit:fonts/instrument-serif.css; regular and italic only): "Instrument Serif", Georgia, "Times New Roman", serif. Bricolage Grotesque (kit:fonts/bricolage-grotesque.css; no italic): "Bricolage Grotesque", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif.
  Body: IBM Plex Sans (kit:fonts/ibm-plex-sans.css): "IBM Plex Sans", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif. Source Sans 3 (kit:fonts/source-sans-3.css): "Source Sans 3", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif. Public Sans (kit:fonts/public-sans.css): "Public Sans", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif. Work Sans (kit:fonts/work-sans.css): "Work Sans", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif. Atkinson Hyperlegible Next (kit:fonts/atkinson-hyperlegible-next.css): "Atkinson Hyperlegible Next", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif. Source Serif 4 (kit:fonts/source-serif-4.css): "Source Serif 4", Georgia, "Times New Roman", serif. Literata (kit:fonts/literata.css): "Literata", Georgia, "Times New Roman", serif.
  Data and code: JetBrains Mono (kit:fonts/jetbrains-mono.css): "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace. IBM Plex Mono (kit:fonts/ibm-plex-mono.css; 400, 500 and 700, italic at 400): "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace.
  Pair a display face used with restraint, a body face and a face for figures or code. A family not listed here has no face in the kit: one the person or the project names is still named first, as written, and falls back to the rest of its stack; for your own choice, use one that is listed, or a system stack.

### Bridge snippet (copy-paste)

```html
<script>
  let nonce = null;

  function render(snapshot) {
    // snapshot = { version, generatedAt, kv, series } or null (no data yet)
    // ... update the DOM ...
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.protocol !== 'craft-pages/v1') return;
    if (msg.type === 'init') {           // { page: {slug, kind}, nonce, snapshot, grants }
      nonce = msg.payload.nonce;
      handleGrants(msg.payload.grants);  // [{ id, action, expiresAt }] — usable grants
      render(msg.payload.snapshot);
    } else if (msg.type === 'data') {    // live pages: replacement snapshot
      render(msg.payload.snapshot);
    } else if (msg.type === 'action-result') {
      handleActionResult(msg.payload.result);  // { requestId, ok, status?, body?, error?, durationMs }
    } else if (msg.type === 'grants') {  // reply to 'grant-request' + pushed on grant changes
      handleGrants(msg.payload.grants);
    }
  });

  // Ask the host for init (also delivered automatically after load)
  window.parent.postMessage({ protocol: 'craft-pages/v1', type: 'ready' }, '*');
</script>
```

### Opening external links

Sandboxed pages cannot navigate. Ask the host (only http/https URLs, requires a user gesture):

```js
window.parent.postMessage({ protocol: 'craft-pages/v1', type: 'open-url', nonce, url: 'https://example.com' }, '*');
```

## Source actions (grants)

Interactive pages can trigger calls against the workspace's sources (e.g. a "Send email" button using a connected Google source) — **without ever seeing credentials**. The page posts an action request; the host validates it against a **grant** and executes server-side.

```js
window.parent.postMessage({
  protocol: 'craft-pages/v1',
  type: 'action',
  requestId: crypto.randomUUID(),
  nonce,                                   // from init — required
  grantId: 'grant_1a2b3c4d',               // an approved grant on this page
  invocation: { kind: 'api', method: 'GET', path: '/health' }  // must match the grant
}, '*');
// Result arrives as an 'action-result' message (match by requestId).
```

### Requesting grants from inside the page

A page asks for the grants it needs with a `grant-request` message; the host shows the user
an approval dialog and answers with a `grants` message (the full list of currently usable
grants). Match grants to needs by comparing `action` descriptors — do NOT hardcode grant ids.

```js
let grants = [];                            // [{ id, action, expiresAt }]
function grantFor(action) {                 // find by descriptor, never by id
  return grants.find(g => g.action.kind === action.kind
    && g.action.sourceSlug === action.sourceSlug
    && (action.kind === 'mcp' ? g.action.toolName === action.toolName
        : g.action.method === action.method && g.action.pathPattern === action.pathPattern));
}
function handleGrants(list) { grants = list || []; /* enable/disable buttons */ }

const NEEDS = [
  { key: 'read',  description: 'Refresh the task list',
    action: { kind: 'mcp', sourceSlug: 'craft-private', toolName: 'craft_read' } },
  { key: 'write', description: 'Add and complete tasks',
    action: { kind: 'mcp', sourceSlug: 'craft-private', toolName: 'craft_write' } },
];
// After init: request anything still missing (max 8 entries per request).
if (NEEDS.some(n => !grantFor(n.action))) {
  window.parent.postMessage({ protocol: 'craft-pages/v1', type: 'grant-request', nonce, requests: NEEDS }, '*');
}
```

Denied descriptors are remembered for the rest of the render — re-requesting them is answered
with the current grant list instead of another dialog, so pages cannot nag. Design for denial:
keep the page useful with buttons disabled and show what approval would unlock.

What you must know about grants:

- Grants are **user-approved capabilities** persisted in the page config: `{ kind: 'api', sourceSlug, method, pathPattern }` (anchored regex), `{ kind: 'mcp', sourceSlug, toolName }`, or `{ kind: 'script', script, runtime?, args? }` (see below). You cannot mint them with a session tool — the page requests them (`grant-request`) and the user approves them in the host dialog.
- Grants are bound to the **exact content digest** at approval time and have a hard expiry (30 days). Editing the page's HTML invalidates all grants by design — the page should simply re-request on next open.
- The user can **remove any approval at any time** (page ⋯ menu → Approved actions). Open renders receive an updated `grants` message when that happens, so drive button state from `handleGrants` instead of caching the init-time list.
- If a granted source **loses authentication**, actions fail fast with an error starting with `source-auth-required` (e.g. `source-auth-required: reconnect "gmail" in the app`). The host shows a reconnect banner above the page. Treat it as retryable: show a "reconnect in the app" hint and let the user simply click again after reconnecting — do not permanently disable the button.
- Only **api GET** actions may run without a user gesture. Everything else — api non-GET, **every mcp tool** (opaque: it may write), and **every script** — requires a fresh user gesture inside the page (button click): fire the action directly from the click handler, never from a timer or on load. For data that should be visible on open, render from the snapshot and make live calls button-driven.
- Per-frame caps: 5 requests in flight, 1 mutating at a time, 30/minute. Cancel with `{ type: 'action-cancel', requestId, nonce }`.
- Exported copies never execute actions — the page gets an `action-result` with `ok: false`.

`get_page` lists existing grants with a `stale` flag (digest mismatch or expired).

### Running a host script (script grants)

A `script` grant lets a **local** page run a workspace-relative script on the host machine — the highest-privilege action a page can take. It reuses the same runner as scheduled refreshes: **argv spawn (never a shell)**, path confined to the workspace (symlink-aware), a `NEXGILE_*`-only environment (no `PATH`, no credentials), and a 60s default timeout (15min max).

```js
// Descriptor requested via grant-request:
//   { kind: 'script', script: 'pages/<slug>/build.sh', runtime: 'bun'|'node'|'python3'?, args?: string[] }
// The invocation is a BARE TRIGGER — script/runtime/args all come from the grant:
window.parent.postMessage({
  protocol: 'craft-pages/v1', type: 'action',
  requestId: crypto.randomUUID(), nonce,
  grantId: scriptGrant.id,
  invocation: { kind: 'script' }              // nothing else — the page cannot pass args
}, '*');
// action-result body → { exitCode, stdout, stderr }. ok === (exitCode === 0),
// but stdout/stderr are returned even on a non-zero exit.
```

Rules specific to script grants:

- **Args are pinned at approval time.** The page cannot supply or change `script`/`runtime`/`args` at call time — approving a grant approves one exact command, not a family of them. To vary behavior, approve a wrapper script (e.g. `run.sh`) and let it decide.
- **Match by descriptor** the same way as other kinds, but on `script` + `runtime` (defaulting to `bun`) + ordered `args` — there is no `sourceSlug`/`toolName`.
- **Always mutating** — only fire from a real click handler; it will be rejected without fresh user activation.
- **Exports stay inert.** An exported copy of a page with a script grant still can't run the script: exports never reach the user's computer or sources.
- The script's working directory is the workspace root; `NEXGILE_PAGE_DIR` / `NEXGILE_PAGE_DATA_DIR` / `NEXGILE_WORKSPACE_PATH` point it at the page's own data. Running a script does **not** touch the page's scheduled-refresh status.

## Scheduled refresh

Give a page a `refresh` spec (on `create_page` or `update_page`) to update its data deterministically — no agent session is created:

```
refresh: { cron: "*/15 * * * *", script: "scripts/refresh-build-health.ts" }
```

The cron expression is validated on write: it must parse, must actually fire, and must not run more often than **every 5 minutes** (`*/5 * * * *` is the fastest accepted schedule) — an invalid spec makes `create_page`/`update_page` fail with the reason.

The script must live **inside the workspace** and runs under **Bun** with a minimal environment: `NEXGILE_WORKSPACE_PATH`, `NEXGILE_PAGE_SLUG`, `NEXGILE_PAGE_DIR`, `NEXGILE_PAGE_DATA_DIR` (plus other `NEXGILE_*` vars). Flow: update the store → export the snapshot → exit 0. The executor stamps `page.json` afterwards, which pushes the new snapshot to open renders.

```ts
// scripts/refresh-build-health.ts  (Bun)
import { openPageDataStore } from '@nexgile/shared/pages/data-store';

const store = openPageDataStore(process.env.NEXGILE_WORKSPACE_PATH!, process.env.NEXGILE_PAGE_SLUG!);
const res = await fetch('https://ci.example.com/api/summary');   // scripts CAN use the network
const summary = await res.json();
store.kvSet('summary', summary);
store.seriesAppend('ci.duration_ms', { v: summary.durationMs });
store.exportSnapshot();
store.close();
```

If `@nexgile/shared` is not resolvable from the workspace (e.g. packaged installs), write a self-contained script with `bun:sqlite` against `$NEXGILE_PAGE_DATA_DIR/store.sqlite` using this exact schema, and write the snapshot atomically (temp file + rename) to `$NEXGILE_PAGE_DATA_DIR/snapshot.json`:

```sql
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS timeseries (series TEXT NOT NULL, t INTEGER NOT NULL, v REAL NOT NULL, PRIMARY KEY (series, t)) WITHOUT ROWID;
```

(kv `value` is JSON-encoded; snapshot shape as shown above. Simpler alternative: skip the script and update the page yourself with `write_page_data`.)

## Design: the look

### Treatment

Choose the treatment from the request before anything else:
- Utilitarian, for tools, settings, forms, reports, plans, memos and dashboards: polished, a real type hierarchy, considered spacing, a proper palette, no gigantic hero, few flourishes.
- Editorial, for a landing page, a launch, a game or a page people keep or share: a distinctive point of view and one real aesthetic risk, with the boldness in one place and the rest quiet.
- When unsure, utilitarian: a well-composed page is always acceptable; an over-designed visual identity sometimes isn't.

### Palette

Who decides the look: the person's own words first, then the project's own tokens, then your own choices for this subject.
- Project tokens first: a Tailwind config (`theme.colors` or `theme.extend.colors`, an `@theme` block in Tailwind v4), CSS variables in a global stylesheet, or a theme or tokens file. Where the project has them, use their names and values exactly and add only what is missing.
- Otherwise choose the palette from the subject: its world, its audience and its job (a bakery's flour, crust and oven; a clinic's calm; a trading desk's density). Name the choice in one line of your reply, in plain words and without hex values, for example "Palette: warm flour neutrals with a crust-brown accent, from the bakery itself."
- There is no default palette: never fall back to slate with an indigo or violet accent. Neutrals are chosen too: a grey with a slight bias toward the accent's hue; pure white or near-black only on purpose.

### Typography

Type: one display face for titles, used with restraint, and one text face for everything else (a mono face only for code and figures), each with a real fallback stack. Take every size from one scale, never an ad-hoc value; keep running text near 65 characters wide; balance headings (`text-wrap: balance`) and give uppercase labels a little letter-spacing.

### Avoid the AI look

Before you write the page, check your plan against this list and change anything that matches, unless the person asked for it (their direction always wins):
- [ ] Not a purple-to-blue gradient hero on white
- [ ] Not slate or zinc greys with one indigo or violet accent on everything
- [ ] Not warm cream (#F4F1EA) with a serif and terracotta as the default look
- [ ] Not near-black with one acid-green or vermilion pop
- [ ] Not broadsheet hairlines with dense columns
- [ ] Not emoji as section markers
- [ ] Not everything centred
- [ ] Not large rounded corners on everything
- [ ] Not an accent rail on rounded cards (a coloured left border on a rounded box, callouts and notes included)

## Sharing

Pages are not published online. Users export a page from its **Export** button, as one offline HTML file (the page plus its current data snapshot; scripts keep working, source actions are refused) or as a PDF. With a Claude account connected, the desktop app's **Publish as Claude artifact** puts the page on claude.ai (with its current data snapshot, view-only). You don't export or publish pages yourself — but remember: exported copies block all network egress and disable source actions, which is why inline-everything authoring matters.

## Starter template

```html
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Build Health</title>
<style>
  body { font-family: -apple-system, system-ui, sans-serif; margin: 24px; color: #1a1a1a; }
  .metric { font-size: 40px; font-weight: 700; }
  .muted { color: #777; font-size: 12px; }
  svg { width: 100%; height: 160px; }
</style>
</head>
<body>
  <h1>Build Health</h1>
  <div class="metric" id="total">—</div>
  <div class="muted" id="updated">waiting for data…</div>
  <svg id="chart" viewBox="0 0 600 160" preserveAspectRatio="none"></svg>

<script>
  let nonce = null;

  function render(snapshot) {
    if (!snapshot) return;
    const summary = snapshot.kv.summary || {};
    document.getElementById('total').textContent = summary.total ?? '—';
    document.getElementById('updated').textContent = 'updated ' + new Date(snapshot.generatedAt).toLocaleString();

    const points = snapshot.series['ci.duration_ms'] || [];
    const max = Math.max(1, ...points.map(p => p.v));
    const w = 600 / Math.max(1, points.length);
    document.getElementById('chart').innerHTML = points
      .map((p, i) => `<rect x="${i * w}" y="${160 - (p.v / max) * 150}" width="${Math.max(1, w - 2)}" height="${(p.v / max) * 150}" fill="#4f7cff"/>`)
      .join('');
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.protocol !== 'craft-pages/v1') return;
    if (msg.type === 'init') { nonce = msg.payload.nonce; render(msg.payload.snapshot); }
    else if (msg.type === 'data') { render(msg.payload.snapshot); }
  });
  window.parent.postMessage({ protocol: 'craft-pages/v1', type: 'ready' }, '*');
</script>
</body>
</html>
```

## Recipes

- **"Make me a dashboard of X that updates every N minutes"** → `create_page` (kind `live`, content + `refresh` spec) → write the refresh script into the workspace → seed initial data with `write_page_data` so it isn't empty before the first tick.
- **"Track this number over time"** → page with a series chart; append points with `write_page_data` whenever you learn a new value (idempotent by timestamp).
- **"Turn this report into something I can share"** → `create_page` (kind `static`, fully inline HTML) → tell the user to use the page's **Export** button to save it as HTML or PDF and send the file.
- **Iterating on a page** → `update_page` with new `content`; warn the user that existing grants go stale on content changes.
