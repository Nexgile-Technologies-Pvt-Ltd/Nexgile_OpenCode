/** SharePoint and Outlook in depth (#2137) on the page of Microsoft 365: a page, a list, versions, rights and a mail folder, with the made-up account of the area. */
import type { Locator } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'
import { details, done, form, looksRight, main, open, press, told, tries, yes } from './support/tries.ts'

const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
const LIBRARY = 'b!d8aaeff9-f248-486a-adb0-9654574d8bdf'
/** The site or the file is another one in each test, because the tests share the made-up company. */
const own = (name: string): string => `${name} ${Date.now() % 1_000_000}`
/** The lines of a table in a question or an answer, cell by cell. */
const linesOf = async (table: Locator): Promise<string[][]> => Promise.all((await table.locator('tbody tr').all()).map(async (line) => (await line.locator('th, td').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())))

test('a list with its columns and a page about it are made, a person sees the whole page before everybody does, and it is taken back again', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  await open(page, bench, context, 'sites', 'make-list')
  const name = own('Suppliers #1 & 100 % <b>ü</b>')
  // what a column does not need is hidden until somebody wants it
  const first = form(page).locator('[data-field="columns.0"]')
  await expect(first.getByLabel(/^For a choice/)).toHaveCount(0)
  await first.getByRole('button', { name: /more fields that are not needed/ }).press('Enter')
  await expect(first.getByText(/^For a choice/)).toBeVisible()
  // a new row begins with the fields that the others use
  await form(page).getByRole('button', { name: 'Add one to “Its columns”' }).click()
  const third = form(page).locator('[data-field="columns.2"]')
  await expect(third.getByLabel(/^For an amount/)).toBeVisible()
  await expect(third.getByText(/^For a choice/)).toHaveCount(0)
  await form(page).getByRole('button', { name: 'Take out “Its columns 3”' }).click()
  await expect(third).toHaveCount(0)
  const list = await press(page, 'Make a list', { 'Address of the site': FINANCE, Name: name })
  await done(list)
  await expect(list).toContainText(name)
  await looksRight(page)
  const twice = await press(page, 'Make a list', { 'Address of the site': FINANCE, Name: name })
  await expect(twice).toHaveAttribute('data-state', 'failed')

  const title = own('Limits "2027" & more')
  const made = await press(page, 'Make a page', { 'Address of the site': FINANCE, Title: title })
  await done(made)
  const number = await told(made, 'Number of the page')
  const shown = await press(page, 'Publish a page', { 'Address of the site': FINANCE, 'The page': number })
  await expect(shown).toHaveAttribute('data-state', 'waits')
  await expect(shown).toContainText(title)
  await expect(shown).toContainText('Germany')
  await expect(shown).toContainText('120 EUR')
  await looksRight(page)
  await yes(shown)
  const seen = async (): Promise<string | null | undefined> => ((await bench.tell('microsoftPages', {})) as Array<{ title: string; everybody_sees: string | null }>).find((one) => one.title === title)?.everybody_sees
  expect(await seen()).toBe(title)
  await tries(page).first().getByRole('link', { name: 'Take a page back from the public' }).click()
  await expect(page.getByRole('heading', { name: 'Try it: Take a page back from the public' })).toBeFocused()
  await settled(page)
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await done(tries(page).first())
  expect(await seen()).toBe(null)
})

test('whoever says yes to a change of rights sees by name who gets one and who loses one, and one press takes it back', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const path = `${own('Offer')}.txt`
  await bench.tell('microsoft', { command: 'file', in: 'Finance/Contracts', path, text: 'One', by: 'eddie' })
  await open(page, bench, context, 'sites', 'read-who-may-open')
  const at = { 'Or a library': LIBRARY, 'With "library"': path }
  const now = await press(page, 'See who may open something', at)
  await done(now)
  await expect(now.getByRole('row', { name: /Finance Visitors.*Victor Viewer viewer@acme\.test/ })).toBeVisible()
  await looksRight(page)

  // it has the rights of the library, so nobody can get one here alone
  const place = { 'Or for a library': LIBRARY, 'With "library"': path }
  const early = await press(page, 'Let somebody open something', { ...place, Who: 'nora@acme.test' })
  await expect(early).toHaveAttribute('data-state', 'failed')
  await yes(await press(page, 'Give something rights of its own', at))

  const given = await press(page, 'Let somebody open something', { ...place, Who: 'nora@acme.test' }, { chosen: { 'What they may do': 'read' } })
  await expect(given).toHaveAttribute('data-state', 'waits')
  const rights = given.getByRole('table').first()
  await expect(rights).toContainText('Nora')
  expect(await linesOf(rights)).toEqual([
    ['Nora Nobody nora@acme.test', 'Before: nothing', 'After: may read'],
    ['Finance Owners Olivia Owner, Adam Admin', 'Before: may do everything', 'After: may do everything'],
    ['Finance Visitors Victor Viewer', 'Before: may read', 'After: may read'],
    ['Finance Members Mia Member, Eddie Editor', 'Before: may change', 'After: may change'],
  ])
  await looksRight(page)
  await yes(given)
  await given.getByRole('link', { name: 'Put the rights of before back' }).click()
  await expect(page.getByRole('heading', { name: 'Try it: Put the rights of before back' })).toBeFocused()
  await settled(page)
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).toHaveAttribute('data-state', 'waits', { timeout: 30_000 })
  await expect(tries(page).first()).toContainText('Nora')
  await yes(tries(page).first())
  await expect(await press(page, 'See who may open something', at)).not.toContainText('Nora')
})

