/**
 * Numbers as people type them in the Console (#2524, typed-numbers.page.tsx): `0,85` is no 85, and what nobody can read for sure is not taken.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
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
if (typeof browser === 'string') console.warn(`[typed-numbers.browser.test] skipped: Chromium is not installed (${browser})`)

let page: Page
beforeAll(async () => {
  if (typeof browser === 'string') return
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, 'typed-numbers.page.tsx')], target: 'browser', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'words-are-there',
      setup(build) {
        // the page has all words from the start (i18n/all.ts), and only the build of the Console can split a file of them
        build.onResolve({ filter: /\?start&late$/ }, ({ path }) => ({ path, namespace: 'nothing' }))
        build.onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'export default {}', loader: 'js' }))
      },
    }],
  })
  const script = await built.outputs.find((one) => one.kind === 'entry-point')!.text()
  page = await browser.newPage()
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><title>x</title><body><div id="root"></div></body></html>' }))
  await page.goto('http://app.test/')
  await page.addScriptTag({ type: 'module', content: script.replaceAll('</script', '<\\/script') })
  await page.waitForSelector('output')
}, 60_000)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
}, 20_000)

const taken = async () => JSON.parse(await page.locator('output').innerText()) as { temperature: number; slowAfter: number; limits: Record<string, number> }

describe.skipIf(typeof browser === 'string')('a number that somebody types', () => {
  test('a value of a model', async () => {
    const field = page.getByLabel('temperature')
    const put = async (text: string) => {
      await field.fill('')
      await field.pressSequentially(text)
      await field.press('Enter')
      return [(await taken()).temperature, await field.inputValue()]
    }
    expect(await put('0,85')).toEqual([0.85, '0.85'])
    expect(await put('0.9')).toEqual([0.9, '0.90'])
    // three of the nine are written the same way, and the field looks as before
    expect(await put('0,90')).toEqual([0.9, '0.90'])
    for (const wrong of ['1,250', '1,2,3', 'warm', '2,01', '-0,1', '1e', '']) expect([wrong, ...(await put(wrong))]).toEqual([wrong, 0.9, '0.90'])
    // the arrows still go a step, and no further than is allowed
    await field.press('ArrowUp')
    expect([(await taken()).temperature, await field.inputValue()]).toEqual([0.9, '0.95'])
    await field.press('Enter')
    expect((await taken()).temperature).toBe(0.95)
    await put('1,98')
    for (let times = 0; times < 2; times++) await field.press('ArrowUp')
    expect(await field.inputValue()).toBe('2.00')
    const slow = page.getByLabel('slow')
    await slow.fill('1 200')
    await slow.press('Enter')
    expect([(await taken()).slowAfter, await slow.inputValue()]).toEqual([1200, '1200'])
  }, 20_000)

  test('up to which result a finding is critical, high and medium', async () => {
    await page.locator('summary').click()
    const fields = page.locator('fieldset input[type="text"]')
    expect(await fields.count()).toBe(3)
    const problem = page.locator('fieldset p.text-destructive')
    const put = async (nth: number, text: string) => {
      await fields.nth(nth).fill('')
      await fields.nth(nth).pressSequentially(text)
      return [await fields.nth(nth).inputValue(), await fields.nth(nth).getAttribute('aria-invalid'), await problem.allInnerTexts()]
    }
    expect(await put(1, '40')).toEqual(['40', null, []])
    expect((await taken()).limits).toMatchObject({ critical: 10, high: 40 })
    // no result of this judge: it says so, and it is not 25
    for (const wrong of ['2,5', '1,500', 'ten', '99']) {
      const [text, isWrong, said] = await put(0, wrong)
      expect([text, isWrong, (said as string[]).length, (await taken()).limits.critical === 25]).toEqual([wrong, 'true', 1, false])
    }
    expect(await put(0, '25')).toEqual(['25', null, []])
    // an empty field: nobody says it
    await put(0, '')
    expect((await taken()).limits).not.toHaveProperty('critical')
  }, 20_000)
})
