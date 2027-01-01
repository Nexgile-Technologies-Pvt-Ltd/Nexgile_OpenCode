/**
 * The coordinator's status board (ART-47, issue #280; the Coding Agent's AR-13.5): one page per
 * Threads project that says where every thread stands, for the person to glance at or share.
 *
 * - **Made once, for the coordinator.** When the project's first thread starts, the app makes a
 *   fixed `html` artifact "Project status" owned by the project's coordinator, declaring `db`,
 *   and pins it (server-core `threads/status-board.ts`). Its id is kept in `threads.json`
 *   (`statusBoardId`): a board the person deleted is not made again.
 * - **Rows, not versions.** The page holds no thread in its HTML: it watches collection
 *   `threads` (`db.watch`), one row per thread by the thread's id, so a row change shows in every
 *   open view at once and makes no version. The page itself is never updated.
 * - **The app keeps a row's facts live** (`statusBoardWrites`): title, state and its tone, the
 *   pull request, the last report's time, done, and while the thread waits on the person what it
 *   waits for (`needs`, noted in `asked` so only those words are taken away again). A thread no
 *   longer in the project loses its row. No coordinator turn is needed for any of this.
 * - **The coordinator writes what a report says**: `summary` (and `needs` when the report needs
 *   something the app cannot word), with `write_rows`, as its prompt's STATUS BOARD says.
 * - **On per project, off by default** (Project settings, `threadSettings.statusBoard`): while
 *   off, no board is made or kept, and the project's Artifacts tab and the coordinator's wake
 *   leave it out.
 *
 * Pure and browser-safe.
 */

import type { ThreadRecord } from './types.ts'
import { threadState, type ThreadState } from './state.ts'
import { threadStateLabelKey, threadStateLabelValues } from './waits.ts'
import { threadAskLine } from './approvals.ts'

/** The collection the board's rows live in, each row's id the thread's id. */
export const STATUS_BOARD_COLLECTION = 'threads'

/** The board's one-word icon. */
export const STATUS_BOARD_ICON = 'board'

/** The colours a row's state is drawn in (the page's `data-tone`). */
export const STATUS_BOARD_TONES = ['good', 'warn', 'bad', 'info'] as const
export type StatusBoardTone = (typeof STATUS_BOARD_TONES)[number]

/** The longest `needs` the app writes. */
export const STATUS_BOARD_NEEDS_MAX = 240

/**
 * One row's data. The app writes every field but `summary`; the coordinator writes `summary`
 * (and may write `needs`) when the thread reports.
 */
export interface StatusBoardRow {
  title: string
  /** The state in words ("Needs you", "Stopped when Nexgile Code stopped"). */
  state: string
  stateKey: ThreadState
  tone: StatusBoardTone | ''
  /** Its pull request in words ("#12 open"), or "". */
  pr: string
  prUrl: string
  /** What it needs from the person now, or "". */
  needs: string
  /** The words the app put under `needs` (so only those are taken away once it no longer waits). */
  asked?: string
  /** The coordinator's line on its last report. */
  summary?: string
  /** When it last reported (ISO), or "". */
  reportedAt: string
  /** Resolved: shown as done, at the bottom. */
  done: boolean
  /** When the thread was made (ISO): the order of the rows that are not done. */
  order: string
}

/** The fields the app owns in a row (all but `summary`; `needs`/`asked` follow their own rule). */
type AppFields = Omit<StatusBoardRow, 'summary' | 'needs' | 'asked'>

/** Words the board writes, by i18n key; `values` fill `{{name}}`. */
export type StatusBoardWords = (key: string, values?: Record<string, string | number>) => string

/**
 * The English of every key the board words (used where no translations are loaded, and checked
 * against `en.json` by its test).
 */
