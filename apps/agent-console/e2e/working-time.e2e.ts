/** When people of an area work (#2215): an administrator says it on the page "Access", and a question says that only working days count. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'

const part = (page: Page, name = 'When people work'): Locator => page.getByRole('region', { name, exact: true })
const day = (page: Page, name: string): Locator => part(page).getByRole('listitem').filter({ has: page.getByRole('switch', { name, exact: true }) })
async function save(page: Page, reason: string): Promise<Locator> {
  await part(page).getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill(reason)
  return dialog
}

test('an administrator says on which days and in which hours people work, and what is asked next goes by it', async ({ page, context, bench, browser }) => {
  await bench.signInAs(context, 'Ada of the workweek', { workweek: ['administrator', 'approver'] })
  const before = await bench.tell('question', { area: 'workweek', ours: true })
  await page.goto(`${bench.address}/areas/workweek/access`)
  await expect(part(page)).toContainText('Nobody has said when people of this area work.')
  await expect(part(page).getByRole('listitem')).toHaveCount(0)
  await part(page).getByRole('switch', { name: 'Say when people of this area work' }).click()
  // the usual week stands there, for whoever only says that it holds
  await expect(part(page).getByRole('listitem')).toHaveCount(7)
  await expect(day(page, 'Monday').getByLabel('Monday, from')).toHaveValue('09:00')
  await expect(day(page, 'Sunday')).toContainText('Free')
  await expect(part(page)).toContainText('By the clock of Tokyo.')
  await expectAccessible(page)

  // what cannot be saved says why, and the first field of it has the focus
  await day(page, 'Monday').getByLabel('Monday, until').fill('')
  await day(page, 'Friday').getByLabel('Friday, until').fill('09:00')
  await part(page).getByRole('switch', { name: 'Free on public holidays of' }).click()
  await part(page).getByRole('switch', { name: 'Free on other days, on which the company is closed' }).click()
  await part(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const words of ['Say from when and until when.', 'It ends when it begins.', 'Choose the country and the region.', 'Add a day, or switch this off.']) await expect(part(page)).toContainText(words)
  await expect(day(page, 'Monday').getByLabel('Monday, from')).toBeFocused()
  await expectAccessible(page)

  await day(page, 'Monday').getByLabel('Monday, from').fill('08:00')
  await day(page, 'Monday').getByLabel('Monday, until').fill('16:30')
  await day(page, 'Friday').getByLabel('Friday, until').fill('14:00')
  await day(page, 'Saturday').getByRole('switch').click()
  await day(page, 'Saturday').getByLabel('Saturday, from').fill('22:00')
  await day(page, 'Saturday').getByLabel('Saturday, until').fill('06:00')
  await expect(day(page, 'Saturday')).toContainText('on the next day')
  await part(page).getByLabel('Country and region').selectOption({ label: 'Germany, Berlin' })
  const closed = part(page).getByLabel('A day on which the company is closed')
  await closed.fill('2027-12-24')
  await part(page).getByRole('button', { name: 'Add this day' }).click()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const dialog = await save(page, 'Our people have a weekend')
  for (const line of [
    'Monday: 08:00 to 16:30, before 09:00 to 17:00', 'Friday: 09:00 to 14:00, before 09:00 to 17:00', 'Saturday: 22:00 to 06:00 on the next day, before Free',
    'Public holidays: Germany, Berlin, before none', 'Days on which the company is closed: 24 Dec 2027, before none',
  ]) await expect(dialog.getByRole('listitem').filter({ hasText: line })).toHaveCount(1)
  await expect(dialog).toContainText('What waits for an answer already keeps its time.')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part(page)).toContainText('Saved. It holds for what is asked from now on.')
  await expect(part(page)).toContainText('The next ones: ')
  await page.reload()
  await expect(day(page, 'Monday').getByLabel('Monday, until')).toHaveValue('16:30')
  await expect(part(page).getByLabel('Country and region')).toHaveValue('de-be')
  await expect(part(page)).toContainText('24 Dec 2027')

  // the question of before says nothing about it, and the next one does
  const after = await bench.tell('question', { area: 'workweek', ours: true })
  await page.goto(`${bench.address}/areas/workweek/inbox/${after.id}`)
  await expect(page.getByRole('main')).toContainText('Only working days count.')
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/workweek/inbox/${before.id}`)
  await expect(page.getByRole('main')).toContainText('Which address is right?')
  await expect(page.getByRole('main')).not.toContainText('Only working days count.')

  // the list of changes says it in words, and whoever may change nothing reads it, in their language
  await page.goto(`${bench.address}/areas/workweek/changes`)
  await expect(page.getByRole('main')).toContainText('When people work')
  const theirs = await browser.newContext({ locale: 'de-DE' })
  await bench.signInAs(theirs, 'Otto of the workweek', { workweek: ['auditor'] })
  const otto = await theirs.newPage()
  await otto.goto(`${bench.address}/areas/workweek/access`)
  const read = part(otto, 'Wann gearbeitet wird')
  for (const words of ['Montag', '08:00 bis 16:30', 'Dienstag bis Donnerstag', '22:00 bis 06:00 am nächsten Tag', 'Sonntag', 'Frei', 'Feiertage sind frei: Deutschland, Berlin.', '24.12.2027']) await expect(read).toContainText(words)
  await expect(read.getByRole('switch')).toHaveCount(0)
  await expectAccessible(otto)
  await theirs.close()
})

test('on a telephone, and turned off again', async ({ bench, browser, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'en-GB' })
  await bench.signInAs(context, 'Nina of the night', { nightshift: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/nightshift/access`)
  await part(page).getByRole('switch', { name: 'Say when people of this area work' }).click()
  for (const name of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) await day(page, name).getByRole('switch').click()
  await part(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part(page)).toContainText('Turn on at least one day.')
  await day(page, 'Monday').getByRole('switch').click()
  // the whole day, as the field of a browser can say it
  await day(page, 'Monday').getByLabel('Monday, from').fill('00:00')
  await day(page, 'Monday').getByLabel('Monday, until').fill('00:00')
  await fits(page)
  await expectAccessible(page)
  const dialog = await save(page, 'One day is enough')
  await expect(dialog).toContainText('Monday: All day, before 09:00 to 17:00')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part(page)).toContainText('Saved.')
  await part(page).getByRole('switch', { name: 'Say when people of this area work' }).click()
  const again = await save(page, 'We do not know it')
  await expect(again).toContainText('Nobody has said when people of this area work.')
  await again.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part(page)).toContainText('Saved.')
  await page.reload()
  await expect(part(page)).toContainText('Nobody has said when people of this area work.')
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await context.close()
})

test('where the settings file says it, the page only shows it; and without the part for it there is nothing', async ({ page, context, bench }) => {
  await bench.asWritten('guilder')
  await bench.signInAs(context, 'Tilda of the town hall', { townhall: ['administrator'], guilder: ['administrator'] })
  await page.goto(`${bench.address}/areas/townhall/access`)
  await expect(part(page)).toContainText('Only the settings file of this installation changes this.')
  await expect(part(page)).toContainText('Monday')
  await expect(part(page)).toContainText('Public holidays are free: Germany, Bavaria, with Assumption Day.')
  await expect(part(page)).toContainText('The company is closed: 24 Dec 2027.')
  await expect(part(page).getByRole('switch')).toHaveCount(0)
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/guilder/access`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Values of the cases in traces' })).toBeVisible()
  await expect(part(page)).toHaveCount(0)
})
