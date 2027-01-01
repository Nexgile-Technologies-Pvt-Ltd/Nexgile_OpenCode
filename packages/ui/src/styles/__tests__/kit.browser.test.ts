/**
 * The styles that the agent gives to the pages that it makes (`kit:ui.css` with each of the twelve `kit:styles/…`), in Chromium, in light and in dark: a field,
 * a box to tick, a switch, the line of the focus, and what says that something is chosen have 3 to 1 (WCAG 1.4.11, #2497).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { palePartsOf } from '../../lib/pale-parts'

const KIT = join(import.meta.dir, '../../../../agent-resources/resources/artifact-kit')
const read = (file: string) => readFileSync(join(KIT, file), 'utf8')

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[kit.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const parts = (ground: string) => `<section class="${ground}" style="padding: 16px">
  <input class="ui-input" aria-label="Parcel"><select class="ui-select" aria-label="Carrier"><option>Post</option></select><textarea class="ui-textarea" aria-label="Note"></textarea>
  ${['checkbox', 'radio'].flatMap((type) => ['', ' checked'].map((on) => `<label class="ui-${type}"><input type="${type}" aria-label="${type}${on}"${on}>Late</label>`)).join('')}
  ${['', ' checked'].map((on) => `<label class="ui-switch"><input type="checkbox" role="switch" aria-label="switch${on}"${on}>Late</label>`).join('')}
  <div class="ui-segmented"><button aria-pressed="true">Monthly</button><button aria-pressed="false">Yearly</button></div>
  <div class="ui-tabs"><div role="tablist"><button role="tab" aria-selected="true">Plan</button><button role="tab" aria-selected="false">Costs</button></div></div>
  <div><button class="ui-chip" aria-pressed="true">Late</button><button class="ui-chip" aria-pressed="false">Early</button></div>
  <nav class="ui-nav-links"><a href="#a" aria-current="page">Home</a><a href="#b">Prices</a></nav>
  <nav class="ui-pagination"><a href="#1" aria-current="page">1</a><a href="#2">2</a></nav>
</section>`
const GROUNDS = ['ui-plain', 'ui-card', 'ui-card ui-card--tinted', 'ui-card ui-card--well']
const STOPS = 16

describe.skipIf(typeof browser === 'string').each(readdirSync(join(KIT, 'styles')))('a page that the agent makes, with %s', (style) => {
  test.each(['light', 'dark'] as const)('what has no words can be seen, and what is chosen told from what is not, in %s', async (theme) => {
    const page = await (browser as Browser).newPage({ colorScheme: theme })
    try {
      await page.setContent(`<!doctype html><html data-theme="${theme}"><head><style>${read(`styles/${style}`)} ${read('ui.css')}</style></head><body class="ui" style="background: var(--paper)">${GROUNDS.map(parts).join('')}</body></html>`)
      expect(await palePartsOf(page, { stops: STOPS * GROUNDS.length, chosen: true })).toEqual([])
    } finally {
      await page.close()
    }
  }, 30_000)
})
