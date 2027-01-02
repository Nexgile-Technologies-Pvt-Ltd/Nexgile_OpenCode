/**
 * The list of all agents (#1770) on the local stack: every agent of every project, found by words and by the filters, which stand in the address.
 * It leads to the form of an agent, and to its file for a viewer. With the keyboard, with axe in both themes, on a phone and at 320 px; more than
 * one page; another organisation; and Studio turned off while the page is open.
 *
 * With `studio.gaps.lib` (LIB-1) it is the page with folders, tags, who answers and more filters, and the first half of this file is about the
 * page without it. The page of one agent and agents of other platforms are in agent-pages.e2e.ts. How long the page takes with 1,000 agents
 * is judged in CI's step of `@perf` and `@speed` only (`budgetCounts`).
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { filesOfReady, type ReadyId } from '@nexgile/agent-spec/app-store'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { makeProject, type TextFile } from './support/projects.ts'
import { agentFile, dialog, filterBy, isReady, names as registryNames, note, openFilter, openRegistry, registryOf, registryPath, rowOf, rows as registryRows } from './support/registry.ts'
import { as, EDITOR } from './support/releases.ts'
import { closeStudio, expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org, { without: ['lib'] })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const rows = (page: Page) => page.locator('[data-agent-row]')
const names = (page: Page) => rows(page).locator('h2')
const openList = async (page: Page, org: StudioOrg, query = '') => {
  await page.goto(`/o/${org.slug}/studio/agents${query}`)
  await expect(page.locator('[data-studio-agents][data-ready]')).toBeVisible()
}
const choice = (page: Page, filter: 'does' | 'stage', name: string) => page.locator(`[data-agent-choices="${filter}"] [data-choice="${name}"]`)
const decoder = new TextDecoder()
const ready = async (id: ReadyId): Promise<TextFile[]> => [...(await filesOfReady(id))].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const agent = (n: number, title = `Agent ${n}`): TextFile => ({ path: `agents/agent-${n}.yaml`, content: `id: agent-${n}\ntitle: ${JSON.stringify(title)}\nrole: You work here.\ninstructions: Do it.\nmodel: main\nmode: read\ntools: []\n` })

test('do we have one already: from the first page to the agent, with words and filters', async ({ page, org, addMember, browser }) => {
  await openList(page, org)
  await expect(page.locator('[data-agents-none]')).toBeVisible()
  await shot(page, 'none')
  await expectAccessible(page)

  await makeProject(page.request, org, 'Offers', await ready('offer'))
  await makeProject(page.request, org, 'Refunds', [{ path: 'agents/booker.yaml', content: agent(1, 'Books refunds').content.replace('mode: read', 'mode: act').replace('tools: []', 'tools: [read:get-invoice, action:book-refund]') }])
  const team = await makeProject(page.request, org, 'Goodwill', await ready('supervisor'))
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('[data-studio-agents-link]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.agents.title') })).toBeFocused()
  await expect(page.locator('[data-studio-agents][data-ready]')).toBeVisible()
  const all = await rows(page).count()
  expect(all).toBeGreaterThan(5)
  await shot(page, 'list')
  await expectAccessible(page)

  await page.locator('[data-find-agent]').fill('goods')
  await expect(page).toHaveURL(/\?search=goods$/)
  await expect(names(page).first()).toHaveText('Reads a request')
  await page.reload()
  await expect(names(page).first()).toHaveText('Reads a request')
  await page.locator('[data-find-agent]').fill('')
  await expect(rows(page)).toHaveCount(all)

  await choice(page, 'does', 'acts').click()
  await expect(page).toHaveURL(/\?does=acts$/)
  await expect(choice(page, 'does', 'acts')).toHaveAttribute('aria-pressed', 'true')
  await expect(names(page)).toHaveText(['Books refunds'])
  await expect(choice(page, 'does', 'acts')).toContainText('(1)')
  await expect(rows(page).first()).toContainText(en('studio.agents.does.acts'))
  await choice(page, 'stage', 'works').click()
  await expect(page.locator('[data-found-none]')).toBeVisible()
  await choice(page, 'stage', 'draft').click()
  await expect(names(page)).toHaveText(['Books refunds'])

  // The row leads to the form of the agent, and the name of the project to the project
  await openList(page, org, '?search=Goodwill')
  await rows(page).first().locator(`[data-agent-project="${team.id}"]`).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${team.id}$`))
  await openList(page, org, '?search=goods')
  const title = await names(page).first().innerText()
  await names(page).first().getByRole('link').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\?thing=agents%2Frequest-reader$/)
  await expect(page.getByRole('heading', { name: title }).first()).toBeVisible()
  await shot(page, 'form')

  // A viewer reads the file
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const looks = await context.newPage()
  await signInAs(looks, 'viewer@acme.test')
  await openList(looks, org, '?search=goods')
  await names(looks).first().getByRole('link').click()
  await expect(looks).toHaveURL(/\/code\?file=agents%2Frequest-reader\.yaml$/)
  await expect(looks.locator('[data-code-file="agents/request-reader.yaml"]')).toHaveAttribute('aria-current', 'true')
  await context.close()
})

test('more than one page, strange names, a phone, and Studio turned off meanwhile', async ({ page, org, consoleGuard }) => {
  const strange = '<img src=x onerror=alert(1)> وكيل \u200fالفواتير 🧾'
  await makeProject(page.request, org, 'Many', Array.from({ length: 50 }, (_, n) => agent(n)))
  await makeProject(page.request, org, `A project with a long name ${'x'.repeat(150)}`, [agent(50), agent(51, strange), agent(52, 'y'.repeat(120))])
  await openList(page, org)
  await expect(rows(page)).toHaveCount(50)
  const more = page.locator('[data-agents-more]')
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(rows(page)).toHaveCount(53)
  await expect(more).toHaveCount(0)
  // whoever works with the keyboard goes on at the first new one
  await expect(rows(page).nth(50).getByRole('link').first()).toBeFocused()
  expect(new Set(await names(page).allInnerTexts()).size).toBe(53)

  await page.setViewportSize({ width: 320, height: 640 })
  await openList(page, org, `?search=${encodeURIComponent('الفواتير')}`)
  await expect(rows(page)).toHaveCount(1)
  await expect(names(page).first()).toContainText('<img src=x onerror=alert(1)>')
  await expectNoSidewaysScroll(page, 'a strange name at 320 px')
  await openList(page, org, `?search=${'y'.repeat(30)}`)
  await expect(rows(page)).toHaveCount(1)
  await expectNoSidewaysScroll(page, 'a long name at 320 px')
  await shot(page, 'phone')
  await expectAccessible(page)

  await openList(page, org, '?does=nonsense&stage=%00')
  await expect(rows(page)).toHaveCount(50)
  consoleGuard.allow(/403 \(Forbidden\)/)
  await closeStudio(page.request, org)
  await choice(page, 'does', 'looks').click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.flags.disabled') })).toBeVisible()
})

test('a colleague deletes a project whose agents stood on the first page: "Show more" leaves no agent out, and neither does choosing all', async ({ page, org }) => {
  const client = platformClient(page.request)
  const gone = await Promise.all(['Aaron', 'Abel'].map((title, n) => makeProject(page.request, org, title, [agent(100 + n, title)])))
  await makeProject(page.request, org, 'Many', Array.from({ length: 53 }, (_, n) => agent(n)))
  const wanted = Array.from({ length: 53 }, (_, n) => `Agent ${n}`).toSorted()
  const remove = (nth: number) => client.call('studio.projects.delete', { params: { orgId: org.id, projectId: gone[nth]!.id } })
  await openList(page, org)
  await expect(names(page).first()).toHaveText('Aaron')
  await expect(rows(page)).toHaveCount(50)
  await remove(0)
  await page.locator('[data-agents-more]').click()
  await expect(rows(page)).toHaveCount(54)
  expect((await names(page).allInnerTexts()).toSorted()).toEqual(['Abel', ...wanted])

  await setGaps(page.request, org, 'lib', true)
  await openRegistry(page, org)
  await expect(registryNames(page).first()).toHaveText('Abel')
  await page.locator('[data-choose-all]').check()
  await remove(1)
  await page.locator('[data-choose-rest]').click()
  await expect(page.locator('[data-chosen="53"]')).toBeVisible()
  expect((await registryNames(page).allInnerTexts()).toSorted()).toEqual(wanted)
})

test('without the switch nothing of the new page is there, and with it the old address goes on working', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Orders', [agentFile('finder', 'Order finder', { tools: ['read:find-order'], description: 'Finds an order.' }), agentFile('writer', 'Letter writer')])
  await openList(page, org, '?search=order&does=looks&stage=draft')
  await expect(names(page)).toHaveText(['Order finder'])
  await expect(page.locator('[data-studio-registry]')).toHaveCount(0)
  for (const path of [`${project.id}/finder`, 'outside/new']) {
    await page.goto(`/o/${org.slug}/studio/agents/${path}`)
    await expect(page.locator('[data-feature-flag="studio.gaps.lib"]')).toBeVisible()
  }

  await setGaps(page.request, org, 'lib', true)
  await page.goto(`/o/${org.slug}/studio/agents?search=order&does=looks&stage=draft`)
  await isReady(page)
  await expect(registryNames(page)).toHaveText(['Order finder'])
  await expect(page.locator('[data-registry-filter="state"]')).toContainText(en('studio.registry.state.draft'))
  await expect(page.locator('[data-registry-filter="does"]')).toContainText(en('studio.registry.does.looks'))
  await page.goto('about:blank')
  await setGaps(page.request, org, 'lib', false)
})

test.describe('with folders, tags and people', () => {
  test.beforeEach(async ({ page, org }) => setGaps(page.request, org, 'lib', true))
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    await setGaps(page.request, org, 'lib', false)
  })
  const press = (page: Page, name: string) => dialog(page, name).locator('button[type="submit"]').click()
  const folder = (page: Page, name: string) => page.locator('[data-registry-folder]').filter({ hasText: name })
  const helpers = (count: number, more: Record<string, unknown> = {}) => Array.from({ length: count }, (_, n) => agentFile(`helper-${n}`, `Helper ${n + 1}`, { ...more, ...(n < 5 && { tools: ['read:find-order'] }) }))

  test('twelve agents into a folder, somebody who answers for them, found by a tool, and the list is kept', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/registry\/views|status of 500/)
    await openRegistry(page, org)
    await expect(page.locator('[data-agents-none]')).toBeVisible()
    await expectAccessible(page)
    await makeProject(page.request, org, 'Orders', helpers(12))
    await makeProject(page.request, org, 'Letters', [agentFile('writer', 'Letter writer', { mode: 'act', tools: ['action:send-letter'] }), agentFile('reader', 'Letter reader')])
    await openRegistry(page, org)
    await expect(registryRows(page)).toHaveCount(14)
    await expect(page.locator('[data-registry-named] li').filter({ has: page.locator('[data-named="nobody"]') })).toContainText('14')
    await expect(page.locator('[data-named="nobody"]')).toHaveAccessibleDescription(/14/)

    await filterBy(page, 'project', (await registryOf(page.request, org, { search: 'Helper' })).flatMap((item) => (item.kind === 'own' ? [item.agent.project.id] : []))[0]!)
    await expect(registryRows(page)).toHaveCount(12)
    await page.locator('[data-choose-all]').check()
    await expect(page.locator('[data-chosen="12"]')).toBeVisible()
    await page.locator('[data-note="folder"]').click()
    const intoFolder = dialog(page, 'registry-folder')
    await press(page, 'registry-folder')
    await expect(intoFolder.getByText(en('studio.registry.folders.nameMissing'))).toBeVisible()
    await intoFolder.getByLabel(en('studio.registry.folders.name')).fill('Customer service')
    await expectAccessible(page)
    await press(page, 'registry-folder')
    await expect(intoFolder).toHaveCount(0)
    await expect(page.locator('[data-note-done]')).toContainText('12')
    await expect(folder(page, 'Customer service')).toContainText('12')

    // They stay chosen for the next step
    await expect(page.locator('[data-chosen="12"]')).toBeVisible()
    await page.locator('[data-note="owner"]').click()
    const owner = dialog(page, 'registry-owner')
    await press(page, 'registry-owner')
    await expect(owner.getByText(en('studio.registry.owner.personMissing'))).toBeVisible()
    await owner.locator('[data-person-input]').fill('olivia')
    await owner.locator('[data-person-option]').first().click()
    await press(page, 'registry-owner')
    await expect(owner).toHaveCount(0)
    await expect(registryRows(page).first()).toContainText('Olivia Owner')
    await page.locator('[data-note="tags"]').click()
    await dialog(page, 'registry-tags').locator('[data-note-tag]').fill('pilot, Customer  data,PILOT')
    await press(page, 'registry-tags')
    await expect(page.locator('[data-registry-tag="Customer data"]')).toBeVisible()
    expect((await registryOf(page.request, org, { search: 'Helper 7' }))[0]!.tags).toEqual(['PILOT', 'Customer data'])

    await page.locator('[data-registry-clear]').click()
    await expect(registryRows(page)).toHaveCount(14)
    await folder(page, 'Customer service').click()
    await expect(registryRows(page)).toHaveCount(12)
    // the folder stands at each agent only where agents of more than one are shown
    await expect(registryRows(page).first().locator('[data-agent-folder]')).toHaveCount(0)
    await filterBy(page, 'tool', 'read:find-order')
    await expect(registryRows(page)).toHaveCount(5)
    await page.locator('[data-registry-sort]').selectOption('owner')
    await expect(page).toHaveURL(/tool=read%3Afind-order/)
    await expect(page).toHaveURL(/sort=owner/)
    await isReady(page)
    await shot(page, 'kept')
    await expectAccessible(page)

    await page.locator('[data-registry-keep]').click()
    await dialog(page, 'registry-keep').locator('[data-view-name]').fill('Those who find orders')
    await press(page, 'registry-keep')
    const view = page.locator('[data-registry-view]')
    await expect(view).toHaveText(['Those who find orders'])
    await expect(view).toHaveAttribute('aria-current', 'true')
    await expect(page.locator('[data-registry-keep]')).toHaveCount(0)

    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-registry-csv]').click()])
    expect(download.suggestedFilename()).toMatch(/\.csv$/)
    const csv = readFileSync(await savedAt(download), 'utf8')
    expect(csv.trim().split(/\r?\n/)).toHaveLength(6)
    expect(csv).toContain('Customer service')
    expect(csv).not.toContain('Letter writer')

    await page.locator('[data-registry-clear]').click()
    await folder(page, en('studio.registry.folders.none')).click()
    await expect(registryRows(page)).toHaveCount(2)
    await view.click()
    await expect(registryRows(page)).toHaveCount(5)
    await page.reload()
    await isReady(page)
    await expect(registryRows(page)).toHaveCount(5)
    await expect(page.locator('[data-registry-sort]')).toHaveValue('owner')
    // It is the person's own: nobody else sees it
    expect((await platformClient(page.request).call('studio.registry.views', { params: { orgId: org.id } })).views).toHaveLength(1)
    // It could not be read: the page says so, and does not look as if it was gone
    await page.route('**/studio/registry/views', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
    await page.reload()
    await isReady(page)
    await expect(registryRows(page)).toHaveCount(5)
    const missing = page.locator('[data-field-missing]')
    await expect(missing).toContainText(en('studio.registry.views.title'))
    await expect(view).toHaveCount(0)
    await page.unroute('**/studio/registry/views')
    await missing.getByRole('button', { name: en('common.retry') }).click()
    await expect(view).toBeVisible()
    await expect(missing).toHaveCount(0)
    await page.locator('[data-delete-view]').click()
    await dialog(page, 'registry-view-delete').getByRole('button', { name: en('common.delete') }).click()
    await expect(view).toHaveCount(0)
  })

  test('all of it with the keyboard, and the focus is never lost', async ({ page, org }) => {
    await makeProject(page.request, org, 'Orders', [...helpers(3), agentFile('writer', 'Letter writer', { mode: 'act', tools: ['action:send-letter'] })])
    await openRegistry(page, org)
    const key = (name: string) => page.keyboard.press(name)
    const [add, filter] = [page.locator('[data-filter-add]'), page.locator('[data-registry-filter="does"] [data-filter-open]')]
    await add.focus()
    await key('Enter')
    await expect(page.locator('[data-registry-choices]')).toBeVisible()
    await key('Escape')
    await expect(page.locator('[data-registry-choices]')).toHaveCount(0)
    await expect(add).toBeFocused()
    await key('ArrowDown')
    await page.keyboard.type(en('studio.registry.column.does').slice(0, 6))
    await key('Enter')
    await expect(page.locator('[data-registry-filter="does"] [role="listbox"]')).toBeFocused()
    await key('Enter')
    await expect(registryRows(page)).toHaveCount(1)
    // the list stays open for a second value, and Escape goes back to the filter
    await key('ArrowDown')
    await key(' ')
    await expect(registryRows(page)).toHaveCount(4)
    await key(' ')
    await expect(registryRows(page)).toHaveCount(1)
    await key('Escape')
    await expect(filter).toBeFocused()
    await page.locator('[data-registry-filter="does"] [data-filter-take]').press('Enter')
    await expect(registryRows(page)).toHaveCount(4)
    await expect(add).toBeFocused()

    await rowOf(page, 'Letter writer').locator('[data-choose-agent]').focus()
    await key('Space')
    const tag = page.locator('[data-note="tags"]')
    await tag.focus()
    await key('Enter')
    await expect(page.locator('[data-note-tag]')).toBeFocused()
    await key('Escape')
    await expect(dialog(page, 'registry-tags')).toHaveCount(0)
    await expect(tag).toBeFocused()
    await key('Enter')
    await page.keyboard.type('letters')
    await key('Enter')
    await expect(dialog(page, 'registry-tags')).toHaveCount(0)
    await expect(tag).toBeFocused()
    await expect(rowOf(page, 'Letter writer')).toContainText('letters')
    // from the box of one agent to the next, and to its page
    await rowOf(page, 'Letter writer').getByRole('link', { name: 'Letter writer' }).focus()
    await key('Enter')
    await expect(page.locator('[data-studio-agent="writer"][data-ready]')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  })

  test('two people at once: the second one is told, and nothing of either is lost', async ({ page, org, addMember, consoleGuard }) => {
    consoleGuard.allow(/409 \(Conflict\)/)
    await addMember(org, EDITOR, 'editor')
    await makeProject(page.request, org, 'Orders', helpers(2))
    await openRegistry(page, org)
    await rowOf(page, 'Helper 1').locator('[data-choose-agent]').check()
    await page.locator('[data-note="tags"]').click()
    const tags = dialog(page, 'registry-tags')
    await tags.locator('[data-note-tag]').fill('mine')
    await as(EDITOR, (editor) => note(editor, org, ['Helper 1'], { addTags: ['theirs'] }))
    await press(page, 'registry-tags')
    await expect(tags.locator('[data-registry-refused]')).toContainText('Eddie Editor')
    await expect(tags.locator('[data-registry-refused]')).toContainText('Helper 1')
    await expect(tags.locator('[data-note-tag]')).toHaveValue('mine')
    // what the other one wrote can be seen now, also behind the dialog
    await expect(tags.locator('[data-take-tag="theirs"]')).toBeVisible()
    await expectAccessible(page)
    await press(page, 'registry-tags')
    await expect(tags).toHaveCount(0)
    await expect(rowOf(page, 'Helper 1')).toContainText('mine')
    await expect(rowOf(page, 'Helper 1')).toContainText('theirs')

    // A folder that somebody renamed meanwhile
    const { id } = await platformClient(page.request).call('studio.registry.makeFolder', { params: { orgId: org.id }, body: { name: 'Service' } })
    await openRegistry(page, org, { folder: id })
    await page.locator('[data-rename-folder]').click()
    await as(EDITOR, (editor) => platformClient(editor).call('studio.registry.renameFolder', { params: { orgId: org.id, folderId: id }, body: { name: 'Help', before: 'Service' } }))
    const rename = dialog(page, 'registry-folder-name')
    await rename.locator('[data-folder-name]').fill('Customer service')
    await press(page, 'registry-folder-name')
    await expect(rename.locator('[data-registry-refused]')).toContainText('Help')
    await press(page, 'registry-folder-name')
    await expect(rename).toHaveCount(0)
    await expect(folder(page, 'Customer service')).toBeVisible()
  })

  test('a tag in capitals, a folder deleted with agents in it, a project deleted, and a press that comes twice', async ({ page, org, consoleGuard }) => {
    const project = await makeProject(page.request, org, 'Orders', helpers(2))
    await makeProject(page.request, org, 'Letters', [agentFile('writer', 'Letter writer')])
    await note(page.request, org, ['Helper 1'], { addTags: ['EU only'] })
    await openRegistry(page, org)
    await rowOf(page, 'Letter writer').locator('[data-choose-agent]').check()
    await page.locator('[data-note="tags"]').click()
    await page.locator('[data-note-tag]').fill('eu ONLY')
    await press(page, 'registry-tags')
    // one tag for both, written as it was first
    await expect(page.locator('[data-registry-tag]')).toHaveText([/^EU only/])
    await page.locator('[data-registry-tag]').click()
    await expect(registryRows(page)).toHaveCount(2)
    await openRegistry(page, org, { tag: 'Eu Only' })
    await expect(registryRows(page)).toHaveCount(2)

    await openRegistry(page, org)
    await page.locator('[data-new-folder]').click()
    await page.locator('[data-folder-name]').fill('Service')
    await dialog(page, 'registry-folder-name').locator('button[type="submit"]').dblclick()
    await expect(dialog(page, 'registry-folder-name')).toHaveCount(0)
    await expect(page.locator('[data-registry-folders="1"]')).toBeVisible()
    await page.locator('[data-choose-all]').check()
    await page.locator('[data-note="folder"]').click()
    await page.locator('[data-note-folder]').selectOption({ label: 'Service' })
    await press(page, 'registry-folder')
    await expect(folder(page, 'Service')).toContainText('3')
    await folder(page, 'Service').click()
    await isReady(page)

    await platformClient(page.request).call('studio.projects.delete', { params: { orgId: org.id, projectId: project.id } })
    await openRegistry(page, org)
    await expect(registryNames(page)).toHaveText(['Letter writer'])
    await expect(folder(page, 'Service')).toContainText('1')
    await folder(page, 'Service').click()
    await page.locator('[data-delete-folder]').click()
    await expect(dialog(page, 'registry-folder-delete')).toContainText('Service')
    await dialog(page, 'registry-folder-delete').getByRole('button', { name: en('common.delete') }).click()
    await expect(page).toHaveURL(new RegExp(`${registryPath(org)}$`))
    await expect(page.locator('[data-registry-folders="0"]')).toBeVisible()
    await expect(registryNames(page)).toHaveText(['Letter writer'])
    await expect(folder(page, en('studio.registry.folders.none'))).toContainText('1')
    // An address with a folder that is gone finds nothing, and says so
    await openRegistry(page, org, { folder: '018f0000-0000-7000-8000-000000000000' })
    await expect(page.locator('[data-found-none]')).toBeVisible()
    consoleGuard.allow(/404/)
  })

  test('a viewer reads and changes nothing, somebody else’s organisation finds nothing', async ({ page, org, addMember, browser }) => {
    const project = await makeProject(page.request, org, 'Orders', helpers(2))
    await note(page.request, org, ['Helper 1'], { addTags: ['pilot'] })
    await addMember(org, 'viewer@acme.test', 'viewer')
    const context = await browser.newContext()
    const looks = await context.newPage()
    await signInAs(looks, 'viewer@acme.test')
    await openRegistry(looks, org)
    await expect(registryRows(looks)).toHaveCount(2)
    for (const what of ['[data-choose-agent]', '[data-choose-all]', '[data-add-outside]', '[data-new-folder]', '[data-note]', '[data-owners-needed]']) await expect(looks.locator(what), what).toHaveCount(0)
    await expect(looks.locator('[data-registry-csv]')).toBeVisible()
    // a list of their own is no change of the organisation
    await openRegistry(looks, org, { tag: 'pilot' })
    await looks.locator('[data-registry-keep]').click()
    await looks.locator('[data-view-name]').fill('Pilots')
    await dialog(looks, 'registry-keep').locator('button[type="submit"]').click()
    await expect(looks.locator('[data-registry-view]')).toHaveText(['Pilots'])
    await looks.goto(`/o/${org.slug}/studio/agents/outside/new`)
    await expect(looks.getByText(en('studio.errors.notAllowed'))).toBeVisible()
    await expect(looks.locator('[data-outside-form]')).toHaveCount(0)
    const [item] = await registryOf(looks.request, org, { search: 'Helper 1' })
    const refused = platformClient(looks.request).call('studio.registry.note', { params: { orgId: org.id }, body: { agents: [{ projectId: project.id, agent: 'helper-0', revision: item!.revision }], addTags: ['mine'] } })
    await expect(refused).rejects.toMatchObject({ status: 403 })
    await context.close()

    await as('owner@globex.test', async (stranger) => {
      const { memberships } = await platformClient(stranger).call('me.get', {})
      for (const path of [`${org.id}/studio/registry`, `${org.id}/studio/registry/agents/${project.id}/helper-0`]) expect((await stranger.get(`/api/v1/orgs/${path}`)).status(), path).toBe(404)
      // neither through an organisation of their own, where this part is off or the project is not
      for (const { orgId, slug } of memberships) expect((await stranger.get(`/api/v1/orgs/${orgId}/studio/registry/agents/${project.id}/helper-0`)).ok(), slug).toBe(false)
    })
  })

  test('answers that are slow, wrong or lost: one sentence, and what was typed stays', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/500|403 \(Forbidden\)|ERR_INTERNET_DISCONNECTED|Failed to load resource/)
    await makeProject(page.request, org, 'Orders', helpers(2))
    const list = /\/studio\/registry(\?|$)/
    let answer: 'slow' | 'broken' | 'fine' = 'slow'
    const waiting: Array<() => void> = []
    await page.route(list, async (route) => {
      if (answer === 'broken') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r-1"}}' })
      if (answer === 'slow') await new Promise<void>((done) => { waiting.push(done) })
      // the page may have given up this one
      return route.continue().catch(() => {})
    })
    await page.goto(registryPath(org))
    await expect(page.getByText(en('studio.agents.loading'))).toBeVisible()
    answer = 'fine'
    for (const go of waiting) go()
    await isReady(page)
    answer = 'broken'
    await page.reload()
    const again = page.getByRole('button', { name: en('common.retry') })
    await expect(again).toHaveCount(1)
    await expect(page.locator('[data-studio-registry] [role="alert"]')).toHaveCount(1)
    answer = 'fine'
    await again.click()
    await expect(registryRows(page)).toHaveCount(2)

    await page.locator('[data-choose-all]').check()
    await page.locator('[data-note="tags"]').click()
    const tags = dialog(page, 'registry-tags')
    await tags.locator('[data-note-tag]').fill('pilot')
    await page.route('**/studio/registry/notes', (route) => route.abort('internetdisconnected'))
    await press(page, 'registry-tags')
    await expect(tags.getByText(en('cloud.common.offline'))).toBeVisible({ timeout: 20_000 })
    await expect(tags.locator('[data-note-tag]')).toHaveValue('pilot')
    await page.unroute('**/studio/registry/notes')
    await press(page, 'registry-tags')
    await expect(tags).toHaveCount(0)
    await expect(rowOf(page, 'Helper 2')).toContainText('pilot')

    // The form for an agent of another platform: without the folders it would say that there is none
    answer = 'broken'
    await page.goto(`/o/${org.slug}/studio/agents/outside/new`)
    await expect(page.locator('#outside-folder')).toBeVisible()
    await expect(again).toHaveCount(1)
    answer = 'fine'
    await again.click()
    await expect(again).toHaveCount(0)
    await page.goto(registryPath(org))
    await isReady(page)

    // The part is switched off while the page is open
    await setGaps(page.request, org, 'lib', false)
    await filterBy(page, 'does', 'looks')
    await expect(page.locator('[data-feature-flag="studio.gaps.lib"], [data-studio-agents]').first()).toBeVisible()
    await expect(registryRows(page)).toHaveCount(0)
  })

  test('strange names, a phone, and 320 px', async ({ page, org }) => {
    const strange = '<img src=x onerror=alert(1)> وكيل \u200fالفواتير 🧾'
    const long = 'Ünüberschaubar'.repeat(8)
    await makeProject(page.request, org, `A project with a long name ${'x'.repeat(150)}`, [agentFile('strange', strange), agentFile('long', long, { mode: 'act', tools: ['action:send-letter'] })])
    await makeProject(page.request, org, '<b>Short</b>', [agentFile('short', 'Short')])
    const { id } = await platformClient(page.request).call('studio.registry.makeFolder', { params: { orgId: org.id }, body: { name: `<b>${'Folder'.repeat(30)}</b>`.slice(0, 200) } })
    await note(page.request, org, [strange, long], { folder: id, addTags: ['t'.repeat(40), '<b>tag</b>', '標籤 🧾'], owner: { kind: 'role', name: `role-${'r'.repeat(60)}` } })
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await openRegistry(page, org)
      await expect(registryRows(page)).toHaveCount(3)
      await expect(registryRows(page).filter({ hasText: '<img src=x onerror=alert(1)>' })).toHaveCount(1)
      await expectNoSidewaysScroll(page, `strange names at ${width} px`)
      if (width < 1024) {
        await page.locator('[data-registry-side-open]').click()
        await expect(page.locator('[data-registry-folders]')).toBeVisible()
        await expectNoSidewaysScroll(page, `folders at ${width} px`)
      }
      for (const filter of ['owner', 'project']) {
        const panel = (await openFilter(page, filter)).locator('[data-registry-choices]')
        const box = (await panel.boundingBox())!
        expect([box.x >= 0, box.x + box.width <= width], `${filter} at ${width} px`).toEqual([true, true])
        await expectNoSidewaysScroll(page, `${filter} at ${width} px`)
        await page.keyboard.press('Escape')
      }
      await page.locator('[data-choose-all]').check()
      await page.locator('[data-note="tags"]').click()
      await expect(dialog(page, 'registry-tags')).toBeVisible()
      await expectNoSidewaysScroll(page, `dialog at ${width} px`)
      await page.keyboard.press('Escape')
      await expect(dialog(page, 'registry-tags')).toHaveCount(0)
      if (width === 320 || width === 1280) await expectAccessible(page)
      if (width === 390) {
        const small = await page.locator('main').locator('a:visible, button:visible, input:visible, select:visible').evaluateAll((all) => all.flatMap((one) => { const { width: w, height: h } = (one.closest('label') ?? one).getBoundingClientRect(); return w < 24 || h < 24 ? [`${one.outerHTML.slice(0, 90)} ${Math.round(w)}x${Math.round(h)}`] : [] }))
        expect(small, 'too small for a thumb').toEqual([])
      }
      await shot(page, `width-${width}`)
    }
    // on a small phone what the list is filtered by can be read whole, with the button that keeps the list below it
    await page.setViewportSize({ width: 320, height: 800 })
    await openRegistry(page, org, { owner: 'nobody', folder: 'none' })
    await expect(page.locator('[data-registry-keep]')).toBeVisible()
    await expect(page.locator('[data-filter-open] > span')).toHaveCount(2)
    expect(await page.locator('[data-filter-open] > span').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent)), 'cut off').toEqual([])
  })

  test('in a low window the filters open where there is room, and can be read', async ({ page, org }) => {
    await makeProject(page.request, org, 'Short', [agentFile('short', 'Short')])
    for (const [width, height] of [[1093, 500], [844, 390]] as const) {
      await page.setViewportSize({ width, height })
      await openRegistry(page, org)
      await expect(registryRows(page)).toHaveCount(1)
      const inside = async (what: string) => {
        const { y, height: own } = (await page.locator('[data-registry-choices]').boundingBox())!
        const top = (await page.locator('header').first().boundingBox())!.height
        // a filter with two values is short by itself
        const isWhole = await page.locator('[data-registry-choices]').evaluate((list) => [list, ...list.querySelectorAll('*')].every((one) => getComputedStyle(one).overflowY === 'visible' || one.scrollHeight <= one.clientHeight + 1))
        expect([y >= top, y + own <= height, isWhole || own >= 120], `${what} at ${width} x ${height}: from ${y}, ${own} high`).toEqual([true, true, true])
      }
      await page.locator('[data-filter-add]').click()
      await expect(page.locator('[data-registry-choices]')).toBeVisible()
      await inside('the list of filters')
      await page.keyboard.press('Escape')
      await openFilter(page, 'does')
      await inside('a filter')
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-registry-choices]')).toHaveCount(0)
    }
  })

  test('@speed a thousand agents: open within a second, found by words, and chosen all at once', async ({ page, org, browserName }, testInfo) => {
    test.slow()
    const files = (project: number) => Array.from({ length: 50 }, (_, n) => agentFile(`agent-${n}`, `Agent ${project * 50 + n}`, n % 2 ? { tools: [`read:thing-${n}`] } : { mode: 'act', tools: [`action:do-${project}`] }))
    for (let from = 0; from < 20; from += 5) await Promise.all(Array.from({ length: 5 }, (_, n) => makeProject(page.request, org, `Project ${from + n}`, files(from + n))))
    await expect.poll(async () => (await platformClient(page.request).call('studio.registry.list', { params: { orgId: org.id }, query: {} })).waiting, { timeout: 60_000 }).toBe(0)
    await openRegistry(page, org)
    const took: number[] = []
    for (let time = 0; time < 12; time++) {
      await page.goto(`/o/${org.slug}/studio`)
      const link = page.locator('[data-studio-agents-link]')
      await link.waitFor()
      took.push(await link.evaluate((element: HTMLElement) => new Promise<number>((done) => {
        const start = performance.now()
        const look = () => (document.querySelectorAll('[data-studio-registry][data-ready] [data-registry-row]').length === 50 ? done(performance.now() - start) : requestAnimationFrame(look))
        element.click()
        look()
      })))
    }
    const p95 = percentile(took, 0.95)
    console.log(`1,000 agents: from the press to the list p95 ${p95} ms, half of them ${percentile(took, 0.5)} ms`)
    testInfo.annotations.push({ type: 'measured', description: `open with 1,000 agents p95 ${p95} ms` })
    if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)

    await expect(page.locator('[data-found="1000"]')).toBeVisible()
    await page.locator('[data-find-agent]').fill('Agent 777')
    await expect(registryNames(page)).toHaveText(['Agent 777'])
    await page.locator('[data-find-agent]').fill('')
    await expect(registryRows(page)).toHaveCount(50)
    await page.locator('[data-choose-all]').check()
    await page.locator('[data-choose-rest]').click()
    await expect(page.locator('[data-chosen="1000"]')).toBeVisible({ timeout: 30_000 })
    await page.locator('[data-note="tags"]').click()
    await page.locator('[data-note-tag]').fill('all of them')
    await press(page, 'registry-tags')
    await expect(dialog(page, 'registry-tags')).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('[data-note-done]')).toContainText('1,000')
    expect((await platformClient(page.request).call('studio.registry.list', { params: { orgId: org.id }, query: { tag: 'all of them' } })).total).toBe(1000)

    // To choose one of them draws one row again, and not a thousand: on a slow computer that took more than half a second
    if (browserName !== 'chromium') return
    await expect(page.locator('[data-studio-registry][data-ready]')).toBeVisible()
    await page.locator('[data-choose-none]').click()
    const line = await page.context().newCDPSession(page)
    await line.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const pressed: number[] = []
    for (let time = 0; time < 5; time++) {
      pressed.push(await registryRows(page).nth(500).getByRole('checkbox').evaluate((box: HTMLElement) => new Promise<number>((done) => {
        const start = performance.now()
        box.click()
        requestAnimationFrame(() => setTimeout(() => done(performance.now() - start)))
      })))
    }
    console.log(`one of 1,000 agents is chosen in ${pressed.map(Math.round).join(', ')} ms on a computer that is four times slower`)
    await expect(page.locator('[data-chosen="1"]')).toBeVisible()
    if (await budgetCounts(page)) expect(percentile(pressed, 0.5)).toBeLessThan(300)
  })
})
