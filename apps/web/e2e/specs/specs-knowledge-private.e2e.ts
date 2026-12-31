/**
 * KNW-3 on the local stack: what a person keeps for themselves in a project, with somebody else looking on. Every way in which the server
 * tells something of a file is tried in `specs/private-areas/__tests__/*.integration.ts`; here it is what people see.
 *
 * - The whole way: a note in a folder that only its person sees, the lock, Publish, and the other one finds it. Nothing of it before.
 * - Keep private: until somebody else opens it; then a private copy. Two tabs, two people, a press that comes too late.
 * - Publish: a name that is taken, a folder, a page of the requirements, open suggestions, personal data, a server that is slow or refuses.
 * - Pages below private pages: made, copied, deleted and brought back together, and published one by one.
 * - Links from and to a private page, comments on it, another project of the same person, a project that is deleted, who leaves and comes back.
 * - Files: added and dropped where only the person sees them, moved among themselves, and never by accident to the others.
 * - Who reads only, who sees a part, another organisation, a space of one person.
 * - A recording of a meeting: what an agent found in it goes with it.
 * - The agent's answer and the search say which page nobody else sees.
 * - axe, dark, 390 and 320 px, 200 %, the keyboard.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { finishCiting, literal, systemSql } from './support/chat-turns.ts'
import { connectModel } from './support/connect-model.ts'
import { GONE_FILE } from './support/knowledge-page.ts'
import { addFiles, aboutOf, barAction, barTitle, DESK, dialogOf, expectLines, fileOf, folderPageOf, giveName, homeOf, knowledgeShop, linesOf, md, menuOf, noWiderThanScreen, openRowMenu, READ_MS, rowAction, rowOf, stripOf, type KnowledgeShop, type PickedFile } from './support/knowledge-shop.ts'
import { cards, keepRecording, meetingShop, panelOf, putFound, uploadMeeting, WEEKLY_MEETING } from './support/meeting.ts'
import { showTab } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, expect, guardOf, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsPerson } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.private.${key}`, values)
const said = (page: Page) => page.locator('p[data-knowledge-said]')
const state = (page: Page) => page.locator('[data-bar-part="state"]')
const publishButton = (page: Page) => page.locator('[data-knowledge-publish]')
const keepButton = (page: Page) => page.locator('[data-knowledge-keep-private]')
const mapButton = (page: Page) => page.locator('[data-connections-button]')
const publishing = (page: Page) => dialogOf(page, 'knowledge-publish')
const publishNow = (page: Page) => page.locator('[data-private-publish]')
const open = (page: Page, name: string) => rowOf(page, name).getByRole('link').click()
const editorOf = (page: Page) => fileOf(page).locator('[contenteditable="true"]')
/** The shape of a key, joined at run time so that no scanner sees one in the source. */
const KEY = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
/** What the list "Deleted" has of what only the person saw. */
const deletedOwn = (page: Page) => page.locator('[data-knowledge-deleted-own] [data-knowledge-deletion]')
const NOTHING_HERE = '[data-knowledge-file-gone]'

/** Presses a line of "+". */
async function add(page: Page, id: string): Promise<void> {
  await page.locator('[data-tree-add-button]').click()
  await page.locator(`[data-tree-add="${id}"]`).click()
}
/** A note that only the person sees, open in the editor. */
async function writeForMe(page: Page, name: string, text: string): Promise<string> {
  await add(page, 'private-page')
  await expect(dialogOf(page, 'knowledge-note')).toContainText(words('goesOnlyToYou'))
  await giveName(page, name)
  await expect(barTitle(page)).toHaveText(name)
  await expect(state(page)).toHaveText(words('name'))
  await editorOf(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type(text)
  return page.url().split('/').at(-1)!
}
/** Files that are chosen in the window of the browser. */
async function choose(page: Page, press: () => Promise<void>, files: readonly PickedFile[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await press()
  await (await chooser).setFiles([...files])
  await expect(page.locator('[data-knowledge-added]')).toHaveAttribute('data-knowledge-added', String(files.length), { timeout: READ_MS })
  await expect(page.locator('[data-knowledge-added-reading]')).toHaveCount(0, { timeout: READ_MS })
}
/** What the server has of a person's own files. */
async function ownFiles({ team, params }: KnowledgeShop, person: SpecsPerson): Promise<Array<{ id: string; name: string; folderId: string | null }>> {
  const client = clientOf(team, person)
  const { area } = await client.call('specs.knowledge.private.get', { params })
  if (!area) return []
  const { items } = await client.call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: area.id }, query: { limit: 100 } })
  return items.map(({ id, name, folderId }) => ({ id, name, folderId }))
}
/** The files in which a search by the words finds something, for the owner of the organisation or `person`. */
const found = async ({ team, params }: KnowledgeShop, q: string, person?: SpecsPerson): Promise<string[]> => [...new Set((await clientOf(team, person).call('specs.knowledge.search', { params, query: { q } })).hits.map((hit) => hit.fileId))]
/** Notes of the organisation's owner, there before the page is opened. */
async function notesOfOwner(shop: KnowledgeShop, ...all: string[]): Promise<void> {
  for (const name of all) await clientOf(shop.team).call('specs.knowledge.project.createNote', { params: shop.params, body: { name, markdown: `# ${name}\n\nWhat everybody knows.\n` } })
}
const names = (files: ReadonlyArray<{ name: string }>) => files.map(({ name }) => name).sort()

