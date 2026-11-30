/**
 * RUN-15: the render check's page scripts reach the runner without DOM types in its program
 * (`measure-scripts.ts` loads `@nexgile/ui/artifacts/render-check-measure` by a name tsc does not follow).
 */

import { describe, expect, test } from 'bun:test'
import { measureScripts } from '../measure-scripts'

type PageFunction = (...args: never[]) => unknown
/** Loaded by a name tsc does not follow, as `measure-scripts.ts` loads it: DOM code, and this package has no DOM types. */
const MEASURE_MODULE: string = '@nexgile/ui/artifacts/render-check-measure'
const { CLICK_BUTTONS, MEASURE_RENDER, pageScript, READ_APP_STATE, SETTLE_PAGE } = (await import(MEASURE_MODULE)) as {
  CLICK_BUTTONS: PageFunction
  MEASURE_RENDER: PageFunction
  READ_APP_STATE: PageFunction
  SETTLE_PAGE: PageFunction
  pageScript: (fn: PageFunction, arg?: unknown) => string
}

describe('the render check\'s page scripts in the runner', () => {
  test('are the desktop\'s functions as the desktop sends them, loaded once', async () => {
    const first = measureScripts()
    expect(measureScripts()).toBe(first)
    const scripts = await first
    expect(scripts.settle).toBe(pageScript(SETTLE_PAGE))
    const options = { literals: true, maxElements: 4000, skipWithin: '.mermaid', skipStyles: 'style[data-kit]' }
    expect(scripts.measure(options)).toBe(pageScript(MEASURE_RENDER, options))
    const keys = { errors: '__errors', warnings: '__warnings' }
    expect(scripts.readAppState(keys)).toBe(pageScript(READ_APP_STATE, keys))
    const pass = { errors: '__errors', maxButtons: 60, budgetMs: 5000, settleMs: 25 }
    expect(scripts.clickButtons(pass)).toBe(pageScript(CLICK_BUTTONS, pass))
  })

  test('each is one expression a page can run', async () => {
    const scripts = await measureScripts()
    for (const script of [scripts.settle, scripts.measure({ literals: false, maxElements: 1 }), scripts.readAppState({ errors: 'a', warnings: 'b' }), scripts.clickButtons({ errors: 'a', maxButtons: 1, budgetMs: 1, settleMs: 1 })]) {
      expect(() => new Function(`return ${script}`)).not.toThrow()
    }
  })
})
