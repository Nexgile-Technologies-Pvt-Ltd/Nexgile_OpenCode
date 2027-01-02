/**
 * Numbers as people type them (#2524), in the fields of the company map and of Studio themselves (typed-numbers.page.tsx): `2,5` is never 25, and what cannot be read
 * never goes as "nothing said" and never leaves the number of before without a word.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Locator, Page } from '@playwright/test'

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
    entrypoints: [join(import.meta.dir, 'typed-numbers.page.tsx')], target: 'browser', format: 'esm', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{
      name: 'only-the-forms',
      setup(build) {
        // texts, looks and files that Vite brings, and the parts that are read later: none of them is on this page
        build.onResolve({ filter: /.*/ }, ({ path, kind }) => (kind === 'dynamic-import' || /^virtual:|\?|\.(?:css|svg|woff2?)$/.test(path) ? { path, namespace: 'nothing' } : undefined))
        build.onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'export default {}', loader: 'js' }))
      },
    }],
  })
  page = await browser.newPage()
  await page.setContent('<!doctype html><html lang="en"><body><div id="root"></div></body></html>')
  await page.addScriptTag({ type: 'module', content: (await built.outputs[0]!.text()).replaceAll('</script', '<\\/script') })
  await page.waitForSelector('#versions')
  // what is closed has its fields too
  await page.evaluate(() => document.querySelectorAll('details').forEach((one) => { one.open = true }))
}, 60_000)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
}, 20_000)

