/**
 * The render check's renders (ART-20, #253), Electron main: the agent's one look at a visual
 * artifact before it replies. Ported from the Nexgile Coding Agent's AR-4 `renderCheck/render.ts`,
 * with Electron's own windows in place of Playwright.
 *
 * Each width (390 and 1280 px) is its own hidden, sandboxed window on a session of its own
 * (`nexgile-render-check`): no node, no preload, no permissions, no new windows or navigation.
 * NOTHING LOADS FROM OUTSIDE THE PAGE, three ways over:
 *  - the page arrives as text: an `html` artifact with its `kit:` files inlined (as an export
 *    has them), a dashboard and a whiteboard as the viewer lays them out (`artifactCheckPage`), any
 *    other type as the page the gallery's thumbnail draws it with;
 *  - the session cancels every request but the page itself (a data: or blob: address, or its own
 *    temporary file), and each one it cancels is a blocked load;
 *  - a Content-Security-Policy that allows only inline code and `data:` pictures and fonts is
 *    put first in the page, with a listener that keeps each load it refuses (`WATCH_REFUSALS`).
 *
 * At each width the page is drawn in light, measured (`MEASURE_RENDER`) and pictured, then
 * switched to dark (`prefers-color-scheme` emulated, as a person switching their system theme), or
 * drawn again in dark for a type the app draws per theme, then measured and pictured again. The
 * window is the width (390 × 844 or 1280 × 800); the picture is the page from its top, at most
 * 1600 px tall, taken with `capturePage` while the window, still hidden, is grown to that height. Each step has 10 s: a page that never
 * finishes loading, or a script that never ends, is a finding, never a hung check.
 *
 * An `app` artifact's built page (ART-73, #315) is drawn the same way, and also read after each load
 * (`READ_APP_STATE`: the errors its entry kept, React's advice from its JSX wrapper, an empty
 * `#root`). At desktop width, after the pictures, it is loaded once more and each of its buttons is
 * clicked once (`CLICK_BUTTONS`); errors after a click are put down to that button. The rows stub
 * (`ROWS_AT_REST_SCRIPT`) is in every app page, and its writes are read before the click pass, so a
 * write a click makes is never taken for one made as the app loads.
 *
 * Checks run one at a time. Electron main only.
 */

import { HIDDEN_PAGE_WEB_PREFERENCES, NO_DIALOGS_SCRIPT } from './hidden-window-guards'
import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ArtifactType } from '@nexgile/core/types'
import { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } from '@nexgile/shared/artifacts/kit'
import {
  lintRenders,
  RENDER_CHECK_STEP_TIMEOUT_MS,
  RENDER_CHECK_THEMES,
  RENDER_CHECK_WIDTHS,
  type RenderCheckResult,
  type RenderEvents,
  type RenderMeasure,
  type RenderOfOne,
  type RenderPicture,
  type RenderTheme,
  type AppRenderEvents,
} from '@nexgile/shared/artifacts/render-check'
import {
  CLICK_BUTTONS,
  MEASURE_RENDER,
  pageScript,
  READ_APP_STATE,
  SETTLE_PAGE,
  WATCH_REFUSALS,
  type AppState,
  type ClickPassResult,
} from '@nexgile/ui/artifacts/render-check-measure'
import { APP_ERRORS_KEY, APP_WARNINGS_KEY } from '@nexgile/shared/artifacts/app-check'
import { artifactCheckPage } from '@nexgile/ui/artifacts/thumbnail-source'
import { capabilitiesInContent } from '@nexgile/shared/artifacts/capabilities'
import { isPageType } from '@nexgile/shared/artifacts/page-types'

const PARTITION = 'nexgile-render-check'
/** Where the page keeps the loads its policy refused. */
const REFUSALS_KEY = '__nexgileRenderCheckRefused'
/** Where a page that keeps rows counts the writes it made without anyone touching it. */
const ROW_WRITES_KEY = '__nexgileRenderCheckRowWrites'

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
const APP_CLICK_SETTLE_MS = 25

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
const PHONE_HEIGHT = 844
const DESKTOP_HEIGHT = 800
/** The tallest picture: the page from its top, about two phone screens. */
export const RENDER_CHECK_MAX_PICTURE_HEIGHT = 1600
const JPEG_QUALITY = 80
const MAX_ELEMENTS = 4000
/** Documents above this load from a temporary file: a data URL that long may not load. */
const DATA_URL_MAX = 1_500_000
/** Only what the page carries: inline code, `data:` pictures, fonts and media. */
const CHECK_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:"
/** The kit's own style sheets, inlined from `kit:`: their colours are the kit's, not the page's. */
const KIT_STYLES = 'style[data-kit]'
/** Mermaid's diagrams: their colours come from Mermaid's theme. */
const MERMAID_DIAGRAMS = 'svg[aria-roledescription][role="graphics-document document"]'

