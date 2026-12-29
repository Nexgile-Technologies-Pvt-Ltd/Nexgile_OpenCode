/**
 * WEB-12 step 11: runtime measurements for `performance.e2e.ts`, ported from the desktop's
 * (`apps/electron/e2e/performance.e2e.ts`) and read against `apps/web/quality/budgets.json`'s `runtime`.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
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
 * A `@perf` budget is the built app's (the production bundle people get, `cloud:dev --web=dist`): true when the stack
 * serves the Vite development server instead (its client script in the page), whose unbundled modules it is not for.
 */
export async function onDevelopmentServer(page: Page): Promise<boolean> {
  return (await (await page.request.get(`${stack.web}/`)).text()).includes('/@vite/client')
}

/**
 * Whether the budget of a `@speed` test counts in this run. Such a test also checks what the page does, so it runs with the
 * others: several at a time, and in CI on the development server. Its budget is the built app's, with the machine to
 * itself: CI's `@perf` step runs it once more like that, with one worker.
 */
export async function budgetCounts(page: Page): Promise<boolean> {
  return test.info().config.workers === 1 && !(await onDevelopmentServer(page))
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