export const STATUS_BOARD_ENGLISH: Readonly<Record<string, string>> = {
  'threads.statusBoard.name': 'Workstream status',
  'threads.statusBoard.description': 'Where each thread of the workstream stands: its state, its pull request and what needs you.',
  'threads.statusBoard.intro': 'One row per thread. A row follows its thread as it works, and the coordinator adds what each report says.',
  'threads.statusBoard.columns.thread': 'Thread',
  'threads.statusBoard.columns.state': 'State',
  'threads.statusBoard.columns.pr': 'Pull request',
  'threads.statusBoard.columns.needs': 'Needs you',
  'threads.statusBoard.columns.report': 'Last report',
  'threads.statusBoard.tiles.label': 'Summary',
  'threads.statusBoard.tiles.working': 'Working',
  'threads.statusBoard.tiles.needsYou': 'Needs you',
  'threads.statusBoard.tiles.done': 'Done',
  'threads.statusBoard.tiles.total': 'Threads',
  'threads.statusBoard.none': '—',
  'threads.statusBoard.loading': 'Reading the rows…',
  'threads.statusBoard.empty': 'No threads yet.',
  'threads.statusBoard.unavailable': 'The rows cannot be shown here. Open the board in Nexgile Code to see them.',
  'threads.statusBoard.pr': '#{{number}} {{state}}',
  'threads.statusBoard.prStates.open': 'open',
  'threads.statusBoard.prStates.draft': 'draft',
  'threads.statusBoard.prStates.merged': 'merged',
  'threads.statusBoard.prStates.closed': 'closed',
  'threads.statusBoard.needs.question': 'Answer its question: {{text}}',
  'threads.statusBoard.needs.ask': '{{line}} {{detail}}',
  'threads.statusBoard.needs.budget': 'Approve or deny more budget',
  'threads.statusBoard.needs.folder': 'Answer its request for the folder {{folder}}',
  'threads.statusBoard.needs.setup': 'Retry its setup or start it anyway',
  'threads.statusBoard.needs.waitFailed': 'A thread it waits for did not finish: {{why}}',
  'threads.statusBoard.needs.blocked': 'It is blocked: {{text}}',
  'threads.statusBoard.needs.failed': 'It failed: {{text}}',
  'threads.statusBoard.needs.stopped': 'It stopped: resume it or tell it how to go on',
  // The state words (the Overview's)
  'threads.state.working': 'Working',
  'threads.state.checking': 'Checking its work',
  'threads.state.queued': 'Queued',
  'threads.state.waitsForMachine': 'Waits for a machine, place {{place}}',
  'threads.state.machineStarts': 'Its machine starts',
  'threads.state.waitsForRules': 'Waits: a set of rules allows {{count}} at once',
  'threads.state.noneAllowed': 'Waits: a set of rules allows no threads now',
  'threads.state.stoppedByRules': 'Stopped by a set of rules',
  'threads.state.needsYou': 'Needs you',
  'threads.state.finished': 'Finished',
  'threads.state.blocked': 'Blocked',
  'threads.state.failed': 'Failed',
  'threads.state.stopped': 'Stopped',
  'threads.state.resolved': 'Resolved',
  'threads.state.resolvedAuto': 'Resolved by itself',
  'threads.state.rewound': 'Rewound',
  'threads.state.stoppedAppClosed': 'Stopped when Nexgile Code stopped',
  'threads.state.stoppedArchived': 'Stopped: the workstream was archived',
  'threads.state.stoppedAtBudget': 'Stopped at its budget',
  'threads.state.stoppedByCoordinator': 'Stopped by the coordinator',
  'threads.state.stoppedPaused': 'Stopped by the pause',
  'threads.ask.line.admin': 'Approve as administrator:',
  'threads.ask.line.edit': 'Approve: edit',
  'threads.ask.line.other': 'Approve:',
  'threads.ask.line.review': 'Review:',
  'threads.ask.line.run': 'Approve: run',
  'threads.ask.line.use': 'Approve: use',
}

/** The board's words in English: `values` fill `{{name}}`. */
export const englishBoardWords: StatusBoardWords = (key, values) => {
  const text = STATUS_BOARD_ENGLISH[key] ?? key
  return values ? text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => (name in values ? String(values[name]) : '')) : text
}