/** Undefined: the form holds nothing at all. */
const held = async (form: string): Promise<unknown> => JSON.parse((await page.locator(`#${form} output`).last().innerText()) || 'null') ?? undefined
/** Key after key, and then the person goes on to the next field. */
async function type(field: Locator, text: string): Promise<void> {
  await field.fill('')
  await field.pressSequentially(text)
  await field.press('Tab')
}
/** The sentences that stand at the field. */
const said = (field: Locator) => field.evaluate((input) => (input.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim())

describe.skipIf(typeof browser === 'string')('a number that somebody types', () => {
  interface Case { name: string; form: string; field: string; at(value: never): unknown; /** What the form holds for what it cannot read: refused by each check. */ wrong: unknown; empty: unknown; range: string }
  const FIELDS: Case[] = [
    { name: 'from which result an answer is good', form: 'model', field: '[data-judge-good-from]', at: (value: { good_from?: number }) => value.good_from, wrong: -1, empty: undefined, range: 'from 1 to 100' },
    { name: 'the result of an example', form: 'model', field: 'input[id$="-0-result"]', at: (value: { examples: [{ result: number }] }) => value.examples[0].result, wrong: -1, empty: -1, range: 'from 0 to 100' },
    { name: 'how long a program may run', form: 'program', field: 'input[id$="-seconds"]', at: (value: { code: { limits: { seconds?: number } } }) => value.code.limits.seconds, wrong: -1, empty: undefined, range: 'from 1 to ' },
    { name: 'how bad a result is', form: 'program', field: '[data-severity-to="critical"]', at: (value: { severity: { critical?: number } }) => value.severity.critical, wrong: -1, empty: undefined, range: '' },
    { name: 'the share without a partner', form: 'missing', field: '[data-missing="beside"]', at: (value: { beside?: number } | undefined) => value?.beside, wrong: -1, empty: undefined, range: 'from 0 to 100' },
    { name: 'how wide a logo is', form: 'design', field: 'input[id$="-width"]', at: (value: { design: { logo: { width: number } } }) => value.design.logo.width, wrong: -1, empty: -1, range: 'from 16 to 600' },
    { name: 'the length of a key', form: 'key', field: '[data-key-step="length"]', at: (value: { zeros: unknown }) => value.zeros, wrong: '', empty: '', range: 'from 2 to 64' },
  ]
  test.each(FIELDS.map((one) => [one.name, one] as const))('%s', async (_, { form, field: where, at, wrong, empty, range }) => {
    const field = page.locator(`#${form} ${where}`)
    const now = async () => at((await held(form)) as never)
    /** The format has words of its own for a number that is too small: "expected number to be >=1". */
    const isInPeoplesWords = async (typed: string) => expect([typed, /expected|>=|<=|too (?:small|big)/i.exec(await page.locator(`#${form}`).innerText())?.[0]]).toEqual([typed, undefined])
    expect(await field.getAttribute('type')).toBe('text')
    expect(await field.getAttribute('inputmode')).toBe('numeric')
    await type(field, '22')
    expect([await now(), await field.getAttribute('aria-invalid')]).toEqual([22, null])
    for (const [typed, words] of [['2,5', '“2,5” is not a whole number.'], ['2.5', '“2.5” is not a whole number.'], ['1e', '“1e” is not a number.'], ['5-', '“5-” is not a number.'], ['1,500', '“1,500” can be read in two ways. Write 1500, without a sign between the digits.']] as const) {
      await type(field, typed)
      expect([typed, await now(), await field.inputValue(), await field.getAttribute('aria-invalid')]).toEqual([typed, wrong, typed, 'true'])
      expect(await said(field)).toContain(words)
      await isInPeoplesWords(typed)
    }
    await type(field, '')
    expect(await now()).toEqual(empty)
    await isInPeoplesWords('nothing')
    if (empty === -1) expect(await said(field)).toContain('Write ')
    if (range) {
      await type(field, '100000')
      expect([await now(), await field.getAttribute('aria-invalid')]).toEqual([100_000, 'true'])
      expect(await said(field)).toContain(range)
      await isInPeoplesWords('100000')
    }
    await type(field, '19,0')
    expect([await now(), await field.getAttribute('aria-invalid')]).toEqual([19, null])
    await field.press('ArrowUp')
    await field.press('ArrowUp')
    await field.press('ArrowDown')
    expect([await now(), await field.inputValue()]).toEqual([20, '20'])
  }, 30_000)

  test('too little is said when the person leaves the field, and not at the first sign', async () => {
    const field = page.locator('#key [data-key-step="length"]')
    await field.fill('')
    await field.press('1')
    expect(await said(field)).toBe('')
    await field.press('Tab')
    expect(await said(field)).toBe('Write a number from 2 to 64.')
    await type(field, '16')
    expect([await said(field), await held('key')]).toEqual(['', { zeros: 16 }])
  })

  test('what a column is compared with: below nought too, and what is no number makes the condition a text that is refused', async () => {
    const field = page.locator('#condition [data-condition-value]')
    await type(field, '-25')
    expect(await held('condition')).toBe('amount > -25')
    await field.fill('')
    await field.pressSequentially('2,5')
    expect([await held('condition'), await said(field)]).toEqual(['amount > 2', '“2,5” is not a whole number.'])
    await field.press('Tab')
    expect([await held('condition'), await page.locator('#condition input[data-condition]').inputValue()]).toEqual(['amount > 2,5', 'amount > 2,5'])
    await page.locator('#condition input[data-condition]').fill('amount > 12345678901234567')
    expect(await field.count()).toBe(0)
    await page.locator('#condition button').click()
    expect(await field.inputValue()).toBe('12345678901234567')
  })

  test('two versions are compared when both are there', async () => {
    const [from, to, button] = [page.locator('#versions [data-choose-version="from"]'), page.locator('#versions [data-choose-version="to"]'), page.locator('#versions [data-compare]')]
    for (const wrong of ['1,500', '2001', '0', '1,5']) {
      await type(from, wrong)
      await button.click()
      expect([wrong, await held('versions'), await from.evaluate((one) => one === document.activeElement)]).toEqual([wrong, undefined, true])
    }
    await type(from, '12')
    await type(to, '1999')
    await to.press('Enter')
    expect(await held('versions')).toEqual({ from: 12, to: 1999 })
  })
})
