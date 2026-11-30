/**
 * The render check in the runner (RUN-15 step 2): server-core's `ArtifactRenderChecker` on sealed
 * Chromium pages, with the same steps as the desktop's hidden windows
 * (apps/electron `main/artifact-render-check.ts`) and the same code for everything but the window:
 * the page each theme draws, the seal, the in-page scripts, the rows stub, how an app's state and
 * clicks are added up, the notes and `lintRenders` (server-core `artifacts/render-check-page.ts`,
 * `@nexgile/ui/artifacts/render-check-measure`), so the same artifact gives the same findings.
 *
 * For each width (390 and 1280 px) a sealed page of that size (390 × 844, 1280 × 800) loads the page,
 * settles it, measures it (`MEASURE_RENDER`) and pictures it from its top (a JPEG at most 1600 px
 * tall, the viewport grown to that height for the picture only); then dark (`prefers-color-scheme`
 * emulated, or the type's dark page drawn), measured and pictured again. An app is also read after
 * each load (`READ_APP_STATE`) and, at 1280 px, loaded once more for the click pass
 * (`CLICK_BUTTONS`). Each step has `RENDER_CHECK_STEP_TIMEOUT_MS` (10 s): a page that never finishes
 * is a note for that width, never a hung check. A page that crashes (too much memory) or a browser
 * that goes away fails the check with the step it was on, and server-core says it was not checked.
 *
 * Where the runner differs from the desktop: loads the seal refused are blocked loads as the desktop
 * reports them, and so are a navigation to another address (desktop cancels it before any request) and
 * a `file:` address Chromium refused (the desktop's console line); a check beyond the queue's 20 is
 * not drawn and says "The render check is busy and did not run." (server-core: not checked).
 */

import type { ArtifactRenderChecker, ArtifactRenderCheckRequest } from '@nexgile/server-core/artifacts/render-check'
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
  RENDER_CHECK_JPEG_QUALITY,
  RENDER_CHECK_MAX_ELEMENTS,
  renderCheckPages,
  renderCheckPictureHeight,
  renderCheckResult,
  renderCheckViewHeight,
  ROW_WRITES_KEY,
} from '@nexgile/server-core/artifacts/render-check-page'
import { APP_ERRORS_KEY, APP_WARNINGS_KEY } from '@nexgile/shared/artifacts/app-check'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import type { KitReader } from '@nexgile/shared/artifacts/kit'
import {
  RENDER_CHECK_STEP_TIMEOUT_MS,
  RENDER_CHECK_THEMES,
  RENDER_CHECK_WIDTHS,
  type AppState,
  type ClickPassResult,
  type RenderCheckResult,
  type RenderEvents,
  type RenderMeasure,
  type RenderOfOne,
  type RenderPicture,
  type RenderTheme,
} from '@nexgile/shared/artifacts/render-check'
import { measureScripts, type MeasureScripts } from './measure-scripts'
import { SealedBusyError, SealedPageLost, type SealedJob, type SealedPage, type SealedPages } from './sealed'

export interface BrowserRenderCheckRequest extends ArtifactRenderCheckRequest {
  /** For tests: each step's limit. */
  stepTimeoutMs?: number
  /** For tests: the kit pages are inlined from (the bundled kit otherwise). */
  kit?: KitReader
}

/** What a job that never got a page says (the queue was full); server-core reports it as not checked. */
export const RENDER_CHECK_BUSY = 'The render check is busy and did not run.'

const NEXT_FRAME = 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))'

/** Settles, measures and pictures the page from its top; the viewport grows to the picture's height for the picture only. */
async function measureAndPicture(scripts: MeasureScripts, sealed: SealedPage, width: number, viewHeight: number, literals: boolean, skipStyles: string | undefined, ms: number): Promise<{ measure: RenderMeasure; picture: Buffer; height: number }> {
  await sealed.evaluate(scripts.settle, ms, 'Settling the artifact')
  const measure = await sealed.evaluate<RenderMeasure>(
    scripts.measure({ literals, maxElements: RENDER_CHECK_MAX_ELEMENTS, skipWithin: MERMAID_DIAGRAMS, ...(skipStyles ? { skipStyles } : {}) }),
    ms,
    'Measuring the artifact',
  )
  const height = renderCheckPictureHeight(viewHeight, measure.height)
  if (height > viewHeight) {
    await sealed.step('Settling the artifact', ms, async (page) => {
      await page.setViewportSize({ width, height })
      await page.evaluate(NEXT_FRAME)
    })
  }
  try {
    const picture = await sealed.step('Taking the picture', ms, (page) => page.screenshot({ type: 'jpeg', quality: RENDER_CHECK_JPEG_QUALITY, timeout: ms + 2_000 }))
    return { measure, picture, height }
  } finally {
    if (height > viewHeight) await sealed.step('Settling the artifact', ms, (page) => page.setViewportSize({ width, height: viewHeight })).catch(() => {})
  }
}

/** An app's errors, advice and root after a load (ART-73); nothing when the page cannot be read. */
async function readAppState(scripts: MeasureScripts, sealed: SealedPage, ms: number): Promise<AppState> {
  const state = await sealed.evaluate<AppState | null>(scripts.readAppState({ errors: APP_ERRORS_KEY, warnings: APP_WARNINGS_KEY }), ms, 'Reading the app').catch((error) => {
    if (error instanceof SealedPageLost) throw error
    return null
  })
  return state ?? { errors: [], warnings: [], rootEmpty: false }
}