test('a note only for its person: nobody else sees anything of it until it is published, and then everybody does', async ({ page: owners, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!
  const { page } = editor
  for (const one of [owners, page]) await one.setViewportSize(DESK)
  await notesOfOwner(shop, 'Prices.md')
  await openShown(owners, team, shop.path, homeOf(owners))
  await openShown(page, team, shop.path, homeOf(page))
  await expectLines(page, ['Ours', '  Prices.md'], 'no line for nothing')
  // looking at the menu makes nothing
  await page.locator('[data-tree-add-button]').click()
  await expect.poll(() => menuOf(page), 'the line of the designs comes once they are read').toEqual(['Add files', 'Add a folder of files', 'New page', 'New folder', 'Clickable designs', words('add.page'), words('add.files')])
  await page.keyboard.press('Escape')
  expect((await clientOf(team, editor).call('specs.knowledge.private.get', { params: shop.params })).area).toBeNull()

  let note = ''
  await test.step('written, in a folder that nobody else sees', async () => {
    note = await writeForMe(page, 'Ideas for payment', 'Customers could pay by blue invoice.')
    await expectLines(page, ['Ours', '  Prices.md', words('name'), '  Ideas for payment'])
    await rowAction(page, words('name'), 'New folder')
    await expect(dialogOf(page, 'knowledge-folder')).toContainText(words('folderOnlyForYou'))
    await giveName(page, 'My notes')
    await expect(barTitle(page)).toHaveText('My notes')
    await expect(barTitle(page)).toBeFocused()
    await expect(state(page)).toHaveText(words('name'))
    expect(new URL(page.url()).searchParams.has('only-you')).toBe(true)
    await expect(folderPageOf(page)).toBeVisible()
    await rowAction(page, 'Ideas for payment', 'Move…')
    // among their own only
    await expect(dialogOf(page, 'knowledge-move').locator('[data-knowledge-move-places] label')).toHaveText(['The top levelIt is here now', 'My notes'])
    await dialogOf(page, 'knowledge-move').getByText('My notes', { exact: true }).click()
    await page.locator('[data-knowledge-move-save]').click()
    await expectLines(page, ['Ours', '  Prices.md', words('name'), '  My notes', '    Ideas for payment'])
    await expectNoSeriousViolations(page)
  })

  await test.step('its page says so, and is there again after a reload, from its address and in another tab', async () => {
    await open(page, 'Ideas for payment')
    await expect(state(page)).toHaveText(words('name'))
    await expect(state(page).locator('svg')).toBeVisible()
    await expect(publishButton(page)).toBeVisible()
    await showTab(page, 'connections')
    await expect(aboutOf(page).locator('[data-knowledge-fact="sees"]')).toContainText(words('name'))
    await expect(aboutOf(page).locator('[data-knowledge-fact="folder"]')).toContainText('My notes')
    await expect(editorOf(page)).toContainText('blue invoice')
    // stored before the page is left
    await expect.poll(() => found(shop, 'blue invoice', editor), { timeout: READ_MS }).toEqual([note])
    await reloadShown(page, team, editorOf(page))
    await expect(editorOf(page)).toContainText('blue invoice')
    await expectLines(page, ['Ours', '  Prices.md', words('name'), '  My notes', '    Ideas for payment'])
    await expectNoSeriousViolations(page)
  })

  await test.step('the owner of the organisation finds nothing of it', async () => {
    await expectLines(owners, ['Ours', '  Prices.md'])
    await reloadShown(owners, team, homeOf(owners))
    await expectLines(owners, ['Ours', '  Prices.md'])
    await owners.locator('[data-tree-filter-button]').click()
    await owners.locator('[data-tree-search]').fill('Ideas')
    await expect(owners.locator('[data-tree-found]')).toHaveText('No file has these words in its name.')
    consoleGuard.allow(/status of 404/)
    const address = new URL(page.url()).pathname
    await openShown(owners, team, address, owners.locator(NOTHING_HERE))
    await expect(owners.getByRole('main')).not.toContainText('Ideas for payment')
    expect(await found(shop, 'blue invoice')).toEqual([])
    const folder = (await clientOf(team, editor).call('specs.knowledge.project.folders.list', { params: { orgId: team.orgId, projectId: (await clientOf(team, editor).call('specs.knowledge.private.get', { params: shop.params })).area!.id } })).folders[0]!
    await openShown(owners, team, `${shop.path}?only-you=${folder.id}`, owners.locator('[data-knowledge-gone]'))
    await expect(owners.getByRole('main')).not.toContainText('My notes')
  })

  await test.step('published into a folder: one press, and the same page is everybody’s', async () => {
    await shop.folder('Research')
    await openShown(owners, team, shop.path, homeOf(owners))
    await expect(rowOf(page, 'Research')).toBeVisible()
    await publishButton(page).click()
    await expect(publishing(page)).toContainText(words('publish.help'))
    await expect(publishing(page)).toContainText(words('publish.page'))
    await expect(publishing(page).getByRole('radio', { name: 'Knowledge' })).toBeChecked()
    await expectNoSeriousViolations(page)
    await publishing(page).getByText('Research', { exact: true }).click()
    await publishNow(page).click()
    await expect(publishing(page)).toHaveCount(0)
    await expect(said(page)).toContainText(words('said.published', { name: 'Ideas for payment' }))
    await expect(publishButton(page)).toHaveCount(0)
    // the button that led here is gone: the name of the page has the focus
    await expect(page.locator('h1:focus')).toHaveText('Ideas for payment')
    await expect(state(page)).not.toHaveText(words('name'))
    expect(page.url().split('/').at(-1), 'the address is the same').toBe(note)
    await expect(editorOf(page)).toContainText('blue invoice')
    await expectLines(page, ['Ours', '  Research', '    Ideas for payment', '  Prices.md', words('name'), '  My notes'])
  })

  await test.step('within a minute the owner finds it: in the tree, by its words, and its history begins now', async () => {
    await expect(rowOf(owners, 'Research')).toBeVisible()
    await rowOf(owners, 'Research').getByRole('link').click()
    await expect(rowOf(owners, 'Ideas for payment')).toBeVisible({ timeout: 60_000 })
    await expect.poll(() => found(shop, 'blue invoice'), { timeout: 60_000 }).toEqual([note])
    await open(owners, 'Ideas for payment')
    await expect(fileOf(owners)).toContainText('blue invoice')
    await expect(state(owners)).not.toHaveText(words('name'))
    const { file } = await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: note } })
    expect({ name: file.name, isPrivate: file.private !== undefined, projectId: file.projectId }).toEqual({ name: 'Ideas for payment', isPrivate: false, projectId: shop.project.id })
    const { items } = await clientOf(team).call('specs.versions.list', { params: { orgId: team.orgId, documentId: file.documentId! }, query: {} })
    expect(items.length).toBeLessThanOrEqual(1)
  })
})

