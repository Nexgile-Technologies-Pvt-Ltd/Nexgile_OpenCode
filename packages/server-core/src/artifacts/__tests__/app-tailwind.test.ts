/**
 * ART-71 (#313): Tailwind classes in app artifacts. The app compiler's worker compiles the classes an
 * app uses with Tailwind v4 and the page carries them as one `<style>` after `kit:ui.css`, themed by
 * the design style's tokens.
 *
 * The Tailwind-only fixture app (apps/electron/e2e/fixtures/artifacts/app-tailwind.tsx, about 400 lines)
 * is built in three styles and drawn at 390 and 1280 px, light and dark, offline under the ART-60 policy,
 * through the render check's own measure and lint (as apps/electron `artifact-render-check.ts` runs
 * them). Drawing is skipped where no Chromium is installed. Pictures go to `NEXGILE_APP_TAILWIND_SHOTS`
 * when it names a folder (for the PR).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import { inlineArtifactKit } from '@nexgile/shared/artifacts/kit'
import { APP_TAILWIND_COLORS, appTailwindCandidates, styleTextOf } from '@nexgile/shared/artifacts/app-tailwind'
import { lintRenders } from '@nexgile/shared/artifacts/render-check'
import type { RenderEvents, RenderMeasure, RenderOfOne } from '@nexgile/shared/artifacts/render-check'
import { builtKitReader, REPO } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { launchTestBrowser, releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser'
import {
  APP_TAILWIND_BUDGET_BYTES,
  APP_TAILWIND_BUDGET_MS,
  APP_TAILWIND_STYLE_ATTRIBUTE,
  appBuildErrorText,
  buildAppArtifact,
  setAppBuildKit,
  stopAppBuildWorker,
  type AppBuildResult,
} from '../app-build'
import { compileAppTailwind } from '../app-tailwind'

type Browser = import('playwright').Browser
// The callbacks below run in the page; this package has no DOM types.
declare const document: any
declare const getComputedStyle: any

const FIXTURE = fs.readFileSync(path.join(REPO, 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'app-tailwind.tsx'), 'utf8')
/** Light-first, dark-first and square-with-no-shadow: three looks that pull the theme apart. */
const STYLES = ['studio', 'midnight', 'bold'] as const
const WIDTHS = [390, 1280] as const
const THEMES = ['light', 'dark'] as const
const SHOTS = process.env.NEXGILE_APP_TAILWIND_SHOTS

const kit = builtKitReader()
let browser: Browser | null = null

/** The render check's in-page measure. Loaded by a name tsc does not follow: it is DOM code, and this package has no DOM types. */
const MEASURE_MODULE: string = '@nexgile/ui/artifacts/render-check-measure'
interface MeasureModule {
  MEASURE_RENDER: (...args: never[]) => unknown
  SETTLE_PAGE: (...args: never[]) => unknown
  pageScript: (fn: (...args: never[]) => unknown, arg?: unknown) => string
}
const { MEASURE_RENDER, pageScript, SETTLE_PAGE } = (await import(MEASURE_MODULE)) as MeasureModule

beforeAll(async () => {
  setAppBuildKit(kit)
  try {
    browser = await launchTestBrowser()
  } catch {
    browser = null
  }
})
afterAll(async () => {
  await releaseTestBrowser(browser)
  setAppBuildKit(null)
  await stopAppBuildWorker()
})

function withStyle(style: string): string {
  return `// @style ${style}\n${FIXTURE}`
}

function built(result: AppBuildResult): Extract<AppBuildResult, { ok: true }> {
  if (!result.ok) throw new Error(appBuildErrorText(result.errors))
  return result
}

/** The page's Tailwind stylesheet, or null. */
function tailwindStyleOf(html: string): string | null {
  return new RegExp(`<style ${APP_TAILWIND_STYLE_ATTRIBUTE}="">\\n([\\s\\S]*?)\\n</style>`).exec(html)?.[1] ?? null
}

describe('the classes an app may use (appTailwindCandidates)', () => {
  it('reads string and template literals, with the pieces of ${…} split out', () => {
    const found = appTailwindCandidates(
      'const a = "flex gap-4"\nconst b = `p-6 ${open ? \'bg-primary\' : "bg-muted"} md:grid`\n<div className="w-[calc(100%-2rem)] hover:bg-primary/90" />',
    )
    for (const name of ['flex', 'gap-4', 'p-6', 'bg-primary', 'bg-muted', 'md:grid', 'w-[calc(100%-2rem)]', 'hover:bg-primary/90']) {
      expect(found).toContain(name)
    }
  })

  it('does not read text between JSX tags, so prose turns nothing on', async () => {
    expect(appTailwindCandidates('export default function App() { return <p>A flex table, hidden in a grid</p> }')).toEqual([])
    const result = await compileAppTailwind('export default function App() { return <p>A flex table, hidden in a grid</p> }')
    expect(result).toMatchObject({ css: '', utilities: 0 })
  })

  it('keeps a "</style" from an arbitrary value from ending the element', () => {
    expect(styleTextOf(".x { content: '</style><script>'; }")).toBe(".x { content: '<\\/style><script>'; }")
    expect(styleTextOf('<!--')).not.toContain('<!--')
  })
})