/** The tone a state is drawn in. */
export function statusBoardTone(state: ThreadState): StatusBoardTone {
  switch (state) {
    case 'finished':
    case 'resolved':
      return 'good'
    case 'needs_you':
    case 'blocked':
    case 'stopped':
      return 'warn'
    case 'failed':
      return 'bad'
    default:
      return 'info'
  }
}

function line(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > STATUS_BOARD_NEEDS_MAX ? `${one.slice(0, STATUS_BOARD_NEEDS_MAX - 1).trimEnd()}…` : one
}

type BoardThread = Pick<ThreadRecord,
  | 'id' | 'title' | 'createdAt' | 'resolvedAt' | 'resolvedBy' | 'needsYou' | 'running' | 'stopped' | 'lastReport'
  | 'sessionId' | 'setup' | 'budget' | 'waitFailed' | 'folderRequest' | 'asks' | 'pr' | 'machine' | 'heldBack'>

/**
 * What a thread needs from the person now, in a line, or "" when it waits on nothing: its
 * question, what it asks to approve, its budget, a folder request, its setup, a thread it waits
 * for that did not finish, a blocked or failed report, a stop the person did not make.
 */
export function statusBoardNeeds(thread: BoardThread, words: StatusBoardWords = englishBoardWords): string {
  if (thread.resolvedAt) return ''
  const report = thread.lastReport?.report
  if (!thread.running && report?.outcome === 'blocked' && report.question) {
    return line(words('threads.statusBoard.needs.question', { text: report.question.text }))
  }
  const ask = thread.asks?.[0]
  if (ask) {
    const { key, detail } = threadAskLine(ask)
    return line(words('threads.statusBoard.needs.ask', { line: words(key), detail }))
  }
  if (thread.budget?.ask) return words('threads.statusBoard.needs.budget')
  if (thread.folderRequest && !thread.running) return line(words('threads.statusBoard.needs.folder', { folder: thread.folderRequest.path }))
  if (thread.setup?.state === 'failed' || thread.setup?.state === 'timed_out') return words('threads.statusBoard.needs.setup')
  if (thread.waitFailed && !thread.sessionId) return line(words('threads.statusBoard.needs.waitFailed', { why: thread.waitFailed.why }))
  if (thread.running) return ''
  if (thread.stopped) {
    const reason = thread.stopped.reason
    return reason === 'coordinator' || reason === 'rewound' || thread.heldBack ? '' : words('threads.statusBoard.needs.stopped')
  }
  if (report?.outcome === 'blocked') return line(words('threads.statusBoard.needs.blocked', { text: report.waitsOn?.trim() || report.summary }))
  if (report?.outcome === 'failed') return line(words('threads.statusBoard.needs.failed', { text: report.summary }))
  return ''
}

/** The fields the app keeps in a thread's row now. */
export function statusBoardFacts(thread: BoardThread, words: StatusBoardWords = englishBoardWords): AppFields {
  const state = threadState(thread)
  return {
    title: thread.title,
    state: words(threadStateLabelKey(thread), threadStateLabelValues(thread)),
    stateKey: state,
    tone: statusBoardTone(state),
    pr: thread.pr
      ? words('threads.statusBoard.pr', { number: thread.pr.number, state: words(`threads.statusBoard.prStates.${thread.pr.state}`) })
      : '',
    prUrl: thread.pr?.url ?? '',
    reportedAt: thread.lastReport?.at ?? '',
    done: state === 'resolved',
    order: thread.createdAt,
  }
}

/** One row write, as the artifact rows store takes it (ART-46). */
export type StatusBoardWrite =
  | { op: 'set'; collection: string; id: string; data: StatusBoardRow }
  | { op: 'update'; collection: string; id: string; data: Partial<StatusBoardRow> }
  | { op: 'delete'; collection: string; id: string }

