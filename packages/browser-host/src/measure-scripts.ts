/**
 * The render check's in-page scripts for sealed pages: `@nexgile/ui/artifacts/render-check-measure`'s
 * functions as the desktop sends them (`pageScript`), so both read a page with the same code.
 *
 * That module is DOM code, and neither this package nor the runner has DOM types, so it is loaded by a
 * name tsc does not follow (as server-core's app-tailwind test loads it), once, on the first check.
 * What the scripts take and give is typed from `@nexgile/shared/artifacts/render-check`.
 */

import type { AppStateKeys, ClickPassOptions, MeasureOptions } from '@nexgile/shared/artifacts/render-check'

type PageFunction = (...args: never[]) => unknown

interface MeasureModule {
  MEASURE_RENDER: PageFunction
  SETTLE_PAGE: PageFunction
  READ_APP_STATE: PageFunction
  CLICK_BUTTONS: PageFunction
  pageScript: (fn: PageFunction, arg?: unknown) => string
}

/** The scripts a sealed page runs, each a call of the desktop's function. */
export interface MeasureScripts {
  /** Waits for fonts, images and two frames (`SETTLE_PAGE`). */
  settle: string
  /** What one render measures (`MEASURE_RENDER`): a `RenderMeasure`. */
  measure(options: MeasureOptions): string
  /** An app's errors, advice and root (`READ_APP_STATE`): an `AppState`. */
  readAppState(keys: AppStateKeys): string
  /** The app's click pass (`CLICK_BUTTONS`): a `ClickPassResult`. */
  clickButtons(options: ClickPassOptions): string
}

const MEASURE_MODULE: string = '@nexgile/ui/artifacts/render-check-measure'

let loading: Promise<MeasureScripts> | null = null

async function load(): Promise<MeasureScripts> {
  const { CLICK_BUTTONS, MEASURE_RENDER, pageScript, READ_APP_STATE, SETTLE_PAGE } = (await import(MEASURE_MODULE)) as MeasureModule
  for (const [name, fn] of Object.entries({ CLICK_BUTTONS, MEASURE_RENDER, pageScript, READ_APP_STATE, SETTLE_PAGE })) {
    if (typeof fn !== 'function') throw new Error(`The render check's page scripts have no ${name}.`)
  }
  return {
    settle: pageScript(SETTLE_PAGE),
    measure: (options) => pageScript(MEASURE_RENDER, options),
    readAppState: (keys) => pageScript(READ_APP_STATE, keys),
    clickButtons: (options) => pageScript(CLICK_BUTTONS, options),
  }
}

/** The scripts, loaded once; a load that failed is tried again by the next check. */
export function measureScripts(): Promise<MeasureScripts> {
  loading ??= load().catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}
