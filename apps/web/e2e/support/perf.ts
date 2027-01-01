/**
 * WEB-12 step 11: runtime measurements for `performance.e2e.ts`, ported from the desktop's
 * (`apps/electron/e2e/performance.e2e.ts`) and read against `apps/web/quality/budgets.json`'s `runtime`.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stack } from './stack.ts'

const BUDGETS_FILE = fileURLToPath(new URL('../../quality/budgets.json', import.meta.url))

export interface RuntimeBudgets {
  signInReadyMs: number
  workspaceComposerReadyMs: number
  keystrokeToPaintMs: number
}

export function runtimeBudgets(): RuntimeBudgets {
  return (JSON.parse(readFileSync(BUDGETS_FILE, 'utf8')) as { runtime: RuntimeBudgets }).runtime
}

/**
 * True when the stack has the development version of the app: from Vite's server (its client script in the page) or in
 * the files that are built for the tests (`cloud:dev --web=tests`, which the page says of itself). It keeps its reports of
 * errors for the tests. A `@perf` budget is not for it, but for what people get (`cloud:dev --web=dist`).
 */
export async function isDevelopmentVersion(page: Pick<Page, 'request'>): Promise<boolean> {
  return /\/@vite\/client|<meta name="nexgile-build" content="tests"/.test(await (await page.request.get(`${stack.web}/`)).text())
}

/** Where the page finds a module of the tests in `apps/web`: Vite's server gives every file, the build for the tests has it in `tests/` (build/test-modules.ts). */
export async function moduleForPage(page: Pick<Page, 'request'>, file: string): Promise<string> {
  const isFromVite = (await (await page.request.get(`${stack.web}/`)).text()).includes('/@vite/client')
  return isFromVite ? `/@fs${fileURLToPath(new URL(`../../${file}`, import.meta.url))}` : `/tests/${basename(file).replace(/\.tsx?$/, '.js')}`
}

/**
 * Whether the budget of a `@speed` test counts in this run. Such a test also checks what the page does, so it runs with the
 * others: several at a time, and in CI on the development server. Its budget is the built app's, with the machine to
 * itself: CI's `@perf` step runs it once more like that, with one worker.
 */
export async function budgetCounts(page: Page): Promise<boolean> {
  return test.info().config.workers === 1 && !(await isDevelopmentVersion(page))
}

/**
 * Milliseconds from the press of `press` until `count` of `shown` are on the page, by the clock of the page. Playwright's own click takes up to
 * half a second in Firefox and WebKit on a busy machine, before anything is pressed. Take it `alone`.
 */
export function pressToShown(page: Page, press: string, shown: string, count = 1): Promise<number> {
  return page.evaluate(async ({ press, shown, count }) => {
    const start = performance.now()
    document.querySelector<HTMLElement>(press)!.click()
    while (document.querySelectorAll(shown).length < count) await new Promise(requestAnimationFrame)
    return Math.round(performance.now() - start)
  }, { press, shown, count })
}

/** The `p`th percentile (0 to 1) of `samples`, rounded to a whole millisecond. */
export function percentile(samples: readonly number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b)
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? Number.NaN)
}

/**
 * Keystroke-to-paint latency in a text box (the desktop's `keystrokeToPaintP95`): for each typed key, the time from
 * its keydown to the first animation frame after the box's text changed. The desktop watches its contenteditable
 * composer with a MutationObserver; the web's boxes are textareas too, so this listens for `input`, which both fire.
 * Returns the 95th percentile in ms. `place` is where in a large box the person clicks before they type.
 */
export async function keystrokeToPaintP95(box: Locator, text: string, place: Locator = box): Promise<number> {
  await place.click()
  await box.evaluate((target) => {
    const samples: number[] = []
    let pending: number | null = null
    ;(window as unknown as { __keystrokeSamples: number[] }).__keystrokeSamples = samples
    target.addEventListener('keydown', () => { pending = performance.now() }, true)
    target.addEventListener('input', () => {
      if (pending === null) return
      const start = pending
      pending = null
      requestAnimationFrame(() => samples.push(performance.now() - start))
    }, true)
  })
  // A key at a time, as a person types (Playwright's own delay between keys, not a wait in the test)
  await box.pressSequentially(text, { delay: 15 })
  const read = () => box.evaluate(() => (window as unknown as { __keystrokeSamples: number[] }).__keystrokeSamples.length)
  await expect.poll(read, { message: 'a sample for each typed key' }).toBe(text.length)
  const samples = await box.evaluate(() => (window as unknown as { __keystrokeSamples: number[] }).__keystrokeSamples)
  return percentile(samples, 0.95)
}
