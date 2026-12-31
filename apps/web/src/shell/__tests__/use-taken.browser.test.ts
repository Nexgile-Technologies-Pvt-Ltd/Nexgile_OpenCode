/** What a page takes once is there although React draws the page twice before it stands (`use-taken.ts`), in Chromium. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/taken-entry.tsx'))
type InPage = Window & { made: { taken: number; isDone: boolean } }

describe.skipIf(fixture.isMissing)('what is taken once', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const seen = async (query: string, again = false) => {
    const answers: Array<{ words: string | null; taken: number; isDone: boolean }> = []
    await fixture.open(async (page) => {
      await page.goto(new URL(query, page.url()).href)
      await page.locator('[data-words]').waitFor()
      if (again) {
        await page.getByRole('button').click()
        await page.locator('[data-words=""]').waitFor()
      }
      const made = await page.evaluate(() => (window as unknown as InPage).made)
      answers.push({ words: await page.locator('[data-words]').getAttribute('data-words'), taken: made.taken, isDone: made.isDone })
    })
    return answers[0]
  }

  test('the header changes while the page is drawn: the page has the words, which a plain state loses', async () => {
    expect(await seen('/?busy')).toEqual({ words: 'the words', taken: 1, isDone: true })
    expect(await seen('/?busy,plain')).toEqual({ words: '', taken: 2, isDone: true })
  }, 60_000)

  test('nothing changes: they are taken once, and the next visit of the page does not find them again', async () => {
    expect(await seen('/')).toEqual({ words: 'the words', taken: 1, isDone: false })
    expect(await seen('/', true)).toEqual({ words: '', taken: 2, isDone: false })
  }, 60_000)
})