test('both versions stand beside each other before somebody goes back to the older one, and the newer one is kept', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const path = `${own('Loan')}.txt`
  await bench.tell('microsoft', { command: 'file', in: 'Finance/Contracts', path, text: 'One', by: 'eddie' })
  const { id } = (await bench.tell('microsoft', { command: 'file', in: 'Finance/Contracts', path, text: 'Two', by: 'mia' })) as { id: string }
  await open(page, bench, context, 'sites', 'go-back-to-version')
  const place = { 'Number of the library': LIBRARY, File: id }
  const back = await press(page, 'Go back to an older version of a file', { ...place, 'Number of the version': '1.0' })
  await expect(back).toHaveAttribute('data-state', 'waits')
  await expect(back).toContainText('A person says yes first, because everybody can see it.')
  expect(await linesOf(back.getByRole('table').first())).toEqual([['2.0 now', 'By: Mia Member', expect.stringMatching(/^When: \d/), ''], ['1.0', 'By: Eddie Editor', expect.stringMatching(/^When: \d/), '']])
  await expect(back).toContainText('Version 2.0 stays in the history')
  await looksRight(page)
  await yes(back)
  const all = await press(page, 'List the versions of a file', place)
  await expect(all).toContainText('3 entries')
})

test('a folder of mail is made, gets another name and its old one back, and is thrown away and brought back', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  await open(page, bench, context, 'sites', 'make-mail-folder')
  const name = own('Müller & Söhne #7')
  const made = await press(page, 'Make a mail folder', { Name: name }, { empty: ['Folder in which it goes'] })
  await done(made)
  const folder = await told(made, 'Number of the folder')
  await done(await press(page, 'Rename a mail folder', { 'Folder: its name': folder, 'The new name': `${name} (old)` }))
  await tries(page).first().getByRole('link', { name: 'Give a mail folder its old name back' }).click()
  await settled(page)
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await done(tries(page).first())
  expect(await told(tries(page).first(), 'Its name now')).toBe(name)
  // it goes into the deleted items after a yes, and comes back from there
  const thrown = await yes(await press(page, 'Throw a mail folder away', { 'Folder: its name': folder }))
  await thrown.getByRole('link', { name: 'Bring a mail folder back' }).click()
  await settled(page)
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 3)
  await done(tries(page).first())
})

test('the actions stand under their headings, and each says what an administrator has to allow, in both languages', async ({ page, context, bench }) => {
  await open(page, bench, context, 'sites', 'read-who-may-open')
  const about = main(page).getByRole('combobox', { name: 'What it is about' })
  const list = main(page).getByRole('table', { name: 'Actions' })
  for (const [part, first, count] of [['SharePoint: sites and pages', 'Find sites', 15], ['Files: versions and the bin', 'Check a file out', 9], ['Who may open it', 'See who may open something', 6], ['Lists: columns, files, folders', 'Make a list', 14], ['Outlook: folders', 'Copy a mail into a folder', 8]] as const) {
    await about.selectOption(part)
    await expect(list.getByRole('link')).toHaveCount(count)
    await expect(list.getByRole('link').first()).toHaveText(first)
  }
  await about.selectOption('Who may open it')
  await expect(details(page, 'See who may open something')).toContainText('AllSites.FullControl')
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('Sehen, wer etwas öffnen darf')
  await looksRight(page)
})
