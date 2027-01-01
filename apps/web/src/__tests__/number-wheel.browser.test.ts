/**
 * The wheel of the mouse over a number field that somebody has just written in (number-wheel.ts): the page moves and the number
 * stays. The wheel comes from Chromium's own input.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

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
if (typeof browser === 'string') console.warn(`[number-wheel.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

describe.skipIf(typeof browser === 'string')('the wheel over a number field', () => {
  test('the page moves, the number and the keyboard stay, and the arrows count as before', async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../../../../packages/ui/src/lib/number-wheel.ts')], format: 'esm', target: 'browser' })
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<body style="height:5000px"><input id="limit" type="number" value="5" style="margin-top:200px"><input id="fixed" type="number" value="5" readonly></body>')
      await page.evaluate(() => {
        const told: string[] = []
        for (const type of ['input', 'change', 'blur']) document.addEventListener(type, () => told.push(type), true)
        Object.assign(window, { told })
      })
      const told = () => page.evaluate(() => (window as unknown as { told: string[] }).told)
      const turnOver = async (id: string) => {
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
        await page.locator(id).focus()
        const place = (await page.locator(id).boundingBox())!
        await page.mouse.move(place.x + 8, place.y + 8)
        await page.mouse.wheel(0, 100)
      }

      // as a browser does without it
      await turnOver('#limit')
      await page.waitForFunction(() => (document.getElementById('limit') as HTMLInputElement).value === '4')
      expect(await page.evaluate(() => scrollY)).toBe(0)

      await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;installNumberWheel()\ndocument.body.dataset.ready = ''` })
      await page.waitForSelector('body[data-ready]')
      const before = (await told()).length
      await turnOver('#limit')
      await page.waitForFunction(() => scrollY > 50)
      expect(await page.inputValue('#limit')).toBe('4')
      expect((await told()).length).toBe(before)
      expect(await page.evaluate(() => [document.activeElement?.id, (document.getElementById('limit') as HTMLInputElement).readOnly])).toEqual(['limit', false])
      await page.keyboard.press('ArrowUp')
      expect(await page.inputValue('#limit')).toBe('5')
      await page.keyboard.press('End')
      await page.keyboard.type('0')
      expect(await page.inputValue('#limit')).toBe('50')

      // one that is fixed stays so
      await turnOver('#fixed')
      await page.waitForFunction(() => scrollY > 50)
      expect(await page.evaluate(() => (document.getElementById('fixed') as HTMLInputElement).readOnly)).toBe(true)
    } finally {
      await page.close()
    }
  }, 30_000)
})
