/**
 * DSI-6 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): personal data in what people store.
 *
 * - An Excel file with a sheet of customers waits: nobody opens it or finds it, a Viewer reads only that someone else
 *   decides. The dialog names the kinds, the columns by letter and heading, and covered examples; the decision to hide
 *   stores a copy without the values, which downloads, opens as an Excel file and is found by its other words. Axe on
 *   the row and the dialog, at 320 px too; the dialog works with the keyboard.
 * - Keeping needs a reason: without one nothing is sent, with one the file becomes Ready and says that it was kept.
 * - **Don't store it** deletes the file.
 * - The organisation's rules: an owner sets IBANs to Refuse and email addresses to Always hide; a file with an IBAN is
 *   refused in words; a note asks before it is saved and **Hide personal data** puts marks in place of the values; a comment
 *   says what it holds before it is sent. A Viewer reads the rules and changes none.
 *
 * All data is made up: the domain, the names, and IBANs with a right check digit and no account.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { read as readWorkbook, utils } from 'xlsx'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { announced, everyFile, expectStatus, filesHere, listed, openFile, openStart, panel, row, searchFor, showList, writeNote } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

const FIXTURES = join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures')
const VIEWER = 'viewer@acme.test'
/** A file is read within this on the local stack. */
const READY_MS = 60_000
const IBAN = 'DE59647436734820990788'

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const dialog = (page: Page) => page.locator('[data-settings-dialog="personal-data"]')
const kind = (page: Page, name: string) => dialog(page).locator(`[data-personal-data-kind="${name}"]`)

/** What says that so many files wait for a decision. */
const undecided = (page: Page, count: number) =>
  HAS_NEW_SCREENS
    ? page.locator('[data-knowledge-home]').getByText(en(count === 1 ? 'specs.knowledge.home.needs.personalData_one' : 'specs.knowledge.home.needs.personalData_other', { count }), { exact: true })
    : page.locator(`[data-personal-data-undecided="${count}"]`)

const csv = (name: string, lines: string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(`${lines.join('\n')}\n`) })
const contacts = (name: string) => csv(name, ['Name,E-Mail', 'Anna Brandtner,anna.brandtner@web-post.net', 'Maja van der Meulen,maja.meulen@web-post.net'])

async function fitsPhone(page: Page) {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

test('an Excel file with customers waits for a decision; hidden, it is stored without the values and still opens', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Customer data', key: 'PD' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))

  await page.locator('[data-knowledge-file-input]').setInputFiles(join(FIXTURES, 'customers.xlsx'))
  await expectStatus(page, 'customers.xlsx', 'held')
  const file = row(page, 'customers.xlsx')
  await expect(file.locator('[data-personal-data-words]')).toContainText('Not stored yet')
  await expect(file.locator('[data-personal-data-words]')).toContainText('or the file is deleted')
  await fitsPhone(page)
  await openStart(page)
  await expect(undecided(page, 1)).toContainText('1 file with personal data waits for a decision')
  await fitsPhone(page)

  // nobody reads it: no download, not found, and a Viewer is not told what is in it
  await expect(await searchFor(page, 'Köln')).toHaveCount(0)
  const { items } = await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: project.id } })
  const fileId = items[0]!.id
  const download = `/api/v1/orgs/${team.orgId}/knowledge/${fileId}/versions/1/download`
  expect((await page.context().request.get(new URL(download, page.url()).toString(), { maxRedirects: 0 })).status()).toBe(409)
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, knowledgePath(team.orgSlug, project.key), panel(viewer))
  await expect((await openFile(viewer, 'customers.xlsx')).locator('[data-personal-data-words]')).toHaveText('Not stored yet: personal data was found. Someone who may change files decides.')
  await expect(viewer.locator('[data-personal-data-decide], [data-personal-data-undecided]')).toHaveCount(0)

  // the dialog, by the keyboard: kinds, columns, covered examples
  await openFile(page, 'customers.xlsx')
  await file.locator('[data-personal-data-decide]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await expect(kind(page, 'email').locator('[data-personal-data-where]')).toContainText('Column C (E-Mail), sheet Customers: 5 of 5 cells')
  await expect(kind(page, 'iban').locator('[data-personal-data-examples]')).toContainText('For example:')
  const words = await dialog(page).innerText()
  for (const value of ['anna.brandtner', 'Brandtner', IBAN]) expect(words).not.toContain(value)
  for (const name of ['email', 'iban', 'phone', 'person_name']) await expect(kind(page, name).locator('[data-personal-data-choice="hide"]')).toBeChecked()
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(dialog(page).locator('[data-personal-data-store]')).toBeInViewport()
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(file.locator('[data-personal-data-decide]')).toBeFocused()

  // hidden: a copy without the values, the only one there is
  await file.locator('[data-personal-data-decide]').click()
  await kind(page, 'person_name').locator('[data-personal-data-choice="leave_out"]').check()
  await dialog(page).locator('[data-personal-data-store]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expectStatus(page, 'customers.xlsx', 'ready')
  await expect(file.locator('[data-personal-data-state="hidden"]')).toContainText('Personal data was hidden')
  await openStart(page)
  await expect(undecided(page, 1)).toHaveCount(0)
  const stored = await page.context().request.get(new URL(download, page.url()).toString())
  expect(stored.status()).toBe(200)
  const book = readWorkbook(await stored.body())
  expect(book.SheetNames).toEqual(['Orders', 'Customers', 'Old'])
  const sheet = utils.sheet_to_csv(book.Sheets.Customers!)
  expect(sheet).toContain('[email address hidden]')
  expect(sheet).toContain('Köln')
  for (const value of ['web-post.net', 'Brandtner', 'Dubreuil', IBAN]) expect(sheet).not.toContain(value)
  expect(utils.sheet_to_csv(book.Sheets.Orders!)).toContain('Garden chair')
  await expect((await searchFor(page, 'Köln pays late')).first()).toContainText('customers.xlsx')
  await expect(page.locator('[data-knowledge-hits]')).not.toContainText('Brandtner')
})