/**
 * The writes that bring the board's rows in line with the threads: a row made for a new thread,
 * the app's fields of a row changed where they differ, `needs` set while the thread waits on the
 * person (and taken away once it no longer does, unless someone else wrote it since), and the
 * row of a thread no longer in the project taken away. Nothing when the rows already say it.
 */
export function statusBoardWrites(
  threads: readonly BoardThread[],
  rows: ReadonlyArray<{ id: string; data: unknown }>,
  words: StatusBoardWords = englishBoardWords,
): StatusBoardWrite[] {
  const byId = new Map(rows.map(row => [row.id, row]))
  const writes: StatusBoardWrite[] = []
  for (const thread of threads) {
    const facts = statusBoardFacts(thread, words)
    const needs = statusBoardNeeds(thread, words)
    const row = byId.get(thread.id)
    if (!row) {
      writes.push({
        op: 'set',
        collection: STATUS_BOARD_COLLECTION,
        id: thread.id,
        data: { ...facts, needs, ...(needs ? { asked: needs } : {}), summary: '' },
      })
      continue
    }
    const data = (row.data && typeof row.data === 'object' ? row.data : {}) as Partial<StatusBoardRow>
    const change: Partial<StatusBoardRow> = {}
    for (const key of Object.keys(facts) as Array<keyof AppFields>) {
      if (data[key] !== facts[key]) (change as Record<string, unknown>)[key] = facts[key]
    }
    if (needs) {
      if (data.asked !== needs) {
        change.needs = needs
        change.asked = needs
      }
    } else if (data.asked) {
      // The app's words go once it waits on nothing; words the coordinator wrote since stay.
      if (data.needs === data.asked) change.needs = ''
      change.asked = ''
    }
    if (Object.keys(change).length > 0) writes.push({ op: 'update', collection: STATUS_BOARD_COLLECTION, id: thread.id, data: change })
  }
  const ids = new Set(threads.map(thread => thread.id))
  for (const row of rows) {
    if (!ids.has(row.id)) writes.push({ op: 'delete', collection: STATUS_BOARD_COLLECTION, id: row.id })
  }
  return writes
}

/**
 * The line the coordinator's wake gives the board (in `<project>`), so it can write a reporting
 * thread's row.
 */
export function statusBoardWakeLine(board: { id: string; name: string }): string {
  return `Status board: "${board.name.replace(/\s+/g, ' ').trim()}" (artifact id ${board.id}); its rows are in collection "${STATUS_BOARD_COLLECTION}", each row's id a thread's id.`
}

// ─── The page ───────────────────────────────────────────────────────────────

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** The palette of the starter dashboard (ART-15), light and dark. */
const LIGHT = `--ground: #f5f5f3;
    --panel: #ffffff;
    --ink: #1e2124;
    --ink-muted: #5b5f66;
    --rule: #dfdfdb;
    --accent: #2f6690;
    --good: #1d7a45;
    --warn: #8a5800;
    --bad: #b3261e;
    --info: #2f6690;
    --good-wash: #e5f3ea;
    --warn-wash: #fbf0dc;
    --bad-wash: #fbe9e7;
    --info-wash: #e6eef5;
    --font-text: "Public Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
    --font-mono: "JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
    color-scheme: light;`

const DARK = `--ground: #141516;
    --panel: #1c1d1f;
    --ink: #e7e7e5;
    --ink-muted: #a4a6aa;
    --rule: #303235;
    --accent: #7fb0dc;
    --good: #5fc68a;
    --warn: #e2b04a;
    --bad: #ff8a80;
    --info: #7fb0dc;
    --good-wash: #15291e;
    --warn-wash: #2c2412;
    --bad-wash: #2e1a19;
    --info-wash: #17232e;
    color-scheme: dark;`

