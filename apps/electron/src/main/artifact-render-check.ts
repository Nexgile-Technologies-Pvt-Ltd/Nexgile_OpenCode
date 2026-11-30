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
 *    put first in the page, with a listener that keeps each load it refuses (`WATCH_REFUSALS_SCRIPT`).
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

import { HIDDEN_PAGE_WEB_PREFERENCES } from './hidden-window-guards'
import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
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
  type AppState,
  type ClickPassResult,
} from '@nexgile/ui/artifacts/render-check-measure'
import { APP_ERRORS_KEY, APP_WARNINGS_KEY } from '@nexgile/shared/artifacts/app-check'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
// The host-neutral parts are server-core's since RUN-15: the runner's sealed pages draw with the same code
import {
  addAppState,
  addClickPass,
  addRefusals,
  addRowWritesNote,
  APP_CLICK_BUDGET_MS,
  APP_CLICK_MAX_BUTTONS,
  APP_CLICK_SETTLE_MS,
  APP_CLICK_WIDTH,
  clickPassNote,
  KIT_STYLES,
  MERMAID_DIAGRAMS,
  newRenderEvents,
  notDrawnNote,
  REFUSALS_KEY,
  RENDER_CHECK_JPEG_QUALITY as JPEG_QUALITY,
  RENDER_CHECK_MAX_ELEMENTS as MAX_ELEMENTS,
  renderCheckPages as pagesFor,
  renderCheckPictureHeight,
  renderCheckResult,
  renderCheckViewHeight,
  ROW_WRITES_KEY,
  withStepTimeout as withTimeout,
  errorText,
  type RenderCheckRequest,
} from '@nexgile/server-core/artifacts/render-check-page'

export {
  addAppState,
  addClickPass,
  APP_CHECK_SCRIPT,
  APP_CLICK_BUDGET_MS,
  APP_CLICK_MAX_BUTTONS,
  APP_CLICK_WIDTH,
  missingKitFiles,
  RENDER_CHECK_MAX_PICTURE_HEIGHT,
  ROWS_AT_REST_SCRIPT,
  rowWritesNote,
  sealPage,
  type RenderCheckRequest,
} from '@nexgile/server-core/artifacts/render-check-page'

const PARTITION = 'nexgile-render-check'
/** Documents above this load from a temporary file: a data URL that long may not load. */
const DATA_URL_MAX = 1_500_000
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
  const height = renderCheckPictureHeight(viewHeight, measure.height)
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
  const viewHeight = renderCheckViewHeight(width)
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
    if (events) addRowWritesNote(events, writes, request.type === 'app')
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
    events?.notes?.push(clickPassNote(error))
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
  if (events) addRefusals(events, refused)
}

async function runOne(request: RenderCheckRequest): Promise<RenderCheckResult> {
  const started = Date.now()
  const ms = request.stepTimeoutMs ?? RENDER_CHECK_STEP_TIMEOUT_MS
  const pages = await pagesFor(request)
  const own: RenderEvents = newRenderEvents(request.type, pages.light)
  events = own
  const renders: RenderOfOne[] = []
  const pictures: RenderPicture[] = []
  const files: string[] = []
  try {
    for (const width of RENDER_CHECK_WIDTHS) {
      try {
        await renderWidth(request, pages, width, ms, renders, pictures, files)
      } catch (error) {
        own.notes!.push(notDrawnNote(width, error))
      }
    }
  } finally {
    events = null
    allowedFile = null
    for (const file of files) rmSync(file, { force: true })
  }
  return renderCheckResult(request.type, started, renders, pictures, own)
}

/** The check server-core calls (`setArtifactRenderChecker`); one at a time. */
export function runArtifactRenderCheck(request: RenderCheckRequest): Promise<RenderCheckResult> {
  const run = queue.then(() => runOne(request), () => runOne(request))
  queue = run.catch(() => undefined)
  return run
}
