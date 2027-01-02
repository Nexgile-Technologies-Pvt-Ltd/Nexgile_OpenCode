/**
 * SPC-10's work items on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC1, AC6: approving a spec's requirements, design and tasks phases makes one item per task line (`WI-1` to `WI-5`),
 *   each named by an `_Item:` line in the stored tasks.md; the Work items tab lists them, the task lines show their
 *   chips, `WI-2` waits for `WI-1` from its `_Depends:` line, and adding the loop back on `WI-1`'s page is refused.
 * - AC3, AC4, Create work items: in a spec whose tasks are not approved, the bar says "5 new task lines" and makes the
 *   items; ticking 2.1 in the editor sets `WJ-3` to Done; In review on `WJ-4`'s page writes `[-]` on its line;
 *   canceling `WJ-5` removes its line and restoring it puts the line back; the history names `tasks.md`.
 * - AC19: a purpose with an `img` tag that has an `onerror` handler and a `javascript:` link renders as text (no
 *   element, no dialog, no clickable link); the item page and the list have no serious or critical axe issue, and the
 *   title is changed with the keyboard alone.
 * - WI-7: an Editor links a web address with the keyboard (an `http:` or `javascript:` address leaves Add off); it
 *   shows its title and host, opens in a new tab without a referrer, is named in the history, and the same address
 *   typed another way is still one link; a Viewer reads it without Add or Unlink; Unlink removes it; axe.
 * - WI-3: an Editor adds a requirement heading and a knowledge file to an item's Context with the keyboard; both show
 *   in the section (the heading's link opens the document at it) and in the item's agent brief; the table's "Linked
 *   to" filter (the spec) and "Linked" filter (knowledge files) list that item only, from the address too; a Viewer
 *   reads the Context without Add or Unlink; Unlink removes a link and the history names it; axe on both pages.
 * - QAL-2: a new item is for a feature that the product has and for one of its rules.
 */
