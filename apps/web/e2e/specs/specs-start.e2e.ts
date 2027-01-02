/**
 * Where a spec begins (docs/cloud/home.md, "Specs begin with one question"), on the local stack:
 *
 * - "What is there already?" by keyboard, at 320 px and with axe: the idea, code, documents, or both of these; a file of
 *   another type is named and left out; the files and the repository of Home's box are here already.
 * - A person who may not connect a repository to the project reads who can, and starts all the same.
 * - A page of the made-up Confluence is chosen for a project that is only named here: the project is made, and the place is
 *   copied before the agent begins.
 * - The project and its documents are made ready here, and the words go on to the project's page **New change**
 *   (`specs-new-change.e2e.ts`, also for an idea that has a spec already): no spec is made before the person agrees there.
 * - A file with a secret in it is named, and does not go on with the words.
 * - The page leads to the settings in the middle: what was begun is here again, and after a reload the files that the browser did not
 *   keep are named. The only repository is chosen by itself, and an AI is connected on the page (QAL-1).
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const RULES = { name: 'Basket rules.md', mimeType: 'text/markdown', buffer: Buffer.from('# Basket rules\n\nA basket is kept for 30 days after the last change.\n') }
const PROGRAM = { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }

const start = (team: SpecsTeam) => `${stack.web}/o/${team.orgSlug}/specs/start`
const box = (page: Page) => page.getByRole('textbox', { name: en('specs.start.title') })
const already = (page: Page, what: 'idea' | 'code' | 'documents') => page.locator(`[data-already="${what}"]`)
/** A photo that broke on its way. */
const DAMAGED = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]), Buffer.alloc(3000, 0x5a)])
/** A document of Word that came only in part: its beginning, and not the list of its parts at the end. */
const CUT_SHORT = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(3000, 0x5a)])
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const pick = (page: Page, files: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]) => page.locator('[data-spec-documents] [data-chat-files-input]').setInputFiles(files)
const go = (page: Page) => page.locator('[data-spec-start-go]')
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

/** The page New change of the project opens with the words; its key when it is known, else any. */
async function goesOn(page: Page, words: string, key = '[A-Z0-9]+') {
  await expect(page).toHaveURL(url => new RegExp(`/specs/${key}/new$`).test(url.pathname), { timeout: 60_000 })
  await expect(page.locator('[data-change-form] textarea')).toHaveValue(words)
}