describe('Tailwind in the app compiler (ART-71)', () => {
  it('adds nothing to an app that uses no Tailwind class', async () => {
    const page = built(await buildAppArtifact(`export default function App() {\n  return <main className="ui-container"><h1>A plain app</h1></main>\n}\n`))
    expect(page.tailwind).toBeNull()
    expect(page.html).not.toContain(APP_TAILWIND_STYLE_ATTRIBUTE)
  })

  it(`compiles a 400-line Tailwind app in under ${APP_TAILWIND_BUDGET_MS} ms and ${APP_TAILWIND_BUDGET_BYTES / 1024} KB`, async () => {
    expect(FIXTURE.split('\n').length).toBeGreaterThanOrEqual(400)
    await compileAppTailwind(FIXTURE) // Tailwind loaded and the reset compiled, as after the first build
    const timed: number[] = []
    let css = ''
    for (let i = 0; i < 3; i++) {
      const started = performance.now()
      const result = await compileAppTailwind(FIXTURE)
      timed.push(Math.round(performance.now() - started))
      css = result.css
    }
    const bytes = Buffer.byteLength(css, 'utf8')
    console.log(`[app-tailwind] 400-line app: ${timed.join(' / ')} ms, ${(bytes / 1024).toFixed(1)} KB of CSS`)
    expect(Math.max(...timed)).toBeLessThan(APP_TAILWIND_BUDGET_MS)
    expect(bytes).toBeLessThan(APP_TAILWIND_BUDGET_BYTES)
  })

  it('puts the CSS after ui.css, reset in the base layer, utilities in no layer, themed by the style tokens', async () => {
    const page = built(await buildAppArtifact(withStyle('studio')))
    expect(page.tailwind).not.toBeNull()
    expect(page.tailwind!.utilities).toBeGreaterThan(100)
    const css = tailwindStyleOf(page.html)
    expect(css).not.toBeNull()
    // After the kit's style and ui.css, before the bundle
    const order = ['kit:styles/studio.css', 'kit:ui.css', `<style ${APP_TAILWIND_STYLE_ATTRIBUTE}`, '<script>'].map(text => page.html.indexOf(text))
    expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!))).toBe(true)
    expect(css!).toMatch(/^\/\*! tailwindcss v4\.\d+\.\d+ \| MIT License/)
    expect(css!).toContain('@layer base {')
    expect(css!).not.toContain('@layer utilities')
    expect(css!).toMatch(/^\.bg-primary \{\n {2}background-color: var\(--accent\);/m)
    expect(css!).toMatch(/^\.text-muted-foreground \{\n {2}color: var\(--ink-muted\);/m)
    expect(css!).toMatch(/^\.rounded-xl \{\n {2}border-radius: var\(--radius-lg\);/m)
    // The mapped names write no theme variable of their own (no `--color-primary: var(--accent)` cycle)
    expect(css!).not.toMatch(/--color-primary:|--font-mono: var\(--font-mono\)|--radius-md: var\(--radius-md\)/)
    // Nothing that could load from elsewhere
    expect(css!).not.toMatch(/url\(|@import/)
  })

  it('maps every colour name to a style token', () => {
    for (const [name, value] of Object.entries(APP_TAILWIND_COLORS)) {
      expect(value, name).toMatch(/var\(--(paper|surface|well|ink|ink-muted|rule|accent|accent-ink|accent-soft|accent-2|good|warn|bad|focus|chart-\d)(-soft)?\)/)
    }
  })
})

/** In the page: what each Tailwind class drew against what the style's tokens say, and the layering. */
const PROBE = `(() => {
  const probe = document.createElement('div')
  document.body.appendChild(probe)
  const token = (property, value) => { probe.style.cssText = property + ':' + value; return getComputedStyle(probe).getPropertyValue(property) }
  const css = (selector, property) => getComputedStyle(document.querySelector(selector)).getPropertyValue(property)
  const out = {
    primary: [css('#new-task', 'background-color'), token('background-color', 'var(--accent)')],
    primaryInk: [css('#new-task', 'color'), token('color', 'var(--accent-ink)')],
    card: [css('[data-kpi]', 'background-color'), token('background-color', 'var(--surface)')],
    border: [css('[data-kpi]', 'border-top-color'), token('border-top-color', 'var(--rule)')],
    radius: [css('[data-kpi]', 'border-top-left-radius'), token('border-top-left-radius', 'var(--radius-lg)')],
    muted: [css('[data-kpi] p', 'color'), token('color', 'var(--ink-muted)')],
    mono: [css('td.font-mono', 'font-family'), token('font-family', 'var(--font-mono)')],
    display: [css('h1', 'font-family'), token('font-family', 'var(--font-display)')],
    header: [css('header.sticky', 'background-color'), token('background-color', 'color-mix(in oklab, var(--paper) 80%, transparent)'), token('background-color', 'color-mix(in oklab, var(--surface) 80%, transparent)')],
    padding: css('[data-kpi]', 'padding-top'),
    // p-5 and mt-3 beat ui.css's .ui :where(p) margin: utilities are not in a layer
    marginTop: css('[data-kpi] p.mt-3', 'margin-top'),
    // The reset (preflight) applies where ui.css says nothing: a button with no class of the kit
    buttonBorder: css('nav button:not([aria-current])', 'border-top-width'),
    buttonGround: css('nav button:not([aria-current])', 'background-color'),
    // The burndown's tallest bar fills most of its h-32 (128 px) chart, less the day label
    bar: Math.round(document.querySelector('.rounded-t-sm.bg-chart-1').getBoundingClientRect().height),
  }
  probe.remove()
  return out
})()`

describe('the fixture app drawn in three styles, light and dark (ART-60 policy, no network)', () => {
  for (const style of STYLES) {
    it(`${style}: themed by the style's tokens, and no render check finding at 390 and 1280 px`, async () => {
      if (!browser) return
      const page = built(await buildAppArtifact(withStyle(style)))
      const html = withArtifactFramePolicy(await inlineArtifactKit(page.html, kit))
      const renders: RenderOfOne[] = []
      const events: RenderEvents = { console: [], pageErrors: [], blocked: [], missingKit: [], notes: [] }
      const requests: string[] = []
      const context = await browser.newContext({ offline: true })
      context.on('request', request => {
        if (!/^(data|about):/.test(request.url())) requests.push(request.url())
      })
      try {
        for (const width of WIDTHS) {
          const tab = await context.newPage()
          await tab.setViewportSize({ width, height: width < 768 ? 844 : 800 })
          tab.on('pageerror', error => events.pageErrors.push(error.message))
          tab.on('console', message => {
            if (message.type() === 'error') events.console.push(message.text())
          })
          await tab.setContent(html)
          await tab.waitForSelector('#root > *', { timeout: 10_000 })
          for (const theme of THEMES) {
            await tab.emulateMedia({ colorScheme: theme })
            await tab.evaluate(pageScript(SETTLE_PAGE))
            const measure = (await tab.evaluate(pageScript(MEASURE_RENDER, { literals: renders.length === 0, maxElements: 4000, skipStyles: 'style[data-kit]' }))) as RenderMeasure
            renders.push({ width, theme, measure })
            if (width === 1280) {
              const probed = (await tab.evaluate(PROBE)) as Record<string, string[] | string | number>
              const where = `${style} ${theme}`
              for (const key of ['primary', 'primaryInk', 'card', 'border', 'radius', 'muted', 'mono', 'display'] as const) {
                const [drawn, expected] = probed[key] as string[]
                expect(drawn, `${where}: ${key}`).toBe(expected)
              }
              // bg-background/80 in light, dark:bg-card/80 in dark
              const [header, paper, surface] = probed.header as string[]
              expect(header, `${where}: the header (dark: variant)`).toBe(theme === 'dark' ? surface : paper)
              expect(probed.padding, `${where}: p-5`).toBe('20px')
              expect(probed.marginTop, `${where}: mt-3 over ui.css`).toBe('12px')
              expect([probed.buttonBorder, probed.buttonGround], `${where}: the reset`).toEqual(['0px', 'rgba(0, 0, 0, 0)'])
              expect(probed.bar as number, `${where}: a bar of the burndown`).toBeGreaterThan(80)
            }
            if (SHOTS) {
              fs.mkdirSync(SHOTS, { recursive: true })
              await tab.screenshot({ path: path.join(SHOTS, `app-tailwind-${style}-${width}-${theme}.png`), fullPage: true, animations: 'disabled' })
            }
          }
          expect(await tab.evaluate(() => (globalThis as any).document.documentElement.scrollWidth), `${style} ${width}`).toBeLessThanOrEqual(width)
          await tab.close()
        }
      } finally {
        await context.close()
      }
      const findings = lintRenders(renders, events)
      if (findings.length) console.log(`${style}:\n${findings.map(finding => `  ${finding.kind}: ${finding.text}`).join('\n')}`)
      expect(findings.map(finding => `${finding.kind}: ${finding.text}`)).toEqual([])
      expect(requests).toEqual([])
    }, 90_000)
  }

  it('follows data-theme="dark" on the page as well as the system preference', async () => {
    if (!browser) return
    const page = built(await buildAppArtifact(withStyle('midnight')))
    const html = withArtifactFramePolicy(await inlineArtifactKit(page.html, kit))
    const context = await browser.newContext({ offline: true, colorScheme: 'light' })
    try {
      const tab = await context.newPage()
      await tab.setContent(html)
      await tab.waitForSelector('#root > *', { timeout: 10_000 })
      // In Midnight the paper and the surface differ in both themes, so the header's ground tells them apart
      const read = () => tab.evaluate(`getComputedStyle(document.querySelector('header.sticky')).backgroundColor`)
      const light = await read()
      await tab.evaluate(`document.documentElement.setAttribute('data-theme', 'dark')`)
      const dark = await read()
      expect(dark).not.toBe(light)
    } finally {
      await context.close()
    }
  }, 30_000)
})
