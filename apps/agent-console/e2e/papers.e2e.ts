/**
 * The scan of a pile holds five invoices, and an agent took the amount of one and the account of the next (#2215): whoever is asked reads above the buttons
 * which value stands on which pages. Where all of it stands in one of them, its page stands above the file. Whoever checks the case afterwards reads in its
 * list of files with how many of them nothing was done, and which pages those are.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'almanac'
const PILE = ['RE-2027-0811', 'RE-2027-0812', 'RE-2027-0813', 'RE-2027-0814', 'RE-2027-0815'].map((number) => ['Lamp House Ltd', `Invoice no. ${number}`])
const INPUT = { number: 'RE-2027-0811', amount: '1190.00', account: 'DE02 1203 0000 0000 2020 51' }

test('whoever is asked reads which value is out of which invoice of the pile, and on which page all of it stands', async ({ context, bench }) => {
  const role = `payers-${crypto.randomUUID().slice(0, 8)}`
  const pile = await bench.tell('files', { area: AREA, files: [{ name: 'post-of-monday.pdf', lines: PILE }] })
  const ask = { area: AREA, run: pile.run, role, input: INPUT, amount: null, limits: [], agent: 'clerk', because: null }
  const papers = { file: pile.files[0], documents: 5 }
  const mixed = await bench.tell('ask', { ...ask, title: 'Pay RE-2027-0811', askedBy: 'papers-check', papers: { ...papers, isMixed: true, parts: [{ from: 1, to: 1, paths: ['/number', '/amount'] }, { from: 2, to: 2, paths: ['/account'] }] } })
  const whole = await bench.tell('ask', { ...ask, title: 'Pay RE-2027-0812', requestKey: 'pay/2', input: { ...INPUT, number: 'RE-2027-0812' }, askedBy: 'action:pay', papers: { ...papers, isMixed: false, parts: [{ from: 2, to: 3, paths: ['/number', '/amount', '/account'] }] } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${mixed.id}`)
  const title = main.getByText('Its values stand in several documents of one scan', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('“post-of-monday.pdf” holds 5 documents, one behind the other. This request takes its values from 2 of them:')).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: /^Page \d/ })).toHaveText(['Page 1: number, amount', 'Page 2: account'])
  await expect(main.getByText('Otherwise say no and write which of them is meant.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Its values stand in several documents of one scan, so a person looks first.')
  expect((await title.boundingBox())!.y).toBeLessThan((await main.getByRole('button', { name: 'No, with a reason' }).boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Die Werte stehen in mehreren Dokumenten eines Scans', { exact: true })).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: /^Seite \d/ })).toHaveText(['Seite 1: number, amount', 'Seite 2: account'])
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  // all of it stands in one: nothing warns, and above the file stands its page
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${whole.id}`)
  await expect(main.getByText('What this request says stands on pages 2 to 3 of “post-of-monday.pdf”. 5 documents lie in this file, one behind the other.')).toBeVisible()
  await expect(title).toHaveCount(0)
  await fits(page)
})

test('whoever checks the case sees with which invoices of the pile nothing was done, and opens them', async ({ context, bench }) => {
  const pile = await bench.tell('files', { area: AREA, files: [{ name: 'post-of-monday.pdf', lines: PILE, booked: [1, 3, 4], read: { why: null, holds: [{ what: 'pages', count: 5 }, { what: 'documents', count: 5 }], noticed: [] } }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['operator'] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/runs/${pile.run}/files`)
  await expect(main.getByRole('link', { name: 'post-of-monday.pdf' })).toContainText('5 pages, 5 documents, one behind the other · nothing was done yet with 2 of them')
  await expect(main.getByText('No action took anything out of 2 documents in this file yet:')).toBeVisible()
  await main.getByRole('button', { name: 'Page 5', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/files/${pile.files[0]}/5$`))
  await expect(main.getByRole('button', { name: 'Page 2', exact: true })).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Aus 2 Dokumenten in dieser Datei hat noch keine Aktion etwas genommen:')).toBeVisible()
  await fits(page)
})
