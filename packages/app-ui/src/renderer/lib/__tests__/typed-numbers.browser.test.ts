/**
 * Numbers as people type them in the forms of the app (#2524, typed-numbers.page.tsx): `2,50` is two and a half, and what nobody can read for sure is said and not saved.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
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
    entrypoints: [join(import.meta.dir, 'typed-numbers.page.tsx')], target: 'browser', format: 'esm', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', 'import.meta.glob': 'noFiles' },
    plugins: [{
      name: 'only-the-forms',
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path, kind }) => (kind === 'dynamic-import' || /^virtual:|\?|\.(?:css|svg|png|woff2?)$/.test(path) ? { path, namespace: 'nothing' } : undefined))
        build.onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'export default {}', loader: 'js' }))
      },
    }],
  })
  page = await browser.newPage()
  // a page with an address, which may keep things, as the theme does
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><body><script>const noFiles = () => ({})</script><div id="root"></div></body></html>' }))
  await page.goto('http://app.test/')
  await page.addScriptTag({ type: 'module', content: (await built.outputs[0]!.text()).replaceAll('</script', '<\\/script') })
  await page.waitForSelector('#open-hook')
}, 60_000)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
}, 20_000)

const saved = (name: string) => page.evaluate((one) => (window as unknown as { saved: Record<string, unknown> }).saved[one] as never, name)

describe.skipIf(typeof browser === 'string')('a number that somebody types', () => {
  test('the value of a label', async () => {
    const field = page.locator('input[inputmode="decimal"]')
    const now = () => page.locator('#label').innerText()
    const put = async (text: string) => {
      if (!(await field.isVisible())) await page.locator('#open-label').click()
      await field.fill('')
      await field.pressSequentially(text)
      await field.press('Enter')
    }
    await put('2,50')
    expect([await now(), await field.count()]).toEqual(['2.50', 0])
    for (const [typed, words] of [['1,500', '“1,500” can be read in two ways. Write 1500 or 1,5.'], ['5-', '“5-” is not a number.']] as const) {
      await put(typed)
      // it stays open, and the value of before stays
      expect([await now(), await field.getAttribute('aria-invalid'), await page.locator('[role="alert"]').innerText()]).toEqual(['2.50', 'true', words])
    }
    await put('')
    expect([await now(), await field.count()]).toEqual(['none', 0])
  })

  test('how long a hook may run', async () => {
    await page.locator('#open-hook').click()
    const dialog = page.locator('[role="dialog"]')
    await dialog.locator('input[type="text"], input:not([type])').first().fill('Tests')
    await dialog.locator('textarea, input[id*="command"]').first().fill('bun test')
    const field = dialog.locator('#hook-timeout')
    const save = dialog.getByRole('button', { name: /save|create|add/i }).last()
    for (const [typed, words] of [['1,500', 'can be read in two ways'], ['1e', 'is not a number'], ['0', 'Write a number from 1 to ']] as const) {
      await field.fill(typed)
      await save.click()
      expect(await dialog.locator('[role="alert"]').innerText()).toContain(words)
      expect(await saved('hook')).toBeUndefined()
    }
    await field.fill('2,5')
    await save.click()
    await page.waitForFunction(() => 'hook' in (window as unknown as { saved: object }).saved)
    expect(await saved('hook')).toMatchObject({ name: 'Tests', timeout: 2.5 })
  }, 20_000)

  test('the prices and limits of a model', async () => {
    await page.locator('#open-profile').click()
    const dialog = page.locator('[role="dialog"]')
    // a price with three digits behind the point was written by the app itself
    expect(await dialog.locator('#profile-input-price').inputValue()).toBe('1.125')
    await dialog.locator('#profile-output-price').fill('1,500')
    const save = dialog.getByRole('button', { name: 'Save' })
    await save.click()
    expect(await dialog.innerText()).toContain('“1,500” can be read in two ways. Write 1500 or 1,5.')
    await dialog.locator('#profile-output-price').fill('12,50')
    await dialog.locator('#profile-max-tokens').fill('2,5')
    await save.click()
    expect(await saved('profile')).toBeUndefined()
    await dialog.locator('#profile-max-tokens').fill('8 000')
    await save.click()
    await page.waitForFunction(() => 'profile' in (window as unknown as { saved: object }).saved)
    expect(await saved('profile')).toMatchObject({ customModelInfo: { inputPrice: 1.125, outputPrice: 12.5, maxTokens: 8000 } })
  }, 20_000)
})
