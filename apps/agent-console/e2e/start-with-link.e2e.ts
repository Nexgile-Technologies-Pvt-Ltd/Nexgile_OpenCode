/** A file that is too large to come here is handed in by a link (#2175): from the form of a start and in a conversation, and an administrator says on the page "Files" from where. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { mkdir, truncate, writeFile } from 'node:fs/promises'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'
import { atWork } from './support/work.ts'

const FIELDS = `    measurements: { type: string, format: file, title: Measurements, types: [text/csv], max_bytes: 104857600 }
    letter: { type: string, format: file, title: Letter, max_bytes: 1048576 }
`
const FORM = { triggers: '- { id: desk, kind: manual, title: At the desk }', more: FIELDS, needs: 'order', testInput: { order: 'A-1' }, about: 'Looks at the measurements of a hall.' }

async function open(bench: Bench, context: BrowserContext, area: string, roles = ['operator']): Promise<Page> {
  await bench.tell('starts', { area, ...FORM })
  await bench.tell('store', {})
  await bench.signInAs(context, 'Mia', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/starts/orders.returns.desk`)
  await settled(page)
  return page
}
const field = (page: Page, name: string): Locator => page.getByRole('group', { name: new RegExp(`^${name}`) })
const inset = (page: Page, of: string): Locator => page.getByRole('group', { name: `Link to a file ${of}` })
const path = (page: Page, of = 'Measurements'): Locator => inset(page, of).getByLabel('Where it lies there')
const take = async (page: Page, words: string, of = 'Measurements'): Promise<void> => {
  await path(page, of).fill(words)
  await inset(page, of).getByRole('button', { name: 'Take it' }).click()
}

test('a table of 3 GB: the page leads from the file that is too large to the link, says what is wrong with one, and the run begins while the table stays where it is', async ({ context, bench }, info) => {
  await listen(context)
  const page = await open(bench, context, 'theodolite')
  const large = info.outputPath('measurements of the hall.csv')
  await mkdir(info.outputDir, { recursive: true })
  await writeFile(large, 'row;place;value\n').then(() => truncate(large, 412_000_000))
  await expect(field(page, 'Measurements').getByRole('button', { name: 'Hand in a link: Measurements' })).toBeVisible()
  await expect(inset(page, 'Measurements')).toHaveCount(0)
  await field(page, 'Measurements').locator('[data-chooser]').setInputFiles(large)
  await expect(field(page, 'Measurements').getByRole('listitem')).toContainText('This file has 412.0 MB. This area takes up to 50 MB for a file. Hand in a link to it instead.')
  // whoever has read that need not look for the other way
  await expect(inset(page, 'Measurements').getByRole('combobox', { name: 'System' })).toHaveValue('plans')
  await expectAccessible(page)

  await inset(page, 'Measurements').getByRole('button', { name: 'Take it' }).click()
  await expect(path(page)).toBeFocused()
  await expect(path(page)).toHaveAccessibleDescription(/^Write where the file lies, such as Hall 2\/measurements\.csv\./)
  await take(page, 'Hall 3/measurements.csv')
  await expect(inset(page, 'Measurements')).toContainText('Nothing lies there, or this area may not see it. Look at the folder and the name.')
  await expect(path(page)).toHaveValue('Hall 3/measurements.csv')
  await expect(path(page)).toBeFocused()
  await take(page, '../wages.csv')
  await expect(inset(page, 'Measurements')).toContainText('This file lies outside of the folder from which this area takes files.')
  // the letter may be no larger than a megabyte, and a link gets around nothing
  // the button is gone, and the keyboard is where the person goes on
  await field(page, 'Letter').getByRole('button', { name: 'Hand in a link: Letter' }).press('Enter')
  await expect(path(page, 'Letter')).toBeFocused()
  await take(page, 'Hall 2/measurements.csv', 'Letter')
  await expect(field(page, 'Letter').getByRole('listitem')).toContainText('This file has 3.2 GB. At most 1 MB are taken here.')
  await field(page, 'Letter').getByRole('button', { name: 'Take out “measurements.csv”' }).click()
  await take(page, 'letter.txt', 'Letter')
  // a small one comes in as a copy, and somebody looks for viruses in it
  await expect(field(page, 'Letter').getByRole('listitem')).toContainText('No virus found')

  // with the keyboard alone, and the store has given nothing but a few beginnings
  const before = (await bench.tell('store', {})).sent
  await path(page).fill('Hall 2/measurements.csv')
  await path(page).press('Enter')
  const row = field(page, 'Measurements').getByRole('listitem')
  await expect(row).toContainText('Stays in Store · Plans. Only the parts that are needed are read.')
  await expect(row).toContainText('3.2 GB · CSV file')
  await expect(page).toHaveURL(/\/starts\/orders\.returns\.desk$/)
  await expect(row.getByRole('button', { name: 'Take out “measurements.csv”' })).toBeFocused()
  await expect(inset(page, 'Measurements')).toHaveCount(0)
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toContain('Nothing lies there, or this area may not see it. Look at the folder and the name.')
  await expectAccessible(page)
  await fits(page)

  await page.getByLabel('order').fill('L-1')
  await page.getByRole('button', { name: 'Start the run' }).click()
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('main')).toContainText('The run began with a link to a file that stays in “Store · Plans”: CSV file, 3.2 GB. “Store · Plans” looks for viruses itself.')
  await expect(page.getByRole('main')).toContainText('The run began with a file from “Store · Plans”')
  await page.goto(`${page.url()}/files`)
  await page.getByRole('link', { name: /measurements\.csv/ }).click()
  const shown = page.getByRole('region', { name: 'measurements.csv', exact: true })
  await expect(shown).toContainText('Stays in Store · Plans')
  await expect(shown.getByRole('link', { name: 'Save' })).toHaveCount(0)
  await expect(shown.getByRole('row').nth(1)).toContainText('row')
  await expect(shown).toContainText(/The first \d+ rows/)
  expect((await bench.tell('store', {})).sent - before).toBeLessThan(20_000_000)
  await expectAccessible(page)

  // in the list of all files too: it takes no room here, and nobody saves it from here
  await page.goto(`${bench.address}/areas/theodolite/files`)
  const listed = page.getByRole('row').filter({ hasText: 'measurements.csv' })
  await expect(listed).toContainText('Stays in Store · Plans')
  await listed.getByRole('checkbox').check()
  await expect(page.getByRole('main')).toContainText('1 of the files stays in another system, so they cannot be downloaded together.')
})

test('while the store is away, the page says so and keeps what was written, and the next press takes the file', async ({ context, bench }) => {
  const page = await open(bench, context, 'theodolite')
  await field(page, 'Measurements').getByRole('button', { name: 'Hand in a link: Measurements' }).click()
  await bench.tell('store', { silent: 12 })
  await take(page, 'Hall 2/measurements.csv')
  await expect(inset(page, 'Measurements')).toContainText('This system gives no answer now. Try again in a minute.', { timeout: 30_000 })
  await expect(path(page)).toHaveValue('Hall 2/measurements.csv')
  await bench.tell('store', {})
  // the Runtime takes it, and its answer is lost on the way
  await page.route('**/files/links', async (route) => {
    await route.fetch()
    await route.abort('connectionreset')
  }, { times: 1 })
  await inset(page, 'Measurements').getByRole('button', { name: 'Take it' }).click()
  await expect(inset(page, 'Measurements')).toContainText('The file was not taken. Try again.')
  await expect(field(page, 'Measurements').getByRole('listitem')).toHaveCount(0)
  await inset(page, 'Measurements').getByRole('button', { name: 'Take it' }).click()
  await expect(field(page, 'Measurements').getByRole('listitem')).toContainText('Stays in Store · Plans')
})

