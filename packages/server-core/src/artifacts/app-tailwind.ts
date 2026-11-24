/// <reference path="./tailwind-text.d.ts" />
/**
 * Tailwind for app artifacts (ART-71, #313), run in the app compiler's worker (`app-build-worker.ts`).
 *
 * Tailwind v4's `compile()` is plain JavaScript; its native scanner (`@tailwindcss/oxide`) is not used:
 * the class names come from `appTailwindCandidates` (shared `artifacts/app-tailwind.ts`), so nothing
 * native is packaged per platform. Tailwind's default theme and reset are bundled into the worker as
 * text (`with { type: 'text' }`: Bun reads it from source, and `scripts/build/app-build-worker.ts`
 * loads it for esbuild), and `loadStylesheet` answers only those two names: nothing is read from the
 * file system or the network.
 *
 * `compile()` returns an incremental compiler (each `build` adds to what earlier ones saw), so each app
 * gets a fresh one. The reset is compiled once per worker and added only when the app produced at least
 * one utility.
 */
import { compile } from 'tailwindcss'
import themeCss from 'tailwindcss/theme.css' with { type: 'text' }
import preflightCss from 'tailwindcss/preflight.css' with { type: 'text' }
import {
  APP_TAILWIND_INPUT_CSS,
  APP_TAILWIND_PREFLIGHT_CSS,
  APP_TAILWIND_PREFLIGHT_IMPORT,
  APP_TAILWIND_THEME_IMPORT,
  appTailwindCandidates,
} from '@nexgile/shared/artifacts/app-tailwind'

const STYLESHEETS: Record<string, string> = {
  [APP_TAILWIND_THEME_IMPORT]: themeCss,
  [APP_TAILWIND_PREFLIGHT_IMPORT]: preflightCss,
}

async function loadStylesheet(id: string, base: string): Promise<{ path: string; base: string; content: string }> {
  const content = STYLESHEETS[id]
  if (content === undefined) throw new Error(`Tailwind in an app can import only Tailwind's theme and reset, not "${id}".`)
  return { path: id, base, content }
}

export interface AppTailwindResult {
  /** The CSS for the page (reset and utilities), or '' when the app uses no Tailwind class. */
  css: string
  /** How many utility rules the app's classes made (0: no Tailwind). */
  utilities: number
  ms: number
}

let preflight: Promise<string> | undefined

function preflightText(): Promise<string> {
  return (preflight ??= compile(APP_TAILWIND_PREFLIGHT_CSS, { base: '/', loadStylesheet })
    .then(compiler => stripBanner(compiler.build([])))
    .catch(error => {
      preflight = undefined
      throw error
    }))
}

/** Tailwind's licence banner stays once, at the top of the page's CSS. */
function stripBanner(css: string): string {
  return css.replace(/^\/\*! tailwindcss [^*]*\*\/\n?/, '')
}

/** Counts the rules outside Tailwind's theme and property layers (`.class { … }` at the top level). */
function utilityCount(css: string): number {
  return css.match(/^\.[^\s{][^{]*\{/gm)?.length ?? 0
}

/** The Tailwind CSS for an app's source: '' when it uses no Tailwind class. */
export async function compileAppTailwind(source: string): Promise<AppTailwindResult> {
  const started = performance.now()
  const candidates = appTailwindCandidates(source)
  const compiler = await compile(APP_TAILWIND_INPUT_CSS, { base: '/', loadStylesheet })
  const css = compiler.build(candidates)
  const utilities = utilityCount(css)
  if (utilities === 0) return { css: '', utilities: 0, ms: Math.round(performance.now() - started) }
  const banner = /^\/\*! tailwindcss [^*]*\*\//.exec(css)?.[0] ?? ''
  const reset = await preflightText()
  const text = [banner, reset.trim(), stripBanner(css).trim()].filter(Boolean).join('\n')
  return { css: `${text}\n`, utilities, ms: Math.round(performance.now() - started) }
}
