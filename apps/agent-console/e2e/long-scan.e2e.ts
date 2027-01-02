/** A long scan (STP-7): while its pages are read, the chat and the page of the run say how far that is, and then the answer comes by itself. With the real Runtime, which really reads them. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { atWork, fits, heightOf } from './support/work.ts'

const PAGES = 12
const bar = (page: Page): Locator => page.getByRole('progressbar', { name: /plans-hall-2\.pdf/ })
/** How many of the pages the bar has. */
const read = async (page: Page): Promise<number> => Number(await bar(page).getAttribute('aria-valuenow'))
const looksRight = async (page: Page): Promise<void> => {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
}

for (const { width, area, locale, words } of [
  { width: 1280, area: 'desk-three', locale: 'en-GB', words: { field: /^Write to/, title: 'Reading “plans-hall-2.pdf”', far: /^Page \d+ of 12\. The answer comes when all pages are read\.$/, send: 'Send', run: /^Page \d+ of 12\. The run waits and holds no worker\.$/, files: 'We are open until six.' } },
  { width: 390, area: 'desk-four', locale: 'de-DE', words: { field: /^An .* schreiben/, title: '„plans-hall-2.pdf“ wird gelesen', far: /^Seite \d+ von 12\. Die Antwort kommt, wenn alle Seiten gelesen sind\.$/, send: 'Senden', run: /^Seite \d+ von 12\. Der Lauf wartet und belegt keinen Worker\.$/, files: 'We are open until six.' } },
]) {
  test(`with ${width} pixels, in ${locale}: the chat and the page of the run say how far a scan of 12 pages is read, and then the answer comes`, async ({ bench, browser }) => {
    // the pages are really read, one after the other, and beside other tests one of them may take half a minute
    test.setTimeout(300_000)
    const context = await browser.newContext({ viewport: { width, height: heightOf(width) }, locale })
    const { page, get } = await atWork(bench, context, { area })
    await page.locator('input[type=file]').setInputFiles({ name: 'plans-hall-2.pdf', mimeType: 'application/pdf', buffer: Buffer.from((await bench.tell('longScan', { pages: PAGES })).base64, 'base64') })
    await page.getByRole('textbox', { name: words.field }).fill('How many rooms are there?')
    const send = page.getByRole('button', { name: words.send, exact: true })
    await expect(send).toBeEnabled({ timeout: 20_000 })
    await send.click()

    await expect(bar(page)).toBeVisible({ timeout: 20_000 })
    const block = page.locator('[data-file-is-read]')
    await expect(block.getByText(words.title)).toBeVisible()
    await expect(block.getByRole('paragraph').last()).toHaveText(words.far)
    await expect(bar(page)).toHaveAttribute('aria-valuemax', String(PAGES))
    await looksRight(page)
    const before = await read(page)
    await expect.poll(() => read(page), { timeout: 60_000 }).toBeGreaterThan(before)

    // whoever looks after the runs sees the same on the page of the run
    const id = page.url().split('/').at(-1)!
    const { messages } = await get(`conversations/${id}/messages`)
    const { run, state, reads } = messages.at(-1)
    expect([state, reads.name, reads.pages.of]).toEqual(['works', 'plans-hall-2.pdf', PAGES])
    const others = await browser.newContext({ viewport: { width, height: heightOf(width) }, locale })
    await bench.signInAs(others, 'Olga', { [area]: ['operator'] })
    const runs = await others.newPage()
    await runs.goto(`${bench.address}/areas/${area}/runs/${run}`)
    await expect(bar(runs)).toBeVisible()
    await expect(runs.locator('[data-file-is-read]').getByRole('paragraph').last()).toHaveText(words.run)
    const far = await read(runs)
    await looksRight(runs)
    await expect.poll(() => read(runs), { timeout: 60_000 }).toBeGreaterThan(far)

    await expect(page.getByText(words.files, { exact: true })).toBeVisible({ timeout: 180_000 })
    await expect(page.locator('[data-file-is-read]')).toHaveCount(0)
    await expect(runs.locator('[data-file-is-read]')).toHaveCount(0)
    await others.close()
    await context.close()
  })
}