test('keeping needs a reason and says so afterwards; what is not to be stored goes; several can be listed alone', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // the page of a file that is not to be stored can ask for it once more while it goes
  consoleGuard.allow(/status of 404/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Contacts', key: 'KP' })
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles([contacts('team.csv'), contacts('old.csv'), csv('prices.csv', ['Article,Price', 'Garden chair,12.50', 'Garden table,80.00'])])
  await expectStatus(page, 'team.csv', 'held')
  await expectStatus(page, 'old.csv', 'held')
  await expectStatus(page, 'prices.csv', 'ready')

  await openStart(page)
  await expect(undecided(page, 2)).toBeVisible()
  await (HAS_NEW_SCREENS ? undecided(page, 2) : page.locator('[data-personal-data-undecided-only]')).click()
  await expect(everyFile(page)).toHaveCount(2)
  await expect(listed(page, 'prices.csv')).toHaveCount(0)

  let decisions = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/personal-data')) decisions += 1
  })
  await (await openFile(page, 'team.csv')).locator('[data-personal-data-decide]').click()
  for (const name of ['email', 'person_name']) await kind(page, name).locator('[data-personal-data-choice="keep"]').check()
  await dialog(page).locator('[data-personal-data-store]').click()
  await expect(dialog(page)).toContainText('Say in at least 5 characters why the data has to stay.')
  expect(decisions).toBe(0)
  await expectNoSeriousViolations(page)
  await dialog(page).locator('[data-personal-data-reason]').fill('The contacts of our own support team')
  await dialog(page).locator('[data-personal-data-store]').click()
  await expect(dialog(page)).toHaveCount(0)

  await (await openFile(page, 'old.csv')).locator('[data-personal-data-decide]').click()
  await dialog(page).locator('[data-personal-data-discard]').click()
  await expect(listed(page, 'old.csv')).toHaveCount(0)
  await expect(announced(page)).toContainText('old.csv was deleted.')

  // with nothing left to decide, all files are listed again
  await expectStatus(page, 'team.csv', 'ready')
  await showList(page)
  await expect(listed(page, 'prices.csv')).toBeVisible()
  await expect(row(page, 'team.csv').locator('[data-personal-data-state="kept"]')).toContainText('kept on purpose')
  await reloadShown(page, team, row(page, 'team.csv'))
  expect(await filesHere(page)).toBe(2)
})

