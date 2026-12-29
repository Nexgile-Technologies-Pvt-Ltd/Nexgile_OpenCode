/** Places in SharePoint, Google Drive, Confluence and Notion that a knowledge base reads with their rights (KBS-8, #2001), on the tab "Sources". */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { madeBase } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { DOCUMENT_AREA, documentBase, madeDrive, madeLibrary, only } from './support/documents.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name })
/** What was written about a website stays beside it, unseen. */
const field = (page: Page, name: string): Locator => main(page).getByLabel(name).filter({ visible: true })
const system = (page: Page, name: string): Locator => main(page).getByRole('radio', { name: new RegExp(`^${name}`) })
const rows = (page: Page): Locator => main(page).locator('[data-source]')
const filesOf = (page: Page): Locator => main(page).locator('[data-page]')
const tree = (page: Page): Locator => main(page).getByRole('tree')
const item = (page: Page, name: string): Locator => tree(page).getByRole('treeitem', { name })
const pathOf = (bench: Bench, base: string, rest = 'sources'): string => `${bench.address}/areas/${DOCUMENT_AREA}/knowledge-bases/${base}/${rest}`
const as = (bench: Bench, context: BrowserContext, name: string, roles: string[], email = `${name.toLowerCase().replaceAll(' ', '.')}@acme.test`) => bench.signInAs(context, name, { [DOCUMENT_AREA]: roles }, { email })
const asAdministrator = (bench: Bench, context: BrowserContext, email?: string) => as(bench, context, 'Adam Admin', ['administrator', 'support'], email)
const newMail = (who: string): string => `${who}-${crypto.randomUUID().slice(0, 8)}@acme.test`
const fits = (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
/** Opens each of these in the tree, and presses the last one. */
async function choose(page: Page, ...names: string[]): Promise<void> {
  for (const [at, name] of names.entries()) {
    if (at === names.length - 1) await item(page, name).last().click()
    else await item(page, name).last().locator('[data-door]').click()
  }
}
const GUIDES = { 'Guides/Laptops.md': '# Laptops\n\nA lost laptop is locked within 15 minutes.\n', 'Guides/Network/Guests.md': '# Guests\n\nThe word for the wireless network ends after 24 hours.\n', 'Board/Codes.md': '# Codes\n\nThe server room opens with 4711.\n' }

test('a folder of SharePoint is chosen in the tree and read, and a right that is taken away there holds here after the next reading', async ({ page, context, browser, bench }) => {
  const [mail, mias] = [newMail('adam'), newMail('mia')]
  const library = await madeLibrary(bench, GUIDES, { readers: [mail, mias] })
  await asAdministrator(bench, context, mail)
  const base = await documentBase(bench, context, { searchers: ['support'] })
  await page.goto(pathOf(bench, base.id))
  await expect(main(page)).toContainText('This knowledge base has no source yet')
  await main(page).getByRole('link', { name: 'Add a source' }).last().click()
  await expect(system(page, 'A website')).toBeChecked()
  await system(page, 'SharePoint').check()
  await expect(tree(page)).toContainText('IT Service')
  await expectAccessible(page)

  // nothing is sent as long as no place is chosen, and the keyboard goes to the tree
  await button(page, 'Add and read it').click()
  await expect(main(page)).toContainText('Choose a place.')
  await expect(page.getByRole('status').filter({ hasText: 'Choose a place.' })).toHaveCount(1)
  await expect(item(page, 'IT Service').first()).toBeFocused()
  await choose(page, 'IT Service', library.name, 'Guides')
  await expect(main(page)).toContainText(`Chosen: IT Service / ${library.name} / Guides`)
  await expect(item(page, 'Guides')).toHaveAttribute('aria-selected', 'true')
  await expect(main(page).getByRole('radio', { name: 'As in SharePoint' })).toBeChecked()
  await expect(field(page, 'Read again')).toHaveValue('0 * * * *')
  await expectAccessible(page)
  await button(page, 'Add and read it').click()

  await expect(page).toHaveURL(pathOf(bench, base.id))
  await expect(page.getByRole('status').filter({ hasText: 'The source is added, and SharePoint is being read now.' })).toHaveCount(1)
  await expect(rows(page)).toContainText('2 files', { timeout: 30_000 })
  await expect(rows(page).getByRole('cell')).toHaveText(['Site “IT Service”, folder “Guides” and all below', /As in SharePoint$/, /Every hour$/, /2 files$/, 'Settings'])
  await expect(main(page)).toContainText('Somebody who may not open a document in SharePoint gets no answer from it here, and is not told that it exists.')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const [{ id }] = (await base.get('/sources')).sources
  await base.isRead(id)

  // somebody else who may open both finds them. Then a folder is closed to them there
  const other = await browser.newContext()
  await as(bench, other, 'Mia Member', ['support'], mias)
  const hers = await other.newPage()
  const test = async (question: string): Promise<void> => {
    await hers.goto(pathOf(bench, base.id, 'test'))
    await main(hers).getByLabel('Question').fill(question)
    await button(hers, 'Search').click()
  }
  await test('wireless network')
  await expect(main(hers)).toContainText('Guests')
  await library.change('Guides/Network', { grants: only(mail) })
  await rows(page).getByRole('link', { name: /^Settings/ }).click()
  await button(page, /^Read now/).click()
  await expect(page.getByRole('status').filter({ hasText: 'The source is being read.' })).toHaveCount(1)
  await base.isRead(id)
  await test('wireless network')
  await expect(main(hers)).toContainText('Nothing')
  await expect(main(hers)).not.toContainText('Guests')
  await hers.goto(pathOf(bench, base.id, ''))
  await expect(main(hers)).toContainText('Laptops')
  await expect(main(hers)).not.toContainText('Guests')
  await expect(main(hers)).not.toContainText('Network')
  // a person reads where it stands there, and not the number that it has there
  await expect(main(hers).getByRole('row', { name: /Laptops/ })).toContainText('SharePoint · IT Service / Guides')
  await expect(main(hers).getByRole('row', { name: /Laptops/ })).toContainText('Text file')
  await expect(main(hers)).not.toContainText('sharepoint:')
  await hers.goto(`${bench.address}/areas/${DOCUMENT_AREA}/knowledge-bases`)
  await expect(main(hers).getByRole('row', { name: new RegExp(base.id) })).toContainText('SharePoint')
  await other.close()
})

test('the table names what every source is and how it stands, and "See why" leads to what could not be read', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'admin@acme.test')
  const base = await documentBase(bench, context)
  const library = await madeLibrary(bench, { ...GUIDES, 'Guides/Plan.md': '# Plan\n\nLocked.\n' })
  const { id: plan } = await library.change('Guides/Plan.md', {})
  await bench.tell('documents', { command: 'fail', match: { path: `items/${plan}?`, times: 50 }, fault: { kind: 'status', status: 423 } })
  const drive = await madeDrive(bench, { 'Aero 13.md': '# Aero 13\n\nIt weighs 1.1 kilograms.\n' })
  await base.add('company-notes', ['IT handbook'])
  await base.add('company-wiki', ['IT help'])
  await base.add('company-drive', [drive])
  await base.add('company-sharepoint', ['IT Service', library.name, 'Guides'])
  await page.goto(pathOf(bench, base.id))
  await expect(rows(page)).toHaveCount(4)
  const table = main(page).getByRole('table', { name: 'Places in document systems' })
  await expect(table.getByRole('columnheader')).toHaveText(['Source', 'What', 'Who may see it', 'Read again', 'State', 'Settings'])
  await expect(table.getByRole('rowheader')).toHaveText([/Notion/, /Confluence/, /Google Drive/, /SharePoint/])
  await expect(rows(page).nth(0)).toContainText('Everybody who may search here')
  await expect(rows(page).nth(1)).toContainText('Space “IT help”')
  await expect(rows(page).nth(1)).toContainText('4 pages')
  await expect(rows(page).nth(2)).toContainText(`Shared drive “${drive}”`)
  await expect(rows(page).nth(2)).toContainText('As in Drive')
  await expect(rows(page).nth(3)).toContainText('2 of 3 files: 1 could not be read')
  await expect(main(page)).toContainText('Somebody who may not open a document in Confluence, Google Drive or SharePoint')
  await expectAccessible(page)

  await rows(page).nth(3).getByRole('link', { name: `See why: IT Service / Guides` }).click()
  await expect(filesOf(page)).toHaveCount(1)
  await expect(filesOf(page)).toContainText('Plan')
  await expect(filesOf(page)).toContainText('The system answers with an error for this one, for example because somebody has locked it.')
  await expect(main(page).getByRole('link', { name: 'Open in SharePoint' })).toHaveAttribute('href', /^https:\/\/fabrikam\.sharepoint\.com\//)
  await expect(filesOf(page).getByRole('link', { name: 'Open the original of Plan' })).toHaveAttribute('rel', /noreferrer/)
  await expectAccessible(page)
  await bench.tell('documents', { command: 'fail', clear: true, path: `items/${plan}?` })
})