test('what is there already: code and documents, by keyboard and on a phone, and what Home handed over', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = installed.repositories[0]!
  await openShown(page, team, `${stack.web}/o/${team.orgSlug}/home`, page.locator('[data-home-box]'))

  // From Home: the words, a file and the repository
  await page.locator('[data-home-box] textarea').fill('Customers should keep their basket when they sign in.')
  await page.locator('[data-home-box] [data-chat-files-input]').setInputFiles(RULES)
  await page.locator('[data-home-code]').click()
  await page.locator(`[data-code-choice="${repo.fullName}"] input`).check()
  await expect(page.locator('[data-home-code]')).toHaveText(repo.fullName)
  await expectNoSeriousViolations(page)
  await page.locator('[data-home-start]').click()

  await expect(page).toHaveURL(start(team))
  await expect(box(page)).toHaveValue('Customers should keep their basket when they sign in.')
  await expect(already(page, 'idea')).toHaveAttribute('aria-pressed', 'false')
  await expect(already(page, 'code')).toHaveAttribute('aria-pressed', 'true')
  await expect(already(page, 'documents')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator(`[data-code-choice="${repo.fullName}"] input`)).toBeChecked()
  await expect(page.locator('[data-chat-file]')).toHaveCount(1)
  // One that the agent cannot read is named; the other stays
  await pick(page, [PROGRAM])
  await expect(page.locator('[data-spec-documents] [role="alert"]')).toContainText('setup.exe')
  await expect(page.locator('[data-chat-file]')).toHaveCount(1)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 780 })
  await noOverflow(page)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  // By keyboard: only the idea closes both questions, and what was given is there when they are opened again
  await already(page, 'idea').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-spec-code], [data-spec-documents]')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(page.locator(`[data-code-choice="${repo.fullName}"] input`)).toBeChecked()
  await already(page, 'documents').press('Space')
  await expect(page.locator('[data-chat-file]')).toHaveCount(1)

  await page.getByLabel(en('specs.start.projectName')).fill('Shop')
  await go(page).click()
  await goesOn(page, 'Customers should keep their basket when they sign in.')
  await expect(page.locator('[data-change-file="ready"]')).toContainText('Basket rules.md')
  const client = clientOf(team)
  const [project] = (await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
  expect([project!.name, project!.visibility]).toEqual(['Shop', 'private'])
  const at = { orgId: team.orgId, projectId: project!.id }
  expect((await client.call('specs.repositories.list', { params: at, query: {} })).items.map(one => one.fullName)).toEqual([repo.fullName])
  expect((await client.call('specs.knowledge.project.list', { params: at, query: {} })).items.map(one => [one.name, one.status])).toEqual([['Basket rules.md', 'ready']])
  const specs = async () => (await client.call('specs.specs.list', { params: at, query: {} })).items
  expect(await specs(), 'nothing is made before the person says so').toEqual([])
  // There is no AI model here: the person writes it
  await page.locator('[data-change-go="write"]').click()
  await expect(page).toHaveURL(/\/s\/customers-should-keep/, { timeout: 30_000 })
  expect(await specs()).toHaveLength(1)

  // The project's specs stand below the question, and its code is no question any more
  await openShown(page, team, start(team), page.locator('[data-start-spec]'))
  await expect(page.locator('[data-start-spec]')).toHaveCount(1)
  await expect(page.locator('[data-start-spec]')).toContainText(en('specs.start.specs.requirements'))
  await already(page, 'code').click()
  await expect(page.locator(`[data-spec-code-there] [data-code-read="${repo.fullName}"]`), 'how much of it is read').toBeVisible()
  await expect(page.locator(`[data-code-choice="${repo.fullName}"]`)).toHaveCount(0)
  await expectNoSeriousViolations(page)

  // Somebody who writes in a project without its code reads who can connect it, and starts all the same
  const other = await createProject(team, { name: 'Returns', key: 'RET' })
  await addProjectMember(team, other.id, EDITOR, 'editor')
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, start(team), editor.locator('[data-spec-start-project]:enabled'))
  await editor.locator('[data-spec-start-project]').selectOption({ label: 'Returns' })
  await already(editor, 'code').click()
  await expect(editor.locator('[data-spec-code]')).toHaveText(en('specs.start.code.ask'))
  await expectNoSeriousViolations(editor)
  await box(editor).fill('A return without a receipt. The shop looks it up.')
  await go(editor).click()
  await goesOn(editor, 'A return without a receipt. The shop looks it up.', 'RET')
})

test('the page says who will see what is begun, and that is who sees it: owners and admins of the organisation too', async ({ page, browser, specsTeam }) => {
  const ADMIN = 'admin@acme.test'
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }])
  await createProject(team, { name: 'Returns', key: 'RET', visibility: 'private' })
  await createProject(team, { name: 'Basket', key: 'BSK', visibility: 'organisation' })
  const says = page.locator('[data-spec-start-step=""]')
  const place = page.locator('[data-spec-start-project]')
  await openShown(page, team, start(team), page.locator('[data-spec-start-project]:enabled'))
  await place.selectOption({ label: 'Returns' })
  await expect(says).toHaveText(en('specs.start.seenByMembers'))
  await place.selectOption({ label: 'Basket' })
  await expect(says).toHaveText(en('specs.start.seenByAll'))
  await place.selectOption({ label: en('specs.start.newProject') })
  await expect(says).toHaveText(en('specs.start.seenByYou'))
  await page.getByLabel(en('specs.start.projectName')).fill('Shop')
  await box(page).fill('Customers should keep their basket when they sign in.')
  await go(page).click()
  await goesOn(page, 'Customers should keep their basket when they sign in.')
  const seenBy = async (who?: string) => (await clientOf(team, who ? team.people[who] : undefined).call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items.map(one => one.name).sort()
  expect(await seenBy()).toEqual(['Basket', 'Returns', 'Shop'])
  expect(await seenBy(ADMIN)).toEqual(['Basket', 'Returns', 'Shop'])
  expect(await seenBy(EDITOR)).toEqual(['Basket'])
})