test("the organisation's rules: refuse and always hide hold for files, notes and comments; a Viewer reads them", async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // the two notes and the comment that the server answers with 422
  consoleGuard.allow('422 (Unprocessable Entity)')
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Rules', key: 'RU' })
  const settings = `/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge`
  const rules = (p: Page) => p.locator('[data-personal-data-policy]')
  const rule = (p: Page, name: string) => rules(p).locator(`[data-personal-data-rule="${name}"]`)
  await openShown(page, team, settings, rules(page))
  await expect(rules(page).locator('[data-personal-data-policy-save]')).toBeDisabled()
  await rule(page, 'iban').getByRole('combobox', { name: 'IBANs' }).selectOption('refuse')
  await rule(page, 'email').getByRole('combobox', { name: 'Email addresses' }).selectOption('mask')
  await rules(page).locator('[data-personal-data-policy-save]').click()
  await expect(rules(page)).toContainText('The rules were saved.')
  await fitsPhone(page)
  await reloadShown(page, team, rules(page))
  await expect(rule(page, 'iban').getByRole('combobox')).toHaveValue('refuse')

  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, settings, rules(viewer))
  await expect(rule(viewer, 'iban')).toContainText('Refuse')
  await expect(rules(viewer).getByRole('combobox')).toHaveCount(0)
  await expect(rules(viewer).locator('[data-personal-data-policy-save]')).toHaveCount(0)

  // files: refused in words; hidden without a question
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles([csv('accounts.csv', ['Label,IBAN', `Rent,${IBAN}`]), csv('newsletter.csv', ['Id,E-Mail', '1,anna.brandtner@web-post.net', '2,maja.meulen@web-post.net'])])
  await expectStatus(page, 'accounts.csv', 'refused')
  await expectStatus(page, 'newsletter.csv', 'ready')
  // named above the list too, with a way to its row
  const added = page.locator('[data-knowledge-added-without-text="1"]')
  await expect(added).toContainText('accounts.csv')
  await expect(added).not.toContainText('newsletter.csv')
  await added.getByRole('button', { name: 'See why: accounts.csv' }).click()
  await expect(row(page, 'accounts.csv')).toBeInViewport()
  await expect(row(page, 'accounts.csv').locator('[data-personal-data-words]')).toContainText("1 IBAN found, which your organisation's rules don't allow")
  await expect((await openFile(page, 'newsletter.csv')).locator('[data-personal-data-state="hidden"]')).toContainText('Personal data was hidden: 2 email addresses.')

  if (HAS_NEW_SCREENS) {
    // a note is written in the editor of its page, and looked at a few seconds later: it waits for a decision, and with an IBAN nobody finds it
    await writeNote(page, 'call.md', 'Ring back on +44 7700 900199 about the turquoise ledger.')
    const call = row(page, 'call.md')
    await expect(call.locator('[data-personal-data-state="listed"] [data-personal-data-words]')).toContainText('1 phone number', { timeout: READY_MS })
    await expect(call.locator('[data-personal-data-decide]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await writeNote(page, 'rent.md', `Pay the rent to ${IBAN}.`)
    const rent = row(page, 'rent.md')
    await expect(rent.locator('[data-personal-data-state="refused"] [data-personal-data-words]')).toContainText("1 IBAN found, which your organisation's rules don't allow", { timeout: READY_MS })
    await expect(rent.locator('[data-personal-data-decide]')).toHaveCount(0)
    await expect(await searchFor(page, 'Pay the rent')).toHaveCount(0)
  } else {
    // a note: a telephone number is asked about, and hidden with one press
    await page.locator('[data-knowledge-note-toggle]').click()
    await page.locator('[data-knowledge-note-name]').fill('call.md')
    await page.locator('[data-knowledge-note-text]').fill('# Call\n\nRing back on +44 7700 900199 about the turquoise ledger.\n')
    await page.locator('[data-knowledge-note-save]').click()
    await expect(page.locator('[data-knowledge-note-found]')).toContainText('This note holds personal data: 1 phone number.')
    await expect(page.locator('[data-knowledge-note-keep]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.locator('[data-knowledge-note-hide]').click()
    await expect(page.locator('[data-knowledge-note-text]')).toHaveValue(/\[phone number hidden\] about the turquoise ledger/)
    await page.locator('[data-knowledge-note-save]').click()
    await expectStatus(page, 'call.md', 'ready')
    // an IBAN in a note: refused, with no way to keep it
    await page.locator('[data-knowledge-note-toggle]').click()
    await page.locator('[data-knowledge-note-name]').fill('rent.md')
    await page.locator('[data-knowledge-note-text]').fill(`Pay the rent to ${IBAN}.`)
    await page.locator('[data-knowledge-note-save]').click()
    await expect(page.locator('[data-knowledge-note-found]')).toContainText('1 IBAN')
    await expect(page.locator('[data-knowledge-note-keep]')).toHaveCount(0)
  }

  // a comment: said before it is sent, hidden with one press, and refused by the server when sent as it is
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Pay the rent', type: 'chore' } })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/items/${item.key}`, page.locator('[data-item-comment-input]'))
  await page.locator('[data-item-comment-input]').fill(`The account is ${IBAN}.`)
  await expect(page.locator('[data-personal-data-hint="refuse"]')).toContainText("1 IBAN: your organisation's rules don't allow this. Hide it before you send.")
  await expectNoSeriousViolations(page)
  // sent all the same: refused in words, and what was typed is still there
  const post = page.getByRole('button', { name: 'Comment', exact: true })
  await post.click()
  await expect(page.getByText("This holds personal data that your organisation's rules don't allow.")).toBeVisible()
  await expect(page.locator('[data-item-comment-input]')).toHaveValue(`The account is ${IBAN}.`)
  await page.locator('[data-personal-data-hide]').click()
  await expect(page.locator('[data-item-comment-input]')).toHaveValue('The account is [IBAN hidden].')
  await expect(page.locator('[data-personal-data-hint=""]')).toHaveCount(1)
  await post.click()
  await expect(page.locator('[data-item-comment]')).toContainText('The account is [IBAN hidden].')
  await expect(page.locator('[data-item-comment-input]')).toHaveValue('')
})