import type { Locator, Page } from '@playwright/test'
import { fullWorkItems, type WorkItem, type WorkItemDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { addToItem, inItemMenu, itemBox, itemHistory } from './support/item-screen.ts'
import { showTab } from './support/side-panel.ts'
import { editorContent, editorSpec, openDocument, seedDocument, SPEC_NAME, untilStored, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

/** The SPC-10 seed's plan (infra/dev/seed/spec-project/demo-tasks.md) with a `_Depends:` line on task 2. */
const PLAN = [
  '# Implementation Plan',
  '',
  '- [ ] 1. Set up the project structure',
  '  - Create the folders',
  '  - _Requirements: 1.1, 2.3_',
  '- [ ] 2. Implement the data models',
  '  - _Depends: 1_',
  '  - [x] 2.1 Create the User model',
  '    - _Requirements: 1.2_',
  '  - [ ]* 2.2 Write unit tests for the User model',
  '- [-] 3. Wire the API',
  '',
].join('\n')

const itemsPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/items`
const workItem = (page: Page) => page.locator('[data-work-item]')
const chip = (page: Page, key: string) => editorContent(page).locator(`[data-task-item-chip="${key}"]`)
const box = (page: Page, taskId: string) => editorContent(page).locator(`[data-task-id="${taskId}"] [data-task-box]`)

async function listOf(team: SpecsTeam, projectId: string): Promise<WorkItem[]> {
  return fullWorkItems((await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })).items)
}

async function itemOf(team: SpecsTeam, key: string): Promise<WorkItemDetail> {
  return await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
}

/** Approves each phase up to tasks as the owner (the default policy: one approval by an Owner or Admin). */
async function approveThroughTasks(team: SpecsTeam, target: EditorSpec): Promise<void> {
  for (const phase of ['requirements', 'design', 'tasks'] as const) {
    const view = await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
    const status = view.phases.find(p => p.phase === phase)
    expect(status?.revision, `${phase} has a revision to approve`).not.toBeNull()
    await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId: target.spec.id, phase }, body: { revision: status!.revision! } })
  }
}

/** The cross of a link of an item. */
const UNLINK = '[data-item-rest-off]'

/** With Enter. Safari keeps the first Enter for the keys that it proposes under the field, and its engine here keeps every one: there it is the button beside it. */
async function addDependency(field: Locator, key: string): Promise<void> {
  await field.fill(key)
  if (field.page().context().browser()?.browserType().name() !== 'webkit') return await field.press('Enter')
  await field.page().locator('form', { has: field }).getByRole('button', { name: en('specs.workItems.page.add'), exact: true }).click()
}

async function openItem(page: Page, team: SpecsTeam, projectKey: string, key: string): Promise<void> {
  await page.goto(specsPaths.item(team.orgSlug, projectKey, key))
  await expect(workItem(page)).toHaveAttribute('data-work-item', key)
}

test('AC1, AC6: approving the tasks phase makes WI-1 to WI-5, listed, chipped and linked; a loop back is refused', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WI')
  const tasks = target.documents.tasks!
  await seedDocument(team, tasks, PLAN)
  await approveThroughTasks(team, target)

  // generation runs in the worker after the approval
  await expect.poll(async () => (await listOf(team, target.project.id)).map(i => i.key).sort(), { timeout: 30_000, message: 'five items' }).toEqual(['WI-1', 'WI-2', 'WI-3', 'WI-4', 'WI-5'])
  const stored = await untilStored(team, tasks, md => (md.match(/_Item: WI-\d+_/g) ?? []).length === 5, 'five _Item: lines')
  expect(stored).toContain('- [ ] 1. Set up the project structure\n  - Create the folders\n  - _Requirements: 1.1, 2.3_\n  - _Item: WI-1_')

  // the Work items tab, as the Editor
  const editor = team.people[EDITOR]!.page
  await editor.goto(itemsPath(team, target.project.key))
  await expect(editor.locator('[data-work-item-row]')).toHaveCount(5)
  await expect(editor.locator('[data-work-item-row="WI-3"]')).toHaveAttribute('data-status', 'done')
  await expect(editor.locator('[data-work-item-row="WI-5"]')).toHaveAttribute('data-status', 'in_progress')
  await expectNoSeriousViolations(editor)

  // the chips on the (approved, read-only) task lines
  await openDocument(editor, team, target, 'tasks')
  for (const key of ['WI-1', 'WI-2', 'WI-3', 'WI-4', 'WI-5']) await expect(chip(editor, key)).toBeVisible()
  await expect(chip(editor, 'WI-3')).toHaveAttribute('data-item-status', 'done')
  await chip(editor, 'WI-2').click()
  await expect(workItem(editor)).toHaveAttribute('data-work-item', 'WI-2')

  // WI-2 waits for WI-1 from tasks.md; WI-1 waiting for WI-2 would be a loop
  await expect(editor.locator('[data-item-waits-for] [data-item-ref="WI-1"]')).toBeVisible()
  await expect(editor.locator('[data-item-waits-for]')).toContainText(en('specs.workItems.page.fromTasks'))
  await openItem(editor, team, target.project.key, 'WI-1')
  await expect(editor.locator('[data-item-blocks] [data-item-ref="WI-2"]')).toBeVisible()
  // the refused add (409 dependency_cycle) is logged by the browser as a failed load of this address
  team.people[EDITOR]!.consoleGuard.allow(/\/work-items\/WI-1\/dependencies$/)
  const dependency = await itemBox(editor, 'waitsFor', '[data-item-add-dependency]')
  await addDependency(dependency, 'WI-2')
  await expect(editor.locator('[data-item-problem]')).toContainText(en('specs.workItems.errors.dependencyCycle'))
  expect((await itemOf(team, 'WI-1')).waitsFor).toEqual([])
})

test('AC3, AC4: Create work items, a tick sets Done, In review writes [-], cancel and restore move the line, history names tasks.md', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WJ')
  const tasks = target.documents.tasks!
  await seedDocument(team, tasks, PLAN)
  const editor = team.people[EDITOR]!.page

  // the bar above the tasks document; it is part of what is connected with it
  await openDocument(editor, team, target, 'tasks')
  const bar = editor.locator('[data-create-work-items]')
  await expect(bar).toContainText(en('specs.workItems.bar.newLines_other', { count: 5 }))
  await showTab(editor, 'connections')
  await editor.locator('[data-create-work-items-button]').click()
  await expect(bar).toContainText(en('specs.workItems.bar.created_other', { count: 5 }))
  for (const key of ['WJ-1', 'WJ-2', 'WJ-3', 'WJ-4', 'WJ-5']) await expect(chip(editor, key)).toBeVisible({ timeout: 10_000 })
  await untilStored(team, tasks, md => md.includes('  - [ ]* 2.2 Write unit tests for the User model\n    - _Item: WJ-4_'), 'the _Item: line of 2.2')

  // 2.1 is ticked in the PLAN; untick and tick it again in the editor: Ready, then In progress and Done
  await box(editor, '2.1').click()
  await expect.poll(async () => (await itemOf(team, 'WJ-3')).status, { timeout: 5_000 }).toBe('ready')
  await box(editor, '2.1').click()
  await box(editor, '2.1').click()
  await expect(box(editor, '2.1')).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await itemOf(team, 'WJ-3')).status, { timeout: 5_000, message: 'WJ-3 Done within 5 s' }).toBe('done')
  await expect(chip(editor, 'WJ-3')).toHaveAttribute('data-item-status', 'done')

  // In review on the item page writes [-] on 2.2's line
  await openItem(editor, team, target.project.key, 'WJ-4')
  await editor.locator('[data-item-field="status"]').selectOption('in_review')
  await expect(editor.locator('[data-item-field="status"]')).toHaveValue('in_review')
  await untilStored(team, tasks, md => md.includes('  - [-]* 2.2 Write unit tests for the User model'), '2.2 shows [-]')

  // cancel WJ-5: its line goes; restore: it comes back with its key
  await openItem(editor, team, target.project.key, 'WJ-5')
  await inItemMenu(editor, '[data-item-cancel]')
  await expect(editor.locator('[data-item-canceled]')).toBeVisible()
  await untilStored(team, tasks, md => !md.includes('Wire the API'), 'the line of WJ-5 removed')
  await editor.locator('[data-item-restore]').click()
  await expect(editor.locator('[data-item-field="status"]')).toHaveValue('in_progress')
  await untilStored(team, tasks, md => md.includes('- [-] 3. Wire the API\n  - _Item: WJ-5_'), 'the line of WJ-5 back')

  // WJ-3's history: the status changes came from tasks.md
  await openItem(editor, team, target.project.key, 'WJ-3')
  const history = await itemHistory(editor)
  await expect(history.locator('[data-item-event="status"][data-item-event-source="tasks_md"]').first()).toBeVisible()
  await expect(history).toContainText(en('specs.workItems.source.tasksMd'))
})

test('AC19: a purpose with HTML and a javascript: link renders as text; the page and list pass axe; the title is changed with the keyboard', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WK')
  const purpose = '<img src=x onerror=alert(1)> and [x](javascript:alert(1))'
  const made = await clientOf(team).call('specs.workItems.create', {
    params: { orgId: team.orgId, projectId: target.project.id },
    body: { title: 'Render this safely', description: { purpose } },
  })
  const editor = team.people[EDITOR]!.page
  const dialogs: string[] = []
  editor.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  await openItem(editor, team, target.project.key, made.key)
  const section = editor.locator('[data-item-section="purpose"]')
  await expect(section).toContainText('<img src=x onerror=alert(1)>')
  await expect(section.locator('img')).toHaveCount(0)
  await expect(section.locator('a')).toHaveCount(0)
  await expect(section.locator('[data-comment-unsafe-link]')).toHaveText('x')
  await expectNoSeriousViolations(editor)

  // the title, with the keyboard alone: focus, select, type, Enter
  const title = await itemBox(editor, 'title')
  await title.focus()
  await editor.keyboard.press('ControlOrMeta+A')
  await editor.keyboard.type('Rendered safely')
  await editor.keyboard.press('Enter')
  await expect.poll(async () => (await itemOf(team, made.key)).title).toBe('Rendered safely')
  await expect(workItem(editor)).toHaveAttribute('data-item-version', String(made.version + 1))
  expect(dialogs).toEqual([])

  // the next field, while the one before it is still on its way: what is typed there is stored too
  const typed = Promise.withResolvers<void>()
  await editor.route(`**/work-items/${made.key}`, async (route) => {
    if (route.request().method() !== 'GET') await typed.promise
    await route.continue()
  })
  await (await itemBox(editor, 'dueDate')).fill('2027-03-01')
  await editor.keyboard.press('Enter')
  await (await itemBox(editor, 'labels')).click()
  await editor.keyboard.type('late, fee')
  await editor.keyboard.press('Enter')
  typed.resolve()
  const dueAndLabels = async () => {
    const item = await itemOf(team, made.key)
    return [item.dueDate, item.labels.map((l) => l.name).sort()]
  }
  await expect.poll(dueAndLabels).toEqual(['2027-03-01', ['fee', 'late']])
  await expect(workItem(editor)).toHaveAttribute('data-item-version', String(made.version + 3))
  await expect(editor.locator('[data-item-problem]')).toHaveCount(0)

  await editor.goto(itemsPath(team, target.project.key))
  await expect(editor.locator(`[data-work-item-row="${made.key}"]`)).toBeVisible()
  await expectNoSeriousViolations(editor)
})

test('#1120: a purpose that is refused, or that somebody else changed meanwhile, stays in its form until it is stored; the other words stand above it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WP')
  const made = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Two people write', description: { purpose: 'The first words' } } })
  const editor = team.people[EDITOR]!.page
  await openItem(editor, team, target.project.key, made.key)
  // the two refusals
  team.people[EDITOR]!.consoleGuard.allow(/status of 4(00|09|13|22)/)
  const section = editor.locator('[data-item-section="purpose"]')
  const text = section.getByRole('textbox')
  const save = section.getByRole('button', { name: en('specs.workItems.page.save') })
  const purposeOf = async () => (await itemOf(team, made.key)).description.purpose

  // longer than it may be: refused, and every word is still there to be shortened
  const long = `An hour of work. ${'ä'.repeat(9_000)}`
  await section.getByRole('button').click()
  await text.fill(long)
  await save.click()
  await expect(editor.locator('[data-item-problem="failed"]')).toContainText(en('specs.workItems.errors.notSaved'))
  await expect(text).toHaveValue(long)
  await expect(section.locator('[data-item-section-now]')).toHaveCount(0)
  await text.fill('An hour of work.')
  await save.click()
  await expect(text).toHaveCount(0)
  await expect(section).toContainText('An hour of work.')
  expect(await purposeOf()).toBe('An hour of work.')

  // somebody else changes the same text while the form is open: their words stand above it, and nothing is replaced unasked
  await section.getByRole('button').click()
  await text.fill('Mine, **later**')
  await clientOf(team).call('specs.workItems.update', { params: { orgId: team.orgId, key: made.key }, body: { version: (await itemOf(team, made.key)).version, description: { purpose: 'Theirs, `meanwhile`' } } })
  await expect(section.locator('[data-item-section-now]')).toContainText('Theirs, meanwhile')
  await expect(text).toHaveValue('Mine, **later**')
  await save.click()
  await expect(editor.locator('[data-item-problem="conflict"]')).toBeVisible()
  await expect(text).toHaveValue('Mine, **later**')
  expect(await purposeOf()).toBe('Theirs, `meanwhile`')
  await expectNoSeriousViolations(editor)
  await editor.locator('[data-item-reload-apply]').click()
  await expect(text).toHaveCount(0)
  await expect(section).toContainText('Mine, later')
  expect(await purposeOf()).toBe('Mine, **later**')
  await expect(editor.locator('[data-item-problem]')).toHaveCount(0)
})

test('#1116: a parent that is refused stays said after another refusal was put right, and then in its own words', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WX')
  const create = (title: string) => clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title } })
  const [made, other] = [await create('Two refusals'), await create('The one it waits for')]
  const editor = team.people[EDITOR]!.page
  await openItem(editor, team, target.project.key, made.key)
  // the two refusals
  team.people[EDITOR]!.consoleGuard.allow(/status of 4(00|04|09|22)/)
  const problem = editor.locator('[data-item-problem]')

  const parent = await itemBox(editor, 'parent')
  await parent.fill(made.key)
  await parent.press('Enter')
  await expect(problem).toContainText(en('specs.workItems.errors.parent'))

  const waitsFor = await itemBox(editor, 'waitsFor', '[data-item-add-dependency]')
  await addDependency(waitsFor, made.key)
  await expect(problem).toContainText(en('specs.workItems.errors.dependencyCycle'))
  await addDependency(waitsFor, other.key)
  await expect.poll(async () => (await itemOf(team, made.key)).waitsFor.map((item) => item.key)).toEqual([other.key])

  await expect(problem).not.toContainText(en('specs.workItems.errors.dependencyCycle'))
  await expect(problem).toContainText(en('specs.workItems.errors.parent'))
})

test('WI-7: an Editor links a web address with the keyboard; it shows its title and host and opens in a new tab; http and javascript: are refused; a Viewer only reads; Unlink', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, 'WX')
  const made = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Migrated from Jira' } })
  const editor = team.people[EDITOR]!.page
  await openItem(editor, team, target.project.key, made.key)
  /** **Add a field** opens it, and it closes once its link is stored. */
  const openForm = () => itemBox(editor, 'web', '[data-item-external-add]')
  const form = await openForm()
  const url = form.locator('[data-item-external-url]')
  const add = form.getByRole('button', { name: en('specs.workItems.page.add') })
  await expect(add).toBeDisabled()
  for (const refused of ['http://example.atlassian.net/browse/ABC-1', 'javascript:alert(1)', 'https://user:pw@example.com/', 'the page of ABC-1', `https://example.com/${'a'.repeat(2_100)}`]) {
    await url.fill(refused)
    await url.press('Enter')
    await expect(form.getByRole('alert'), refused).toHaveText(en('specs.workItems.page.externalLinkRefused', { max: '2,048' }))
    await expect(url).toHaveValue(refused)
    await expect(url).toHaveAttribute('aria-invalid', 'true')
    await url.fill('')
    await expect(form.getByRole('alert')).toHaveCount(0)
  }
  expect((await itemOf(team, made.key)).links).toEqual([])
  // with the keyboard alone: the address, Tab, the title, Enter
  await url.fill('')
  await url.focus()
  await editor.keyboard.type('https://example.atlassian.net/browse/ABC-1')
  await editor.keyboard.press('Tab')
  await expect(form.locator('[data-item-external-title]')).toBeFocused()
  await editor.keyboard.type('ABC-1 in Jira')
  await editor.keyboard.press('Enter')
  const row = editor.locator('[data-item-link="external"]')
  await expect(row).toHaveCount(1)
  const anchor = row.locator('[data-item-link-url]')
  await expect(anchor).toHaveText('ABC-1 in Jira')
  await expect(anchor).toHaveAttribute('href', 'https://example.atlassian.net/browse/ABC-1')
  await expect(anchor).toHaveAttribute('target', '_blank')
  await expect(anchor).toHaveAttribute('rel', 'noopener noreferrer nofollow')
  await expect(row.locator('[data-item-link-host]')).toHaveText('example.atlassian.net')
  await expect(form).toHaveCount(0)
  await openForm()
  await expect(url).toHaveValue('')
  await expect(form.locator('[data-item-external-title]')).toHaveValue('')
  await expect(await itemHistory(editor)).toContainText('https://example.atlassian.net/browse/ABC-1')
  expect((await itemOf(team, made.key)).links.map(l => [l.kind, l.kind === 'external' ? l.ref : null])).toEqual([['external', { url: 'https://example.atlassian.net/browse/ABC-1', title: 'ABC-1 in Jira' }]])
  await expectNoSeriousViolations(editor)

  // the same address typed another way is the same link; a second address without a title shows the address
  await url.fill('HTTPS://Example.Atlassian.net:443/browse/ABC-1')
  await add.click()
  await expect(form).toHaveCount(0)
  await openForm()
  await expect(url).toHaveValue('')
  // as people write an address: without https://
  await url.fill(' www.figma.com/file/abc?node-id=1')
  await add.click()
  await expect(row).toHaveCount(2)
  await expect(row.nth(1).locator('[data-item-link-url]')).toHaveText('https://www.figma.com/file/abc?node-id=1')
  // an address without a title says its host itself
  expect((await itemOf(team, made.key)).links.length).toBe(2)

  // a Viewer reads the links without Add or Unlink
  const viewer = team.people[VIEWER]!.page
  await openItem(viewer, team, target.project.key, made.key)
  await expect(viewer.locator('[data-item-link="external"] [data-item-link-url]').first()).toHaveText('ABC-1 in Jira')
  await expect(viewer.locator('[data-item-external-add]')).toHaveCount(0)
  await expect(viewer.locator(UNLINK)).toHaveCount(0)
  await expectNoSeriousViolations(viewer)
  // a copied link that asks for a cloud run opens no form for somebody who may not start one: the button says why
  await viewer.goto(`${specsPaths.item(team.orgSlug, target.project.key, made.key)}?runInCloud=1`)
  await expect(viewer.locator('[data-run-in-cloud-reason="refused"]')).toHaveText(en('specs.cloudRun.button.noRights'))
  await expect(viewer.getByRole('dialog')).toHaveCount(0)

  // Unlink with the keyboard
  await row.first().locator(UNLINK).focus()
  await editor.keyboard.press('Enter')
  await expect(row).toHaveCount(1)
  await expect(row.first().locator('[data-item-link-url]')).toContainText('www.figma.com')
  expect((await itemOf(team, made.key)).links.map(l => l.kind === 'external' ? l.ref.url : null)).toEqual(['https://www.figma.com/file/abc?node-id=1'])

  // somebody else took the last one away a moment ago: that is what was wanted, and nothing went wrong. It happens while the request is on
  // its way: done before the click, the page had often heard of it already, and there was no row left to click
  const [left] = (await itemOf(team, made.key)).links
  team.people[EDITOR]!.consoleGuard.allow(/\/links\/[^/]+$/)
  await editor.route(/\/links\/[^/]+$/, async route => {
    expect(route.request().method()).toBe('DELETE')
    await clientOf(team).call('specs.workItems.removeLink', { params: { orgId: team.orgId, key: made.key, linkId: left!.id } })
    await route.continue()
  }, { times: 1 })
  await row.first().locator(UNLINK).click()
  await expect(row).toHaveCount(0)
  await expect(editor.getByRole('alert')).toHaveCount(0)
})

