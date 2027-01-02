/**
 * What stands out a little does so with the letters of every computer (../medium-weight.ts): the widths are those of a line of 99 pixels in the letters that
 * each system has, and a page in Chromium takes the weight that comes out of them.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the second part is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { mediumWeightOf } from '../medium-weight'

describe('the weight of what stands out a little', () => {
  test.each([
    ['Segoe UI on Windows, which has no 500', [508, 508, 533, 545], 600],
    ['Inter', [549, 554, 560, 565], 500],
    ['Roboto', [609, 615, 617, 619], 500],
    // its next one is as heavy as a heading
    ['DejaVu Sans', [583, 583, 658, 658], 500],
    ['letters with one weight, which a browser thickens by itself', [583, 583, 583, 583], 500],
  ] as const)('%s', (_, widths, weight) => expect(mediumWeightOf((one) => widths[one / 100 - 4]!)).toBe(weight))
})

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
if (typeof browser === 'string') console.warn(`[medium-weight.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('a page', () => {
  test.each([['Windows', [508, 508, 533, 545], '600'], ['another computer', [549, 554, 560, 565], '500']] as const)('on %s', async (_, widths, weight) => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../medium-weight.ts')], format: 'iife' })
    expect(built.success).toBe(true)
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<!doctype html><style>b { font-weight: var(--font-weight-medium, 500) } small { font-weight: 500 }</style><b>A name</b><small>How it is meant</small>')
      await page.evaluate((all) => {
        CanvasRenderingContext2D.prototype.measureText = function () {
          if (!this.font.endsWith('px system-ui')) throw new Error(`not the letters of the page: ${this.font}`)
          return { width: all[Number(/^\d{3}/.exec(this.font.replace(/^(?=99px)/, '400 ').replace(/^bold/, '700'))![0]) / 100 - 4] } as TextMetrics
        }
      }, widths)
      await page.addScriptTag({ content: (await built.outputs[0]!.text()).replace(/\}\)\(\);?\s*$/, '\nsetMediumWeight()\n})()') })
      expect(await page.evaluate(() => ['b', 'small'].map((one) => getComputedStyle(document.querySelector(one)!).fontWeight))).toEqual([weight, '500'])
    } finally {
      await page.close()
    }
  }, 30_000)
})