test('a keyboard alone chooses a place and changes it, and nobody else writes over it unseen', async ({ page, context, browser, bench }) => {
  await asAdministrator(bench, context, 'admin@acme.test')
  const base = await documentBase(bench, context)
  const library = await madeLibrary(bench, GUIDES)
  await page.goto(pathOf(bench, base.id, 'sources/new'))
  await system(page, 'A website').focus()
  await page.keyboard.press('ArrowDown')
  await expect(system(page, 'SharePoint')).toBeChecked()
  await expect(item(page, 'IT Service')).toBeVisible()
  await item(page, 'IT Service').focus()
  await page.keyboard.press('ArrowRight')
  await expect(item(page, library.name)).toBeVisible()
  await page.keyboard.press('ArrowRight')
  // a letter goes to the next name that begins with it, here among the libraries of all tests
  for (let i = 0; i < 40 && !(await item(page, library.name).evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('l')
  await expect(item(page, library.name)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(item(page, 'Board')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(item(page, 'Board')).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.press('Home')
  await expect(item(page, 'IT Service')).toBeFocused()
  for (let i = 0; i < 60 && !(await item(page, 'Guides').evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(item(page, 'Guides')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(item(page, library.name)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(item(page, 'Guides')).toHaveCount(0)
  await expect(item(page, library.name)).toBeFocused()
  await expect(main(page)).toContainText(`Chosen: IT Service / ${library.name} / Guides`)
  await button(page, 'Add and read it').focus()
  await page.keyboard.press('Enter')
  await expect(rows(page)).toContainText('2 files', { timeout: 30_000 })

  // two people have its settings open. The second one is told that the first was faster
  const [{ id }] = (await base.get('/sources')).sources
  await base.isRead(id)
  const settings = pathOf(bench, base.id, `sources/${id}`)
  const other = await browser.newContext()
  await bench.signInAs(other, 'Ada Admin', { [DOCUMENT_AREA]: ['administrator'] })
  const second = await other.newPage()
  await second.goto(settings)
  await field(second, 'Name of the source').fill('Guides of the IT')
  await page.goto(settings)
  await button(page, 'Choose another place').click()
  await choose(page, 'IT Service', library.name, 'Board')
  // nobody gave the source a name, so it is called like the new place
  await expect(field(page, 'Name of the source')).toHaveValue('IT Service / Board')
  await expect(main(page)).toContainText('The new place is read at once. Documents that are not in it go with that reading.')
  await button(page, 'Save').click()
  await expect(page.getByRole('status').filter({ hasText: 'The source is saved, and it is being read now.' })).toHaveCount(1)
  await base.isRead(id)
  await page.reload()
  await expect(main(page)).toContainText('folder “Board” and all below')
  await expect(main(page)).toContainText('1 file')
  await button(second, 'Save').click()
  await expect(main(second)).toContainText('Somebody else has changed this source meanwhile')
  await expect(field(second, 'Name of the source')).toHaveValue('Guides of the IT')
  await button(second, 'Discard').click()
  await expect(main(second)).toContainText('folder “Board” and all below')
  await other.close()

  // its documents go with it, because nobody would look after their rights any more
  await button(page, 'Delete this source').click()
  await expect(dialog(page)).toContainText('the 1 document that it has brought goes with it. It has the rights of SharePoint')
  await expect(dialog(page).getByRole('radio')).toHaveCount(0)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(button(page, 'Delete this source')).toBeFocused()
  await button(page, 'Delete this source').click()
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(pathOf(bench, base.id))
  await expect(main(page)).toContainText('This knowledge base has no source yet')
  await expect.poll(async () => (await base.get()).documents).toBe(0)
})

test('whoever is no administrator sees no names of the account, and changes the name and the time alone', async ({ page, context, browser, bench }) => {
  const admins = await browser.newContext()
  await asAdministrator(bench, admins, 'admin@acme.test')
  const base = await documentBase(bench, admins, { owner: 'librarian', editors: ['desk'], searchers: [] })
  const library = await madeLibrary(bench, GUIDES)
  const { id } = await base.add('company-sharepoint', ['IT Service', library.name, 'Guides'])
  await admins.close()
  await as(bench, context, 'Lea Librarian', ['librarian'])
  await page.goto(pathOf(bench, base.id, 'sources/new'))
  await expect(main(page)).toContainText('A place in SharePoint, Google Drive, Confluence or Notion is chosen by an administrator of this area')
  await expect(main(page).getByRole('radio')).toHaveCount(0)
  await expect(main(page).getByLabel('Address of the website')).toBeFocused()
  await page.goto(pathOf(bench, base.id, `sources/${id}`))
  await expect(main(page)).toContainText('An administrator of this area chooses the place, the account and who may find the documents.')
  await expect(button(page, 'Choose another place')).toHaveCount(0)
  await field(page, 'Name of the source').fill('Guides of the IT')
  await field(page, 'Read again').selectOption({ label: 'Only when somebody asks' })
  await button(page, 'Save').click()
  await expect(page.getByRole('status').filter({ hasText: 'The source is saved.' })).toHaveCount(1)
  await expect(main(page).getByRole('heading', { name: 'Guides of the IT' })).toBeVisible()
  // the owner has no account in SharePoint: what is there has no name for them here
  await expect(filesOf(page)).toHaveCount(0)
  await expect(main(page)).not.toContainText('Laptops')
  await expect(main(page)).not.toContainText('Guests')
  await expectAccessible(page)

  // an editor reads it anew, and changes nothing about it
  await as(bench, context, 'Dora Desk', ['desk'])
  await page.goto(pathOf(bench, base.id, `sources/${id}`))
  await expect(button(page, /^Read now/)).toBeVisible()
  await expect(field(page, 'Name of the source')).toHaveCount(0)
  // and whoever only searches has no such page
  await as(bench, context, 'Sven Searcher', ['support'])
  expect((await context.request.get(`${bench.address}/api/v1/areas/${DOCUMENT_AREA}/knowledge-bases/${base.id}/source-places?connection=company-sharepoint`)).status()).toBe(403)
})

test('while the system does not answer, the tree says so and asks again, and what was written stays', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'admin@acme.test')
  const base = await documentBase(bench, context)
  const library = await madeLibrary(bench, GUIDES)
  let fails: 'no' | 'line' | 'away' = 'no'
  let waits = 0
  await page.route(/\/source-places\?/, async (route) => {
    if (waits > 0) await new Promise((resolve) => setTimeout(resolve, waits))
    if (fails === 'line') return route.abort('connectionreset')
    if (fails === 'away') return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'The document system does not answer.', reason: 'system_away', requestId: 'r-1' } } })
    return route.continue()
  })
  await page.goto(pathOf(bench, base.id, 'sources/new'))
  waits = 5_000
  await system(page, 'SharePoint').check()
  await expect(tree(page)).toContainText('Asks SharePoint')
  await expect(tree(page)).toHaveAttribute('aria-busy', 'true')
  await expect(item(page, 'IT Service')).toBeVisible({ timeout: 15_000 })
  waits = 0
  await choose(page, 'IT Service', library.name)
  await field(page, 'Name of the source').fill('Everything of the IT')
  fails = 'away'
  await item(page, library.name).locator('[data-door]').click()
  await expect(item(page, 'Try again')).toContainText('The system does not answer now')
  await expectAccessible(page)
  fails = 'line'
  await item(page, 'Try again').click()
  await expect(item(page, 'Try again')).toContainText('No answer came. Try it again.')
  fails = 'no'
  await item(page, 'Try again').focus()
  await page.keyboard.press('Enter')
  await expect(item(page, 'Guides')).toBeVisible()
  await expect(field(page, 'Name of the source')).toHaveValue('Everything of the IT')
  // what somebody has written about a website is there again when they come back to it
  await system(page, 'A website').check()
  await main(page).getByLabel('Address of the website').fill('https://help.example.test')
  await system(page, 'Notion').check()
  await expect(main(page)).toContainText('Notion does not say who may read a page')
  await system(page, 'A website').check()
  await expect(main(page).getByLabel('Address of the website')).toHaveValue('https://help.example.test')
})

test('long and strange names stay whole, also on a phone, in German and in the dark', async ({ page, context, bench }) => {
  await asAdministrator(bench, context, 'admin@acme.test')
  const base = await documentBase(bench, context)
  const strange = `Anleitungen für Geräte 🚀 שלום <b>${'Donaudampfschifffahrt '.repeat(6)}${'x'.repeat(60)}`.slice(0, 200).trim()
  const library = await madeLibrary(bench, { [`${strange}/${strange.slice(0, 180)}.md`]: '# Text\n\nEin Text.\n' })
  await page.goto(pathOf(bench, base.id, 'sources/new'))
  await system(page, 'SharePoint').check()
  await choose(page, 'IT Service', library.name, strange)
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect([width, await fits(page)]).toEqual([width, true])
  }
  await expect(main(page)).toContainText(`Chosen: IT Service / ${library.name} / ${strange}`)
  await button(page, 'Add and read it').click()
  await expect(rows(page)).toContainText('1 file', { timeout: 30_000 })
  const [{ id }] = (await base.get('/sources')).sources
  await base.isRead(id)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  for (const path of ['sources', `sources/${id}`]) {
    await page.goto(pathOf(bench, base.id, path))
    await expect(main(page)).toContainText(strange)
    for (const width of [320, 390, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      expect([path, width, await fits(page)]).toEqual([path, width, true])
      // a German word is longer, and a button does not break it
      if (path === 'sources') expect([width, (await main(page).getByRole('link', { name: /^Einstellungen/ }).boundingBox())!.height]).toEqual([width, 36])
    }
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectAccessible(page)
  }
  await expect(main(page)).toContainText('Wie in SharePoint')
  await expect(filesOf(page)).toContainText(strange.slice(0, 180))
})

test('an area without an account in any system says how somebody connects one', async ({ page, context, bench }) => {
  const id = await madeBase(bench, { title: 'IT help' })
  await bench.signInAs(context, 'Ada Admin', { scriptorium: ['administrator'] })
  await page.goto(`${bench.address}/areas/scriptorium/knowledge-bases/${id}/sources/new`)
  await expect(main(page)).toContainText('Folders and pages from SharePoint, Google Drive, Confluence or Notion can come too, with their rights, once an account of the company is connected.')
  await expect(main(page).getByRole('radio')).toHaveCount(0)
  await expect(main(page).getByLabel('Address of the website')).toBeFocused()
  await expectAccessible(page)
})

test('with 1,000 folders in one library, and 1,000 files in a source, the tree and the report are there within a second', async ({ page, context, bench }) => {
  test.setTimeout(240_000)
  await asAdministrator(bench, context, 'admin@acme.test')
  const base = await documentBase(bench, context)
  const library = await madeLibrary(bench, Object.fromEntries(Array.from({ length: 1_000 }, (_, i) => [`Folder ${i + 1}/Guide ${i + 1}.md`, `# Guide ${i + 1}\n\nThe answer to question ${i + 1}.\n`])))
  const p95 = async (what: string, open: () => Promise<number>): Promise<void> => {
    const took: number[] = []
    for (let i = 0; i < 20; i++) took.push(await open())
    took.sort((a, b) => a - b)
    test.info().annotations.push({ type: 'p95', description: `${what}: ${Math.round(took[18]!)} ms, p50 ${Math.round(took[9]!)} ms` })
    console.log(`${what}: p50 ${Math.round(took[9]!)} ms, p95 ${Math.round(took[18]!)} ms`)
    expect(took[18]).toBeLessThan(1_000)
  }
  await page.goto(pathOf(bench, base.id, 'sources/new'))
  await system(page, 'SharePoint').check()
  await choose(page, 'IT Service')
  await expect(item(page, library.name)).toBeVisible()
  const shown = tree(page).locator('[aria-level="3"]')
  await p95('1,000 folders in the tree', async () => {
    const begin = performance.now()
    await item(page, library.name).locator('[data-door]').click()
    await expect(shown.nth(100)).toBeVisible()
    const took = performance.now() - begin
    await item(page, library.name).locator('[data-door]').click()
    await expect(shown).toHaveCount(0)
    return took
  })
  // all of them can be reached, also with the keyboard
  await item(page, library.name).locator('[data-door]').click()
  const more = item(page, 'Show more')
  await expect(shown.first()).toBeVisible()
  for (let i = 0; i < 20 && (await more.count()) > 0; i++) {
    const before = await shown.count()
    await more.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => shown.count()).toBeGreaterThan(before)
  }
  await expect(shown).toHaveCount(1_000)
  await item(page, library.name).click()
  await button(page, 'Add and read it').click()
  await expect(rows(page)).toHaveCount(1)
  const [{ id }] = (await base.get('/sources')).sources
  await expect.poll(async () => (await base.get(`/sources/${id}`)).open, { timeout: 90_000, intervals: [1_000] }).toBeNull()
  await base.isRead(id, 90)
  await p95('the report of 1,000 files', async () => {
    await page.goto(pathOf(bench, base.id))
    await expect(rows(page)).toContainText('1,000 files')
    const begin = performance.now()
    await rows(page).getByRole('link', { name: /^Settings/ }).click()
    await expect(filesOf(page)).toHaveCount(50)
    return performance.now() - begin
  })
  await field(page, 'Part of a title or of a folder').fill('guide 777')
  await page.keyboard.press('Enter')
  await expect(filesOf(page)).toHaveCount(1)
})
