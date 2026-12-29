/** Pages of the Console on paper (Ctrl+P, "Save as PDF"): an auditor gets a sheet, not a screen. */
import type { Page } from '@playwright/test'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { expect, test } from './support/bench.ts'

const main = (page: Page) => page.getByRole('main')

test('the charts of the runs keep their bars on paper, and a dark page is white there', async ({ page, context, bench, browserName }) => {
  const { releaseId } = await bench.tell('bookings', { area: 'augur', looks: true, pays: true })
  await bench.tell('runsToFind', { area: 'augur', count: 40, release: releaseId })
  await bench.signInAs(context, 'Olga', { augur: ['operator'] })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(`${bench.address}/areas/augur/runs?view=charts`)
  await expect(main(page).getByRole('heading', { name: 'Runs with an error' })).toBeVisible()
  expect(await lostOnPaper(page)).toEqual([])

  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark'))
  await page.evaluate(() => addEventListener('beforeprint', () => { document.title = `printed ${document.documentElement.classList.contains('dark') ? 'dark' : 'white'}` }))
  await page.pdf({ format: 'A4' })
  await expect(page).toHaveTitle('printed white')
  expect(await isDark()).toBe(true)
})
