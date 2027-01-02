/** Whoever opens something and goes back finds the page as they left it: what was unfolded, and the keyboard at the link that was pressed (END-5). */
import type { BrowserContext, Page } from '@playwright/test'
import { expect, test, type Bench } from './support/bench.ts'
import { BUTTONS } from './support/buttons.ts'

const main = (page: Page) => page.getByRole('main')
async function open(bench: Bench, context: BrowserContext, path: string, roles: string[], area = 'turret'): Promise<Page> {
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}${path}`)
  return page
}

test('the runs of a case stay open, also after a reload, and only there', async ({ bench, context }) => {
  const { releaseId } = await bench.tell('bookings', { area: 'turret', looks: true, pays: true })
  await bench.tell('runsToFind', { area: 'turret', count: 40, release: releaseId })
  const events = [{ type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0.01' }]
  const word = `TWICE-${Date.now()}`
  for (let run = 0; run < 2; run++) await bench.tell('run', { area: 'turret', caseKey: word, events })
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
  await page.goto(`${bench.address}/areas/turret/runs?rows=case`)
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

test('what somebody looks for in a list stays when they come back to it, also from an entry that opens on the same page', async ({ bench, context }) => {
  const page = await open(bench, context, '/connections/ready/microsoft-365', ['administrator'], 'chandlery')
  const actions = main(page).getByRole('table', { name: 'Actions' }).getByRole('link')
  await main(page).getByRole('group', { name: 'Which actions' }).getByRole('button', { name: 'Changes', exact: true }).click()
  await main(page).getByLabel('What it is about').selectOption('Lists in SharePoint')
  await main(page).getByLabel('Find an action').pressSequentially('delete')
  await expect(actions).toHaveText(['Delete an entry of a list'])
  const isThere = async () => {
    await expect(main(page).getByLabel('Find an action')).toHaveValue('delete')
    await expect(main(page).getByLabel('What it is about').locator('option:checked')).toHaveText('Lists in SharePoint')
    await expect(actions).toHaveText(['Delete an entry of a list'])
  }
  const away = () => page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview', exact: true }).click()
  // at once, before the page had a moment to write down what was typed
  await away()
  await page.goBack()
  await isThere()
  // the action opens beside the list, under an address of its own
  await actions.click()
  await expect(page).toHaveURL(/action=/)
  await away()
  await page.goBack()
  await isThere()
  await page.reload()
  await isThere()
  await page.goto(`${bench.address}/areas/chandlery/connections/ready/microsoft-365`)
  await expect(main(page).getByLabel('Find an action')).toHaveValue('')
})

test('the runs that somebody chose to compare are still chosen after a look at the two', async ({ bench, context }) => {
  const { releaseId } = await bench.tell('bookings', { area: 'turret', looks: true, pays: true })
  await bench.tell('runsToFind', { area: 'turret', count: 40, release: releaseId })
  const page = await open(bench, context, '/runs', ['operator'])
  const ticks = main(page).getByRole('checkbox', { name: / to compare it$/ })
  await ticks.nth(0).check()
  await ticks.nth(1).check()
  await main(page).getByRole('link', { name: 'Compare the two' }).click()
  await expect(page).toHaveURL(/runs\/compare\//)
  await page.goBack()
  await expect(main(page).getByText('2 chosen')).toBeVisible()
  await expect(ticks.nth(0)).toBeChecked()
  await expect(ticks.nth(1)).toBeChecked()
})

test('who changed a connection is still unfolded after a look at the settings of before', async ({ bench, context }) => {
  const { page } = await BUTTONS['a service of which something is changed']!.open(bench, context)
  page.on('dialog', (dialog) => void dialog.accept())
  await page.reload()
  const all = main(page).getByRole('button', { name: 'All changes' })
  const values = main(page).getByRole('link', { name: 'The settings before and after' })
  await all.click()
  await values.click()
  await expect(page).toHaveURL(/\/changes\?name=/)
  await page.goBack()
  await expect(all).toHaveAttribute('aria-expanded', 'true')
  await expect(values).toBeFocused()
})
