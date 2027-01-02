/** A list that is read again while an answer is on its way shows what was written meanwhile; in Chromium. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/rows-entry.tsx'))

describe.skipIf(fixture.isMissing)('a list that is read again', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  type Answers = { answers: Array<(how?: 'fails') => void> }
  /** How many answers were asked for so far. */
  const asked = (page: Page) => page.evaluate(() => (window as unknown as Answers).answers.length)
  const untilAsked = (page: Page, times: number) => page.waitForFunction((wanted) => (window as unknown as Answers).answers.length === wanted, times)
  const answer = (page: Page, place: number, how?: 'fails') => page.evaluate(([at, as]) => (window as unknown as Answers).answers[at]!(as), [place, how] as const)
  const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
  const lines = (page: Page) => page.getByRole('listitem').allInnerTexts()
  const still = (page: Page) => page.getByText('still', { exact: true }).waitFor()

  test('two lines written while the first answer is on its way: one more question after it, and both are there', async () => {
    await fixture.open(async (page) => {
      await press(page, 'Add')
      await press(page, 'Add')
      // one at a time
      expect(await asked(page)).toBe(1)
      await answer(page, 0)
      await page.getByRole('listitem').first().waitFor()
      expect(await lines(page)).toEqual(['one: line 1'])
      expect([await asked(page), await page.getByRole('status').innerText()]).toEqual([2, 'reading'])
      await answer(page, 1)
      await still(page)
      expect(await lines(page)).toEqual(['one: line 1', 'one: line 2', 'one: line 3'])
      expect(await asked(page)).toBe(2)
    })
  }, 60_000)

  test('also when the one on its way fails, and when it was the next part of the list', async () => {
    await fixture.open(async (page) => {
      await press(page, 'Add')
      await answer(page, 0, 'fails')
      await untilAsked(page, 2)
      await answer(page, 1)
      await still(page)
      expect(await lines(page)).toEqual(['one: line 1', 'one: line 2'])
    })
    await fixture.open(async (page) => {
      await page.goto(new URL('/?lines=51', page.url()).href)
      await untilAsked(page, 1)
      await answer(page, 0)
      await still(page)
      expect(await lines(page)).toHaveLength(50)
      await press(page, 'More')
      await press(page, 'Add')
      await answer(page, 1)
      await untilAsked(page, 3)
      await answer(page, 2)
      await still(page)
      // as many as were shown, so the line of the next part stays where somebody looks at it; the new one is behind "More"
      expect((await lines(page)).slice(49)).toEqual(['one: line 50', 'one: line 51'])
      expect(await asked(page)).toBe(3)
    })
  }, 60_000)

  test('another question takes the place of it: nothing of the first one is read any more', async () => {
    await fixture.open(async (page) => {
      await press(page, 'Add')
      await press(page, 'Another question')
      await untilAsked(page, 2)
      await answer(page, 1)
      await still(page)
      expect(await lines(page)).toEqual(['two: line 1', 'two: line 2'])
      expect(await asked(page)).toBe(2)
      // and when nothing is on its way, it is read at once
      await press(page, 'Add')
      await untilAsked(page, 3)
      await answer(page, 2)
      await still(page)
      expect(await lines(page)).toEqual(['two: line 1', 'two: line 2', 'two: line 3'])
    })
  }, 60_000)
})
