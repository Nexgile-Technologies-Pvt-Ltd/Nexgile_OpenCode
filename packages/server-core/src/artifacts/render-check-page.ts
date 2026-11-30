/**
 * The render check's host-neutral parts (ART-20, #253; ART-73, #315), shared by the desktop's hidden
 * windows (apps/electron `main/artifact-render-check.ts`) and the runner's sealed Chromium pages
 * (`@nexgile/browser-host` `render-check.ts`, RUN-15), so both draw the same page, read it with the
 * same scripts and say the same things about it.
 *
 * What is here: the page each theme draws (`renderCheckPages`: a page type sealed with its kit inlined,
 * any other type the page the gallery draws it with), the seal (`sealPage`: the check's policy, the
 * dialog guard and the refusal listener first in the head), the rows stub and the app's check list,
 * how an app's state and click pass are added up, the window sizes, the step limit's words and the
 * result. What each host does itself: load a page, run a script in it, switch its colour scheme and
 * take its picture.
 */

import type { ArtifactType } from '@nexgile/core/types'
import { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf, type KitReader } from '@nexgile/shared/artifacts/kit'
import {
  lintRenders,
  RENDER_CHECK_THEMES,
  type AppRenderEvents,
  type AppState,
  type ClickPassResult,
  type RenderCheckResult,
  type RenderEvents,
  type RenderOfOne,
  type RenderPicture,
  type RenderTheme,
} from '@nexgile/shared/artifacts/render-check'
import { APP_WARNINGS_KEY } from '@nexgile/shared/artifacts/app-check'
import { artifactCheckPage } from '@nexgile/ui/artifacts/thumbnail-source'
import { capabilitiesInContent } from '@nexgile/shared/artifacts/capabilities'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import { NO_DIALOGS_SCRIPT } from './hidden-page-guards'

/** Where the page keeps the loads its policy refused. */
export const REFUSALS_KEY = '__nexgileRenderCheckRefused'
/** Where a page that keeps rows counts the writes it made without anyone touching it. */
export const ROW_WRITES_KEY = '__nexgileRenderCheckRowWrites'

/**
 * The rows a page keeps (`db`), as the viewer gives them before the person answers anything: no
 * rows yet, reads answered, each write counted. Nobody touches the page in the check, so any write
 * is one it makes as it loads, and in the viewer that write asks the person to allow saving
 * before they have seen the page (a model's tracker opened on that question, its table empty).
 */
export const ROWS_AT_REST_SCRIPT = `(function () {
  if (window.nexgile) return;
  var writes = window[${JSON.stringify(ROW_WRITES_KEY)}] = [];
  function write(method) {
    return function (collection) { writes.push(method + ' ' + String(collection)); return Promise.resolve({ id: 'check-' + writes.length }); };
  }
  var db = Object.freeze({
    list: function () { return Promise.resolve([]); },
    get: function () { return Promise.resolve(null); },
    watch: function (collection, draw) { setTimeout(function () { try { draw([]); } catch (e) { setTimeout(function () { throw e; }); } }, 0); return Promise.resolve(function () {}); },
    add: write('add'), set: write('set'), update: write('update'), delete: write('delete'),
  });
  window.nexgile = Object.freeze({ db: db });
})();`

/**
 * Installed before the page's own scripts: every load the page's policy refuses
 * (`securitypolicyviolation`), kept at `window[REFUSALS_KEY]`, where the check reads it after the
 * render. The policy refuses before any request starts, so the check never sees those as requests.
 * A script, as the others here: this package has no DOM types.
 */
export const WATCH_REFUSALS_SCRIPT = `(function () {
  var refused = [];
  try {
    Object.defineProperty(window, ${JSON.stringify(REFUSALS_KEY)}, { value: refused, enumerable: false });
  } catch (e) {
    return;
  }
  document.addEventListener('securitypolicyviolation', function (event) {
    refused.push({ url: event.blockedURI || 'inline', directive: event.effectiveDirective || event.violatedDirective });
  }, true);
})();`

/** What the check says about writes a page made as it loaded; an app's (ART-73) names where it writes from. */
export function rowWritesNote(writes: readonly string[], app = false): string | undefined {
  if (!writes.length) return undefined
  const kinds = [...new Set(writes)].slice(0, 3).join(', ')
  const count = `${writes.length} write${writes.length === 1 ? '' : 's'}: ${kinds}`
  if (app) {
    return `The app writes rows as it renders (${count}), before anyone touched it. The first write asks the person to allow saving, so the app opens on that question with its list empty. Write rows only from an event handler (onClick, onSubmit), never in a component's body or in an effect that runs on load; put the starting rows in with write_rows after create_artifact.`
  }
  return `The page writes rows as it loads (${count}). The first write asks the person to allow saving, so the page opens on that question with its list empty. Put the starting rows in with write_rows after create_artifact, and write only when the person acts.`
}