test('a page of Confluence is chosen while the project is only a name, and is copied before the words go on', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  // Off for the organisation: the page does not speak of it
  await openShown(page, team, start(team), page.locator('[data-spec-start-go]:enabled'))
  await expect(already(page, 'documents')).toContainText(en('specs.start.already.filesDoes'))
  await already(page, 'documents').click()
  // the group beside it is of the systems that the agent asks, which is another feature
  await expect(page.locator('[data-spec-documents]')).toBeVisible()
  await expect(page.locator('[data-spec-place], .spec-places:not([data-spec-systems])')).toHaveCount(0)

  const tag = randomUUID().slice(0, 8)
  const name = `Basket pages ${tag}`
  const order = await fetch(`${stack.fakeDocuments}/_dev/space`, { method: 'POST', body: JSON.stringify({ product: 'cloud', space: `B${tag.toUpperCase()}`, name, pages: 3, levels: 1 }) })
  expect(order.ok).toBe(true)
  await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name: 'Company wiki', address: 'https://fabrikam.atlassian.net/wiki', credential: { token: 'made-up-confluence-cloud-token' }, places: [] } })
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)

  await openShown(page, team, start(team), page.locator('[data-spec-start-go]:enabled'))
  await expect(already(page, 'documents')).toContainText(en('specs.start.already.documentsDoes'))
  await box(page).fill('Returns by post. The label is in the parcel.')
  // what was chosen on the first visit still is
  await expect(already(page, 'documents')).toHaveAttribute('aria-pressed', 'true')
  await expectNoSeriousViolations(page)
  await page.getByLabel(en('specs.start.projectName')).fill('Post')
  await page.locator('[data-spec-place]', { hasText: 'Company wiki' }).click()
  // The project is there now, and the dialog has the connection already
  const dialog = page.locator('dialog[data-settings-dialog="choose-place"]')
  await expect(dialog.locator('[data-choose-connection] option:checked')).toHaveText('Company wiki')
  await dialog.locator('[data-place-picker="space"]').getByRole('searchbox').fill(tag.toUpperCase())
  await dialog.locator('[data-place-picker="space"]').getByLabel(name).check()
  await dialog.locator('[data-choose-count]').click()
  await expect(dialog.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
  await dialog.locator('[data-choice="readers:everyone"]').check()
  await dialog.locator('[data-readers-sure]').check()
  await dialog.locator('[data-choose-start]').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.spec-copying li')).toHaveCount(1)
  await expect(page.locator('[data-spec-start-project] option:checked')).toHaveText('Post')
  await expectNoSeriousViolations(page)

  await go(page).click()
  await goesOn(page, 'Returns by post. The label is in the parcel.')
  const projects = (await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
  expect(projects.map(one => one.name)).toEqual(['Post'])
  // What is copied is there when New change opens
  const files = (await client.call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: projects[0]!.id }, query: { limit: 100 } })).items
  expect(files.length).toBeGreaterThanOrEqual(3)
})

