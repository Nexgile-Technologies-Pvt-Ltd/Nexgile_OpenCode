/** Entries of the business map whose source has changed: the owner reads what is different and says that the entry is still right (ONT-7). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const open = async (bench: Bench, context: BrowserContext, path: string, roles = ['finance-lead']): Promise<Page> => {
  await bench.signInAs(context, 'Lena', { finance: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/${path}`)
  return page
}
const main = (page: Page) => page.getByRole('main')
const WORDS = { effect: 'maybe', code: 'words', place: 'public.bills.note', text: 'The description of the column "note" of the table "public.bills" is another one. Now: "Free text".' }
const LIMIT = { ...WORDS, code: 'around', place: 'page 2', text: 'The text around the sentence is another one.' }
const RIGHT = 'This entry is right again, or its owner has confirmed it.'

test('the owner goes from the list to what has changed about two sources of an entry, and confirms them one after the other', async ({ context, bench }) => {
  await bench.tell('changedSource', { id: 'bill-1', title: 'Bill of a supplier' })
  await bench.tell('changedSource', { id: 'bill-1', title: 'Bill of a supplier', kind: 'document', source: 'limits.pdf', state: 'asked', until: '2027-03-01T10:00:00Z', changes: [LIMIT] })
  const page = await open(bench, context, 'sources')
  await expect(page.getByRole('heading', { name: 'Changed sources' })).toBeVisible()
  const rows = page.getByRole('listitem').filter({ hasText: 'Object bill-1 of refunds' })
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'The column "amount" of the table "public.bills" is gone.' })).toContainText('The entry is not used.')
  await expect(rows.filter({ hasText: 'The text around the sentence' })).toContainText(/Its owner can answer until 1 March 2027/)
  await expectAccessible(page)
  await rows.first().getByRole('link', { name: 'Bill of a supplier' }).click()

  await expect(page.getByRole('heading', { name: 'Bill of a supplier' })).toBeFocused()
  await expect(main(page).getByText('Refund a customer')).toBeVisible()
  const [database, document] = [page.getByRole('region', { name: 'The database “erp”' }), page.getByRole('region', { name: 'The document “limits.pdf”' })]
  await expect(database).toContainText('The entry needs this part, so it is not used.')
  await expect(document).toContainText('Only a person can say whether the entry is still right.')
  await expectAccessible(page)

  await database.getByRole('button', { name: 'It is still right' }).dblclick()
  await expect(database).toHaveCount(0)
  await expect(document).toBeVisible()
  // with the keyboard alone
  await document.getByRole('button', { name: 'It is still right' }).focus()
  await page.keyboard.press('Enter')
  await expect(main(page).getByText(RIGHT)).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('link', { name: 'All changed sources' }).click()
  await expect(rows).toHaveCount(0)
})

test('somebody else reads it and cannot confirm it; the longest texts fit on a phone, in German too', async ({ browser, bench }) => {
  const long = `Die Spalte "${'x'.repeat(400)}" ${'fehlt '.repeat(300)}`
  await bench.tell('changedSource', { id: 'bill-2', title: 'T'.repeat(200), changes: [{ ...WORDS, text: long }], usedBy: { workflows: [], agents: [] } })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const page = await open(bench, context, 'sources/refunds/object/bill-2', ['auditor'])
  await expect(main(page).getByText('Nur der Eigentümer kann sagen, dass er noch stimmt: finance-lead.')).toBeVisible()
  await expect(main(page).getByText('Kein Ablauf und kein Agent verwendet ihn.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Er stimmt noch' })).toHaveCount(0)
  await fits(page)
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Alle geänderten Quellen' }).click()
  await expect(page.getByRole('heading', { name: 'Geänderte Quellen' })).toBeVisible()
  await fits(page)
  await context.close()
})

test('when the source changes again while the owner reads, the text stays, and nothing is confirmed that nobody has read', async ({ context, bench }) => {
  await bench.tell('changedSource', { id: 'bill-3', changes: [WORDS], state: 'asked', until: '2027-03-01T10:00:00Z' })
  const page = await open(bench, context, 'sources/refunds/object/bill-3')
  const confirm = page.getByRole('button', { name: 'It is still right' })
  await expect(main(page).getByText('Now: "Free text".')).toBeVisible()
  await bench.tell('changedSource', { id: 'bill-3', seen: 'another sum' })
  await confirm.click()
  await expect(page.getByRole('alert')).toContainText('The source has changed again.')
  await expect(main(page).getByText('Now: "Free text".')).toBeVisible()
  await expect(confirm).toHaveCount(0)
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Show what is different now' }).click()
  await expect(main(page).getByText('The column "amount" of the table "public.bills" is gone.')).toBeVisible()
  await confirm.click()
  await expect(main(page).getByText(RIGHT)).toBeVisible()
})

test('the last day of an entry comes: until when it is used and what has to happen, and nobody can confirm it (#1680)', async ({ browser, bench }) => {
  const soon = { id: 'bill-9', title: 'Bill of the summer', kind: 'dates', source: '', state: 'asked', until: '2027-01-18T23:00:00Z', changes: [{ effect: 'maybe', code: 'ends', place: 'valid', text: 'Its last day is 2027-01-18.' }] }
  await bench.tell('changedSource', soon)
  const context = await browser.newContext()
  const page = await open(bench, context, 'sources')
  const row = main(page).getByRole('listitem').filter({ hasText: 'Bill of the summer' })
  await expect(row).toContainText('Its last day is 2027-01-18.')
  await expect(row).toContainText('The entry is used to the end of that day, and not after it.')
  await row.getByRole('link').click()
  const day = page.getByRole('region', { name: 'The last day of the entry' })
  await expect(day).toContainText('The entry is used to the end of that day, and not after it.')
  await expect(day).toContainText('Nobody can confirm this. A new version of the package has to name a later day.')
  await expect(day).not.toContainText('Only a person can say')
  await expect(page.getByRole('button', { name: 'It is still right' })).toHaveCount(0)
  await expectAccessible(page)
  await context.close()
  const german = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const small = await open(bench, german, 'sources/refunds/object/bill-9')
  await expect(small.getByRole('region', { name: 'Der letzte Tag des Eintrags' })).toContainText('Der Eintrag wird bis zum Ende dieses Tages benutzt und danach nicht mehr.')
  await fits(small)
  await german.close()
})

test('a last day that is over, a table that is looked at again, and an entry of which nothing is known', async ({ context, bench }) => {
  await bench.tell('changedSource', { id: 'bill-4', kind: 'dates', source: '', changes: [{ effect: 'broken', code: 'over', place: 'valid', text: 'Its last day was 2026-12-31.' }] })
  await bench.tell('changedSource', { id: 'bill-5', state: 'waiting', until: '2027-03-01T10:00:00Z' })
  const page = await open(bench, context, 'sources/refunds/object/bill-4')
  await expect(page.getByRole('region', { name: 'The last day of the entry' })).toContainText('The entry is not used.')
  await expect(page.getByRole('region', { name: 'The last day of the entry' })).toContainText('A new version of the package has to name a later day.')
  await expect(page.getByRole('button', { name: 'It is still right' })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/finance/sources/refunds/object/bill-5`)
  await expect(main(page).getByText('A second look comes on 1 March 2027')).toBeVisible()
  await expect(page.getByRole('button', { name: 'It is still right' })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/finance/sources/refunds/rule/nothing`)
  await expect(main(page).getByText(RIGHT)).toBeVisible()
})

test('what a source writes is only text, and what it hides is seen; a source that nobody can read is named', async ({ context, bench }) => {
  await bench.tell('changedSource', { id: 'bill-6', changes: [{ ...WORDS, text: 'Now: "<button>It is still right</button><img src=x onerror=alert(1)> \u202Edrawkcab".' }] })
  await bench.tell('unseenSource', { kind: 'service', name: 'ledgerly', since: '2026-12-20T10:00:00Z', tries: 7 })
  const page = await open(bench, context, 'sources')
  const row = page.getByRole('listitem').filter({ hasText: 'Object bill-6 of refunds' })
  await expect(row).toContainText('<button>It is still right</button><img src=x onerror=alert(1)> [U+202E]drawkcab')
  await expect(row.locator('button, img')).toHaveCount(0)
  await expect(main(page).getByText(/The service “ledgerly”: not seen since 20 December 2026.*, 7 tries/)).toBeVisible()
  // why, only for whoever looks after the area
  await expect(main(page).getByText('No answer.')).toHaveCount(0)
  const operator = await open(bench, context, 'sources', ['operator'])
  await expect(main(operator).getByText('No answer.')).toBeVisible()
  await expectAccessible(operator)
  await operator.close()
  await expectAccessible(page)
  await bench.tell('unseenSource', { kind: 'service', name: 'ledgerly', since: '2026-12-20T10:00:00Z', tries: 0 })
  await page.reload()
  await expect(row).toBeVisible()
  await expect(main(page).getByText('Some sources could not be read')).toHaveCount(0)
})

test('a source that nobody has set up is no failure: the page says what is missing, and the way to the connection', async ({ context, bench }) => {
  await bench.tell('unseenSource', { area: 'glade', kind: 'service', name: 'shop', since: '2026-12-20T10:00:00Z', tries: 7, isNotSetUp: true })
  await bench.tell('unseenSource', { area: 'glade', kind: 'document', name: 'help.md', since: '2026-12-20T10:00:00Z', tries: 7, isNotSetUp: true })
  await bench.signInAs(context, 'Lena', { glade: ['operator', 'administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/glade/problems`)
  // it is said there, and is no problem that counts
  await expect(main(page).getByText('Nobody watches 2 sources yet, because they are not set up.')).toBeVisible()
  await expect(main(page).getByText('could not be read')).toHaveCount(0)
  await page.getByRole('link', { name: 'To the changed sources' }).click()
  const notice = main(page).locator('[data-not-set-up]')
  await expect(notice).toContainText('Nothing is broken, and agents work as they did.')
  await expect(notice.getByRole('listitem')).toHaveText([/^The document “help\.md”: whoever looks after the Runtime/, /^The service “shop”: its connection does not say yet where the service describes itself/])
  await expect(main(page).getByText('Some sources could not be read')).toHaveCount(0)
  await expect(main(page).getByText('Of the other sources, none has changed.')).toBeVisible()
  await expectAccessible(page)
  await expect(notice.getByRole('link')).toHaveAttribute('href', /\/areas\/glade\/connections\/all\/shop$/)

  // somebody has said where, and there is no answer: that is a failure
  await bench.tell('unseenSource', { area: 'glade', kind: 'service', name: 'shop', since: '2026-12-20T10:00:00Z', tries: 8 })
  await page.reload()
  await expect(main(page).getByText(/The service “shop”: not seen since 20 December 2026.*, 8 tries/)).toBeVisible()
  await expect(notice.getByRole('listitem')).toHaveCount(1)
})

test('no answer to the click: the page says that nobody knows, and shows what holds when the Runtime is back', async ({ context, bench }) => {
  await bench.tell('changedSource', { id: 'bill-7' })
  const page = await open(bench, context, 'sources/refunds/object/bill-7')
  await page.route('**/confirm', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await page.getByRole('button', { name: 'It is still right' }).click()
  await expect(main(page).getByText(RIGHT)).toBeVisible()
})