test('an administrator says from where links are taken, on a phone and in German too; then a person hands one in, and nobody does once it is taken away', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'en-GB' })
  await listen(context)
  const page = await open(bench, context, 'gravel', ['administrator', 'operator'])
  await expect(field(page, 'Measurements').getByRole('button', { name: /Hand in a link/ })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/gravel/files`)
  const card = page.getByRole('region', { name: 'Larger files by a link' })
  await expect(card).toContainText('This area knows no such system yet.')
  await card.getByRole('button', { name: 'Add a system' }).click()
  const dialog = page.getByRole('dialog', { name: 'Take links to files from a system' })
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog.getByLabel('Name for people')).toBeFocused()
  await expect(dialog).toContainText('Say what people call it.')
  await dialog.getByLabel('Name for people').fill('Store · Plans')
  await dialog.getByLabel('Connection').selectOption('plans')
  await dialog.getByLabel('Folder (optional)').fill('plans')
  await dialog.getByLabel('Reason, for the record').fill('Halls are measured with a laser.')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(card.getByRole('listitem').first()).toContainText('Store · Plans')
  await expect(card.getByRole('listitem').first()).toContainText('For programs: store-plans')
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toContain('It is added. People can hand in links to files there within five seconds.')
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/gravel/starts/orders.returns.desk`)
  await field(page, 'Measurements').getByRole('button', { name: 'Hand in a link: Measurements' }).click()
  await take(page, 'Hall 2/measurements.csv')
  await expect(field(page, 'Measurements').getByRole('listitem')).toContainText('Stays in Store · Plans')

  await page.goto(`${bench.address}/areas/gravel/files`)
  await card.getByRole('button', { name: 'Take away' }).click()
  const away = page.getByRole('dialog', { name: 'Take no links from “Store · Plans” any more?' })
  await expect(away).toContainText('A run that has begun with a file that stays there cannot read it any more.')
  await away.getByLabel('Reason, for the record').fill('The plans have moved.')
  await away.getByRole('button', { name: 'Take it away' }).click()
  await expect(card).toContainText('This area knows no such system yet.')
  await page.goto(`${bench.address}/areas/gravel/starts/orders.returns.desk`)
  await settled(page)
  await expect(field(page, 'Measurements').getByRole('button', { name: /Hand in a link/ })).toHaveCount(0)

  // made once more, it has a name of its own: the history of the first one is not its history. Then another folder needs a second administrator
  await page.goto(`${bench.address}/areas/gravel/files`)
  await card.getByRole('button', { name: 'Add a system' }).click()
  await dialog.getByLabel('Name for people').fill('Store · Plans')
  await dialog.getByLabel('Connection').selectOption('plans')
  await dialog.getByLabel('Folder (optional)').fill('plans')
  await dialog.getByLabel('Reason, for the record').fill('They are back.')
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(card.getByRole('listitem').first()).toContainText('For programs: store-plans-2')
  await card.getByRole('button', { name: 'Change “Store · Plans”' }).click()
  const changes = page.getByRole('dialog', { name: 'Change “Store · Plans”' })
  await changes.getByLabel('Folder (optional)').fill('')
  await changes.getByLabel('Reason, for the record').fill('Everything there is for everybody.')
  await changes.getByRole('button', { name: 'Save' }).click()
  await expect(card.getByRole('listitem').first()).toContainText('A change of it waits for another administrator.')
  await expect(card.getByRole('listitem').first()).toContainText('Folder: plans')

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE', hasTouch: true, isMobile: true })
  const small = await open(bench, phone, 'gravel', ['administrator', 'operator'])
  await small.getByRole('group', { name: /^Measurements/ }).getByRole('button', { name: 'Link angeben: Measurements' }).tap()
  await expect(small.getByLabel('Wo sie dort liegt')).toBeVisible()
  await fits(small)
  await expectAccessible(small)
  await small.goto(`${bench.address}/areas/gravel/files`)
  await expect(small.getByRole('region', { name: 'Größere Dateien über einen Link' })).toContainText('Für Programme: store-plans-2')
  await fits(small)
  await expectAccessible(small)
  await phone.close()

  await context.close()
})

test('in a conversation, a file comes by its link too', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'en-GB' })
  await bench.tell('store', {})
  const { page } = await atWork(bench, context, { area: 'pithead' })
  await page.getByRole('button', { name: 'Hand in a link' }).click()
  await expect(path(page, 'Files')).toBeFocused()
  await take(page, 'Hall 2/measurements.csv', 'Files')
  await expect(page.getByRole('list', { name: 'Files' }).getByRole('listitem')).toContainText('Stays in Store · Plans')
  await expectAccessible(page)
  await fits(page)
  await page.getByRole('textbox', { name: /^Write to/ }).fill('What is in it?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/)
  const said = page.getByRole('list', { name: 'Messages' }).getByRole('listitem').filter({ hasText: 'What is in it?' }).first()
  await expect(said).toContainText('measurements.csv')
  await expect(said).toContainText('Stays in Store · Plans')
  await expect(said.getByRole('link', { name: /measurements/ })).toHaveCount(0)
  await context.close()
})