test('two presses make one project, a file with a secret in it and a damaged photo are named and stay behind, and the words go on to New change', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await openShown(page, team, start(team), page.locator('[data-spec-start-go]:enabled'))
  await box(page).fill('Customers should keep their basket when they sign in.')
  await already(page, 'documents').click()
  // QAL-1: a photo that does not open is said at once; without an AI model the button promises no draft
  const secret = { name: 'access.md', mimeType: 'text/markdown', buffer: Buffer.from(`# Access\n\nThe key is ghp_${'a1B2c3D4e5F6'.repeat(3)}.\n`) }
  await pick(page, [RULES, secret, { name: 'Whiteboard.jpg', mimeType: 'image/jpeg', buffer: DAMAGED }, { name: 'Old note.docx', mimeType: DOCX, buffer: CUT_SHORT }])
  await expect(page.locator('[data-chat-files-damaged]')).toHaveText(en('cloud.start.files.damaged_other', { names: 'Whiteboard.jpg and Old note.docx' }))
  await expect(go(page)).toHaveText(en('specs.start.goAlone'))
  await expect(page.locator('main')).toContainText(en('specs.start.lineAlone'))
  await expect(page.locator('[data-no-model]')).toContainText(en('specs.start.noModel'))
  await expectNoSeriousViolations(page)
  await page.getByLabel(en('specs.start.projectName')).fill('Shop')
  await go(page).dblclick()
  await expect(page.locator('[data-spec-start-step="documents"]')).toBeVisible({ timeout: 30_000 })
  await goesOn(page, 'Customers should keep their basket when they sign in.')
  await expect(page.locator('[data-change-file="ready"]')).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator('[data-change-file="ready"]')).toContainText('Basket rules.md')
  // what stayed behind is in the list with what became of it, and why stands there too
  const behind = (name: string) => page.locator('[data-change-file="unreadable"]').filter({ hasText: name })
  await expect(behind('access.md')).toHaveCount(1)
  await expect(behind('Whiteboard.jpg')).toHaveCount(1, { timeout: 60_000 })
  await expect(behind('Old note.docx')).toHaveCount(1, { timeout: 60_000 })
  const why = (name: string) => page.locator('[data-change-file-why]').filter({ hasText: name })
  await expect(why('Whiteboard.jpg')).toContainText(`Whiteboard.jpg: ${en('specs.knowledge.errors.failedImage')} ${en('specs.newChange.files.goOn')}`)
  await expect(why('Old note.docx')).toContainText(`Old note.docx: ${en('specs.knowledge.errors.failedConvert')}`)
  await expectNoSeriousViolations(page)
  await why('Old note.docx').getByRole('link').click()
  await expect(page.locator('main')).toContainText(en('specs.knowledge.errors.failedConvert'), { timeout: 30_000 })
  await page.goBack()
  await expect(page.locator('[data-change-form] textarea')).toHaveValue('Customers should keep their basket when they sign in.')
  const client = clientOf(team)
  const projects = (await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
  expect(projects.map((one) => one.name)).toEqual(['Shop'])
  const specs = async () => (await client.call('specs.specs.list', { params: { orgId: team.orgId, projectId: projects[0]!.id }, query: {} })).items
  expect(await specs(), 'nothing is made before the person says so').toEqual([])
  // there is no AI model here: the person writes it
  await page.locator('[data-change-go="write"]').click()
  await expect(page).toHaveURL(/\/s\/customers-should-keep/, { timeout: 30_000 })
  expect(await specs()).toHaveLength(1)
})

test('who goes to the settings in the middle finds what was begun, also after a reload; the only repository is chosen, and an AI is connected right here', async ({ page, browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(180_000)
  const model = await scriptedModel(() => ({ content: 'Which customers do you mean?' }), { reply: 'ok' })
  const team = await specsTeam(browser, [])
  const words = 'Customers should keep their basket when they sign in.'
  const name = page.getByLabel(en('specs.start.projectName'))
  const back = page.locator('[data-way-back]')
  const lost = page.locator('[data-spec-files-lost]')
  const isAt = (path: string) => expect(page).toHaveURL(url => url.pathname === `/o/${team.orgSlug}${path}`)
  await openShown(page, team, start(team), page.locator('[data-spec-start-go]:enabled'))
  await box(page).fill(words)
  await name.fill('Shop')
  await already(page, 'documents').click()
  await pick(page, [RULES])
  await already(page, 'code').click()

  // there and back by the line above the settings: the file is here, too
  await page.locator('[data-spec-code] a[href*="/settings/git"]').first().click()
  await isAt('/settings/git')
  await expect(page.locator('[data-org-settings]')).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-org-settings]' })
  await expect(back).toHaveText(en('specs.start.wayBack'))
  await back.click()
  await isAt('/specs/start')
  await expect(box(page)).toHaveValue(words)
  await expect(name).toHaveValue('Shop')
  await expect(page.locator('[data-chat-file]')).toContainText(['Basket rules.md'])
  await expect(lost).toHaveCount(0)

  // over GitHub, which loads the page again: the file is named, and added once more
  await page.locator('[data-spec-code] a[href*="/settings/git"]').first().click()
  await isAt('/settings/git')
  const [repo] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  await page.goto(`/o/${team.orgSlug}/settings/git?installed=1&account=acme`)
  const installed = page.locator('[data-git-installed]')
  await expect(installed).toContainText(en('specs.start.installed'))
  await installed.getByRole('button', { name: en('specs.start.wayBack') }).click()
  await isAt('/specs/start')
  await expect(box(page)).toHaveValue(words)
  await expect(lost).toHaveText(en('specs.start.documents.lost_one', { names: 'Basket rules.md' }))
  await expectNoSeriousViolations(page)
  await pick(page, [RULES])
  await expect(lost).toHaveCount(0)

  // one repository is no question; "none for now" is an answer that stays
  const only = page.locator(`[data-code-choice="${repo!.fullName}"] input`)
  const none = page.locator('[data-spec-code] [data-code-choice=""] input')
  await expect(only).toBeChecked()
  await none.check()
  await page.locator('[data-no-model]').scrollIntoViewIfNeeded()
  await expect(none).toBeChecked()
  await page.goto(`/o/${team.orgSlug}/specs`)
  await page.goBack()
  await expect(none).toBeChecked({ timeout: 30_000 })
  await expect(lost).toHaveCount(1)
  await pick(page, [RULES])
  await only.check()

  // the AI is connected without leaving the page, and the button promises a draft now
  await expect(go(page)).toHaveText(en('specs.start.goAlone'))
  await page.locator('[data-no-model-connect]').focus()
  await page.keyboard.press('Enter')
  const dialog = page.locator('[data-settings-dialog="add-ai-connection"]')
  const field = (one: string) => dialog.locator(`[data-ai-field="${one}"]`)
  await expect(dialog).toBeVisible()
  await expectNoSeriousViolations(page)
  // Escape leads back to the button, with nothing changed
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-no-model-connect]')).toBeFocused()
  await page.keyboard.press('Enter')
  await field('preset').selectOption('custom')
  await field('name').fill('Team model')
  await field('baseUrl').fill(model.baseUrl)
  await field('models').fill(model.model)
  await field('apiKey').fill('e2e-fake-model-key')
  await dialog.locator('[data-ai-connection-save]').click()
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator('[data-no-model]')).toHaveCount(0)
  await expect(go(page)).toHaveText(en('specs.start.go'))
  // and the page says what is known of the key: only a workspace reaches this address
  await expect(page.getByText(en('web.settings.ai.check.notTried'))).toBeVisible()
  await expect(go(page)).toBeFocused()
  await expect(box(page)).toHaveValue(words)
  await isAt('/specs/start')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL((url) => /\/specs\/[A-Z0-9]+\/new$/.test(url.pathname), { timeout: 60_000 })
  const client = clientOf(team)
  const [project] = (await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
  expect(project!.name).toBe('Shop')
  const at = { orgId: team.orgId, projectId: project!.id }
  expect((await client.call('specs.repositories.list', { params: at, query: {} })).items.map(one => one.fullName)).toEqual([repo!.fullName])
  expect((await client.call('specs.knowledge.project.list', { params: at, query: {} })).items.map(one => one.name)).toEqual(['Basket rules.md'])

  // what was sent is not begun any more
  await openShown(page, team, start(team), page.locator('[data-spec-start-go]:enabled'))
  await expect(box(page)).toHaveValue('')
  await expect(page.locator('[data-spec-code], [data-spec-documents]')).toHaveCount(0)
})