test('keep private: until somebody else opens it, and a private copy after that', async ({ page: owners, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!
  const { page } = editor
  for (const one of [owners, page]) await one.setViewportSize(DESK)
  await openShown(page, team, shop.path, homeOf(page))
  await addFiles(page, [md('Weekly.md', 'We talked about red scooters.'), md('Prices.md', 'A jacket costs eighty euros.')])

  await test.step('one press on the new file, with an answer that takes three seconds, pressed twice', async () => {
    await open(page, 'Weekly.md')
    await expect(keepButton(page)).toHaveText(words('keep'))
    await expect(mapButton(page)).toBeVisible()
    // the way to the file itself stands in the menu then
    await expect(page.locator('[data-knowledge-file-download]')).toHaveCount(0)
    await page.locator('[data-bar-part="menu"]').click()
    expect(await menuOf(page)).toEqual(['Download', 'Find what was decided', 'About this file', 'Copy link', words('copy'), 'Rename', 'Move…', 'Make a copy', 'Delete'])
    await page.keyboard.press('Escape')
    let asked = 0
    await page.route('**/keep-private', async (route) => {
      asked++
      await new Promise((done) => setTimeout(done, 3_000))
      await route.continue()
    })
    await keepButton(page).dblclick()
    await expect(keepButton(page)).toBeDisabled()
    await expect(state(page)).toHaveText(words('name'), { timeout: 15_000 })
    expect(asked).toBe(1)
    await page.unroute('**/keep-private')
    await expect(said(page)).toContainText(words('said.kept', { name: 'Weekly.md' }))
    await expect(publishButton(page)).toBeVisible()
    // the project's map knows nothing of it now
    await expect(mapButton(page)).toHaveCount(0)
    await expect(page.locator('h1:focus')).toHaveText('Weekly.md')
    await expectLines(page, ['Ours', '  Prices.md', words('name'), '  Weekly.md'])
    expect((await shop.files()).map((file) => file.name)).toEqual(['Prices.md'])
    await expect(fileOf(page)).toContainText('red scooters')
    await expectNoSeriousViolations(page)
  })

  await test.step('not once the owner has opened it: a press from an old page is told so, and nothing changes', async () => {
    await open(page, 'Prices.md')
    await expect(keepButton(page)).toBeVisible()
    const prices = page.url().split('/').at(-1)!
    // the page of the editor does not hear of it
    await clientOf(team).call('specs.knowledge.text', { params: { orgId: team.orgId, fileId: prices }, query: {} })
    editor.consoleGuard.allow(/status of 409/)
    await keepButton(page).click()
    await expect(stripOf(page)).toContainText(words('errors.opened'))
    await expect(keepButton(page)).toHaveCount(0)
    await expect(state(page)).not.toHaveText(words('name'))
    await expectLines(page, ['Ours', '  Prices.md', words('name'), '  Weekly.md'])
  })

  await test.step('a private copy, beside the one that everybody has', async () => {
    await barAction(page, words('copy'))
    await expect(state(page)).toHaveText(words('name'))
    await expect(barTitle(page)).toHaveText('Prices.md')
    await expect(said(page)).toContainText(words('said.copied', { name: 'Prices.md' }))
    await expect(fileOf(page)).toContainText('eighty euros')
    await expectLines(page, ['Ours', '  Prices.md', words('name'), '  Prices.md', '  Weekly.md'])
    await expect(rowOf(page, 'Prices.md').last()).toHaveAttribute('aria-current', /.+/)
    // it is theirs already: there is nothing to copy
    await page.locator('[data-bar-part="menu"]').click()
    expect(await menuOf(page)).not.toContain(words('copy'))
    await page.keyboard.press('Escape')
    expect(names(await ownFiles(shop, editor))).toEqual(['Prices.md', 'Weekly.md'])
    expect((await shop.files()).map((file) => file.name)).toEqual(['Prices.md'])
  })

  await test.step('it goes back under another name: the one it has is taken there', async () => {
    await publishButton(page).click()
    await publishNow(page).click()
    const name = publishing(page).locator('[data-private-name]')
    await expect(name).toBeFocused()
    await expect(name).toHaveValue('Prices')
    await expect(publishing(page)).toContainText('This name is taken here')
    await expectNoSeriousViolations(page)
    await name.fill('a/b')
    await expect(publishNow(page)).toBeDisabled()
    await name.fill('Prices of Eddie')
    await publishNow(page).click()
    await expect(publishing(page)).toHaveCount(0)
    await expect(barTitle(page)).toHaveText('Prices of Eddie.md')
    await expectLines(page, ['Ours', '  Prices.md', '  Prices of Eddie.md', words('name'), '  Weekly.md'])
  })

  await test.step('somebody else is not offered to keep it, and may copy it for themselves', async () => {
    await openShown(owners, team, shop.path, homeOf(owners))
    await open(owners, 'Prices of Eddie.md')
    await expect(fileOf(owners)).toContainText('eighty euros')
    await expect(keepButton(owners)).toHaveCount(0)
    await barAction(owners, words('copy'))
    await expect(state(owners)).toHaveText(words('name'))
    await expectLines(owners, ['Ours', '  Prices.md', '  Prices of Eddie.md', words('name'), '  Prices of Eddie.md'])
    await expectLines(page, ['Ours', '  Prices.md', '  Prices of Eddie.md', words('name'), '  Weekly.md'], 'one person does not see what another one keeps')
  })
})


test('publish: where it goes, what is asked on the way, and that nothing is half published', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (409|422|500)/)
  // a page that became a requirement is gone from here, and the open one may hear of it before the next one opens: it
  // reads its note every three seconds while the text is being checked
  consoleGuard.allow(/\/(knowledge|meetings|documents)\/[0-9a-f-]{36}(\/knowledge-note|\/restricted-sources|\/comment-threads\?status=all&limit=500|\/versions\?limit=25)?$/)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const client = clientOf(team)
  const at = { params: shop.params }
  const area = (await client.call('specs.knowledge.private.open', at)).area.id
  const mine = async (name: string, markdown: string, keepPersonalData?: string) =>
    (await client.call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: area }, body: { name, markdown, ...(keepPersonalData ? { keepPersonalData } : {}) } })).file
  const checkout = await client.call('specs.projectDocs.create', { ...at, body: { kind: 'feature', name: 'checkout', title: 'Checkout' } })
  const basket = await client.call('specs.projectDocs.create', { ...at, body: { kind: 'feature', name: 'basket', title: 'Basket' } })
  await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: basket.id }, body: { parentId: checkout.id } })
  await page.setViewportSize(DESK)
  const openNote = (id: string) => openShown(page, team, `${shop.path}/${id}`, editorOf(page))

  await test.step('as a page of the requirements, below another one', async () => {
    const invoice = await mine('Invoice payment', '# Invoice payment\n\nA customer pays by invoice.\n')
    await openNote(invoice.id)
    await publishButton(page).click()
    // without a folder in the project there is nothing to choose
    await expect(publishing(page).locator('[data-knowledge-move-places]')).toHaveCount(0)
    await publishing(page).getByRole('radio', { name: 'Requirements' }).check()
    const places = publishing(page).locator('[data-knowledge-move-places] label')
    await expect(places).toHaveText([words('publish.topPage'), 'Checkout', 'Basket'])
    await expectNoSeriousViolations(page)
    await publishing(page).getByText('Checkout', { exact: true }).click()
    await publishNow(page).click()
    await expect(page).toHaveURL(/\/specs\/SHOP\/features\/[a-z0-9-]+$/, { timeout: 15_000 })
    await expect(page.getByRole('main')).toContainText('A customer pays by invoice.')
    const { items } = await client.call('specs.features.tree', at)
    expect(items.map(({ title, level }) => [title, level])).toEqual([['Checkout', 1], ['Basket', 2], ['Invoice payment', 2]])
    expect((await client.call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: area }, query: { limit: 10 } })).items).toEqual([])
  })

  await test.step('what somebody suggested is decided first', async () => {
    const terms = await mine('Terms', '# Terms\n\nA bill is paid in ten days.\n')
    const suggested = await client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: terms.documentId! }, body: { kind: 'replace', anchor: { quote: { exact: 'ten' } }, text: 'fourteen' } })
    await openNote(terms.id)
    await publishButton(page).click()
    await publishNow(page).click()
    await expect(publishing(page)).toContainText(words('errors.openSuggestions_one', { count: 1 }))
    await page.keyboard.press('Escape')
    await expect(state(page)).toHaveText(words('name'))
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggested.id }, body: {} } as never)
    await expect(editorOf(page)).toContainText('fourteen days')
    await publishButton(page).click()
    await publishNow(page).click()
    await expect(state(page)).not.toHaveText(words('name'))
    await expect(editorOf(page)).toContainText('fourteen days')
  })

  await test.step('personal data is asked about again, now that others read it', async () => {
    const call = await mine('Call', '# Call\n\nRing back on +44 7700 900199 about the ledger.\n', 'Only I use it.')
    await openNote(call.id)
    await publishButton(page).click()
    await publishNow(page).click()
    const asked = publishing(page).locator('[data-private-personal-data]')
    await expect(asked).toContainText('1 phone number')
    await expect(publishNow(page)).toBeDisabled()
    await expectNoSeriousViolations(page)
    await asked.locator('[data-private-reason]').fill('Everybody answers this number.')
    await publishNow(page).click()
    await expect(publishing(page)).toHaveCount(0)
    await expect(state(page)).not.toHaveText(words('name'))
  })

  await test.step('three seconds, pressed twice: once. Then a server that fails: all of it is still private', async () => {
    const slow = await mine('Slow', '# Slow\n\nThis takes its time.\n')
    await openNote(slow.id)
    let isDown = true
    const seen: string[] = []
    await page.route('**/publish', async (route) => {
      seen.push(route.request().method())
      if (isDown) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'down', requestId: 'r' } }) })
      await new Promise((done) => setTimeout(done, 3_000))
      await route.continue()
    })
    await publishButton(page).click()
    await publishNow(page).click()
    await expect(publishing(page).getByRole('alert')).toBeVisible()
    await expect(state(page)).toHaveText(words('name'))
    expect((await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: slow.id } })).file.private).toEqual({ projectId: shop.project.id })
    isDown = false
    seen.length = 0
    await publishNow(page).dblclick()
    await expect(publishNow(page)).toHaveText(words('publish.busy'))
    await expect(publishNow(page)).toBeDisabled()
    await expect(publishing(page)).toHaveCount(0, { timeout: 15_000 })
    expect(seen).toEqual(['POST'])
    await page.unroute('**/publish')
    expect((await shop.files()).map((file) => file.name).sort()).toEqual(['Call', 'Slow', 'Terms'])
  })

  await test.step('published in another tab meanwhile: this one says so and shows how it is', async () => {
    const twice = await mine('Twice', '# Twice\n\nOnce is enough.\n')
    await openNote(twice.id)
    await publishButton(page).click()
    await client.call('specs.knowledge.private.publish', { params: { orgId: team.orgId, fileId: twice.id }, body: { to: { kind: 'knowledge' } } })
    await publishNow(page).click()
    await expect(publishing(page)).toContainText(words('errors.notPrivate'))
    await page.keyboard.press('Escape')
    await expect(publishButton(page)).toHaveCount(0)
    await expect(rowOf(page, 'Twice')).toBeVisible()
  })

  await test.step('what is blocked says why it waits', async () => {
    const rent = await mine('Rent', '# Rent\n\nPay it.\n')
    await openNote(rent.id)
    await editorOf(page).click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(` With ${KEY}.`)
    await expect(publishButton(page)).toHaveAttribute('aria-disabled', 'true', { timeout: READ_MS })
    await expect(publishButton(page)).toHaveAttribute('title', words('notNow.refused'))
    await expect(state(page)).toHaveText(words('name'))
  })
})

