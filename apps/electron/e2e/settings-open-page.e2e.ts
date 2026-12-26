/**
 * Settings opened on a page by a link (a menu entry and a command go the same way): the list of pages is
 * longer than its column, so the open page's own row could be below its end, and the list then showed no
 * page as the open one (#1120, E13). The row is in view, also after a search is cleared; a page that is in
 * view already does not move the list.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'

async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    if (process.platform === 'darwin') electronApp.emit('open-url', { preventDefault: () => {} }, link)
    else electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
  }, url)
}

const pages = (window: Page) => window.getByRole('dialog').getByRole('navigation', { name: 'Settings' })
const scrolled = (window: Page) => pages(window).evaluate(nav => nav.lastElementChild!.scrollTop)

test('a settings page opened by its link has its row in view in the list of pages', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)

  await openLink(app, 'nexgilecode://settings/shortcuts')
  const open = pages(window).locator('[aria-current="page"]')
  await expect(open).toHaveText('Shortcuts')
  await expect(open).toBeInViewport({ ratio: 1 })
  expect(await scrolled(window), 'the list is longer than its column, so it had to move').toBeGreaterThan(0)

  // A search leaves the row out; cleared, the row is in view again
  const search = window.getByRole('dialog').getByRole('textbox', { name: 'Search' })
  await search.fill('hooks')
  await expect(open).toHaveCount(0)
  await search.fill('')
  await expect(open).toBeInViewport({ ratio: 1 })

  // From the top of the list, a page that is in view is chosen: the list stays where it is
  await openLink(app, 'nexgilecode://settings/app')
  await expect(open).toHaveText('App')
  await expect(open).toBeInViewport({ ratio: 1 })
  expect(await scrolled(window)).toBe(0)
  await pages(window).getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(open).toHaveText('Browser')
  expect(await scrolled(window)).toBe(0)
  expect(pageErrors).toEqual([])
})