test('an old system: Home suggests Specs, and the project that is made goes on with reading its code', async ({ page, browser, specsTeam, fakeGithub }) => {
  const team = await specsTeam(browser, [])
  const [repo] = (await fakeGithub.installApp(team.org, { repositories: ['policy-demo'] })).repositories
  const home = page.locator('[data-home-box] textarea')
  await openShown(page, team, `/o/${team.orgSlug}`, home)
  await home.fill('We took over an old administration system from another firm. I want to know what it does.')
  await expect(page.locator('[data-home-reason]')).toHaveText(en('web.home.products.specs.reasonOldSystem'))
  await page.locator('[data-home-start]').click()
  await expect(box(page)).toHaveValue(/^We took over an old administration system/)
  const old = page.locator('[data-spec-start-old]')
  await expect(old).toContainText(en('specs.start.oldSystem.says'))
  // other words are another matter
  await box(page).fill('Customers should keep their basket')
  await expect(old).toHaveCount(0)
  await box(page).fill('What does our old policy system do?')
  await expectNoSeriousViolations(page)
  // without a name nothing is made
  const name = page.getByLabel(en('specs.start.projectName'))
  await name.fill('')
  await old.getByRole('button').click()
  await expect(name).toBeFocused()
  await name.fill('Policies')
  await already(page, 'code').click()
  await page.locator(`[data-code-choice="${repo!.fullName}"] input`).check()
  await old.getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/specs\/[A-Z0-9]+\/old-system$/)
  // its code is there, so the first step can begin at once
  await expect(page.locator('[data-empty-ways]').getByRole('button', { name: en('specs.oldSystem.first.button') })).toBeVisible()
  const [project] = (await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
  expect([project!.name, project!.visibility]).toEqual(['Policies', 'private'])
  expect((await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId: project!.id }, query: {} })).items).toEqual([])
})
