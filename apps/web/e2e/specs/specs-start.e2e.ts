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

test('a page of Confluence is chosen while the project is only a name, and is copied before the words go on', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  // Off for the organisation: the page does not speak of it
  await openShown(page, team, start(team), page.locator('[data-spec-start-go]:enabled'))
  await expect(already(page, 'documents')).toContainText(en('specs.start.already.filesDoes'))
  await already(page, 'documents').click()
  await expect(page.locator('[data-spec-place], .spec-places')).toHaveCount(0)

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
  await already(page, 'documents').click()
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

test('two presses make one project, and a file with a secret in it is named and stays behind', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await openShown(page, team, start(team), page.locator('[data-spec-start-go]:enabled'))
  await box(page).fill('Customers should keep their basket when they sign in.')
  await already(page, 'documents').click()
  await pick(page, [RULES, { name: 'access.md', mimeType: 'text/markdown', buffer: Buffer.from(`# Access\n\nThe key is ghp_${'a1B2c3D4e5F6'.repeat(3)}.\n`) }])
  await page.getByLabel(en('specs.start.projectName')).fill('Shop')
  await go(page).dblclick()
  await expect(page.locator('[data-spec-start-step="documents"]')).toBeVisible({ timeout: 30_000 })
  await goesOn(page, 'Customers should keep their basket when they sign in.')
  await expect(page.getByText(en('specs.start.documents.unreadable_one', { names: 'access.md' }))).toBeVisible()
  await expect(page.locator('[data-change-file="ready"]')).toHaveCount(1)
  await expect(page.locator('[data-change-file="ready"]')).toContainText('Basket rules.md')
  await expectNoSeriousViolations(page)
  const client = clientOf(team)
  const projects = (await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
  expect(projects.map((one) => one.name)).toEqual(['Shop'])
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