const PAGE_STYLE = `
  /* layout: summary tiles across the top, then one row per thread */
  :root {
    ${LIGHT}
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
    ${DARK}
    }
  }
  :root[data-theme="dark"] {
    ${DARK}
  }

  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--ground);
    color: var(--ink);
    font: 15px/1.5 var(--font-text);
    padding-block: 32px 48px;
    padding-left: max(16px, env(safe-area-inset-left, 0px));
    padding-right: max(16px, env(safe-area-inset-right, 0px));
  }
  main { max-width: 1120px; margin: 0 auto; display: grid; gap: 24px; min-width: 0; }
  header { display: grid; gap: 4px; }
  h1 { font: 700 28px/1.2 var(--font-text); margin: 0; letter-spacing: -0.01em; }
  .meta { color: var(--ink-muted); font-size: 13px; margin: 0; }

  .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin: 0; }
  .tile { background: var(--panel); border: 1px solid var(--rule); border-radius: 8px; padding: 16px; display: grid; gap: 6px; min-width: 0; }
  .tile dt { font-size: 13px; color: var(--ink-muted); }
  .tile dd { margin: 0; font: 600 28px/1.1 var(--font-mono); font-variant-numeric: tabular-nums; }

  .panel { background: var(--panel); border: 1px solid var(--rule); border-radius: 8px; padding: 16px; display: grid; gap: 12px; min-width: 0; }
  .table-wrap { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; min-width: 760px; font-size: 14px; }
  th, td { text-align: left; vertical-align: top; padding: 8px 12px; border-bottom: 1px solid var(--rule); overflow-wrap: anywhere; }
  thead th { font-size: 13px; font-weight: 600; color: var(--ink-muted); white-space: nowrap; overflow-wrap: normal; }
  tbody th { font-weight: 600; min-width: 10rem; }
  tbody tr[data-done="true"] th, tbody tr[data-done="true"] td { color: var(--ink-muted); }
  td.state { white-space: nowrap; }
  td.needs { min-width: 12rem; }
  td.report time { display: block; color: var(--ink-muted); font-size: 13px; white-space: nowrap; }
  a { color: var(--accent); }
  .pill { display: inline-block; font: 600 12px/1 var(--font-text); padding: 4px 8px; border-radius: 999px; color: var(--ink-muted); background: var(--ground); }
  .pill[data-tone="good"] { color: var(--good); background: var(--good-wash); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-wash); }
  .pill[data-tone="bad"] { color: var(--bad); background: var(--bad-wash); }
  .pill[data-tone="info"] { color: var(--info); background: var(--info-wash); }
  .note { margin: 0; color: var(--ink-muted); }
  .note:empty { display: none; }

  @media (max-width: 860px) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 420px) { .tile dd { font-size: 24px; } }
`

/**
 * The page's script: it watches its rows with `db.watch` and draws each as text (a title, a state
 * or a need that holds markup stays words): not done first, by when the thread was made, then the
 * done ones. Without `db` (an export, another viewer) it says the rows cannot be shown here.
 */
