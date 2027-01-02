/**
 * An area whose works council does not want that anybody sees what one person has used (docs/agents/single-people.md): an administrator switches it off in the
 * settings, and the pages say what they do not show any more, in place of numbers.
 */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page): Locator => page.getByRole('main')
const AREA = 'discretion'

test('with the switch off, nobody counts the runs of one person, reads who used the most, or sees at what time somebody was here', async ({ bench, context }) => {
  const { id } = await bench.signInAs(context, 'Anna Admin', { [AREA]: ['administrator', 'operator'] })
  await bench.tell('bookings', { area: AREA })
  const mia = (await bench.tell('person', { name: 'Mia Member', roles: { [AREA]: ['operator'] } })).id
  for (let n = 0; n < 3; n++) await bench.tell('run', { area: AREA, startedBy: { kind: 'person', id: n < 2 ? mia : id } })
  const change = (name: string, value: object) => bench.tell('settings', { area: AREA, by: id, changes: [{ name, value, reason: 'The works council asks for it' }] })
  await change('budgets.each-month', { for: 'person', per: 'month', money: '5', atEnd: 'wait' })
  await bench.tell('book', { area: AREA, person: mia })

  const page = await context.newPage()
  const at = (path: string) => page.goto(`${bench.address}/areas/${AREA}/${path}`)
  const ofMia = `runs?time=all&who=person:${mia}`
  const limit = main(page).getByRole('region', { name: 'Limits', exact: true })
  const openLimit = async () => {
    await at('limits')
    await limit.getByRole('button', { name: 'Each person' }).click()
  }

  await at(ofMia)
  await expect(main(page).getByText('3 of 4 runs', { exact: true })).toBeVisible()
  await openLimit()
  await expect(limit).toContainText('Mia Member')
  await at('access')
  await expect(main(page).getByText(/^Last here on .*\d:\d\d$/).first()).toBeVisible()

  await change('usage', { byPerson: false })
  await expect(async () => {
    await at(ofMia)
    await expect(main(page).getByText('This area does not say what one person has used. The list finds the runs of a person, and nobody counts them or saves them as a file.')).toBeVisible({ timeout: 3_000 })
  }).toPass()
  // whoever helps a colleague still finds their runs
  await expect(main(page).getByRole('table', { name: 'Runs' }).getByRole('rowheader')).toHaveCount(3)
  await expect(main(page).getByText(/^3 of/)).toHaveCount(0)
  await expectAccessible(page)
  await fits(page)

  await openLimit()
  await expect(limit.getByRole('row').filter({ hasText: 'Each person' })).toContainText('1 person has used something')
  await expect(limit).toContainText('1 person has used something. Who it is stands here only when the limit holds them back.')
  await expect(limit).not.toContainText('Mia Member')
  await at('access')
  await expect(main(page).getByText(/Last here/).first()).toBeVisible()
  await expect(main(page).getByText(/^Last here on .*\d:\d\d$/)).toHaveCount(0)
  await expectAccessible(page)
})