test('files: added and dropped only for oneself, and never by accident for the others', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (409|503)/)
  consoleGuard.allow(GONE_FILE)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await shop.folder('Research')
  await notesOfOwner(shop, 'Rules')
  await page.setViewportSize(DESK)
  await openShown(page, team, shop.path, homeOf(page))
  const drop = async (over: Locator, files: readonly PickedFile[]) => {
    const data = await page.evaluateHandle((all) => {
      const carried = new DataTransfer()
      for (const { name, text } of all) carried.items.add(new File([text], name, { type: 'text/markdown' }))
      return carried
    }, files.map(({ name, buffer }) => ({ name, text: buffer.toString() })))
    await over.dispatchEvent('dragover', { dataTransfer: data })
    const told = (await page.locator('[data-knowledge-drop]').count()) > 0 ? await page.locator('[data-knowledge-drop]').textContent() : null
    await over.dispatchEvent('drop', { dataTransfer: data })
    return told
  }

  await test.step('when there is no place for them, they go nowhere', async () => {
    await page.route('**/private-area', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'down', requestId: 'r' } }) }) : route.continue()))
    const chooser = page.waitForEvent('filechooser')
    await add(page, 'private-files')
    await (await chooser).setFiles([md('Diary.md', 'The green lamp was mine.')])
    await expect(page.locator('[data-knowledge-unsent="1"]')).toContainText('Diary.md')
    await expectLines(page, ['Ours', '  Research', '  Rules'])
    expect((await shop.files()).map((file) => file.name)).toEqual(['Rules'])
    await page.unroute('**/private-area')
  })

  await test.step('sent again they still go only to their person, and the first one makes the group', async () => {
    await page.locator('[data-knowledge-unsent-again]').click()
    await expect(page.locator('[data-knowledge-unsent]')).toHaveCount(0)
    await expectLines(page, ['Ours', '  Research', '  Rules', words('name'), '  Diary.md'])
    expect((await shop.files()).map((file) => file.name)).toEqual(['Rules'])
  })

  await test.step('dropped while a private file is open, they stay private, and the words say so', async () => {
    await open(page, 'Diary.md')
    await expect(state(page)).toHaveText(words('name'))
    expect(await drop(fileOf(page), [md('Dropped.md')])).toBe(words('drop.top'))
    await expectLines(page, ['Ours', '  Research', '  Rules', words('name'), '  Diary.md', '  Dropped.md'])
    // beside something of the project they go there
    await open(page, 'Rules')
    await expect(editorOf(page)).toBeVisible()
    expect(await drop(fileOf(page), [md('Shared.md')])).toBe(en('specs.knowledge.drop.top'))
    await expectLines(page, ['Ours', '  Research', '  Rules', '  Shared.md', words('name'), '  Diary.md', '  Dropped.md'])
  })

  await test.step('on a row they go to where the row is', async () => {
    await rowAction(page, words('name'), 'New folder')
    await giveName(page, 'My notes')
    await expect(barTitle(page)).toHaveText('My notes')
    await drop(rowOf(page, 'My notes'), [md('In mine.md')])
    await expectLines(page, ['Ours', '  Research', '  Rules', '  Shared.md', words('name'), '  My notes', '    In mine.md', '  Diary.md', '  Dropped.md'])
    await drop(rowOf(page, 'Research'), [md('In research.md')])
    await expectLines(page, ['Ours', '  Research', '    In research.md', '  Rules', '  Shared.md', words('name'), '  My notes', '    In mine.md', '  Diary.md', '  Dropped.md'])
  })

  await test.step('dragged among themselves, and not to the others or back', async () => {
    const status = page.locator('[data-tree-said]')
    await rowOf(page, 'Diary.md').dragTo(rowOf(page, 'My notes'))
    await expectLines(page, ['Ours', '  Research', '    In research.md', '  Rules', '  Shared.md', words('name'), '  My notes', '    Diary.md', '    In mine.md', '  Dropped.md'])
    await rowOf(page, 'Diary.md').dragTo(rowOf(page, 'Research'))
    await expect(status).toContainText(words('stays.own', { name: 'Diary.md' }))
    await rowOf(page, 'Shared.md').dragTo(rowOf(page, 'My notes'))
    await expect(status).toContainText(words('stays.shared', { name: 'Shared.md' }))
    await expectLines(page, ['Ours', '  Research', '    In research.md', '  Rules', '  Shared.md', words('name'), '  My notes', '    Diary.md', '    In mine.md', '  Dropped.md'])
    expect((await shop.files()).map((file) => file.name).sort()).toEqual(['In research.md', 'Rules', 'Shared.md'])
  })

  await test.step('found by their names with the sign of what nobody else sees, and by what is in them', async () => {
    await page.locator('[data-tree-filter-button]').click()
    await page.locator('[data-tree-search]').fill('In ')
    await expectLines(page, ['In research.md', `In mine.md [${words('name')}]`])
    await page.locator('[data-tree-search]').fill('green lamp')
    await page.locator('[data-tree-search]').press('Enter')
    const hit = page.locator('[data-knowledge-hit]')
    await expect(hit).toHaveCount(1)
    await expect(hit.locator('[data-only-you]')).toHaveText(words('name'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-tree-filter-button]').click()
  })

  await test.step('renamed and deleted by their person, a folder with what is in it, and brought back', async () => {
    const before = ['Ours', '  Research', '    In research.md', '  Rules', '  Shared.md', words('name')]
    await rowAction(page, 'Dropped.md', 'Rename')
    await giveName(page, 'Renamed')
    await expectLines(page, [...before, '  My notes', '    Diary.md', '    In mine.md', '  Renamed.md'])
    await open(page, 'My notes')
    await expect(folderPageOf(page)).toBeVisible()
    await barAction(page, 'Delete')
    await expect(page.locator('[data-knowledge-delete-counts]')).toContainText('2 files')
    await page.locator('[data-knowledge-delete-confirm]').click()
    await expectLines(page, [...before, '  Renamed.md'])
    await rowAction(page, 'Renamed.md', 'Delete')
    await expect(page.locator('[data-knowledge-delete-counts]')).toHaveAttribute('data-knowledge-delete-counts', '0')
    await page.locator('[data-knowledge-delete-confirm]').click()
    // the last one takes the line with it
    await expectLines(page, before.slice(0, -1))
    // both are in the list of what was deleted, by themselves
    await page.goto(`${new URL(page.url()).origin}${shop.path}?show=deleted`)
    await expect(deletedOwn(page)).toHaveCount(2)
    await deletedOwn(page).getByRole('button', { name: 'Bring back My notes' }).click()
    await expect(folderPageOf(page)).toBeVisible()
    await expect(state(page)).toHaveText(words('name'))
    await expectLines(page, [...before, '  My notes', '    Diary.md', '    In mine.md'])
  })
})

