/**
 * WI-4's work item statuses of a project's own on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`).
 *
 * - Criterion 1: the owner opens Project settings, Statuses (the seven built-in ones, Save off, axe), renames In review
 *   to QA and saves: the item page shows QA, its status menu offers it, and an item a program sets to `in_review`
 *   shows QA too.
 * - Criterion 2: Ready for release added in In review is a board column of its own between QA and Done; Move to…
 *   with the keyboard puts a card there; a second browser on the board sees a renamed column without a reload.
 * - Rights: a project Viewer reads the tab without a field or a button, and the API refuses their PUT with 403.
 * - Corner cases: 41 emoji refused on the row (Save off), 40 emoji and Arabic accepted, a repeated name ignoring case,
 *   a double click on Save (one request), two tabs (the stale save says so and shows the list as it is now), a removed
 *   status says where its item goes and moves it, Add focuses the new name, the keyboard reaches every control,
 *   Reset to built-in asks again and gives the built-in names back, 320 px without horizontal scroll and with axe.
 */
import type { Page } from '@playwright/test'
import { sentenceInPlace } from '@nexgile/ui/from-right'
import type { WorkItemStatusList } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { itemHistory, itemTitle } from './support/item-screen.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'
const EDITOR = 'editor@acme.test'
const WIDE = { width: 2400, height: 1000 }

const statusesPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/statuses`
const boardPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/items/board`
const row = (page: Page, category: string, index: number) => page.locator(`[data-statuses-category="${category}"] [data-status-row]`).nth(index)
const nameField = (page: Page, category: string, index: number) => row(page, category, index).locator('input[data-status-name]')
const save = (page: Page) => page.locator('[data-statuses-save]')
const isPut = (projectId: string) => (r: { method(): string; url(): string }) => r.method() === 'PUT' && r.url().endsWith(`/spec-projects/${projectId}/work-item-statuses`)

async function openStatuses(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await page.goto(statusesPath(team, key))
  await expect(page.locator('[data-statuses-settings]')).toBeVisible()
}

async function statusesOf(team: SpecsTeam, projectId: string): Promise<WorkItemStatusList> {
  return clientOf(team).call('specs.workItemStatuses.list', { params: { orgId: team.orgId, projectId } })
}

async function itemOf(team: SpecsTeam, key: string) {
  return clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
}

