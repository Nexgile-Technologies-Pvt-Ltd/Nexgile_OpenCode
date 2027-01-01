/** Whoever opens something and goes back finds the page as they left it: what was unfolded, and the keyboard at the link that was pressed (END-5). */
import type { BrowserContext, Page } from '@playwright/test'
import { expect, test, type Bench } from './support/bench.ts'

const main = (page: Page) => page.getByRole('main')
async function open(bench: Bench, context: BrowserContext, path: string, roles: string[], area = 'vista'): Promise<Page> {
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}${path}`)
  return page
}

test('the runs of a case stay open, also after a reload, and only there', async ({ bench, context }) => {
  const { releaseId } = await bench.tell('bookings', { area: 'vista', looks: true, pays: true })
  await bench.tell('runsToFind', { area: 'vista', count: 40, release: releaseId })
  const events = [{ type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0.01' }]
  const word = `TWICE-${Date.now()}`
  for (let run = 0; run < 2; run++) await bench.tell('run', { area: 'vista', caseKey: word, events })
  const page = await open(bench, context, '/runs?rows=case', ['operator'])
  const fold = main(page).getByRole('row').filter({ hasText: word }).first().getByRole('button', { name: /2 runs/ })
  await fold.press('Enter')
  const inner = main(page).getByRole('row').filter({ hasText: word }).first().locator('xpath=following-sibling::*[position() < 3]').getByRole('link')
  await expect(inner).toHaveCount(2)
  const second = await inner.nth(1).getAttribute('href')
  await inner.nth(1).press('Enter')
  await expect(page).toHaveURL(new RegExp(`${second}$`))
  await page.goBack()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await expect(inner.nth(1)).toBeFocused()
  await page.reload()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')

  // another choice of the same page, and back: the keyboard is at what was pressed
  const byTalk = main(page).getByRole('link', { name: 'By conversation' })
  await byTalk.press('Enter')
  await expect(page).toHaveURL(/rows=conversation/)
  await page.goBack()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await expect(byTalk).toBeFocused()
  // whoever comes by a link finds the page as it begins
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview', exact: true }).click()
  await page.goto(`${bench.address}/areas/vista/runs?rows=case`)
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
})

test('what was unfolded on the overview is so after a look at what stands below it, and what was closed again is closed', async ({ bench, context }) => {
  const page = await open(bench, context, '', ['administrator'], 'echo')
  const fold = main(page).locator('details').filter({ hasText: /^Show all \d+ parts/ })
  const below = main(page).getByRole('link', { name: 'See all new parts, and turn them on and off' })
  const thereAndBack = async () => {
    await below.press('Enter')
    await expect(page).toHaveURL(/new-parts$/)
    await page.goBack()
    await expect(below).toBeFocused()
  }
  await fold.locator('summary').press('Enter')
  await thereAndBack()
  await expect(fold).toHaveAttribute('open', '')
  await fold.locator('summary').press('Enter')
  await thereAndBack()
  await expect(fold).not.toHaveAttribute('open', '')
})