test('private pages have pages below them: made, copied, deleted and brought back together, and published one by one', async ({ page: owners, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(GONE_FILE)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!
  // what is below a deleted page may be asked for just before the tree knows that it is gone
  editor.consoleGuard.allow(GONE_FILE)
  const { page } = editor
  for (const one of [owners, page]) await one.setViewportSize(DESK)
  const place = { orgId: team.orgId, placeId: shop.project.id }
  const guide = await clientOf(team).call('specs.knowledge.tree.createPage', { params: place, body: { name: 'Guide', under: null, markdown: 'For everybody.\n' } })
  await clientOf(team).call('specs.knowledge.tree.createPage', { params: place, body: { name: 'Paying', under: { fileId: guide.file.id }, markdown: 'By card.\n' } })
  await openShown(page, team, shop.path, homeOf(page))
  const below = page.locator('[data-knowledge-pages-below]')
  const news = page.locator('[data-knowledge-news]')

  await test.step('a page below a private page, from its menu and in its text, is private too', async () => {
    await writeForMe(page, 'Trip', 'We go in May.')
    await barAction(page, 'New page below')
    await expect(dialogOf(page, 'knowledge-note')).toContainText(`It goes in Trip. ${words('goesOnlyToYou')}`)
    await giveName(page, 'Hotel')
    await expect(barTitle(page)).toHaveText('Hotel')
    await expect(state(page)).toHaveText(words('name'))
    await open(page, 'Trip')
    await expect(below.getByRole('link')).toHaveText(['Hotel'])
    await editorOf(page).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/page')
    await page.getByRole('option', { name: 'Page below this one' }).click()
    await giveName(page, 'Train')
    await expect(editorOf(page).getByRole('link', { name: 'Train' })).toBeVisible()
    await expect(below.getByRole('link')).toHaveText(['Hotel', 'Train'])
    await expectLines(page, ['Ours', '  Guide', '    Paying', words('name'), '  Trip', '    Hotel', '    Train'])
    await expectNoSeriousViolations(page)
    expect(names(await shop.files())).toEqual(['Guide', 'Paying'])
    expect(names(await ownFiles(shop, editor))).toEqual(['Hotel', 'Train', 'Trip'])
  })

  await test.step('copied and deleted with what is below it, and brought back from the message', async () => {
    const own = async () => (await ownFiles(shop, editor)).length
    await rowAction(page, 'Trip', 'Make a copy')
    await expect(news).toContainText('2 pages')
    await expect(state(page)).toHaveText(words('name'))
    expect(await own()).toBe(6)
    for (const isLast of [false, true]) {
      await barAction(page, 'Delete')
      await expect(page.locator('[data-knowledge-delete-counts]')).toContainText('2 pages')
      await page.locator('[data-knowledge-delete-confirm]').click()
      await expectLines(page, ['Ours', '  Guide', '    Paying', words('name'), '  Trip', '    Hotel', '    Train'])
      expect(await own()).toBe(3)
      if (isLast) break
      await news.getByRole('button', { name: 'Bring back' }).click()
      await expect(state(page)).toHaveText(words('name'))
      expect(await own()).toBe(6)
    }
  })

  await test.step('an owner of the organisation is told of none of it', async () => {
    await openShown(owners, team, `${shop.path}?show=deleted`, barTitle(owners))
    await expect(owners.getByRole('heading', { name: 'Nothing was deleted' })).toBeVisible()
    await expectLines(owners, ['Ours', '  Guide', '    Paying'])
    await expect(owners.locator('[data-knowledge-hidden]')).toHaveCount(0)
  })

  await test.step('published by itself, below a page of the project; what was below it stays private', async () => {
    await open(page, 'Trip')
    await publishButton(page).click()
    await expect(publishing(page)).toContainText(words('publish.below'))
    await publishing(page).getByRole('radio', { name: 'Guide' }).check()
    await expectNoSeriousViolations(page)
    await publishNow(page).click()
    await expect(publishing(page)).toHaveCount(0)
    await expect(publishButton(page)).toHaveCount(0)
    await expectLines(page, ['Ours', '  Guide', '    Paying', '    Trip', words('name'), '  Trip', '    Hotel', '    Train'])
    expect(names(await shop.files())).toEqual(['Guide', 'Paying', 'Trip'])
    expect(names(await ownFiles(shop, editor))).toEqual(['Hotel', 'Train'])
    // the other one learns of the one page
    await open(owners, 'Guide')
    await expect(owners.locator('[data-knowledge-pages-below]').getByRole('link')).toHaveText(['Paying', 'Trip'])
  })
})

test('a recording that nobody opened is kept private, with what an agent found in it, and plays for the others once it is published', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page: editors, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow(GONE_FILE)
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  const { folder } = await clientOf(team).call('specs.knowledge.project.folders.create', { params: shop.params, body: { name: 'Meetings', parentId: null } })
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  await clientOf(team).call('specs.knowledge.tree.move', { params: { orgId: team.orgId, placeId: shop.project.id }, body: { item: { fileId: file }, under: { folderId: folder.id } } })
  await keepRecording(shop, file, 310)
  await putFound(shop, file, WEEKLY_MEETING)
  for (const one of [page, editors]) await one.setViewportSize(DESK)
  const spoken = (at: Page) => fileOf(at).locator('[data-spoken-line="92"]')
  const plays = async (at: Page) => {
    await at.locator('[data-player-button]').click()
    await expect(at.locator('[data-knowledge-player="playing"]')).toBeVisible()
    await at.locator('[data-player-button]').click()
    await expect(at.locator('[data-knowledge-player="still"]')).toBeVisible()
  }

  await test.step('kept private from the bar, beside what was decided: that goes at once, and the recording plays', async () => {
    await openShown(page, team, shop.filePath(file), fileOf(page))
    await showTab(page, 'agent')
    await expect(cards(page)).toHaveCount(4)
    await keepButton(page).click()
    await expect(state(page)).toHaveText(words('name'))
    await expectLines(page, ['Ours', '  Meetings', words('name'), `  ${WEEKLY_MEETING.file}`])
    await expect(cards(page)).toHaveCount(0)
    await expect(panelOf(page)).toContainText(en('specs.knowledge.meeting.not.private'))
    await expect(spoken(page)).toContainText('Take the higher number.')
    await plays(page)
    await expectNoSeriousViolations(page)
  })

  await test.step('nothing of it is left in the project', async () => {
    await openShown(editors, team, `${specsPaths.project(team.orgSlug, shop.project.key)}/knowledge`, homeOf(editors))
    await expectLines(editors, ['Ours', '  Meetings'])
    expect(await found({ team, params: shop.params } as KnowledgeShop, 'higher number', team.people[EDITOR])).toEqual([])
    await editors.goto(`${new URL(editors.url()).origin}${shop.filePath(file)}`)
    await expect(editors.locator(NOTHING_HERE)).toBeVisible()
  })

  await test.step('published, everybody hears it, and an agent can look for decisions again', async () => {
    await publishButton(page).click()
    await publishing(page).getByRole('radio', { name: 'Meetings' }).check()
    await publishNow(page).click()
    await expect(said(page)).toContainText(words('said.published', { name: WEEKLY_MEETING.file }))
    await expect(panelOf(page)).not.toContainText(en('specs.knowledge.meeting.not.private'))
    await expect(cards(page)).toHaveCount(0)
    await editors.reload()
    await expect(spoken(editors)).toContainText('Take the higher number.', { timeout: READ_MS })
    await plays(editors)
    await expect(editors.locator('[data-meeting-hint="none"]')).toBeVisible()
    await expectLines(editors, ['Ours', '  Meetings', `    ${WEEKLY_MEETING.file}`])
  })
})

