/** In Chromium: only what a person wrote counts as words that a new load of the app takes away. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/new-build-entry.tsx'))
type Own = { hasWordsToLose(): boolean }

describe.skipIf(fixture.isMissing)('words that a new load takes away', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test.each(['#stored', '#text'])('a stored text is none; what was written in %s is one, until it is empty', async (box) => {
    const seen: boolean[] = []
    await fixture.open(async (page) => {
      await page.locator('#stored').waitFor()
      const look = async () => { seen.push(await page.evaluate(() => (window as unknown as Own).hasWordsToLose())) }
      await look()
      await page.locator('#search').fill('basket')
      await page.locator('#choice').check()
      await look()
      await page.locator(box).focus()
      await page.keyboard.type('Mine. ')
      await look()
      for (const id of ['#stored', '#text']) await page.locator(id).fill('')
      await look()
    })
    expect(seen).toEqual([false, false, true, false])
  }, 60_000)
})
