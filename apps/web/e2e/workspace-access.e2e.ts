/**
 * WEB-07's Workspaces settings page on the local stack, in Chromium, Firefox and WebKit: the workspace's owner decides
 * who can open it ("Who can open it": add an editor, an organisation viewer offered Viewer only, change a role, remove
 * someone), each change on the server and in that person's list; an organisation admin sees every workspace with Stop
 * and Delete and no access list; a workspace whose owner left is transferred; specs agent workspaces for owners and
 * admins only; a refusal kept in the dialog; axe at 1280 and 390 px.
 *
 * Making a workspace needs runner containers (`NEXGILE_DEV_RUNNERS=provider`, docs/cloud/local-stack.md): those tests
 * skip without them. With them, the person the owner adds in Settings opens the workspace and works in it; made a
 * viewer there, their page reconnects read only (the gateway's 4106 `role_changed`); removed there, their connection
 * ends (4106 `access_removed`: the page is the not-found page) and the workspace leaves their list.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { holds } from './support/waits.ts'

const settings = (org: TestOrg) => `/o/${org.slug}/settings/workspaces`
const row = (page: Page, id: string, table = 'workspaces') => page.locator(`[data-settings-table="${table}"] [data-row-key="${id}"]`)
const accessDialog = (page: Page) => page.locator('dialog[data-settings-dialog="workspace-access"]')
const entry = (page: Page, userId: string) => accessDialog(page).locator(`[data-access-user="${userId}"]`)
const workspaceAddress = (org: TestOrg, workspaceId: string, route: string) => `/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`

async function createWorkspace(org: TestOrg, installed: InstalledApp, name = 'hello-world'): Promise<Workspace> {
  return createSettledWorkspace(org, { name, repositoryIds: [installed.repositories[0]!.id] })
}

/** The workspace's access list on the server: user id → role. */
async function serverAccess(org: TestOrg, workspaceId: string): Promise<Record<string, string>> {
  const { items } = await asOwner(org, client => client.call('workspaces.access.list', { params: { orgId: org.id, workspaceId } }))
  return Object.fromEntries(items.map(i => [i.userId, i.role]))
}

async function openAccess(page: Page, ws: Pick<Workspace, 'id' | 'name'>): Promise<void> {
  await row(page, ws.id).getByRole('button', { name: en('web.settings.workspaces.accessOf', { name: ws.name }) }).click()
  await expect(accessDialog(page)).toBeVisible()
  await expect(accessDialog(page).locator('[data-access-role="owner"]')).toBeVisible()
}

/** Adds a member by their name with a role, in the open dialog. */
async function add(page: Page, name: string, role: 'editor' | 'viewer'): Promise<void> {
  const dialog = accessDialog(page)
  await dialog.getByLabel(en('web.settings.workspaces.person')).selectOption({ label: name })
  await dialog.getByLabel(en('web.settings.workspaces.role'), { exact: true }).selectOption(role)
  await dialog.getByRole('button', { name: en('web.settings.workspaces.add'), exact: true }).click()
}