test('who may: a Viewer keeps notes and publishes nothing, others see no such place', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'editor' }, { email: 'member@acme.test', orgRole: 'viewer' }])
  const shop = await knowledgeShop(team, { [VIEWER]: 'viewer', 'member@acme.test': 'viewer' })
  await notesOfOwner(shop, 'Rules')
  const viewer = team.people[VIEWER]!
  let note = ''

  await test.step('a Viewer of the project', async () => {
    const { page } = viewer
    await page.setViewportSize(DESK)
    await openShown(page, team, shop.path, homeOf(page))
    await page.locator('[data-tree-add-button]').click()
    expect(await menuOf(page)).toEqual([words('add.page'), words('add.files')])
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    note = await writeForMe(page, 'What I noticed', 'The button is hard to find.')
    await expectLines(page, ['Ours', '  Rules', words('name'), '  What I noticed'])
    await expect(publishButton(page)).toHaveCount(0)
    await page.locator('[data-bar-part="menu"]').click()
    expect(await menuOf(page)).toEqual(expect.arrayContaining(['Rename', 'Move…', 'Delete']))
    await page.keyboard.press('Escape')
    await choose(page, () => add(page, 'private-files'), [md('Diary.md')])
    await openRowMenu(page, 'Diary.md')
    expect(await menuOf(page)).toEqual(expect.arrayContaining(['Rename', 'Move…', 'Delete']))
    await page.keyboard.press('Escape')
    // what is the project's is only read
    await open(page, 'Rules')
    await expect(state(page)).not.toHaveText(words('name'))
    await barAction(page, words('copy'))
    await expect(state(page)).toHaveText(words('name'))
    await expect(editorOf(page)).toContainText('What everybody knows.')
    expect(names(await shop.files())).toEqual(['Rules'])
  })

  await test.step('who only reads in the organisation has no such place', async () => {
    const reader = team.people['member@acme.test']!
    await reader.page.setViewportSize(DESK)
    await openShown(reader.page, team, shop.path, homeOf(reader.page))
    await expectLines(reader.page, ['Ours', '  Rules'])
    await expect(reader.page.locator('[data-tree-add-button]')).toHaveCount(0)
    await open(reader.page, 'Rules')
    await reader.page.locator('[data-bar-part="menu"]').click()
    expect(await menuOf(reader.page)).not.toContain(words('copy'))
    await reader.page.keyboard.press('Escape')
  })

  await test.step('somebody of another organisation finds nothing at these addresses', async () => {
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await signInAs(page, 'member@globex.test', '/')
      for (const path of [`/orgs/${team.orgId}/spec-projects/${shop.project.id}/private-area`, `/orgs/${team.orgId}/knowledge/${note}`]) {
        const answer = await page.request.get(`/api/v1${path}`)
        expect([path, answer.status(), (await answer.text()).includes('noticed')]).toEqual([path, 404, false])
      }
    } finally {
      await context.close()
    }
  })
})