/** The loads the page's policy refused (`WATCH_REFUSALS_SCRIPT`), kept as blocked. */
async function readRefusals(sealed: SealedPage, events: RenderEvents, ms: number): Promise<void> {
  const refused = await sealed.evaluate<unknown>(`window[${JSON.stringify(REFUSALS_KEY)}] || []`, ms, 'Reading the artifact').catch((error) => {
    if (error instanceof SealedPageLost) throw error
    return []
  })
  addRefusals(events, refused)
}

/** Each load the seal refused, as the desktop's session keeps them: blocked, each address once per directive. */
function keepBlocked(events: RenderEvents, url: string, directive: string): void {
  if (!events.blocked.some((known) => known.url === url && known.directive === directive)) events.blocked.push({ url, directive })
}

/**
 * ART-73: the app loaded once more and each of its buttons clicked once. A click that never ends (a
 * loop in a handler) is a note, as a page that never finishes drawing is; the pictures are kept.
 */
async function clickPass(scripts: MeasureScripts, sealed: SealedPage, events: RenderEvents, page: string, ms: number): Promise<void> {
  const app = events.app!
  try {
    await sealed.load(page, ms)
    await sealed.evaluate(scripts.settle, ms, 'Settling the artifact')
    addAppState(app, await readAppState(scripts, sealed, ms), false)
    const pass = await sealed.evaluate<ClickPassResult>(
      scripts.clickButtons({ errors: APP_ERRORS_KEY, maxButtons: APP_CLICK_MAX_BUTTONS, budgetMs: APP_CLICK_BUDGET_MS, settleMs: APP_CLICK_SETTLE_MS }),
      ms,
      "Clicking the app's buttons",
    )
    addClickPass(app, pass)
    await readRefusals(sealed, events, ms)
  } catch (error) {
    if (error instanceof SealedPageLost) throw error
    events.notes?.push(clickPassNote(error))
  }
}

/** One width: the sealed page, the light render, then the dark one. */
async function renderWidth(
  scripts: MeasureScripts,
  job: SealedJob,
  request: BrowserRenderCheckRequest,
  pages: Record<RenderTheme, string>,
  width: number,
  ms: number,
  events: RenderEvents,
  renders: RenderOfOne[],
  pictures: RenderPicture[],
): Promise<void> {
  const viewHeight = renderCheckViewHeight(width)
  const sealed = await job.open({
    width,
    height: viewHeight,
    onBlocked: (load) => keepBlocked(events, load.url, load.directive),
    onConsoleError: (text) => events.console.push(text),
    onPageError: (text) => events.pageErrors.push(text),
  })
  const samePage = pages.light === pages.dark
  for (const theme of RENDER_CHECK_THEMES) {
    if (theme === 'light' || !samePage) await sealed.load(pages[theme], ms)
    // The scheme again after each load, as on the desktop (Playwright keeps it, so this only switches)
    await sealed.step('Switching the theme', ms, (page) => page.emulateMedia({ colorScheme: theme }))
    const { measure, picture, height } = await measureAndPicture(scripts, sealed, width, viewHeight, renders.length === 0, isPageType(request.type) ? KIT_STYLES : undefined, ms)
    if (events.app) addAppState(events.app, await readAppState(scripts, sealed, ms), renders.length === 0)
    renders.push({ width, theme, measure })
    pictures.push({ width, theme, data: picture.toString('base64'), mimeType: 'image/jpeg', height, pageHeight: Math.ceil(measure.height) })
  }
  const writes = await sealed.evaluate<unknown>(`window[${JSON.stringify(ROW_WRITES_KEY)}] || []`, ms, 'Reading the artifact').catch((error) => {
    if (error instanceof SealedPageLost) throw error
    return []
  })
  addRowWritesNote(events, writes, request.type === 'app')
  await readRefusals(sealed, events, ms)
  // ART-73: an app's buttons, each clicked once in a fresh load (after the row writes are read)
  if (events.app && width === APP_CLICK_WIDTH) await clickPass(scripts, sealed, events, pages.light, ms)
}

/** Draws and lints one version on sealed pages. Throws when it cannot draw at all (busy, a crash, no browser). */
export async function runBrowserRenderCheck(pool: SealedPages, request: BrowserRenderCheckRequest): Promise<RenderCheckResult> {
  const started = Date.now()
  const ms = request.stepTimeoutMs ?? RENDER_CHECK_STEP_TIMEOUT_MS
  const pages = await renderCheckPages(request, request.kit)
  const scripts = await measureScripts()
  const events = newRenderEvents(request.type, pages.light)
  const renders: RenderOfOne[] = []
  const pictures: RenderPicture[] = []
  try {
    await pool.run('render_check', async (job) => {
      for (const width of RENDER_CHECK_WIDTHS) {
        try {
          await renderWidth(scripts, job, request, pages, width, ms, events, renders, pictures)
        } catch (error) {
          if (error instanceof SealedPageLost) throw error
          events.notes!.push(notDrawnNote(width, error))
        }
      }
    })
  } catch (error) {
    if (error instanceof SealedBusyError) throw new Error(RENDER_CHECK_BUSY)
    throw error
  }
  return renderCheckResult(request.type, started, renders, pictures, events)
}

/** The checker the runner installs with `setArtifactRenderChecker`. */
export function createBrowserRenderChecker(pool: SealedPages): ArtifactRenderChecker {
  return (request) => runBrowserRenderCheck(pool, request)
}