test('criteria 1 and 2: In review renamed QA shows everywhere; Ready for release is a board column of its own; another browser sees a rename live', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Statuses', key: 'STS' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const review = await client.call('specs.workItems.create', { params, body: { title: 'Review the export', status: 'in_review' } })
  const ready = await client.call('specs.workItems.create', { params, body: { title: 'Start the import', status: 'ready' } })

  // the built-in statuses, nothing to save yet
  await openStatuses(page, team, 'STS')
  await expect(page.locator('[data-statuses-settings]')).toHaveAttribute('data-statuses-custom', 'false')
  await expect(page.locator('[data-statuses-category]')).toHaveCount(7)
  await expect(page.locator('[data-status-row]')).toHaveCount(7)
  await expect(nameField(page, 'in_review', 0)).toHaveValue(en('specs.workItems.status.inReview'))
  await expect(row(page, 'in_review', 0).locator('[data-status-items]')).toHaveText('1 item')
  await expect(save(page)).toBeDisabled()
  await expect(page.locator('[data-statuses-reset]')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  // Criterion 1: In review becomes QA; Criterion 2: Ready for release is added after it
  await nameField(page, 'in_review', 0).fill('QA')
  await page.locator('[data-status-add="in_review"]').click()
  await expect(nameField(page, 'in_review', 1)).toBeFocused()
  await expect(nameField(page, 'in_review', 1)).toHaveValue(en('specs.workItems.statuses.newName'))
  await page.keyboard.type('Ready for release')
  await expect(nameField(page, 'in_review', 1)).toHaveValue('Ready for release')
  await expect(save(page)).toBeEnabled()
  const put = page.waitForResponse((r) => isPut(project.id)(r.request()) && r.ok())
  await save(page).click()
  await put
  await expect(page.getByText(en('specs.workItems.statuses.saved'))).toBeVisible()
  await expect(page.locator('[data-statuses-settings]')).toHaveAttribute('data-statuses-custom', 'true')
  await expect(save(page)).toBeDisabled()
  await page.reload()
  await expect(nameField(page, 'in_review', 0)).toHaveValue('QA')
  await expect(nameField(page, 'in_review', 1)).toHaveValue('Ready for release')
  const list = await statusesOf(team, project.id)
  const qa = list.items.find((s) => s.name === 'QA')!
  const release = list.items.find((s) => s.name === 'Ready for release')!
  expect(qa).toMatchObject({ category: 'in_review', itemCount: 1 })

  // The item page names QA; its menu offers both statuses of In review
  await page.goto(specsPaths.item(team.orgSlug, 'STS', review.key))
  const select = page.locator('[data-item-field="status"]')
  await expect(select.locator('option:checked')).toHaveText('QA')
  await expect(select.locator('option', { hasText: 'Ready for release' })).toHaveCount(1)
  await expect(select).toHaveValue(qa.id!)
  // a program's `in_review` (here the API's category, as MCP sends it) lands in QA
  const moved = await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: ready.key }, body: { version: ready.version, status: 'in_review' } })
  expect(moved).toMatchObject({ status: 'in_review', statusId: qa.id, statusName: 'QA' })
  await expectNoSeriousViolations(page)

  // Criterion 2 on the board: a column per status, Ready for release between QA and Done
  await page.setViewportSize(WIDE)
  await page.goto(boardPath(team, 'STS'))
  const editor = team.people[EDITOR]!.page
  await editor.setViewportSize(WIDE)
  await editor.goto(boardPath(team, 'STS'))
  await expect(page.locator('[data-board-column]')).toHaveCount(list.items.length)
  const ids = await page.locator('[data-board-column]').evaluateAll((els) => els.map((e) => e.getAttribute('data-board-column')))
  expect(ids).toEqual(list.items.map((s) => s.id))
  await expect(page.locator(`[data-board-column="${release.id}"]`)).toContainText('Ready for release')
  await expect(page.locator(`[data-column-cards="${qa.id}"] [data-board-card="${review.key}"]`)).toBeVisible()
  // the project's Done and Canceled columns start folded
  for (const s of list.items.filter((x) => x.category === 'done' || x.category === 'canceled')) await expect(page.locator(`[data-board-column="${s.id}"]`)).toHaveAttribute('data-folded', '')

  // Move to… Ready for release with the keyboard alone
  await page.locator(`[data-move-to="${review.key}"]`).focus()
  await page.keyboard.press('Enter')
  const dialog = page.locator('[data-settings-dialog="move-item"]')
  await expect(dialog).toBeVisible()
  await dialog.locator('[data-move-column]').selectOption(release.id!)
  await dialog.locator('[data-move-submit]').focus()
  const move = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/work-items/${review.key}/move`) && r.ok())
  await page.keyboard.press('Enter')
  await move
  expect(await itemOf(team, review.key)).toMatchObject({ status: 'in_review', statusId: release.id, statusName: 'Ready for release' })
  await expect(page.locator(`[data-column-cards="${release.id}"] [data-board-card="${review.key}"]`)).toBeVisible()
  await expect(editor.locator(`[data-column-cards="${release.id}"] [data-board-card="${review.key}"]`)).toBeVisible({ timeout: 5_000 })
  await expectNoSeriousViolations(page)

  // A rename while the Editor's board is open: the column's name changes there without a reload
  const entries = list.items.map((s) => ({ id: s.id!, name: s.name === 'Ready for release' ? 'Ready to ship' : s.name, category: s.category, ...(s.isDefault ? { isDefault: true } : {}) }))
  await client.call('specs.workItemStatuses.replace', { params, body: { revision: list.revision, statuses: entries } })
  await expect(editor.locator(`[data-board-column="${release.id}"]`)).toContainText('Ready to ship', { timeout: 5_000 })

  // the history names the statuses
  await page.goto(specsPaths.item(team.orgSlug, 'STS', review.key))
  await expect(itemTitle(page)).toBeVisible()
  await expect((await itemHistory(page)).getByText(en('specs.workItems.history.changed', { field: en('specs.workItems.field.status'), from: 'QA', to: 'Ready for release' }))).toBeVisible()
})

test('a project Viewer reads the statuses and cannot change them', async ({ page, browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Read only', key: 'RDO' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const list = await statusesOf(team, project.id)
  await clientOf(team).call('specs.workItemStatuses.replace', {
    params: { orgId: team.orgId, projectId: project.id },
    body: { revision: list.revision, statuses: list.items.map((s) => ({ name: s.category === 'in_review' ? 'QA' : s.name, category: s.category, ...(s.isDefault ? { isDefault: true } : {}) })) },
  })

  const viewer = team.people[VIEWER]!.page
  await viewer.goto(`${specsPaths.project(team.orgSlug, 'RDO')}/settings`)
  await expect(viewer.getByRole('link', { name: en('specs.project.settings.statuses') })).toBeVisible()
  await openStatuses(viewer, team, 'RDO')
  await expect(viewer.locator('[data-statuses-read-only]')).toHaveText(en('specs.workItems.statuses.readOnly'))
  await expect(viewer.locator('[data-statuses-category="in_review"] [data-status-name]')).toHaveText('QA')
  await expect(viewer.locator('[data-statuses-settings] input')).toHaveCount(0)
  await expect(viewer.locator('[data-statuses-settings] button')).toHaveCount(0)
  await expect(viewer.locator('[data-status-default-badge]')).toHaveCount(1)
  const refused = await viewer.request.put(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/work-item-statuses`, { data: { statuses: [] } })
  expect(refused.status()).toBe(403)
  const reset = await viewer.request.delete(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/work-item-statuses`)
  expect(reset.status()).toBe(403)
  await expectNoSeriousViolations(viewer)
})

test('what is typed stays when the rest of the texts of the app arrive', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Keeps', key: 'KEP' })
  // The built app fetches the texts of Cowork ahead of time; here they come after the person has begun
  const late = /\/locale-en-app-[^/]*\.js$/
  let letThrough = (): void => undefined
  const held = new Promise<void>((done) => (letThrough = done))
  let asked = 0
  await page.route(late, async (route) => {
    asked++
    await held
    await route.continue()
  })
  await openStatuses(page, team, 'KEP')
  await nameField(page, 'in_review', 0).fill('QA')
  await expect(save(page)).toBeEnabled()
  // on a busy computer the shell takes longer than two seconds, which counts as a slow line, and then only the pointer on the link asks
  await page.locator('[data-product-nav]').getByRole('link', { name: en('web.shell.products.agents') }).hover()
  // Vite's server has all texts from the start, so there is nothing to wait for
  if ((await page.locator('script[src*="/@vite/client"]').count()) === 0) {
    await expect.poll(() => asked, { timeout: 30_000 }).toBe(1)
    const arrives = page.waitForEvent('requestfinished', (r) => late.test(r.url()))
    letThrough()
    await arrives
  }
  // the list was read again within a moment, and the change was gone
  await holds(() => nameField(page, 'in_review', 0).inputValue(), 'QA', 1_500, 'the name that was typed')
  await expect(save(page)).toBeEnabled()
})

test('corner cases: emoji and other scripts, a repeated name, a double click, two tabs, a removed status, the keyboard, Reset to built-in, 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // the stale tab's save is a 409 and the refused one a 503, which browsers log
  consoleGuard.allow(/status of 409|status of 503/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Corners', key: 'SCR' })
  const params = { orgId: team.orgId, projectId: project.id }
  const item = await clientOf(team).call('specs.workItems.create', { params, body: { title: 'Wait for the review', status: 'in_review' } })
  await openStatuses(page, team, 'SCR')

  // 41 emoji: refused on the row, Save off; 40 emoji pass
  await nameField(page, 'in_review', 0).fill('🚀'.repeat(41))
  await expect(nameField(page, 'in_review', 0)).toHaveAttribute('aria-invalid', 'true')
  await expect(row(page, 'in_review', 0).locator('[data-status-error="tooLong"]')).toHaveText(en('specs.workItems.statuses.tooLong', { max: 40 }))
  await expect(row(page, 'in_review', 0).locator('[data-status-left]')).toHaveText(en('specs.workItems.statuses.charsOver_one', { count: 1 }))
  await expect(save(page)).toBeDisabled()
  await nameField(page, 'in_review', 0).fill('🚀'.repeat(40))
  await expect(nameField(page, 'in_review', 0)).not.toHaveAttribute('aria-invalid', 'true')
  await expect(save(page)).toBeEnabled()
  // empty, then a name another status has (case aside)
  await nameField(page, 'in_review', 0).fill('   ')
  await expect(row(page, 'in_review', 0).locator('[data-status-error="empty"]')).toBeVisible()
  await nameField(page, 'in_review', 0).fill('READY')
  await expect(row(page, 'in_review', 0).locator('[data-status-error="repeated"]')).toHaveText(en('specs.workItems.statuses.repeated'))
  await expect(save(page)).toBeDisabled()
  // Arabic, and a double click sends one request
  await nameField(page, 'in_review', 0).fill('مراجعة الجودة')
  let puts = 0
  page.on('request', (r) => {
    if (isPut(project.id)(r)) puts++
  })
  const saved = page.waitForResponse((r) => isPut(project.id)(r.request()) && r.ok())
  await save(page).dblclick()
  await saved
  await expect(page.getByText(en('specs.workItems.statuses.saved'))).toBeVisible()
  expect(puts).toBe(1)
  expect((await itemOf(team, item.key)).statusName).toBe('مراجعة الجودة')

  // The API answering 503: the save says Specs are unavailable and keeps the change; Save again once it is back
  await page.route(`**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/work-item-statuses`, (route) =>
    route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'down' } }) }) : route.fallback(),
  )
  await nameField(page, 'ready', 0).fill('Ready to start')
  await save(page).click()
  await expect(page.getByText(en('specs.project.errors.unavailable'))).toBeVisible()
  await expect(nameField(page, 'ready', 0)).toHaveValue('Ready to start')
  await expect(save(page)).toBeEnabled()
  await page.unroute(`**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/work-item-statuses`)
  await save(page).click()
  await expect(page.getByText(en('specs.workItems.statuses.saved'))).toBeVisible()
  expect((await statusesOf(team, project.id)).items.some((s) => s.name === 'Ready to start')).toBe(true)

  // Two tabs: what the second saves comes into the first by itself, beside what is not saved there
  await nameField(page, 'blocked', 0).fill('Stuck')
  await nameField(page, 'in_progress', 0).fill('At work')
  await page.locator('[data-status-add="canceled"]').click()
  await nameField(page, 'canceled', 1).fill('Not now')
  const second = await page.context().newPage()
  await openStatuses(second, team, 'SCR')
  await nameField(second, 'done', 0).fill('Shipped')
  await nameField(second, 'in_progress', 0).fill('Being built')
  await save(second).click()
  await expect(second.getByText(en('specs.workItems.statuses.saved'))).toBeVisible()
  await expect(nameField(page, 'done', 0)).toHaveValue('Shipped')
  await expect(nameField(page, 'blocked', 0)).toHaveValue('Stuck')
  await expect(nameField(page, 'canceled', 1)).toHaveValue('Not now')
  // the name that both changed is this person's, who reads what the other one wrote
  await expect(nameField(page, 'in_progress', 0)).toHaveValue('At work')
  await expect(page.locator('[data-saved-meanwhile]')).toContainText('Being built')

  // The second saves again, and the first cannot read that: its save says so. Both changes are in its list, and the next press saves them
  const lists = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/work-item-statuses`
  await page.route(lists, (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'down' } }) }) : route.fallback()))
  const unread = page.waitForResponse((answer) => answer.url().endsWith('/work-item-statuses') && answer.status() === 503)
  await nameField(second, 'done', 0).fill('Delivered')
  await save(second).click()
  await unread
  await second.close()
  await expect(nameField(page, 'done', 0)).toHaveValue('Shipped')
  await page.unroute(lists)
  await save(page).click()
  await expect(page.getByText(en('web.settings.changedMeanwhile'))).toBeVisible()
  await expect(nameField(page, 'done', 0)).toHaveValue('Delivered')
  await expect(nameField(page, 'blocked', 0)).toHaveValue('Stuck')
  await expect(page.locator('[data-saved-meanwhile]')).toContainText('Being built')
  expect((await statusesOf(team, project.id)).items.map((s) => s.name)).not.toContain('Stuck')
  await save(page).click()
  await expect(page.getByText(en('specs.workItems.statuses.saved'))).toBeVisible()
  await expect(page.locator('[data-saved-meanwhile]')).toHaveCount(0)
  expect((await statusesOf(team, project.id)).items.map((s) => s.name)).toEqual(expect.arrayContaining(['Delivered', 'Stuck', 'Not now', 'At work']))

  // Leaving with a name that is not saved asks first; who stays has it still
  await nameField(page, 'blocked', 0).fill('Waits')
  await page.locator('[data-settings-tab="general"]').click()
  const leave = page.getByRole('dialog', { name: en('specs.sheet.leave.title') })
  await expect(leave).toContainText(en('specs.project.settings.leaving'))
  await leave.getByRole('button', { name: en('specs.sheet.leave.stay') }).click()
  await expect(nameField(page, 'blocked', 0)).toHaveValue('Waits')
  await page.locator('[data-statuses-discard]').click()
  await expect(nameField(page, 'blocked', 0)).toHaveValue('Stuck')

  // Add with the keyboard: Enter on "Add a status to In review" focuses the new name, typed over
  await page.locator('[data-status-add="in_review"]').focus()
  await page.keyboard.press('Enter')
  await expect(nameField(page, 'in_review', 1)).toBeFocused()
  await page.keyboard.type('Second look')
  // Tab reaches the row's Up, Down and Remove
  await page.keyboard.press('Tab')
  await expect(row(page, 'in_review', 1).locator('[data-status-up]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(nameField(page, 'in_review', 0)).toHaveValue('Second look')
  await expect(nameField(page, 'in_review', 1)).toHaveValue('مراجعة الجودة')
  await save(page).click()
  await expect(page.getByText(en('specs.workItems.statuses.saved'))).toBeVisible()
  // the item stayed in its status, now the second of its category
  expect((await itemOf(team, item.key)).statusName).toBe('مراجعة الجودة')

  // A removed status says where its item goes, and moves it there on Save
  await row(page, 'in_review', 1).locator('[data-status-remove]').click()
  await expect(page.locator('[data-statuses-removed]')).toContainText(sentenceInPlace(en('specs.workItems.statuses.removedMoves_one', { name: 'مراجعة الجودة', count: 1, to: 'Second look' }), ['مراجعة الجودة']))
  await expect(page.locator('[data-status-add="in_review"]')).toBeFocused()
  // the last of a category has no Remove
  await expect(row(page, 'in_review', 0).locator('[data-status-remove]')).toHaveCount(0)
  await save(page).click()
  await expect(page.getByText(en('specs.workItems.statuses.saved'))).toBeVisible()
  const moved = await itemOf(team, item.key)
  expect(moved).toMatchObject({ status: 'in_review', statusName: 'Second look', version: item.version })

  // 320 px: no horizontal scroll, Save reachable, axe
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await save(page).scrollIntoViewIfNeeded()
  await expect(save(page)).toBeInViewport()
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  // Reset to built-in asks again; the item keeps its category with the built-in name
  await page.locator('[data-statuses-reset]').click()
  await expect(page.getByText(en('specs.workItems.statuses.resetHint'))).toBeVisible()
  await page.locator('[data-statuses-reset-confirm]').click()
  await expect(page.getByText(en('specs.workItems.statuses.resetDone'))).toBeVisible()
  await expect(page.locator('[data-statuses-settings]')).toHaveAttribute('data-statuses-custom', 'false')
  await expect(nameField(page, 'in_review', 0)).toHaveValue(en('specs.workItems.status.inReview'))
  expect(await itemOf(team, item.key)).toMatchObject({ status: 'in_review', statusId: null, statusName: null })
})