test.describe('who can open a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  let installed: InstalledApp

  test.beforeEach(async ({ org, fakeGithub }) => {
    installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  })

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the owner adds an editor and an organisation viewer (Viewer only), changes a role and removes someone; the server and their lists follow', async ({ page, org, addMember, signInAs }) => {
    const ws = await createWorkspace(org, installed)
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    await page.goto(settings(org))
    await expect(row(page, ws.id)).toContainText(ws.name)
    const search = page.getByRole('searchbox', { name: en('web.settings.workspaces.search') })
    await search.fill('no-matching-workspace')
    await expect(row(page, ws.id)).toHaveCount(0)
    await search.fill(` ${installed.account.toUpperCase()}/HELLO-WORLD `)
    await expect(row(page, ws.id)).toBeVisible()
    await search.fill('olivia owner')
    await expect(row(page, ws.id)).toBeVisible()
    await search.clear()
    await openAccess(page, ws)
    const dialog = accessDialog(page)
    await expect(dialog).toContainText(en('web.settings.workspaces.accessHelp'))
    await expectNoSeriousViolations(page)

    // An organisation viewer: Viewer is the only choice, and the dialog says why
    await dialog.getByLabel(en('web.settings.workspaces.person')).selectOption({ label: 'Victor Viewer' })
    const role = dialog.getByLabel(en('web.settings.workspaces.role'), { exact: true })
    await expect(role.locator('option')).toHaveText([en('cloud.agents.role.viewer')])
    await expect(dialog.getByText(en('web.settings.workspaces.viewerOnlyHint'))).toBeVisible()
    await dialog.getByRole('button', { name: en('web.settings.workspaces.add'), exact: true }).click()
    await expect(entry(page, viewerId)).toHaveAttribute('data-access-role', 'viewer')

    await dialog.getByLabel(en('web.settings.workspaces.person')).selectOption({ label: 'Eddie Editor' })
    await expect(role.locator('option')).toHaveText([en('cloud.agents.role.editor'), en('cloud.agents.role.viewer')])
    await add(page, 'Eddie Editor', 'editor')
    await expect(entry(page, editorId)).toHaveAttribute('data-access-role', 'editor')
    await expect(dialog.getByRole('status')).toHaveText(en('web.settings.workspaces.added', { name: 'Eddie Editor', role: en('cloud.agents.role.editor') }))
    await expect(entry(page, editorId)).toContainText(en('web.settings.workspaces.addedBy', { name: 'Olivia Owner' }))
    expect(await serverAccess(org, ws.id)).toEqual({ [org.owner.userId]: 'owner', [editorId]: 'editor', [viewerId]: 'viewer' })
    // Victor's row has no role choice (Viewer only); the owner's has neither a choice nor Remove
    await expect(entry(page, viewerId).getByRole('combobox')).toHaveCount(0)
    await expect(dialog.locator('[data-access-role="owner"]').getByRole('button')).toHaveCount(0)

    await entry(page, editorId).getByLabel(en('web.settings.workspaces.roleOf', { name: 'Eddie Editor' })).selectOption('viewer')
    await expect(entry(page, editorId)).toHaveAttribute('data-access-role', 'viewer')
    await expect.poll(async () => (await serverAccess(org, ws.id))[editorId]).toBe('viewer')

    await entry(page, viewerId).getByRole('button', { name: en('web.settings.workspaces.removeOf', { name: 'Victor Viewer' }) }).click()
    await expect(entry(page, viewerId)).toContainText(en('web.settings.workspaces.removeAsk', { name: 'Victor Viewer' }))
    await entry(page, viewerId).getByRole('button', { name: en('web.settings.workspaces.remove'), exact: true }).click()
    await expect(entry(page, viewerId)).toHaveCount(0)
    expect(await serverAccess(org, ws.id)).toEqual({ [org.owner.userId]: 'owner', [editorId]: 'viewer' })
    await dialog.getByRole('button', { name: en('web.settings.workspaces.done') }).click()
    await expect(dialog).toHaveCount(0)
    await expect(row(page, ws.id).getByRole('button', { name: en('web.settings.workspaces.accessOf', { name: ws.name }) })).toBeFocused()

    // Eddie sees it as a viewer, read only: how fresh its code index is, nothing that changes it; Victor no longer sees it
    await signInAs(page, 'editor@acme.test', settings(org))
    await expect(row(page, ws.id)).toContainText(en('cloud.agents.role.viewer'))
    await expect(row(page, ws.id).getByRole('button')).toHaveText([en('specs.codeIndex.control')])
    await expectNoSeriousViolations(page)
    await signInAs(page, 'viewer@acme.test', settings(org))
    await expect(page.locator('[data-settings-table="workspaces"]')).toContainText(en('web.settings.workspaces.empty'))
  })

  test('an admin who was not added sees the workspace with Code index, Settings, Stop and Delete and no access list; Stop, then Delete from Settings', async ({ page, org, addMember, signInAs }) => {
    const ws = await createWorkspace(org, installed)
    await addMember(org, 'admin@acme.test', 'admin')
    await signInAs(page, 'admin@acme.test', settings(org))
    const buttons = row(page, ws.id).getByRole('button')
    await expect(buttons).toHaveText([en('specs.codeIndex.control'), en('cloud.agents.action.settings'), en('cloud.agents.action.stop'), en('cloud.agents.action.delete')])

    await row(page, ws.id).getByRole('button', { name: en('web.settings.workspaces.stopOf', { name: ws.name }) }).click()
    await expect.poll(async () => (await asOwner(org, c => c.call('workspaces.get', { params: { orgId: org.id, workspaceId: ws.id } }))).workspace.desiredState).toBe('stopped')
    await expect(row(page, ws.id).locator('[data-state]')).toHaveAttribute('data-state', /^(stopping|stopped)$/)

    await row(page, ws.id).getByRole('button', { name: en('web.settings.workspaces.deleteOf', { name: ws.name }) }).click()
    const dialog = page.getByRole('dialog', { name: en('cloud.workspace.delete.title') })
    await dialog.getByRole('textbox').fill(ws.name)
    await dialog.getByRole('button', { name: en('cloud.workspace.delete.confirm') }).click()
    await expect(row(page, ws.id)).toHaveCount(0)
    await expect(page.getByText(en('web.settings.workspaces.deleted', { name: ws.name }))).toBeVisible()
    const listed = await asOwner(org, c => c.call('workspaces.list', { params: { orgId: org.id }, query: { kind: 'interactive', limit: 100 } }))
    expect(listed.items.filter(w => w.id === ws.id && w.desiredState !== 'deleted')).toEqual([])
  })

  test('a workspace whose owner left is transferred to an admin; editors and viewers are not offered', async ({ page, org, addMember }) => {
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    const adminId = await addMember(org, 'admin@acme.test', 'admin')
    await addMember(org, 'viewer@acme.test', 'viewer')
    const { request } = await signedInRequestContext('editor@acme.test')
    let ws: Workspace
    try {
      ws = (await platformClient(request).call('workspaces.create', { params: { orgId: org.id }, body: { name: 'eddies-workspace', repositoryIds: [installed.repositories[0]!.id] } })).workspace
    } finally {
      await request.dispose()
    }
    await asOwner(org, client => client.call('orgs.members.remove', { params: { orgId: org.id, userId: editorId } }))

    await page.goto(settings(org))
    await expect(row(page, ws.id)).toContainText(en('cloud.agents.ownerLeft'))
    await row(page, ws.id).getByRole('button', { name: en('web.settings.workspaces.transferOf', { name: ws.name }) }).click()
    const dialog = page.locator('dialog[data-settings-dialog="transfer-workspace"]')
    const to = dialog.getByLabel(en('web.settings.workspaces.transferTo'))
    await expect(to.locator('option')).toHaveText([en('web.settings.workspaces.choosePerson'), 'Adam Admin', 'Olivia Owner'])
    const transfer = dialog.getByRole('button', { name: en('web.settings.workspaces.transfer'), exact: true })
    await expect(transfer).toBeDisabled()
    await expectNoSeriousViolations(page)
    await to.selectOption({ label: 'Adam Admin' })
    await transfer.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText(en('web.settings.workspaces.transferred', { name: ws.name, to: 'Adam Admin' }))).toBeVisible()
    const now = (await asOwner(org, c => c.call('workspaces.get', { params: { orgId: org.id, workspaceId: ws.id } }))).workspace
    expect(now.owner).toMatchObject({ userId: adminId, left: false })
    await expect(row(page, ws.id).getByRole('button', { name: en('web.settings.workspaces.transferOf', { name: ws.name }) })).toHaveCount(0)
  })

  test('a refusal stays in the dialog with its words; at 390 px the page and the dialog pass axe', async ({ page, org, addMember, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const ws = await createWorkspace(org, installed)
    await addMember(org, 'editor@acme.test', 'editor')
    await page.route(`**/workspaces/${ws.id}/access/*`, route => route.request().method() === 'PUT'
      ? route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'full', requestId: 'req_e2e_409', details: { reason: 'access_list_full', max: 1000 } } } })
      : route.fallback())
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(settings(org))
    await expect(row(page, ws.id)).toContainText(ws.name)
    // each workspace is a card there: the column headers stay for a screen reader only
    const header = page.getByRole('columnheader', { name: en('cloud.agents.column.repositories') })
    await expect.poll(() => header.evaluate(cell => { const { width, height } = cell.closest('thead')!.getBoundingClientRect(); return Math.max(width, height) })).toBeLessThanOrEqual(1)
    await expectNoSeriousViolations(page)
    await openAccess(page, ws)
    await add(page, 'Eddie Editor', 'editor')
    await expect(accessDialog(page).getByRole('alert')).toHaveText(en('web.settings.workspaces.accessListFull', { max: '1,000' }))
    await expect(accessDialog(page)).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})

