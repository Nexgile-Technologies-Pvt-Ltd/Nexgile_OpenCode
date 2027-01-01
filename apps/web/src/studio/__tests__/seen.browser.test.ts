/**
 * What a form of Studio sends as read (#2215), while its page reads itself again: what the person saw, until they were told that somebody else
 * was faster. In the app itself: apps/web/e2e/studio/somebody-faster.e2e.ts.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/seen-entry.tsx'))

describe.skipIf(fixture.isMissing)('a form goes on with what the person saw', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  interface Form {
    press(...names: string[]): Promise<void>
    change(over: { name?: string; looks?: number }): Promise<void>
    /** What it shows, once the answer is drawn. */
    shows(seen: string, said?: string): Promise<void>
    sent(): Promise<number[]>
  }
  const at = (work: (form: Form) => Promise<void>) => () => fixture.open(async (page: Page) => {
    await page.waitForSelector('#seen')
    await work({
      press: async (...names) => {
        for (const name of names) await page.click(`#${name}`)
      },
      change: (over) => page.evaluate((what) => window.change(what), over),
      shows: async (seen, said = '') => {
        await page.waitForFunction(([a, b]) => document.getElementById('seen')?.textContent === a && document.getElementById('said')?.textContent === b, [seen, said], { timeout: 5_000 }).catch(() => {})
        expect([await page.textContent('#seen'), await page.textContent('#said')]).toEqual([seen, said])
      },
      sent: () => page.evaluate(() => window.sent),
    })
  })

  test('somebody else changed it and the page has read that: the press is refused, and the next one goes on with what is there now', at(async (form) => {
    await form.change({ name: 'EMEA' })
    await form.press('read')
    await form.shows('Europe 1')
    await form.press('save')
    await form.shows('EMEA 2', 'refused')
    await form.press('save')
    await form.shows('EMEA 2', 'saved')
    expect(await form.sent()).toEqual([1, 2])
  }))

  test('refused before the page has read it: what it reads next counts, and only that', at(async (form) => {
    await form.change({ name: 'EMEA' })
    await form.press('save')
    await form.shows('Europe 1', 'refused')
    await form.press('read')
    await form.shows('EMEA 2', 'refused')
    await form.change({ name: 'Europe, Africa' })
    await form.press('read', 'save')
    // a third person: nobody was told of that one yet
    await form.shows('Europe, Africa 3', 'refused')
    expect(await form.sent()).toEqual([1, 2])
  }))

  test('refused for a change that the form is not about: the next one that it is about is told all the same', at(async (form) => {
    await form.change({ looks: 1 })
    await form.press('save')
    await form.shows('Europe 1', 'refused')
    await form.press('read')
    await form.shows('Europe 2', 'refused')
    await form.change({ name: 'EMEA' })
    await form.press('read', 'save')
    await form.shows('EMEA 3', 'refused')
    expect((await form.sent()).length).toBe(2)
  }))

  test('a change of something else counts as seen, and another refusal is no word about somebody else', at(async (form) => {
    await form.change({ looks: 1 })
    await form.press('read')
    await form.shows('Europe 2')
    await form.press('away')
    await form.shows('Europe 2', 'refused')
    await form.change({ name: 'EMEA' })
    await form.press('read', 'save')
    await form.shows('EMEA 3', 'refused')
    expect((await form.sent())[1], 'not the newest, which nobody has seen').not.toBe(3)
  }))

  test('open before its page has read anything: the first thing that it reads is what the person sees', at(async (form) => {
    await form.press('late')
    await form.shows('undefined')
    await form.press('read')
    await form.shows('Europe 1')
    await form.change({ name: 'EMEA' })
    await form.press('read')
    await form.shows('Europe 1')
    await form.press('save')
    await form.shows('EMEA 2', 'refused')
    await form.press('save')
    await form.shows('EMEA 2', 'saved')
    expect(await form.sent()).toEqual([1, 2])
  }))

  test('that there was nothing is something that the person saw too, such as a project that belongs to no unit', at(async (form) => {
    await form.press('none', 'read')
    await form.shows('null')
    await form.press('save')
    await form.shows('Europe 1', 'refused')
    expect(await form.sent()).toEqual([0])
  }))

  test('as long as nobody has typed, the form follows its page', at(async (form) => {
    await form.press('hold')
    await form.change({ name: 'EMEA' })
    await form.press('read')
    await form.shows('EMEA 2')
    await form.press('hold')
    await form.change({ name: 'Europe' })
    await form.press('read')
    await form.shows('EMEA 2')
  }))
})