/** The width at which an app's buttons are clicked (ART-73): the desktop's. */
export const APP_CLICK_WIDTH = 1280
/** The click pass: at most this many buttons, for at most this long (well within a step's 10 s). */
export const APP_CLICK_MAX_BUTTONS = 60
export const APP_CLICK_BUDGET_MS = 5_000
export const APP_CLICK_SETTLE_MS = 25

/** First in an app's page in the check (ART-73): the list its JSX wrapper keeps React's advice in. */
export const APP_CHECK_SCRIPT = `window[${JSON.stringify(APP_WARNINGS_KEY)}] = [];`

/** An app's state at one load, added to what the check has (each error and piece of advice once). */
export function addAppState(app: AppRenderEvents, state: AppState, first: boolean): void {
  for (const error of state.errors) {
    if (!app.errors.some((known) => known.message === error.message)) app.errors.push(error)
  }
  for (const warning of state.warnings) {
    if (!app.warnings.includes(warning)) app.warnings.push(warning)
  }
  // Empty only when it is empty at every load
  app.rootEmpty = first ? state.rootEmpty : app.rootEmpty && state.rootEmpty
}

/** The click pass's result, added to what the check has; an error already seen at load is not a click's. */
export function addClickPass(app: AppRenderEvents, pass: ClickPassResult): void {
  app.clicked = (app.clicked ?? 0) + pass.clicked
  for (const failure of pass.failures) {
    if (app.errors.some((known) => known.message === failure.message)) continue
    if (!app.clicks.some((known) => known.button === failure.button && known.message === failure.message)) app.clicks.push(failure)
  }
}

/** The window's height at each width: a phone's, else a laptop's. */
export const RENDER_CHECK_PHONE_HEIGHT = 844
export const RENDER_CHECK_DESKTOP_HEIGHT = 800
/** The tallest picture: the page from its top, about two phone screens. */
export const RENDER_CHECK_MAX_PICTURE_HEIGHT = 1600
export const RENDER_CHECK_JPEG_QUALITY = 80
/** The most elements `MEASURE_RENDER` reads. */
export const RENDER_CHECK_MAX_ELEMENTS = 4000
/** Only what the page carries: inline code, `data:` pictures, fonts and media. */
export const CHECK_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:"
/** The kit's own style sheets, inlined from `kit:`: their colours are the kit's, not the page's. */
export const KIT_STYLES = 'style[data-kit]'
/** Mermaid's diagrams: their colours come from Mermaid's theme. */
export const MERMAID_DIAGRAMS = 'svg[aria-roledescription][role="graphics-document document"]'

/** The window's height at `width`. */
export function renderCheckViewHeight(width: number): number {
  return width < 768 ? RENDER_CHECK_PHONE_HEIGHT : RENDER_CHECK_DESKTOP_HEIGHT
}

/** The picture's height for a page `pageHeight` tall in a window `viewHeight` tall: the page from its top, at most 1600 px. */
export function renderCheckPictureHeight(viewHeight: number, pageHeight: number): number {
  return Math.max(viewHeight, Math.min(Math.ceil(pageHeight), RENDER_CHECK_MAX_PICTURE_HEIGHT))
}

export interface RenderCheckRequest {
  type: ArtifactType
  name: string
  content: string
  /** For tests: each step's limit. */
  stepTimeoutMs?: number
}

/** `work`, or an error naming `what` once `ms` have passed (the losing branch is kept handled). */
export function withStepTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  work.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** An error's first line. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0]! : String(error)
}

/** The note for a width the artifact did not finish drawing at (a step's limit, a page that went). */
export function notDrawnNote(width: number, error: unknown): string {
  return `The artifact did not finish drawing at ${width} px: ${errorText(error)}. A script that never ends stops it this way.`
}

/** The note for a click pass that did not finish (ART-73). */
export function clickPassNote(error: unknown): string {
  return `The app's buttons could not all be clicked at ${APP_CLICK_WIDTH} px: ${errorText(error)}. A click whose handler never ends stops it this way.`
}

/** The page with the check's policy and refusal listener first in its head; an app's with its check list (ART-73). */
export function sealPage(html: string, rowsAtRest = false, app = false): string {
  const rows = rowsAtRest ? `<script>${ROWS_AT_REST_SCRIPT}</script>` : ''
  const appCheck = app ? `<script>${APP_CHECK_SCRIPT}</script>` : ''
  const first = `<meta http-equiv="Content-Security-Policy" content="${CHECK_CSP}"><script>${NO_DIALOGS_SCRIPT}</script><script>${WATCH_REFUSALS_SCRIPT}</script>${rows}${appCheck}`
  const head = /<head\b[^>]*>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + first + html.slice(head.index + head[0].length)
  const root = /<html\b[^>]*>/i.exec(html)
  if (root) return html.slice(0, root.index + root[0].length) + `<head>${first}</head>` + html.slice(root.index + root[0].length)
  return `<!doctype html><html><head>${first}</head><body>${html}</body></html>`
}

