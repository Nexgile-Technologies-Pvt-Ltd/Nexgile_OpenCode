/** The maker of a model puts another one behind the same name (#2215): the page "Models" says since when and whose tests have to run again, the page "Problems" says it too, and one press takes the name that stays. */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page) => page.getByRole('main')
const role = (page: Page) => main(page).getByRole('region', { name: 'Role “main”', exact: true })
const row = (page: Page, number: number) => role(page).getByRole('list', { name: /^Models of the role/ }).locator(':scope > li').nth(number - 1)
const [OLD, NEW] = ['grand-5-20260801', 'grand-5-20261215']

test('another model answers behind the name of the settings, and an administrator takes the name that stays', async ({ context, bench }) => {
  test.setTimeout(120_000)
  await bench.tell('testedBookings', { area: 'vintage', models: ['grand-5'], version: OLD })
  await bench.tell('answersAs', { model: 'grand-5', version: OLD })
  await bench.signInAs(context, 'Adam Admin', { vintage: ['administrator', 'operator'] })
  const page = await context.newPage()
  const models = `${bench.address}/areas/vintage/models`
  const testAll = async () => {
    await role(page).getByRole('button', { name: 'Test all' }).click()
    await expect(page.getByRole('status').first()).toContainText('The tests are over: 2 of 2 are good.')
  }
  await page.goto(models)
  await expect(role(page)).not.toContainText('Answers as')
  await testAll()
  await expect(row(page, 1)).toContainText(`Answers as ${OLD}.`)
  // a deployment in Azure moves on by a setting there, and no name stays
  await expect(row(page, 2)).toContainText('This deployment can move on to another version')
  await expect(role(page)).not.toContainText('another model answered behind this name')

  await bench.tell('answersAs', { model: 'grand-5', version: NEW })
  await testAll()
  await expect(row(page, 1)).toContainText(new RegExp(`Another model answers behind this name since .+: ${NEW}\\. Before, it was ${OLD}\\.`))
  await expect(role(page)).toContainText(new RegExp(`Its tests have to run again: on .+ another model answered behind this name, ${OLD}\\.`))
  await expectAccessible(page)
  await fits(page)

  // whoever looks after the area reads it there
  await page.goto(`${bench.address}/areas/vintage/problems`)
  await expect(main(page)).toContainText('Another model answers behind the same name')
  await expect(main(page)).toContainText(`The model "grand-5" of the connection "claude" answers as "${NEW}" since`)
  await expectAccessible(page)

  await page.goto(models)
  await row(page, 1).getByText('This name can move on to another model').press('Enter')
  await expect(row(page, 1)).toContainText(`The name ${NEW} always means the model that answers now.`)
  await expectAccessible(page)
  await row(page, 1).getByRole('button', { name: `Use ${NEW}` }).press('Enter')
  await expect(row(page, 1).getByRole('button')).toBeFocused()
  await expect(page.getByRole('status').first()).toContainText(`${NEW} stands in the list now, in place of grand-5. Save it to work with it.`)
  await expect(row(page, 1)).not.toContainText('can move on')
  await role(page).getByRole('button', { name: 'Save' }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('We say when the model changes')
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await expect(row(page, 1)).toContainText(NEW)
  await expect(row(page, 1)).not.toContainText('can move on')
})

test('the work of an agent gets worse from the day on which another model answers, and the page "Quality" says so in place of a release', async ({ context, bench }) => {
  test.setTimeout(120_000)
  const area = 'reprise'
  await bench.tell('service', { area, version: '1.7.0', ago: 40 })
  const scores = [4.5, 4.6, 4.4, 4.5, 4.5, 4.4, 4.5, 3.7, 3.7, 3.6, 3.8, 3.7, 3.6, 3.8]
  await bench.tell('scores', { area, days: scores.map((average, i) => ({ ago: 14 - i, agent: 'help-desk', version: '1.7.0', runs: 59, judged: 5, average, low: average < 4 ? 2 : 0 })) })
  for (const [version, ago] of [['made-up-2026-08-01', 40], ['made-up-2026-12-15', 7]]) await bench.tell('answeredAs', { area, connection: 'letters', model: 'made-up', version, ago })
  await bench.tell('look', { area })

  await bench.signInAs(context, 'Adam Admin', { [area]: ['administrator', 'operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/quality/service/help-desk`)
  const chart = main(page).getByRole('region', { name: 'Help desk: score by day' })
  await expect(chart).toContainText('since made-up-2026-12-15 answers behind the name made-up')
  await expect(chart).not.toContainText('since release')
  await expect(chart.locator('[data-model-line]')).toHaveCount(1)
  await expect(chart.getByText('other model: made-up').filter({ visible: true })).toHaveCount(1)
  await expect(chart.locator('[data-model-changes]')).toContainText(/Another model answers behind the name made-up: made-up-2026-12-15, and made-up-2026-08-01 before\. Nobody here has changed anything\./)
  await chart.locator('[data-day]').nth(7).hover()
  await expect(chart.getByRole('img')).toContainText('made-up is made-up-2026-12-15 from here on')
  await page.mouse.move(0, 0)
  await chart.getByText('The same as a table').press('Enter')
  await expect(chart.getByRole('region', { name: 'The same as a table' }).getByText('made-up is made-up-2026-12-15 from here on')).toHaveCount(1)
  await chart.getByText('The same as a table').press('Enter')
  await expectAccessible(page)
  await fits(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await fits(page)
  await expectAccessible(page)
  await chart.getByRole('link', { name: 'To the models' }).click()
  await expect(page).toHaveURL(/\/models$/)

  await page.goto(`${bench.address}/areas/${area}/problems`)
  await expect(main(page)).toContainText('The work of an agent got worse')
  await expect(main(page)).toContainText('Since that day another model answers behind the same name: "made-up" was "made-up-2026-08-01"')
})