const PAGE_SCRIPT = `(function () {
  var words = JSON.parse(document.getElementById("words").textContent);
  var body = document.getElementById("rows");
  var note = document.getElementById("note");
  var tones = ["good", "warn", "bad", "info"];
  function text(value) { return typeof value === "string" ? value.trim() : ""; }
  function when(iso) {
    var date = new Date(iso);
    return isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }
  function cell(value, name) {
    var td = document.createElement("td");
    if (name) td.className = name;
    td.textContent = value || words.none;
    return td;
  }
  function count(name, value) {
    var tile = document.querySelector('[data-tile="' + name + '"] dd');
    if (tile) tile.textContent = String(value);
  }
  function draw(rows) {
    var list = (Array.isArray(rows) ? rows : []).map(function (row) {
      var data = row && row.data && typeof row.data === "object" ? row.data : {};
      return { id: String(row && row.id), data: data };
    });
    list.sort(function (a, b) {
      var doneA = a.data.done === true ? 1 : 0, doneB = b.data.done === true ? 1 : 0;
      if (doneA !== doneB) return doneA - doneB;
      return text(a.data.order) < text(b.data.order) ? -1 : text(a.data.order) > text(b.data.order) ? 1 : 0;
    });
    var working = 0, needsYou = 0, done = 0;
    body.replaceChildren.apply(body, list.map(function (row) {
      var data = row.data;
      var key = text(data.stateKey);
      if (key === "working" || key === "queued") working++;
      if (data.done === true || key === "finished") done++;
      if (text(data.needs)) needsYou++;
      var tr = document.createElement("tr");
      tr.setAttribute("data-thread", row.id);
      tr.setAttribute("data-state", key);
      tr.setAttribute("data-done", data.done === true ? "true" : "false");
      var title = document.createElement("th");
      title.scope = "row";
      title.textContent = text(data.title) || row.id;
      var state = cell("", "state");
      var pill = document.createElement("span");
      pill.className = "pill";
      if (tones.indexOf(text(data.tone)) >= 0) pill.setAttribute("data-tone", text(data.tone));
      pill.textContent = text(data.state) || words.none;
      state.replaceChildren(pill);
      var pr = cell("", "pr");
      var url = text(data.prUrl);
      if (text(data.pr) && /^https:\\/\\//.test(url)) {
        var link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = text(data.pr);
        pr.replaceChildren(link);
      } else {
        pr.textContent = text(data.pr) || words.none;
      }
      var report = cell(text(data.summary), "report");
      var at = when(text(data.reportedAt));
      if (at) {
        var time = document.createElement("time");
        time.dateTime = text(data.reportedAt);
        time.textContent = at;
        report.append(time);
      }
      tr.append(title, state, pr, cell(text(data.needs), "needs"), report);
      return tr;
    }));
    count("working", working);
    count("needs", needsYou);
    count("done", done);
    count("total", list.length);
    note.textContent = list.length === 0 ? words.empty : "";
  }
  function unavailable() { note.textContent = words.unavailable; }
  note.textContent = words.loading;
  var nx = window.nexgile;
  if (!nx || !nx.db || typeof nx.db.watch !== "function") { unavailable(); return; }
  nx.db.watch(words.collection, draw).catch(unavailable);
})();`

/** The board's page, its words in the person's language when they are given. */
export function statusBoardPage(words: StatusBoardWords = englishBoardWords): string {
  const name = words('threads.statusBoard.name')
  const pageWords = {
    collection: STATUS_BOARD_COLLECTION,
    none: words('threads.statusBoard.none'),
    loading: words('threads.statusBoard.loading'),
    empty: words('threads.statusBoard.empty'),
    unavailable: words('threads.statusBoard.unavailable'),
  }
  const column = (key: string) => `<th scope="col">${escapeHtml(words(`threads.statusBoard.columns.${key}`))}</th>`
  const tile = (name: string, key: string) =>
    `<div class="tile" data-tile="${name}"><dt>${escapeHtml(words(`threads.statusBoard.tiles.${key}`))}</dt><dd>0</dd></div>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="nexgile-capabilities" content="db">
<title>${escapeHtml(name)}</title>
<meta name="description" content="${escapeHtml(words('threads.statusBoard.description'))}">
<link rel="stylesheet" href="kit:fonts/public-sans.css">
<link rel="stylesheet" href="kit:fonts/jetbrains-mono.css">
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>
  <header>
    <h1>${escapeHtml(name)}</h1>
    <p class="meta">${escapeHtml(words('threads.statusBoard.intro'))}</p>
  </header>
  <dl class="tiles" aria-label="${escapeHtml(words('threads.statusBoard.tiles.label'))}">
    ${tile('working', 'working')}
    ${tile('needs', 'needsYou')}
    ${tile('done', 'done')}
    ${tile('total', 'total')}
  </dl>
  <section class="panel" aria-label="${escapeHtml(name)}">
    <div class="table-wrap">
      <table>
        <thead><tr>${['thread', 'state', 'pr', 'needs', 'report'].map(column).join('')}</tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>
    <p id="note" class="note" role="status"></p>
  </section>
</main>
<script type="application/json" id="words">${JSON.stringify(pageWords).replace(/</g, '\\u003c')}</script>
<script>
${PAGE_SCRIPT}
</script>
</body>
</html>
`
}
