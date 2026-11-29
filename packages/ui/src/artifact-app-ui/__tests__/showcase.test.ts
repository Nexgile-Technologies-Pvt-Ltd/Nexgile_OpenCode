/**
 * ART-69 (#311): the `@nexgile/ui` showcase app (apps/electron/e2e/fixtures/artifacts/app-ui-showcase.tsx)
 * in each of the twelve design styles, at 390 and 1280 px, light and dark, through the render check's
 * own measure and lint (`MEASURE_RENDER`, `lintRenders`, as apps/electron `artifact-render-check.ts`
 * runs them): no overflow, no cut-off text, no colour outside the tokens, AA contrast, no console
 * error, no blocked load. The app is bundled against the kit's modules and the page inlines the kit,
 * under a policy with no network and no eval.
 *
 * Pictures of each render go to `NEXGILE_APP_UI_SHOTS` when it names a folder (for the PR); the
 * findings, when there are any, are printed per style.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { DESIGN_STYLES } from '../../../../shared/src/artifacts/design-styles.ts'
import { lintRenders } from '../../../../shared/src/artifacts/render-check/lint.ts'
import type { RenderEvents, RenderMeasure, RenderOfOne } from '../../../../shared/src/artifacts/render-check/types.ts'
import { MEASURE_RENDER, pageScript, SETTLE_PAGE } from '../../lib/render-check-measure.ts'
import { appPage, bundleApp, launchChromium, type Browser } from './support.ts'
import { releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser.ts'

const SHOWCASE = path.join(import.meta.dir, '..', '..', '..', '..', '..', 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'app-ui-showcase.tsx')
const WIDTHS = [390, 1280] as const
const THEMES = ['light', 'dark'] as const
const SHOTS = process.env.NEXGILE_APP_UI_SHOTS

let browser: Browser | null = null
let script = ''

beforeAll(async () => {
  browser = await launchChromium()
  if (browser) script = await bundleApp(SHOWCASE, { mount: true })
})
afterAll(async () => {
  await releaseTestBrowser(browser)
})

describe('the @nexgile/ui showcase in every design style (ART-69)', () => {
  for (const style of DESIGN_STYLES) {
    it(`${style.name}: no render check finding at 390 and 1280 px, light and dark`, async () => {
      if (!browser) return
      const html = await appPage(script, style.id, `Workspace overview (${style.name})`)
      const renders: RenderOfOne[] = []
      const events: RenderEvents = { console: [], pageErrors: [], blocked: [], missingKit: [], notes: [] }
      const requests: string[] = []
      for (const width of WIDTHS) {
        const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 800 } })
        page.on('pageerror', error => events.pageErrors.push(error.message))
        page.on('console', message => {
          if (message.type() === 'error') events.console.push(message.text())
        })
        page.on('request', request => {
          if (!/^(data|about):/.test(request.url())) requests.push(request.url())
        })
        try {
          await page.setContent(html)
          for (const theme of THEMES) {
            await page.emulateMedia({ colorScheme: theme })
            await page.evaluate(pageScript(SETTLE_PAGE))
            const measure = (await page.evaluate(pageScript(MEASURE_RENDER, { literals: renders.length === 0, maxElements: 4000, skipStyles: 'style[data-kit]' }))) as RenderMeasure
            renders.push({ width, theme, measure })
            if (SHOTS) {
              fs.mkdirSync(SHOTS, { recursive: true })
              await page.screenshot({ path: path.join(SHOTS, `app-ui-${style.id}-${width}-${theme}.png`), fullPage: true, animations: 'disabled' })
            }
          }
          // The page is wider than its window nowhere, and it drew the app (not an empty root)
          expect(await page.evaluate(() => (globalThis as any).document.documentElement.scrollWidth), `${style.id} ${width}`).toBeLessThanOrEqual(width)
          expect(await page.locator('.recharts-surface').count(), `${style.id} ${width}: four charts`).toBe(4)
        } finally {
          await page.close()
        }
      }
      const findings = lintRenders(renders, events)
      if (findings.length) console.log(`${style.id}:\n${findings.map(finding => `  ${finding.kind}: ${finding.text}`).join('\n')}`)
      expect(findings.map(finding => `${finding.kind}: ${finding.text}`)).toEqual([])
      expect(requests).toEqual([])
    }, 60_000)
  }
})