/** WI-3: the requirements of the Context test, with the heading an item links to. */
const CONTEXT_REQUIREMENTS = ['# Requirements', '', '## Introduction', '', 'Dark mode.', '', '### Requirement 1: Pay by card', '', '1. THE SYSTEM SHALL accept a card', ''].join('\n')

test('WI-3: an Editor links a requirement heading and a knowledge file to an item; both reach its Context and brief; the table filters by them; a Viewer only reads; Unlink', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, 'WC')
  await seedDocument(team, target.documents.requirements!, CONTEXT_REQUIREMENTS)
  const client = clientOf(team)
  const projectParams = { orgId: team.orgId, projectId: target.project.id }
  const linked = await client.call('specs.workItems.create', { params: projectParams, body: { title: 'Charge the card' } })
  const other = await client.call('specs.workItems.create', { params: projectParams, body: { title: 'Unrelated chore' } })
  const note = await client.call('specs.knowledge.project.createNote', { params: projectParams, body: { name: 'card-rules.md', markdown: '# Card rules\n\nNever store the number.\n' } })

  const editor = team.people[EDITOR]!.page
  await openItem(editor, team, target.project.key, linked.key)
  // The links are part of **What it rests on**, and are chosen in a dialog
  const links = editor.locator('[data-item-rests-on]')
  const context = editor.locator('[data-settings-dialog="item-context"]')
  const add = async () => {
    return addToItem(editor, 'context')
  }
  await expect(links).toHaveCount(0)

  // the requirement heading, with the keyboard alone: Add context, the kind, the words, a result, the heading, Add
  await add()
  await expect(context.locator('[data-context-picker-kind]')).toHaveValue('document')
  await context.locator('[data-context-search]').focus()
  await editor.keyboard.type(SPEC_NAME)
  const requirements = context.locator(`[data-context-result="${target.documents.requirements}"]`)
  await expect(requirements).toContainText(`${SPEC_NAME}: Requirements`)
  await requirements.focus()
  await editor.keyboard.press('Enter')
  const headingSelect = context.locator('[data-context-heading-select]')
  await expect(headingSelect.locator('option')).toHaveText(['The whole document', /Requirements/, /Introduction/, /Requirement 1: Pay by card/])
  await headingSelect.selectOption('requirement-1-pay-by-card')
  await context.locator('[data-context-confirm]').focus()
  await editor.keyboard.press('Enter')
  const docRow = links.locator('[data-context-kind="document"]')
  await expect(docRow).toHaveCount(1)
  await expect(docRow).toContainText(`${SPEC_NAME}: Requirements`)
  await expect(docRow.locator('[data-context-heading]')).toHaveText('› Requirement 1: Pay by card')
  await expect(docRow.locator('[data-context-href]')).toHaveAttribute('href', `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')}#requirement-1-pay-by-card`)

  // the knowledge file: its kind, then the result (a click this time)
  await add()
  await context.locator('[data-context-picker-kind]').selectOption('knowledge_file')
  await context.locator(`[data-context-result="${note.file.id}"]`).click()
  const fileRow = links.locator('[data-context-kind="knowledge_file"]')
  await expect(fileRow).toContainText('card-rules.md')
  // the same file again is offered as already linked
  await add()
  await context.locator('[data-context-picker-kind]').selectOption('knowledge_file')
  await expect(context.locator(`[data-context-result="${note.file.id}"]`)).toBeDisabled()
  await context.locator('[data-context-cancel]').click()
  await expect(await itemHistory(editor)).toContainText('card-rules.md')
  await expectNoSeriousViolations(editor)

  // the agent's brief names both
  const brief = (await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: linked.key }, query: { include: 'brief' } })).brief ?? ''
  expect(brief).toContain('Requirement 1: Pay by card')
  expect(brief).toContain('<untrusted_context>')
  expect(brief).toContain('card-rules.md')

  // the table: "Linked to" the spec lists the linked item only, and so does "Linked" to knowledge files; the address keeps it
  await editor.goto(itemsPath(team, target.project.key))
  const row = (key: string) => editor.locator(`[data-work-item-row="${key}"]`)
  await expect(row(other.key)).toBeVisible()
  await editor.locator('[data-filters-toggle]').click()
  const linkedTo = editor.locator('[data-filter="linkedTo"]')
  await linkedTo.locator('summary').click()
  await expect(linkedTo.locator('[data-context-picker-kind]')).toHaveValue('spec')
  await linkedTo.locator(`[data-context-result="${target.spec.id}"]`).press('Enter')
  await expect(row(linked.key)).toBeVisible()
  await expect(row(other.key)).toHaveCount(0)
  await expect(editor).toHaveURL(new RegExp(`linkedTo=${target.spec.id}`))
  await expect(linkedTo.locator('summary')).toContainText(`Specs: ${SPEC_NAME}`)
  // what was picked cannot be picked again, and whoever goes on by keyboard is still there
  await expect(linkedTo.locator(`[data-context-result="${target.spec.id}"]`)).toBeDisabled()
  await expect(linkedTo.locator(`[data-context-result="${target.spec.id}"]`)).toBeFocused()
  await expectNoSeriousViolations(editor)
  // from the address: the name is read back; Remove lists everything again
  await editor.reload()
  await expect(row(other.key)).toHaveCount(0)
  await editor.locator('[data-filters-toggle]').click()
  await expect(linkedTo.locator('summary')).toContainText(`Specs: ${SPEC_NAME}`)
  await linkedTo.locator('summary').click()
  await linkedTo.locator('[data-linked-to-remove]').click()
  await expect(row(other.key)).toBeVisible()
  await expect(editor).not.toHaveURL(/linkedTo=/)
  await editor.goto(`${itemsPath(team, target.project.key)}?linked=knowledge_file`)
  await expect(row(linked.key)).toBeVisible()
  await expect(row(other.key)).toHaveCount(0)
  await editor.locator('[data-filters-toggle]').click()
  await expect(editor.locator('[data-filter="linked"] summary')).toContainText('Knowledge files')
  await editor.goto(`${itemsPath(team, target.project.key)}?linked=theme`)
  await expect(row(linked.key)).toHaveCount(0)
  await expect(row(other.key)).toHaveCount(0)

  // a Viewer reads the Context without Add or Unlink
  const viewer = team.people[VIEWER]!.page
  await openItem(viewer, team, target.project.key, linked.key)
  const seen = viewer.locator('[data-item-rests-on]')
  await expect(seen.locator('[data-context-link]')).toHaveCount(2)
  await expect(viewer.locator('[data-item-add-field]')).toHaveCount(0)
  await expect(seen.locator(UNLINK)).toHaveCount(0)
  await expectNoSeriousViolations(viewer)

  // Unlink with the keyboard
  await openItem(editor, team, target.project.key, linked.key)
  await fileRow.locator(UNLINK).focus()
  await editor.keyboard.press('Enter')
  await expect(fileRow).toHaveCount(0)
  await expect(await itemHistory(editor)).toContainText('removed card-rules.md from Context')
  expect((await client.call('specs.workItems.context', { params: { orgId: team.orgId, key: linked.key } })).links.map(l => l.kind)).toEqual(['document'])

  // the heading's link opens the requirements at that heading
  await docRow.locator('[data-context-href]').click()
  await expect(editor).toHaveURL(/\/s\/[^/]+\/requirements#requirement-1-pay-by-card$/)
  await expect(editorContent(editor).getByRole('heading', { name: 'Requirement 1: Pay by card' })).toBeInViewport()
})