/** The `kit:` files a page still names after inlining: the kit has none of that name. */
export function missingKitFiles(html: string): string[] {
  const found = new Set<string>()
  // The kit's sheets show how to link them in their header comments: once inlined, those examples are
  // not loads, and reporting them sent the model hunting the disk for a kit that was there.
  const code = html.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')
  for (const match of code.matchAll(/(?:src|href)\s*=\s*["']\s*kit:([^"'\s]+)["']|url\(\s*["']?kit:([^"')\s]+)["']?\s*\)|@import\s+["']kit:([^"']+)["']/gi)) {
    found.add((match[1] ?? match[2] ?? match[3])!)
  }
  return [...found]
}

/**
 * A type the app draws from its content, per theme (not a page: an html page is the agent's own,
 * an app's the page its TSX built into, which the server hands over as `content`, ART-65).
 */
export const drawnByApp = (type: ArtifactType): boolean => !isPageType(type)

/**
 * The page for each theme: a page artifact (html, or an app's built page) is one page in both (the
 * theme is the system's), with its kit inlined; any other type is the page the gallery draws it
 * with, made to fit the window. `kit` is the bundled kit's unless given (tests: the kit built from source).
 */
export async function renderCheckPages(request: Pick<RenderCheckRequest, 'type' | 'content'>, kit: KitReader = kitReaderOf(bundledArtifactKitStore())): Promise<Record<RenderTheme, string>> {
  if (isPageType(request.type)) {
    // ART-73: an app's rows are stubbed whatever its page declares, so a write as it renders is seen
    const app = request.type === 'app'
    const rows = app || capabilitiesInContent(request.content).includes('db')
    const page = sealPage(await inlineArtifactKit(request.content, kit), rows, app)
    return { light: page, dark: page }
  }
  // A diagram at its own size: the thumbnail's cap (577 px tall) drew a tall flowchart as an unreadable sliver
  const natural = request.type === 'mermaid' ? ' .mermaid svg { max-height: none !important; }' : ''
  const fit = `<style>html, body { width: auto !important; height: auto !important; min-height: 100% !important; overflow: visible !important; }${natural}</style>`
  const out = {} as Record<RenderTheme, string>
  for (const theme of RENDER_CHECK_THEMES) {
    const page = artifactCheckPage(request.type as Parameters<typeof artifactCheckPage>[0], request.content, theme)
    if (!page) throw new Error(`A ${request.type} artifact has no page to draw.`)
    const withKit = request.type === 'mermaid' ? await inlineArtifactKit(page, kit) : page
    out[theme] = sealPage(withKit.replace(/<\/head>/i, `${fit}</head>`))
  }
  return out
}

/** What a check starts with for `type`, whose light page is `lightPage` (the `kit:` files it still names). */
export function newRenderEvents(type: ArtifactType, lightPage: string): RenderEvents {
  return {
    console: [],
    pageErrors: [],
    blocked: [],
    missingKit: isPageType(type) ? missingKitFiles(lightPage) : [],
    notes: [],
    ...(type === 'app' ? { app: { errors: [], rootEmpty: false, warnings: [], clicks: [] } } : {}),
  }
}

/** The loads a page's policy refused (`window[REFUSALS_KEY]`), kept as blocked, each once. */
export function addRefusals(events: RenderEvents, refused: unknown): void {
  for (const entry of Array.isArray(refused) ? (refused as Array<{ url?: unknown; directive?: unknown }>) : []) {
    if (typeof entry?.url !== 'string') continue
    const directive = String(entry.directive ?? '')
    if (!events.blocked.some((known) => known.url === entry.url && known.directive === directive)) events.blocked.push({ url: entry.url, directive })
  }
}

/** The writes a page made as it loaded (`window[ROW_WRITES_KEY]`), as a note once. */
export function addRowWritesNote(events: RenderEvents, writes: unknown, app: boolean): void {
  const note = rowWritesNote(Array.isArray(writes) ? writes.map(String) : [], app)
  if (note && !events.notes?.includes(note)) (events.notes ??= []).push(note)
}

/** The check's result: the pictures, what `lintRenders` finds, the time it took, and an app's clicks. */
export function renderCheckResult(type: ArtifactType, started: number, renders: RenderOfOne[], pictures: RenderPicture[], events: RenderEvents): RenderCheckResult {
  // A page that never finished at any width is still a result: its notes are console findings
  return {
    pictures,
    findings: lintRenders(renders, events, { drawnByApp: drawnByApp(type) }),
    ms: Date.now() - started,
    ...(events.app ? { app: { clicked: events.app.clicked ?? 0 } } : {}),
  }
}
