import { expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { refreshTitle } from '../playwright-target'

/** A page whose `title()` answers these, one after the other (null: it fails). */
function pageWith(...answers: Array<string | null>): Page {
  return {
    title: async () => {
      const next = answers.shift()
      if (next === null || next === undefined) throw new Error('Target closed')
      return next
    },
  } as unknown as Page
}

test('the title of a page that is being left stays, and not Playwright\'s "Loading <address>"', async () => {
  const page = pageWith('Shop', 'Loading http://127.0.0.1:8098/slow', null, 'Loading bay', '')
  expect(await refreshTitle(page)).toBe('Shop')
  expect(await refreshTitle(page)).toBe('Shop')
  expect(await refreshTitle(page)).toBe('Shop')
  // A page of that name keeps it, and a page without a title has none
  expect(await refreshTitle(page)).toBe('Loading bay')
  expect(await refreshTitle(page)).toBe('')
  expect(await refreshTitle(pageWith('Loading https://a.test/'))).toBe('')
})