test('the agent says which page nobody else sees', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  await connectModel(team)
  await notesOfOwner(shop, 'Rules')
  const editor = team.people[EDITOR]!
  const { page } = editor
  const client = clientOf(team, editor)
  const area = (await client.call('specs.knowledge.private.open', { params: shop.params })).area.id
  const { file } = await client.call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: area }, body: { name: 'Budget', markdown: '# Budget\n\nThe budget is 7,300 euros.\n' } })
  const rules = (await shop.files())[0]!
  for (const one of [file, rules]) await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: one.id } })).file.status, { timeout: READ_MS }).toBe('ready')
  const { chat } = await client.call('specs.agentChats.create', { params: shop.params, body: {} }, { idempotencyKey: randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'What may it cost?' } }, { idempotencyKey: randomUUID() })
  await finishCiting(team.orgId, chat.id, `It may cost 7,300 euros [kb:${file.id}], and the rules say nothing of it [kb:${rules.id}].`)
  // what the turn was given, as the server notes it
  await systemSql([`update spec_agent_chat_messages set given_files = array[${literal(file.id)}, ${literal(rules.id)}]::uuid[] where chat_id = ${literal(chat.id)} and role = 'agent'`])
  await page.setViewportSize({ width: 1280, height: 800 })
  const item = page.locator(`[data-chat-item="${chat.id}"]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/ask`, item)
  await item.click()
  const answer = page.locator('[data-chat-message="agent"]')
  await expect(answer.locator('[data-answer-private-files]')).toHaveText(en('specs.agent.chat.privateFiles_one', { count: 1 }))
  const chips = answer.locator('[data-citation="kb"]')
  await expect(chips).toHaveText([en('specs.agent.chat.privateChip', { page: 'Budget' }), 'Rules'])
  await expect(chips.first().locator('svg')).toBeVisible()
  await expect(chips.last().locator('svg')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await chips.first().click()
  await expect(state(page)).toHaveText(words('name'))
  // published, it is a page like any other, also in the answer of before. Its page is closed first: one that still loads would ask for what has moved
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/ask`, item)
  await client.call('specs.knowledge.private.publish', { params: { orgId: team.orgId, fileId: file.id }, body: { to: { kind: 'knowledge' } } })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/ask`, item)
  await item.click()
  await expect(chips).toHaveText(['Budget', 'Rules'])
  await expect(answer.locator('[data-answer-private-files]')).toHaveCount(0)
})

test('links to and from it, another project of the same person, the project deleted and brought back, and who left and came back', async ({ page: owners, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!
  const { page } = editor
  for (const one of [owners, page]) await one.setViewportSize(DESK)
  // what is not there for somebody answers so
  for (const guard of [consoleGuard, guardOf(team, page)!]) guard.allow(/status of 404/)
  const mine = clientOf(team, editor)
  const { area } = await mine.call('specs.knowledge.private.open', { params: shop.params })
  const write = async (placeId: string, name: string, text: string) => (await mine.call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: placeId }, body: { name, markdown: `# ${name}\n\n${text}\n` } })).file.id
  const at = (id: string) => `${shop.path}/${id}`
  const rules = await write(shop.project.id, 'Rules', 'Everybody pays at once.')
  const ideas = await write(area.id, 'Ideas for payment', `First come [the rules](${at(rules)}). Customers could pay by blue invoice.`)
  // its person can write its address into a page of the project, as they can that of nothing at all
  const plan = await write(shop.project.id, 'Plan', `See [the idea](${at(ideas)}) and [an old page](${at(randomUUID())}).`)
  const textOf = (one: Page) => fileOf(one).locator('.spec-editor-content')
  /** Presses a link in the text as somebody does who writes: it opens in a tab of its own. */
  const follow = async (one: Page, words: string): Promise<Page> => {
    const opened = one.context().waitForEvent('page')
    await textOf(one).getByText(words, { exact: true }).click({ modifiers: ['ControlOrMeta'] })
    return await opened
  }

  await test.step('a private page leads to one of the project', async () => {
    await openShown(page, team, at(ideas), textOf(page))
    await expect(textOf(page)).toContainText('blue invoice', { timeout: READ_MS })
    const tab = await follow(page, 'the rules')
    await expect(textOf(tab)).toContainText('Everybody pays at once.', { timeout: READ_MS })
    await tab.close()
  })

  await test.step('a page of the project leads its person there, and everybody else to the same words as an address of nothing', async () => {
    await openShown(page, team, at(plan), textOf(page))
    const own = await follow(page, 'the idea')
    await expect(textOf(own)).toContainText('blue invoice', { timeout: READ_MS })
    await expect(state(own)).toHaveText(words('name'))
    await own.close()
    await openShown(owners, team, at(plan), textOf(owners))
    const told: string[] = []
    for (const link of ['the idea', 'an old page']) {
      const tab = await follow(owners, link)
      await expect(tab.locator(NOTHING_HERE)).toBeVisible({ timeout: READ_MS })
      told.push(await tab.locator(NOTHING_HERE).innerText())
      await tab.close()
    }
    expect(told[0]).toBe(told[1]!)
    expect(told[0]).not.toContain('Ideas')
  })

  await test.step('nobody can be mentioned in a comment there, or named as the one who keeps it', async () => {
    await openShown(page, team, at(ideas), textOf(page))
    await showTab(page, 'connections')
    await expect(aboutOf(page).locator('[data-knowledge-fact="sees"]')).toContainText(words('name'))
    await expect(aboutOf(page).locator('[data-knowledge-file-owner]')).toHaveCount(0)
    const file = { orgId: team.orgId, fileId: ideas }
    await expect(mine.call('specs.knowledge.owner.set', { params: file, body: { owner: { userId: userIdOf(team, 'owner@acme.test') } } })).rejects.toMatchObject({ code: 'validation_failed' })
    await showTab(page, 'comments')
    await textOf(page).getByText('blue invoice').click({ clickCount: 3 })
    await page.keyboard.press('ControlOrMeta+Alt+m')
    await expect(page.getByRole('textbox', { name: 'Comment', exact: true })).toBeFocused()
    await page.keyboard.type('Ask @Ol')
    await expect(page.locator('[data-mention-picker="empty"]')).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await test.step('another project of theirs has nothing of it', async () => {
    const other = await createProject(team, { name: 'Returns', key: 'RET' })
    await addProjectMember(team, other.id, EDITOR, 'editor')
    const returns = `${specsPaths.project(team.orgSlug, 'RET')}/knowledge`
    await openShown(page, team, returns, homeOf(page))
    await expectLines(page, [])
    expect((await mine.call('specs.knowledge.private.get', { params: { orgId: team.orgId, projectId: other.id } })).area).toBeNull()
    expect(await found({ ...shop, params: { orgId: team.orgId, projectId: other.id } }, 'blue invoice', editor)).toEqual([])
    // at an address that somebody put together by hand it is read, and not published into the wrong project
    await openShown(page, team, `${returns}/${ideas}`, textOf(page))
    await expect(state(page)).toHaveText(words('name'))
    await expect(publishButton(page)).toHaveCount(0)
  })

  const all = ['Ours', '  Plan', '  Rules', words('name'), '  Ideas for payment']
  await test.step('the project is deleted: it is gone with it, and comes back with it', async () => {
    await clientOf(team).call('specs.projects.delete', { params: shop.params })
    await openShown(page, team, at(ideas), page.getByRole('heading', { name: 'Page not found' }))
    await expect(mine.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: ideas } })).rejects.toMatchObject({ code: 'not_found' })
    await clientOf(team).call('specs.projects.restore', { params: shop.params })
    await openShown(page, team, at(ideas), textOf(page))
    await expect(textOf(page)).toContainText('blue invoice')
    await expectLines(page, all)
  })

  await test.step('who left the project reads nothing there, their own neither; as a Viewer they have all of it again and publish nothing', async () => {
    const members = owners.locator('[data-settings-table="project-members"]')
    await openShown(owners, team, specsPaths.settings(team.orgSlug, 'SHOP', 'members'), members)
    await members.locator(`tr[data-row-key="${userIdOf(team, EDITOR)}"]`).getByRole('button', { name: /^Remove / }).click()
    // it is said of everybody, and not that there is something
    await expect(dialogOf(owners, 'remove-project-member')).toContainText(words('leaving.they'))
    await expectNoSeriousViolations(owners)
    await dialogOf(owners, 'remove-project-member').getByRole('button', { name: en('specs.members.remove'), exact: true }).click()
    await expect(dialogOf(owners, 'remove-project-member')).toHaveCount(0)
    await openShown(page, team, at(ideas), page.getByRole('heading', { name: 'Page not found' }))
    await expect(page.getByRole('main')).not.toContainText('Ideas')
    await expect(mine.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: ideas } })).rejects.toMatchObject({ code: 'not_found' })
    // and nobody has got it meanwhile
    await openShown(owners, team, at(ideas), owners.locator(NOTHING_HERE))
    await expectLines(owners, ['Ours', '  Plan', '  Rules'])
    await addProjectMember(team, shop.project.id, EDITOR, 'viewer')
    await openShown(page, team, at(ideas), textOf(page))
    await expect(textOf(page)).toContainText('blue invoice')
    await expectLines(page, all)
    await expect(publishButton(page)).toHaveCount(0)
  })

  await test.step('who leaves the organisation reads what becomes of their own', async () => {
    await openShown(page, team, `/o/${team.orgSlug}/settings/members`, page.getByRole('button', { name: en('web.settings.members.leave') }))
    await page.getByRole('button', { name: en('web.settings.members.leave') }).click()
    await expect(dialogOf(page, 'leave')).toContainText(words('leaving.you'))
    await page.keyboard.press('Escape')
    await expect(dialogOf(page, 'leave')).toHaveCount(0)
  })
})

