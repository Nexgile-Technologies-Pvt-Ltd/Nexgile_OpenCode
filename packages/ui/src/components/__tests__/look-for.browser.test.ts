/**
 * The field that finds something in a long list (LookFor.tsx), in Chromium, over a list that takes 0.4 seconds to draw: every letter is there at
 * once, none is lost, and the list has in the end what was typed.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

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
if (typeof browser === 'string') console.warn(`[look-for.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('the field that finds something in a long list', () => {
  async function withList(use: (page: Page) => Promise<void>): Promise<void> {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/look-for-entry.tsx')], target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>')
      await page.addScriptTag({ content: await built.outputs[0]!.text(), type: 'module' })
      await page.locator('li').nth(99).waitFor()
      await use(page)
    } finally {
      await page.close()
    }
  }
  const words = (page: Page): Promise<string> => page.locator('[data-words]').innerText()

  test('shows a letter long before the list is drawn again', () => withList(async (page) => {
    await page.evaluate(() => {
      const took: number[] = []
      new PerformanceObserver((list) => took.push(...list.getEntries().map(({ duration }) => duration))).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit)
      Object.assign(window, { took })
    })
    await page.getByLabel('Find').press('l')
    await page.waitForFunction(() => document.querySelector('[data-words]')!.textContent === 'l')
    await page.waitForTimeout(200)
    // from the key to the next picture on the screen; the list alone takes 400 ms
    expect(await page.evaluate(() => Math.max(0, ...(window as unknown as { took: number[] }).took))).toBeLessThan(200)
  }), 60_000)

  test('loses no letter of somebody who types quickly, and the list has all of them in the end', () => withList(async (page) => {
    const field = page.getByLabel('Find')
    await field.pressSequentially('line 42', { delay: 30 })
    expect(await field.inputValue()).toBe('line 42')
    await page.waitForFunction(() => document.querySelectorAll('li').length === 1)
    expect(await words(page)).toBe('line 42')
    expect(await field.inputValue()).toBe('line 42')
  }), 60_000)

  test('takes what the page writes into it, also what somebody typed and took out before', () => withList(async (page) => {
    const field = page.getByLabel('Find')
    await field.pressSequentially('line 7')
    await field.press('Backspace')
    await page.waitForFunction(() => document.querySelector('[data-words]')!.textContent === 'line ')
    await page.getByRole('button', { name: 'Seven' }).click()
    expect(await field.inputValue()).toBe('line 7')
    await page.getByRole('button', { name: 'All' }).click()
    expect(await field.inputValue()).toBe('')
    expect(await page.locator('li').count()).toBe(100)
  }), 60_000)
})