test.describe('the person added in Settings opens the workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('an editor opens it and works; made a viewer, their page reconnects read only; removed, it ends and leaves their list', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(420_000)
    consoleGuard.allow(new RegExp(`^(${CONNECTION_LOST}|\\[ProjectInfoPage\\] Failed to load project: Error(: ${CONNECTION_LOST})?)(\\n|$)`))
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    await page.goto(settings(org))
    await openAccess(page, workspace)
    await add(page, 'Eddie Editor', 'editor')
    await expect(entry(page, editorId)).toHaveAttribute('data-access-role', 'editor')

    const other = await browser.newContext()
    try {
      const editor = await other.newPage()
      await signInAs(editor, 'editor@acme.test', workspaceAddress(org, workspace.id, route))
      await expect(editor.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 120_000 })
      await expect(editor.locator('[data-view-only]')).toHaveCount(0)
      const text = 'The editor added in Settings writes this.'
      const input = editor.getByTestId('project-chat-input')
      await input.fill(text)
      await input.press('Enter')
      const message = (of: Page) => of.locator('[data-chat-kind="user"]').filter({ hasText: text })
      await expect(message(editor)).toHaveCount(1, { timeout: 30_000 })
      // Their own message has no name; for the owner it carries theirs, and only the owner may also delete it
      await expect(message(editor).getByTestId('user-message-author')).toHaveCount(0)
      const owner = await page.context().newPage()
      await owner.goto(workspaceAddress(org, workspace.id, route))
      await expect(message(owner).getByTestId('user-message-author')).toHaveText('Eddie Editor', { timeout: 120_000 })
      await message(owner).hover()
      await expect(message(owner).getByRole('button', { name: en('chat.userMessage.editLabel') })).toHaveCount(0)
      await expect(message(owner).getByRole('button', { name: en('threads.chat.deleteLabelOther', { name: 'Eddie Editor' }) })).toBeVisible()
      await owner.close()

      // What is set for the whole workspace is the owner's: the editor's Settings say so, keep the sandbox off limits,
      // and a refusal is readable above the Settings window
      await editor.getByRole('button', { name: en('sidebar.settings'), exact: true }).click()
      const window = editor.getByRole('dialog', { name: en('sidebar.settings') })
      await expect(window.getByTestId('settings-owner-only')).toBeVisible()
      await expect(window.getByRole('switch', { name: new RegExp(en('settings.sandbox.enabled')) })).toBeDisabled()
      await window.getByRole('button', { name: en('settings.input.title'), exact: true }).click()
      await expect(window.getByRole('switch', { name: new RegExp(en('settings.input.promptSuggestions')) })).toBeDisabled()
      // no control leads to a refusal any more; a page that is behind, or a program, still gets one
      await editor.evaluate(() => (globalThis as unknown as { electronAPI: { setPromptSuggestions(on: boolean): Promise<void> } }).electronAPI.setPromptSuggestions(false).catch(() => {}))
      const refused = editor.locator('[data-sonner-toast]').filter({ hasText: en('cloud.workspace.ownerOnlyRefused') })
      await expect(refused).toBeVisible()
      await expect(refused, 'one refusal, one message').toHaveCount(1)
      await expect.poll(() => refused.evaluate(toast => {
        const box = toast.getBoundingClientRect()
        return toast.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })).toBe(true)
      await refused.getByRole('button').click()
      await expect(refused).toHaveCount(0)
      await expect(window).toBeVisible()
      await window.getByRole('button', { name: en('common.close'), exact: true }).click()

      // What the editor types and does not send is theirs (#1172): the owner's box is empty, and typing there takes nothing away
      const unsent = 'Not sent yet: ask Olivia about the budget.'
      await input.fill(unsent)
      const ownersPage = await page.context().newPage()
      await ownersPage.goto(workspaceAddress(org, workspace.id, route))
      await expect(ownersPage.locator('[data-chat-kind="user"]').filter({ hasText: text })).toHaveCount(1, { timeout: 120_000 })
      await expect(ownersPage.getByTestId('project-chat-input')).toHaveValue('')
      await ownersPage.getByTestId('project-chat-input').fill('The owner types too.')
      // the box saves what it holds half a second after the last key, and nobody else's words come into it
      await holds(() => ownersPage.getByTestId('project-chat-input').inputValue(), 'The owner types too.', 1_500, "the owner's box")
      await ownersPage.close()
      await editor.reload()
      await expect(input).toHaveValue(unsent, { timeout: 120_000 })

      // Viewer, in the owner's Settings: the gateway ends the editor's connection for the role, the page comes back read only
      await entry(page, editorId).getByLabel(en('web.settings.workspaces.roleOf', { name: 'Eddie Editor' })).selectOption('viewer')
      await expect(entry(page, editorId)).toHaveAttribute('data-access-role', 'viewer')
      await expect(editor.locator('[data-view-only]')).toBeVisible({ timeout: 60_000 })
      await expect(editor.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
      // No message box any more; what stood in it is still there to read and to copy
      await expect(editor.getByTestId('looks-only')).toHaveText(en('cloud.workspace.viewOnlyDescription'))
      await expect(input).toHaveCount(0)
      await expect(editor.getByTestId('unsent-text')).toContainText(unsent)
      await expect(editor.getByTestId('unsent-text').getByRole('button', { name: en('common.copy') })).toBeVisible()
      // An editor again: it is back in the box
      await entry(page, editorId).getByLabel(en('web.settings.workspaces.roleOf', { name: 'Eddie Editor' })).selectOption('editor')
      await expect(input).toHaveValue(unsent, { timeout: 120_000 })
      await expect(editor.getByTestId('unsent-text')).toHaveCount(0)

      // Removed in Settings: the connection ends (access_removed) and the page is the not-found page
      await entry(page, editorId).getByRole('button', { name: en('web.settings.workspaces.removeOf', { name: 'Eddie Editor' }) }).click()
      await entry(page, editorId).getByRole('button', { name: en('web.settings.workspaces.remove'), exact: true }).click()
      await expect(entry(page, editorId)).toHaveCount(0)
      await expect(editor.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 30_000 })
      await expect(editor.locator('[data-testid="project-name-menu"]')).toHaveCount(0)
      await editor.goto(settings(org))
      await expect(editor.locator('[data-settings-table="workspaces"]')).toContainText(en('web.settings.workspaces.empty'))
    } finally {
      await other.close()
    }
  })
})