test('on a phone, in the dark, at 200 % and by keyboard', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const client = clientOf(team)
  const area = (await client.call('specs.knowledge.private.open', { params: shop.params })).area.id
  const own = { orgId: team.orgId, projectId: area }
  const folder = (await client.call('specs.knowledge.project.folders.create', { params: own, body: { name: 'My notes', parentId: null } })).folder.id
  const long = 'A long name of a note that somebody gave without thinking of others '.repeat(2).trim()
  const note = (await client.call('specs.knowledge.project.createNote', { params: own, body: { name: long, markdown: '# Ideas\n\nPay by invoice.\n', folderId: folder } })).file.id
  await client.call('specs.knowledge.project.createNote', { params: own, body: { name: 'Zebra', markdown: '# Zebra\n\nPay by phone.\n', folderId: folder } })
  await shop.folder('Research')

  for (const [width, height] of [[390, 700], [320, 600], [720, 450], [1280, 800], [1440, 900]] as const) {
    await test.step(`${width} pixels`, async () => {
      await page.setViewportSize({ width, height })
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await openShown(page, team, `${shop.path}/${note}`, editorOf(page))
        await expect(state(page)).toBeInViewport()
        await expect(state(page)).toHaveText(words('name'))
        await noWiderThanScreen(page)
        await expectNoSeriousViolations(page)
        // where the bar has no room for it, it stands in its menu
        if (await publishButton(page).isVisible()) await publishButton(page).click()
        else await barAction(page, words('publish.open'))
        await expect(publishNow(page)).toBeVisible()
        await publishNow(page).scrollIntoViewIfNeeded()
        await expect(publishNow(page)).toBeInViewport()
        await noWiderThanScreen(page)
        await expectNoSeriousViolations(page)
        await page.keyboard.press('Escape')
        await expect(publishing(page)).toHaveCount(0)
      }
    })
  }

  await test.step('by keyboard: from the tree to the page, and published', async () => {
    await openShown(page, team, shop.path, homeOf(page))
    await expect(rowOf(page, 'Zebra')).toBeVisible()
    await rowOf(page, 'Research').focus()
    await page.keyboard.press('End')
    await expect(rowOf(page, 'Zebra')).toBeFocused()
    // out of its folder with the arrow, and not out of what is theirs
    await page.keyboard.press('Alt+ArrowLeft')
    await expect.poll(() => linesOf(page)).toEqual(['Ours', '  Research', words('name'), '  My notes', `    ${long}`, '  Zebra'])
    await page.keyboard.press('Alt+ArrowLeft')
    await expect.poll(() => linesOf(page)).toEqual(['Ours', '  Research', words('name'), '  My notes', `    ${long}`, '  Zebra'])
    await page.keyboard.press('Enter')
    await expect(barTitle(page)).toHaveText('Zebra')
    await expect(editorOf(page)).toContainText('Pay by phone.')
    await publishButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(publishing(page)).toBeVisible()
    await publishNow(page).focus()
    await page.keyboard.press('Enter')
    await expect(publishing(page)).toHaveCount(0)
    await expect(state(page)).not.toHaveText(words('name'))
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  })
})