export interface RenderCheckRequest {
  type: ArtifactType
  name: string
  content: string
  /** For tests: each step's limit. */
  stepTimeoutMs?: number
}

let prepared = false
/** The page file the session may load, and the events of the check that runs (one at a time). */
let allowedFile: string | null = null
let events: RenderEvents | null = null
let queue: Promise<unknown> = Promise.resolve()

function checkSession(): Electron.Session {
  const sealed = session.fromPartition(PARTITION, { cache: false })
  if (!prepared) {
    sealed.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url
      const allowed = url.startsWith('data:') || url.startsWith('blob:') || url === 'about:blank' || (!!allowedFile && url === allowedFile)
      if (!allowed) events?.blocked.push({ url, directive: 'request' })
      callback({ cancel: !allowed })
    })
    // ART-73: the click pass may press a "Download" button; a download from the check is never saved or asked about
    sealed.on('will-download', (event) => event.preventDefault())
    sealed.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    sealed.setPermissionCheckHandler(() => false)
    prepared = true
  }
  return sealed
}

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  work.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0]! : String(error)
}

/** The page with the check's policy and refusal listener first in its head; an app's with its check list (ART-73). */
export function sealPage(html: string, rowsAtRest = false, app = false): string {
  const rows = rowsAtRest ? `<script>${ROWS_AT_REST_SCRIPT}</script>` : ''
  const appCheck = app ? `<script>${APP_CHECK_SCRIPT}</script>` : ''
  const first = `<meta http-equiv="Content-Security-Policy" content="${CHECK_CSP}"><script>${NO_DIALOGS_SCRIPT}</script><script>${pageScript(WATCH_REFUSALS, REFUSALS_KEY)}</script>${rows}${appCheck}`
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
const drawnByApp = (type: ArtifactType) => !isPageType(type)

/**
 * The page for each theme: a page artifact (html, or an app's built page) is one page in both (the
 * theme is the system's), with its kit inlined; any other type is the page the gallery draws it
 * with, made to fit the window.
 */
async function pagesFor(request: RenderCheckRequest): Promise<Record<RenderTheme, string>> {
  const kit = kitReaderOf(bundledArtifactKitStore())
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

async function cdp(win: BrowserWindow, method: string, params: object, ms: number): Promise<unknown> {
  return withTimeout(win.webContents.debugger.sendCommand(method, params), ms, method)
}

/** Loads `html` in `win`, from a data URL or, when long, a temporary file. */
async function load(win: BrowserWindow, html: string, ms: number, files: string[]): Promise<void> {
  if (html.length > DATA_URL_MAX) {
    const file = join(tmpdir(), `nexgile-render-check-${randomUUID()}.html`)
    writeFileSync(file, html, 'utf8')
    files.push(file)
    allowedFile = pathToFileURL(file).href
    await withTimeout(win.loadFile(file), ms, 'Loading the artifact')
  } else {
    allowedFile = null
    await withTimeout(win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`), ms, 'Loading the artifact')
  }
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** The window's paint, kept hidden; a hidden window's first frame can come back empty, so it is asked again. */
async function capture(win: BrowserWindow, ms: number): Promise<Buffer> {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (win.isDestroyed()) break
    const image = await withTimeout(win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }), ms, 'Taking the picture')
    if (!image.isEmpty()) return image.toJPEG(JPEG_QUALITY)
    await delay(150)
  }
  throw new Error('The picture came back empty')
}

/**
 * Measures the page at the window's size, then pictures it from its top: the window grows to the
 * picture's height (at most 1600 px) for the picture only, and goes back.
 */
async function measureAndPicture(win: BrowserWindow, width: number, viewHeight: number, literals: boolean, skipStyles: string | undefined, ms: number): Promise<{ measure: RenderMeasure; picture: Buffer; height: number }> {
  await withTimeout(win.webContents.executeJavaScript(pageScript(SETTLE_PAGE), true), ms, 'Settling the artifact')
  const measure = (await withTimeout(
    win.webContents.executeJavaScript(
      pageScript(MEASURE_RENDER, { literals, maxElements: MAX_ELEMENTS, skipWithin: MERMAID_DIAGRAMS, ...(skipStyles ? { skipStyles } : {}) }),
      true,
    ),
    ms,
    'Measuring the artifact',
  )) as RenderMeasure
  const height = Math.max(viewHeight, Math.min(Math.ceil(measure.height), RENDER_CHECK_MAX_PICTURE_HEIGHT))
  if (height > viewHeight) {
    win.setContentSize(width, height)
    await withTimeout(win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))', true), ms, 'Settling the artifact')
  }
  try {
    return { measure, picture: await capture(win, ms), height }
  } finally {
    if (height > viewHeight && !win.isDestroyed()) win.setContentSize(width, viewHeight)
  }
}

/** One width: the window, the light render, then the dark one. */
async function renderWidth(
  request: RenderCheckRequest,
  pages: Record<RenderTheme, string>,
  width: number,
  ms: number,
  renders: RenderOfOne[],
  pictures: RenderPicture[],
  files: string[],
): Promise<void> {
  const viewHeight = width < 768 ? PHONE_HEIGHT : DESKTOP_HEIGHT
  const win = new BrowserWindow({
    show: false,
    width,
    height: viewHeight,
    useContentSize: true,
    webPreferences: {
      session: checkSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true,
      spellcheck: false,
      zoomFactor: 1,
      backgroundThrottling: false,
      ...HIDDEN_PAGE_WEB_PREFERENCES,
    },
  })
  const contents = win.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  contents.on('console-message', (details: unknown, level?: unknown, message?: unknown, line?: unknown) => {
    const event = details as { level?: unknown; message?: unknown; lineNumber?: unknown }
    const severity = event?.level ?? level
    const text = String(event?.message ?? message ?? '')
    if (severity !== 'error' && severity !== 3) return
    const at = event?.lineNumber ?? line
    if (/^Uncaught /.test(text)) events?.pageErrors.push(`${text.slice('Uncaught '.length)}${typeof at === 'number' && at > 0 ? ` (line ${at})` : ''}`)
    else events?.console.push(text)
  })
  try {
    const samePage = pages.light === pages.dark
    for (const theme of RENDER_CHECK_THEMES) {
      if (theme === 'light' || !samePage) await load(win, pages[theme], ms, files)
      // DevTools only once a page is in the window (a command before the first load can bring the
      // process down), and the scheme again after each load: a navigation may move the page to
      // another renderer, which loses it.
      if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
      await cdp(win, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }, ms)
      const { measure, picture, height } = await measureAndPicture(win, width, viewHeight, renders.length === 0, isPageType(request.type) ? KIT_STYLES : undefined, ms)
      if (events?.app) addAppState(events.app, await readAppState(win, ms), renders.length === 0)
      renders.push({ width, theme, measure })
      pictures.push({ width, theme, data: picture.toString('base64'), mimeType: 'image/jpeg', height, pageHeight: Math.ceil(measure.height) })
    }
    const writes = await withTimeout(contents.executeJavaScript(`window[${JSON.stringify(ROW_WRITES_KEY)}] || []`, true), ms, 'Reading the artifact').catch(() => [])
    const note = rowWritesNote(Array.isArray(writes) ? writes.map(String) : [], request.type === 'app')
    if (note && events && !events.notes?.includes(note)) (events.notes ??= []).push(note)
    await readRefusals(win, ms)
    // ART-73: an app's buttons, each clicked once in a fresh load (after the row writes are read)
    if (events?.app && width === APP_CLICK_WIDTH) await clickPass(win, events.app, pages.light, ms, files)
  } finally {
    try {
      if (contents.debugger.isAttached()) contents.debugger.detach()
    } catch {
      // Already gone with the window
    }
    if (!win.isDestroyed()) win.destroy()
  }
}

/**
 * ART-73: the app loaded once more and each of its buttons clicked once. A click that never ends (a
 * loop in a handler) is a note, as a page that never finishes drawing is; the pictures are kept.
 */
async function clickPass(win: BrowserWindow, app: AppRenderEvents, page: string, ms: number, files: string[]): Promise<void> {
  try {
    await load(win, page, ms, files)
    await withTimeout(win.webContents.executeJavaScript(pageScript(SETTLE_PAGE), true), ms, 'Settling the artifact')
    addAppState(app, await readAppState(win, ms), false)
    const pass = (await withTimeout(
      win.webContents.executeJavaScript(pageScript(CLICK_BUTTONS, { errors: APP_ERRORS_KEY, maxButtons: APP_CLICK_MAX_BUTTONS, budgetMs: APP_CLICK_BUDGET_MS, settleMs: APP_CLICK_SETTLE_MS }), true),
      ms,
      "Clicking the app's buttons",
    )) as ClickPassResult
    addClickPass(app, pass)
    await readRefusals(win, ms)
  } catch (error) {
    events?.notes?.push(`The app's buttons could not all be clicked at ${APP_CLICK_WIDTH} px: ${errorText(error)}. A click whose handler never ends stops it this way.`)
  }
}

/** An app's errors, advice and root after a load (ART-73); nothing when the page cannot be read. */
async function readAppState(win: BrowserWindow, ms: number): Promise<AppState> {
  const state = await withTimeout(
    win.webContents.executeJavaScript(pageScript(READ_APP_STATE, { errors: APP_ERRORS_KEY, warnings: APP_WARNINGS_KEY }), true),
    ms,
    'Reading the app',
  ).catch(() => null)
  return (state as AppState | null) ?? { errors: [], warnings: [], rootEmpty: false }
}

/** The loads the page's policy refused, kept as blocked. */
async function readRefusals(win: BrowserWindow, ms: number): Promise<void> {
  const refused = await withTimeout(win.webContents.executeJavaScript(`window[${JSON.stringify(REFUSALS_KEY)}] || []`, true), ms, 'Reading the artifact').catch(() => [])
  for (const entry of Array.isArray(refused) ? (refused as Array<{ url?: unknown; directive?: unknown }>) : []) {
    if (typeof entry?.url !== 'string') continue
    const directive = String(entry.directive ?? '')
    if (!events?.blocked.some((known) => known.url === entry.url && known.directive === directive)) events?.blocked.push({ url: entry.url, directive })
  }
}

async function runOne(request: RenderCheckRequest): Promise<RenderCheckResult> {
  const started = Date.now()
  const ms = request.stepTimeoutMs ?? RENDER_CHECK_STEP_TIMEOUT_MS
  const pages = await pagesFor(request)
  const own: RenderEvents = {
    console: [],
    pageErrors: [],
    blocked: [],
    missingKit: isPageType(request.type) ? missingKitFiles(pages.light) : [],
    notes: [],
    ...(request.type === 'app' ? { app: { errors: [], rootEmpty: false, warnings: [], clicks: [] } } : {}),
  }
  events = own
  const renders: RenderOfOne[] = []
  const pictures: RenderPicture[] = []
  const files: string[] = []
  try {
    for (const width of RENDER_CHECK_WIDTHS) {
      try {
        await renderWidth(request, pages, width, ms, renders, pictures, files)
      } catch (error) {
        own.notes!.push(`The artifact did not finish drawing at ${width} px: ${errorText(error)}. A script that never ends stops it this way.`)
      }
    }
  } finally {
    events = null
    allowedFile = null
    for (const file of files) rmSync(file, { force: true })
  }
  // A page that never finished at any width is still a result: its notes are console findings
  return {
    pictures,
    findings: lintRenders(renders, own, { drawnByApp: drawnByApp(request.type) }),
    ms: Date.now() - started,
    ...(own.app ? { app: { clicked: own.app.clicked ?? 0 } } : {}),
  }
}

/** The check server-core calls (`setArtifactRenderChecker`); one at a time. */
export function runArtifactRenderCheck(request: RenderCheckRequest): Promise<RenderCheckResult> {
  const run = queue.then(() => runOne(request), () => runOne(request))
  queue = run.catch(() => undefined)
  return run
}