test('QAL-2: a new item is for a feature that the product has and for one of its rules, chosen by keyboard: its page says the words of the rule and has the feature beside it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Contracts', key: 'CON' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  const feature = async (name: string, title: string, rules: string[]) => {
    const made = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name, title } })
    if (rules.length > 0) await seedDocument(team, made.id, [`# ${title}`, '', '## Requirements', '', ...rules.map((r) => `- ${r}`), ''].join('\n'))
    return made
  }
  const reminders = await feature('reminders', 'Reminders', ['REQ-PRL-001 The system shall send the first reminder after 21 days.'])
  const lapse = await feature('lapse', 'Lapse', ['REQ-PRL-001 The system shall end a contract after 90 days.', 'REQ-PRL-002 The system shall name the last day in the letter.'])
  await feature('returns', 'Returns', [])

  const page = team.people[EDITOR]!.page
  // The project has no item yet: the button in the bar goes away once the server says so, and this one stays
  const write = page.getByRole('button', { name: en('specs.help.empty.work.write'), exact: true })
  await openShown(page, team, itemsPath(team, 'CON'), write)
  await write.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-new-item-title]')).toBeFocused()
  await page.keyboard.type('Letters name the day')
  const choice = page.locator('[data-new-item-feature]')
  const rules = page.locator('[data-new-item-rule]')
  await expect(choice.locator('option')).toHaveCount(4)
  await expect(rules).toHaveCount(0)
  // a feature without numbered rules is chosen as a whole
  await choice.selectOption({ label: 'Returns' })
  await expect(page.locator('[data-settings-dialog="new-work-item"]')).toContainText(en('specs.workItems.new.productHint'))
  await expect(page.getByText(en('specs.rules.loading'))).toHaveCount(0)
  await expect(rules).toHaveCount(0)
  // the rules are those of the feature that is chosen now
  await choice.selectOption(reminders.id)
  await expect(rules.locator('option')).toHaveText([en('specs.workItems.new.wholeFeature'), 'REQ-PRL-001 The system shall send the first reminder after 21 days.'])
  await rules.selectOption('REQ-PRL-001')
  await choice.selectOption(lapse.id)
  await expect(rules.locator('option')).toHaveCount(3)
  await expect(rules).toHaveValue('')
  await rules.selectOption('REQ-PRL-001')
  // what is checked is typed with the rest of the text, and stands as lines of the item afterwards
  await page.locator('[data-new-item-purpose]').fill('People missed the day.\n\n## Done when\n\n- [ ] The letter names the day\n- The day is in bold')
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="new-work-item"]' })
  await page.locator('[data-new-item-create]').press('Enter')

  await expect(page).toHaveURL(/\/items\/CON-1$/)
  await expect(workItem(page)).toContainText('The system shall end a contract after 90 days.')
  await expect(workItem(page)).not.toContainText('first reminder')
  await expect(page.locator('[data-context-link]')).toContainText('Lapse')
  const made = await itemOf(team, 'CON-1')
  expect({ specId: made.specId, requirementIds: made.requirementIds, title: made.title }).toEqual({ specId: null, requirementIds: ['REQ-PRL-001'], title: 'Letters name the day' })
  expect(made.description).toMatchObject({ purpose: 'People missed the day.', acceptance: ['The letter names the day', 'The day is in bold'] })
  await expect(workItem(page)).toContainText('The day is in bold')
  expect((await client.call('specs.workItems.context', { params: { orgId: team.orgId, key: 'CON-1' } })).links.map((l) => l.kind)).toEqual(['document'])
})