test('owners and admins also list specs agent workspaces, with Settings, Stop and Delete only; editors have no such choice', async ({ page, org, addMember, signInAs }) => {
  const at = new Date().toISOString()
  const agent: Workspace = {
    id: randomUUID(),
    name: 'Spec project agent',
    kind: 'specs_agent',
    state: 'running',
    stateReason: null,
    desiredState: 'running',
    stateChangedAt: at,
    resourceClass: 'small',
    idleStopMinutes: 30,
    timeZone: 'UTC',
    owner: { userId: org.owner.userId, displayName: 'Olivia Owner', left: false },
    repositories: [],
    lastActiveAt: at,
    createdAt: at,
    myAccess: 'manage',
  }
  // SAG-01 makes these for spec projects; the list is answered here so the page has one to show
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/workspaces` && url.searchParams.get('kind') === 'specs_agent', route => route.fulfill({ json: { items: [agent], nextCursor: null } }))
  await page.goto(settings(org))
  await expect(page.locator('[data-settings-table="workspaces"]')).toContainText(en('web.settings.workspaces.empty'))
  await page.getByRole('radio', { name: en('web.settings.workspaces.viewSpecsAgent') }).check()
  await expect(page.getByText(en('web.settings.workspaces.specsAgentHelp'))).toBeVisible()
  const agentRow = row(page, agent.id, 'specs-agent-workspaces')
  await expect(agentRow).toContainText(agent.name)
  await expect(agentRow.getByRole('button')).toHaveText([en('cloud.agents.action.settings'), en('cloud.agents.action.stop'), en('cloud.agents.action.delete')])
  await expectNoSeriousViolations(page)
  await page.getByRole('radio', { name: en('web.settings.workspaces.viewInteractive'), exact: true }).check()
  await expect(page.locator('[data-settings-table="workspaces"]')).toBeVisible()

  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', settings(org))
  await expect(page.locator('[data-settings-table="workspaces"]')).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
})
