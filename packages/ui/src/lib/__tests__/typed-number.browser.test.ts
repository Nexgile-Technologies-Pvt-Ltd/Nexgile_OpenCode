/**
 * A field for a number (`useNumberInput` of typed-number.ts), in the three engines where they are there: what somebody types stays as it is, and the form gets that number and no other one.
 * Beside it the number field of the browser, which is why there is one of our own (#2524).
 *
 * Needs a browser (`npx playwright install`), or those of a container at `NEXGILE_BROWSER_AT=ws://…`; without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const AT = process.env.NEXGILE_BROWSER_AT

async function launch(engine: 'chromium' | 'firefox' | 'webkit'): Promise<Browser | string> {
  if (process.platform === 'win32' && !AT) return "Playwright's launch never connects under Bun on Windows"
  try {
    const playwright = await import('@playwright/test')
    return await (AT ? playwright[engine].connect(AT) : playwright[engine].launch())
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

for (const engine of ['chromium', 'firefox', 'webkit'] as const) {
  const browser = await launch(engine)
  if (typeof browser === 'string') console.warn(`[typed-number.browser.test] ${engine} skipped: ${browser}`)

  afterAll(async () => {
    if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
  })

  describe.skipIf(typeof browser === 'string')(`a field for a number, ${engine}`, () => {
    async function withForm(use: (page: Page) => Promise<void>, language = 'en'): Promise<void> {
      const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/typed-number-entry.tsx')], target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
      const page = await (browser as Browser).newPage()
      try {
        await page.setContent(`<!doctype html><html lang="${language}"><body><div id="root"></div></body></html>`)
        await page.addScriptTag({ content: await built.outputs[0]!.text(), type: 'module' })
        await page.locator('output').waitFor()
        await use(page)
      } finally {
        await page.close()
      }
    }
    const type = async (page: Page, name: string, text: string) => {
      await page.getByLabel(name, { exact: true }).click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Delete')
      await page.keyboard.type(text)
    }

    const kept = (page: Page) => page.locator('output').innerText()

    test('what is typed stays, the form gets that number, and what is none is never nothing', async () => {
      await withForm(async (page) => {
        const [amount, days] = [page.getByLabel('Amount'), page.getByLabel('Days')]
        expect([await amount.inputValue(), await days.inputValue(), await kept(page)]).toEqual(['2.5', '', '2.5 undefined null null'])
        const said: string[] = []
        for (const text of ['2,50', '0,50', '2.50', '1 000', '1.234,50', '1,500', '1e', 'two', '-3', '']) {
          await type(page, 'Amount', text)
          const [number, , problem] = (await kept(page)).split(' ')
          said.push(`${await amount.inputValue()} → ${number} ${problem}`)
        }
        expect(said).toEqual(['2,50 → 2.5 null', '0,50 → 0.5 null', '2.50 → 2.5 null', '1 000 → 1000 null', '1.234,50 → 1234.5 null', '1,500 → -1 two_ways', '1e → -1 no_number', 'two → -1 no_number', '-3 → -3 null', ' → undefined null'])
        said.length = 0
        for (const text of ['15', '1,5', '1.500', '31', '15 days', '']) {
          await type(page, 'Days', text)
          const [, number, , problem] = (await kept(page)).split(' ')
          said.push(`${await days.inputValue()} → ${number} ${problem}`)
        }
        expect(said).toEqual(['15 → 15 null', '1,5 → -1 not_whole', '1.500 → -1 two_ways', '31 → 31 range', '15 days → -1 no_number', ' → undefined null'])
        expect(await days.getAttribute('aria-invalid')).toBeNull()
      })
    }, 60_000)

    test('another number of the form takes the place of what was typed, also of what is none', async () => {
      await withForm(async (page) => {
        const shown = async () => [await page.getByLabel('Amount').inputValue(), await page.getByLabel('Days').inputValue()]
        await type(page, 'Amount', 'two')
        await type(page, 'Days', '4,5')
        expect(await shown()).toEqual(['two', '4,5'])
        await page.getByText('Others').click()
        // "1.125" could be a thousand and more: a number that the form opens with is never refused
        expect([await shown(), await kept(page)]).toEqual([['1.1250', '28'], '1.125 28 null null'])
        await type(page, 'Amount', '7,0')
        expect(await shown()).toEqual(['7,0', '28'])
        await page.getByText('Empty').click()
        expect(await shown()).toEqual(['', ''])
      })
    }, 60_000)

    test('a number of the form is written as the language of the page writes it, and the arrows count within the limits', async () => {
      await withForm(async (page) => {
        const [amount, days] = [page.getByLabel('Amount'), page.getByLabel('Days')]
        expect(await amount.inputValue()).toBe('2,5')
        await type(page, 'Amount', '3.5')
        expect([await amount.inputValue(), await kept(page)]).toEqual(['3.5', '3.5 undefined null null'])
        await page.keyboard.press('ArrowUp')
        expect([await amount.inputValue(), await kept(page)]).toEqual(['4,5', '4.5 undefined null null'])
        await type(page, 'Days', '29')
        for (const _ of [1, 2, 3]) await page.keyboard.press('ArrowUp')
        expect(await days.inputValue()).toBe('30')
        await type(page, 'Days', '2')
        for (const _ of [1, 2, 3]) await page.keyboard.press('ArrowDown')
        expect(await days.inputValue()).toBe('1')
        // what is no number has none to count from
        await type(page, 'Days', '1e')
        await page.keyboard.press('ArrowUp')
        expect(await days.inputValue()).toBe('1e')
      }, 'de')
    }, 60_000)

    test('the keyboard of a phone has digits, and the number field of the browser does what it must not', async () => {
      await withForm(async (page) => {
        expect(await page.locator('input').evaluateAll((all) => all.map((one) => `${one.type} ${one.inputMode}`))).toEqual(['text decimal', 'text numeric', 'number '])
        await type(page, 'Number field of the browser', '2,50')
        // Chrome swallows the comma; the others hand on nothing. A browser in German may read it right
        expect(['250', '', '2.50', '2.5']).toContain(await page.getByLabel('Number field of the browser').inputValue())
      })
    }, 60_000)
  })
}
