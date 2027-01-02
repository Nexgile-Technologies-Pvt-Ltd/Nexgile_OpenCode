# Pages

Pages are persistent, self-hosted HTML mini apps stored in the workspace and rendered inside the app (sidebar → **Creations**). Every page is an `html` artifact: its slug is its artifact id, and its folder is the artifact's folder. The page tools below are deprecated aliases kept for one release; prefer `create_artifact` (type `html`), `update_artifact`, `read_artifact`, `list_artifacts`, `write_artifact_data` and `delete_artifact`. An `html` artifact whose code speaks the protocol below (`craft-pages/v1`) is a page from that version on: the app answers what it asks, and it is a `live` page, so what you write with `write_artifact_data` reaches the views that are open. Only its refresh schedule still needs `update_page`, with the artifact's id as the slug. Use them for dashboards, reports, trackers, and small tools that should outlive the conversation — optionally auto-refreshed on a schedule and exportable as a self-contained HTML file or a PDF.

## Folder layout (managed — do not edit directly)

```
{workspace}/artifacts/{slug}/
├── artifact.json      # the artifact record (versions/ holds every version of index.html)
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

How a page **looks** (page contract, design guide, light and dark tokens, phone width, the bundled kit, diagrams, accessibility) is in the artifacts guide, `~/.nexgile-opencode/docs/artifacts.md`: read it before writing page HTML. This section covers what makes pages **work** everywhere (the app's sandbox AND exported copies):

1. **One full standalone HTML document.** Inline your own CSS and JS. No external requests of any kind — the app and exported copies block all network access, so CDN scripts, Google Fonts or fetch() calls would break them. For charts, maths, diagrams, code highlighting and fonts, load the bundled kit by name (`kit:chart.js`, `kit:fonts/fraunces.css`; see **The offline kit** below): the app serves it offline and an export puts it into the file.
2. **Data arrives via the bridge, not fetch.** The host injects the data snapshot through `postMessage`; `live` pages get replacement snapshots automatically whenever the data changes.
3. **The iframe is opaque-origin** (`sandbox` without `allow-same-origin`): no cookies, no localStorage, no parent DOM access. Keep state in JS variables.
4. **Light and dark.** The page shows in the app's theme, or the one the viewer picks with the page's light/dark button: inside the page, `prefers-color-scheme` answers with it and switches live, without a reload. Write every colour as a token with light values on `:root` and dark values under `@media (prefers-color-scheme: dark)`, or link `kit:artifact-theme.css` and use its `--art-*` tokens. A page that sets its own colours and no dark ones keeps them in both themes.

### The offline kit

Charts, maths, diagrams, highlighted code and fonts come from the kit bundled with the app, loaded by name (`<script src="kit:chart.js">`, `<link rel="stylesheet" href="kit:fonts/fraunces.css">`). The whole list, each library's version and the font stacks are in **The bundled kit** of `~/.nexgile-opencode/docs/artifacts.md`; use only names written there.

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
// The answer is a message to the page. Its fields are inside payload.result, not in payload itself:
//   { protocol: 'craft-pages/v1', type: 'action-result',
//     payload: { result: { requestId, ok, status?, body?, error?, durationMs } } }
// Match it by msg.payload.result.requestId. It always comes: also after an error, a time limit or a cancel
// (ok: false, error: 'Cancelled'), so end the "running" state of a button there.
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

A `script` grant lets a **local** page run a workspace-relative script on the host machine — the highest-privilege action a page can take. It reuses the same runner as scheduled refreshes: **argv spawn (never a shell)**, path confined to the workspace (symlink-aware), a `NEXGILE_*`-only environment (no `PATH`, no credentials), and stopped after 60 seconds (an api or mcp action after 30).

**Workspace-relative** means relative to the workspace's own folder, the one that holds `artifacts/` and `sources/`. A chat usually works in another folder (in a cloud workspace always): write the script into the workspace's folder, not beside the code. A script that is not there answers `Script not found` after the person allowed it.

```js
// Descriptor requested via grant-request:
//   { kind: 'script', script: 'artifacts/<slug>/build.sh', runtime: 'bun'|'node'|'python3'?, args?: string[] }
// The invocation is a BARE TRIGGER — script/runtime/args all come from the grant:
window.parent.postMessage({
  protocol: 'craft-pages/v1', type: 'action',
  requestId: crypto.randomUUID(), nonce,
  grantId: scriptGrant.id,
  invocation: { kind: 'script' }              // nothing else — the page cannot pass args
}, '*');
// msg.payload.result.body → { exitCode, stdout, stderr }. msg.payload.result.ok === (exitCode === 0),
// but stdout/stderr are returned even on a non-zero exit.
```

Rules specific to script grants:

- **Args are pinned at approval time.** The page cannot supply or change `script`/`runtime`/`args` at call time — approving a grant approves one exact command, not a family of them. To vary behavior, approve a wrapper script (e.g. `run.sh`) and let it decide.
- **Match by descriptor** the same way as other kinds, but on `script` + `runtime` (defaulting to `bun`) + ordered `args` — there is no `sourceSlug`/`toolName`.
- **Always mutating** — only fire from a real click handler; it will be rejected without fresh user activation.
- **Exports stay inert.** An exported copy of a page with a script grant still can't run the script: exports never reach the user's computer or sources.
- The script's working directory is the workspace root; `NEXGILE_PAGE_DIR` / `NEXGILE_PAGE_DATA_DIR` / `NEXGILE_WORKSPACE_PATH` point it at the page's own data. In a cloud workspace it runs in the sandbox and writes only to `NEXGILE_SCRIPT_DATA_DIR`. Running a script does **not** touch the page's scheduled-refresh status.

## Scheduled refresh

Give a page a `refresh` spec (on `create_page` or `update_page`) to update its data deterministically — no agent session is created:

```
refresh: { cron: "*/15 * * * *", script: "scripts/refresh-build-health.ts" }
```

The cron expression is validated on write: it must parse, must actually fire, and must not run more often than **every 5 minutes** (`*/5 * * * *` is the fastest accepted schedule) — an invalid spec makes `create_page`/`update_page` fail with the reason. A cloud workspace that sleeps is not started for a refresh: when it starts again, a page whose time passed meanwhile is refreshed once.

The script must live **inside the workspace** and runs under **Bun** with a minimal environment: `NEXGILE_WORKSPACE_PATH`, `NEXGILE_PAGE_SLUG`, `NEXGILE_PAGE_DIR`, `NEXGILE_PAGE_DATA_DIR` (plus other `NEXGILE_*` vars). In a cloud workspace it runs in the sandbox, as the agent's commands do: it writes to `NEXGILE_PAGE_DATA_DIR` and `NEXGILE_SCRIPT_DATA_DIR`, and reaches the hosts that the workspace allows. Flow: update the store → export the snapshot → exit 0. The executor stamps `page.json` afterwards, which pushes the new snapshot to open renders. On a computer where it runs without a sandbox, the person is asked before a file tool changes a script that a page or a scheduled task starts.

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

Treatment, palette, typography and the looks to avoid are in **Design: the look** of `~/.nexgile-opencode/docs/artifacts.md`, the same rules UI Designer follows. Read it before writing a page.

## Sharing

Pages are not published online. Users export a page from its **Export** button, as one offline HTML file (the page plus its current data snapshot; scripts keep working, source actions are refused) or as a PDF. With a Claude account connected, the desktop app's **Publish as Claude artifact** puts the page on claude.ai (with its current data snapshot, view-only). You don't export or publish pages yourself — but remember: exported copies block all network egress and disable source actions, which is why inline-everything authoring matters.

## Starter template

Start from the closest of the eighteen designed templates in `~/.nexgile-opencode/docs/artifact-templates/` (dashboards: `dashboard-analytics.html`, `dashboard-executive.html`, `dashboard-operations.html`; `kpi-cards.html`; the rest are listed in the artifacts guide under "Design styles and templates"). Each is built on a design style and `kit:ui.css` and keeps the page contract in light and dark at phone and desktop width; replace its content with the request's, as the artifacts guide says. To feed a page from its data store, add the bridge snippet above and render from the snapshot.

## Recipes

- **"Make me a dashboard of X that updates every N minutes"** → `create_page` (kind `live`, content + `refresh` spec) → write the refresh script into the workspace → seed initial data with `write_page_data` so it isn't empty before the first tick.
- **"Track this number over time"** → page with a series chart; append points with `write_page_data` whenever you learn a new value (idempotent by timestamp).
- **"Turn this report into something I can share"** → `create_page` (kind `static`, fully inline HTML) → tell the user to use the page's **Export** button to save it as HTML or PDF and send the file.
- **Iterating on a page** → `update_page` with new `content`; warn the user that existing grants go stale on content changes.
