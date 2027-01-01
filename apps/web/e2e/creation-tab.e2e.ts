/**
 * WEB-05: a creation's own tab in the cloud, `/o/<org>/agents/w/<workspace>/creation` (the route WEB-09 left to this
 * issue; the page is `WorkspaceCreationPage` in `cloud/agents/WorkspacePage.tsx`).
 *
 * - Open in browser on a creation, in a running workspace, opens one new tab with no opener on that route, with the
 *   creation, its version picker and Export (a download); the tab opens one runner connection, keeps the creation's
 *   name as its title, and has no serious axe violation at 1280 and 390 px.
 * - In a shared workspace a viewer is offered nothing that would be refused, everybody sees who wrote a version or a
 *   comment, and two people's cells of one sheet both stay (#1113).
 * - Two people, and one person in two windows, write in one document: each keeps what they typed, and Merge joins it.
 * - A viewer sees a page and the rows it keeps, and changes nothing with it; a page's question is put to the owner only.
 * - The route of a workspace the person may not open (another organisation's, or an admin's `manage` row) is the
 *   not-found page, with no WebSocket and nothing of the workspace's name.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { savedAt } from './support/downloads.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, createReadyWorkspace, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { toastsHere } from './support/toasts.ts'

const PLAN_NAME = 'WEB05 plan'
const PLAN_TEXT = 'Open the creation on the workspace runner.'
const RPC = /\/api\/v1\/orgs\/[^/]+\/workspaces\/[^/]+\/rpc(\?|$)/

/** A creation made through the page's host, as an agent's tool would make it; its id. */
async function createCreation(page: Page): Promise<{ id: string; runnerWorkspaceId: string }> {
  return page.evaluate(async ({ name, text }) => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
    const ws = (await api.getWindowWorkspace())!
    const created = await api.createArtifact(ws, { type: 'doc', name, description: 'A WEB-05 test creation.', icon: 'doc', content: `# ${name}\n\n${text}\n` })
    return { id: created.id, runnerWorkspaceId: ws }
  }, { name: PLAN_NAME, text: PLAN_TEXT })
}

test.describe('a creation in a tab of its own', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('Open in browser opens /creation on the workspace with no opener, one runner connection, the creation and Export', async ({ page, context, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const { id, runnerWorkspaceId } = await createCreation(page)
    await page.evaluate((route) => {
      globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
    }, `artifacts/${id}`)
    await expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 30_000 })

    const opened = context.waitForEvent('page')
    await page.getByTestId('artifact-open-in-browser').first().click()
    const tab = await opened
    // The connector reads the workspace before it opens a socket, so none is missed here
    const sockets: string[] = []
    tab.on('websocket', socket => sockets.push(socket.url()))
    await tab.waitForLoadState()
    const address = new URL(tab.url())
    expect(address.pathname).toBe(`/o/${org.slug}/agents/w/${workspace.id}/creation`)
    expect(address.searchParams.get('artifactWindow')).toBe(id)
    expect(address.searchParams.get('workspaceId')).toBe(runnerWorkspaceId)
    expect(await tab.evaluate(() => window.opener)).toBeNull()

    // The same session (cookies) signs the tab in; it shows only the creation, not the app
    await expect(tab.getByTestId('artifact-browser-window')).toBeVisible({ timeout: 120_000 })
    await expect(tab.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 60_000 })
    await expect(tab.getByText(PLAN_TEXT).first()).toBeVisible({ timeout: 30_000 })
    await expect(tab.getByRole('combobox', { name: /^Version shown/ })).toHaveValue(/1/)
    await expect(tab.locator('[data-testid="project-name-menu"]')).toHaveCount(0)
    // The address stays the creation's (no first screen), and the creation names the tab
    expect(new URL(tab.url()).pathname).toBe(address.pathname)
    expect(new URL(tab.url()).searchParams.get('artifactWindow')).toBe(id)
    await expect(tab).toHaveTitle(new RegExp(PLAN_NAME))
    await holds(async () => (await tab.title()).includes(PLAN_NAME), true, 3_000, 'the creation as the tab title')
    expect(sockets.filter(url => RPC.test(url))).toHaveLength(1)

    await tab.getByRole('button', { name: 'Export', exact: true }).click()
    const download = tab.waitForEvent('download')
    await tab.getByRole('menuitem', { name: /^Markdown \(\.md\)/ }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/\.md$/)
    expect(readFileSync(await savedAt(file), 'utf8')).toContain(PLAN_TEXT)

    // The download's notice goes on its own; axe reads the tab without it
    await expect(toastsHere(tab)).toHaveCount(0, { timeout: 15_000 })
    for (const width of [1280, 390]) {
      await tab.setViewportSize({ width, height: 800 })
      await expect(tab.getByTestId('artifact-browser-window')).toBeVisible()
      await expectNoSeriousViolations(tab)
    }
    await tab.close()
  })

  test('several people: a viewer reads, a version and a comment name their writer, and two people type in one sheet', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(300_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    for (const [email, role] of [['member@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
      const userId = await addMember(org, email, role)
      await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role } }))
    }
    const id = await page.evaluate(async () => {
      const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
      const content = JSON.stringify({ sheets: [{ name: 'Costs', cells: { A1: { v: 'Item' }, A2: { v: 'Rent' } } }] })
      return (await api.createArtifact((await api.getWindowWorkspace())!, { type: 'sheet', name: 'Shared costs', description: 'A sheet of a shared workspace.', icon: 'table', content })).id
    })
    const address = `/o/${org.slug}/agents/w/${workspace.id}?route=artifacts/${id}`
    const cell = (of: Page, key: string) => of.locator(`[data-sheet-grid] [data-cell="${key}"]`).first()
    const openSheet = async (of: Page) => {
      await expect(of.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 60_000 })
      await expect(cell(of, 'A2')).toHaveText('Rent')
    }
    const typeInto = async (of: Page, key: string, text: string) => {
      await cell(of, key).click()
      await of.keyboard.type(text)
      await of.keyboard.press('Enter')
      await expect(cell(of, key)).toHaveText(text)
    }
    const contexts = [await browser.newContext(), await browser.newContext()]
    try {
      const [mia, victor] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page]
      await signInAs(mia, 'member@acme.test', address)
      await openSheet(mia)
      await page.goto(address)
      await openSheet(page)

      // Both type at the same time; whoever is saved second keeps the other's cell
      await typeInto(page, 'B2', 'Olivia')
      await typeInto(mia, 'C2', 'Mia')
      await mia.getByTestId('artifact-name').click()
      await expect(cell(page, 'C2')).toHaveText('Mia', { timeout: 15_000 })
      await expect(cell(page, 'B2')).toHaveText('Olivia')
      await page.getByTestId('artifact-name').click()
      await page.keyboard.press('Escape')
      await expect(cell(mia, 'B2')).toHaveText('Olivia', { timeout: 15_000 })
      await expect(cell(mia, 'C2')).toHaveText('Mia')

      // Each version says who wrote it: the other person's name, "You" for one's own
      await page.getByRole('tab', { name: en('artifacts.history.tab') }).click()
      const authors = page.getByTestId('artifact-history-author')
      await expect(authors).toHaveText([en('artifacts.history.byYou'), 'Mia Member', en('artifacts.history.byYou')])
      await page.getByRole('tab', { name: en('artifacts.viewer.previewTab') }).click()

      await mia.keyboard.press('Escape')
      await mia.getByTestId('artifact-comments-toggle').click()
      await cell(mia, 'A2').click()
      await mia.getByTestId('artifact-comment-input').fill('Is this per month?')
      await mia.getByTestId('artifact-comment-hold').click()

      // A viewer reads all of it and is offered nothing they may not do
      await signInAs(victor, 'viewer@acme.test', address)
      await openSheet(victor)
      await expect(victor.getByTestId('sheet-artifact')).toHaveAttribute('data-sheet-editable', 'false')
      await expect(victor.getByTestId('artifact-edit')).toHaveCount(0)
      await expect(victor.getByTestId('artifact-name')).toBeDisabled()
      await victor.getByTestId('artifact-comments-options').click()
      await victor.getByTestId('artifact-comments-show-all').click()
      const row = victor.getByTestId('artifact-comment-row')
      await expect(row).toContainText('Is this per month?')
      await expect(row.getByTestId('artifact-comment-author')).toHaveText('Mia Member')
      await expect(victor.getByTestId('artifact-comment-delete')).toHaveCount(0)
      await expect(victor.getByTestId('artifact-watch')).toHaveCount(0)
      // Pointing at the sheet picks nothing to comment on
      await cell(victor, 'A1').click()
      await expect(victor.getByTestId('artifact-comment-composer')).toHaveCount(0)
      await expectNoSeriousViolations(victor)

      await victor.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=artifacts`)
      await expect(victor.getByTestId('artifacts-gallery')).toContainText('Shared costs', { timeout: 60_000 })
      await expect(victor.getByTestId('artifacts-make-new')).toHaveCount(0)
      await victor.getByTestId('artifacts-gallery-item-menu').first().click()
      await expect(victor.getByRole('menuitem', { name: en('artifacts.gallery.open'), exact: true })).toBeVisible()
      await expect(victor.getByRole('menuitem', { name: en('artifacts.viewer.delete') })).toHaveCount(0)
      await expect(victor.getByRole('menuitem', { name: en('artifacts.viewer.rename') })).toHaveCount(0)
    } finally {
      await Promise.all(contexts.map(context => context.close()))
    }
  })

  test('two people, and one person in two windows, write in one document: nobody loses what they typed', async ({ page, context, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(300_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const userId = await addMember(org, 'member@acme.test', 'editor')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } }))
    const { id } = await createCreation(page)
    const address = `/o/${org.slug}/agents/w/${workspace.id}?route=artifacts/${id}`
    const view = (of: Page) => of.getByTestId('artifact-view')
    const editor = (of: Page) => view(of).getByTestId('artifact-doc-editor')
    const status = (of: Page) => view(of).getByTestId('artifact-edit-status')
    const openPlan = async (of: Page) => {
      await expect(view(of)).toHaveAttribute('data-artifact-id', id, { timeout: 60_000 })
      await expect(view(of).getByText(/Open the creation on/).first()).toBeVisible()
    }
    const edit = async (of: Page) => {
      await view(of).getByTestId('artifact-more-actions').click()
      await of.getByTestId('artifact-edit-by-hand').click()
      await expect(editor(of)).toBeVisible()
    }
    const typeAfter = async (of: Page, block: string | RegExp, text: string) => {
      await editor(of).getByText(block).first().click()
      await of.keyboard.press('End')
      await of.keyboard.type(text)
      await expect(status(of)).toHaveText(en('artifacts.edit.draftSaved'), { timeout: 15_000 })
    }
    const other = await browser.newContext()
    try {
      const mia = await other.newPage()
      await signInAs(mia, 'member@acme.test', address)
      await openPlan(mia)
      await page.goto(address)
      await openPlan(page)

      // Each has a draft of their own: what the other types meanwhile is neither shown to them nor written over theirs
      await edit(page)
      await typeAfter(page, PLAN_TEXT, ' By Olivia.')
      await edit(mia)
      await expect(editor(mia)).not.toContainText('By Olivia.')
      await typeAfter(mia, PLAN_NAME, ' of Mia')
      await page.reload()
      await expect(editor(page)).toContainText(`${PLAN_TEXT} By Olivia.`, { timeout: 60_000 })
      await expect(editor(page)).not.toContainText('of Mia')

      // Mia saves first; Olivia's text is still there and goes into Mia's version
      await view(mia).getByTestId('artifact-edit-save').click()
      await expect(view(mia).getByTestId('artifact-edit-bar')).toHaveCount(0)
      await expect(view(page).getByTestId('artifact-edit-conflict')).toContainText('Mia Member saved v2 while you were editing.', { timeout: 15_000 })
      await view(page).getByTestId('artifact-edit-merge').click()
      await expect(editor(page)).toContainText(`${PLAN_NAME} of Mia`)
      await expect(editor(page)).toContainText(`${PLAN_TEXT} By Olivia.`)
      await view(page).getByTestId('artifact-edit-save').click()
      await expect(view(page).getByTestId('artifact-version-label')).toHaveText('v3 of 3')

      // The same person in two windows: the window that saves removes its own draft, not what the other one typed
      const second = await context.newPage()
      await second.goto(address)
      await openPlan(second)
      await edit(page)
      await edit(second)
      await typeAfter(page, /By Olivia\./, ' First window.')
      await typeAfter(second, `${PLAN_NAME} of Mia`, ', second window')
      await view(second).getByTestId('artifact-edit-save').click()
      await expect(view(second).getByTestId('artifact-version-label')).toHaveText('v4 of 4')
      await expect(view(page).getByTestId('artifact-edit-conflict')).toBeVisible({ timeout: 15_000 })
      await view(page).getByTestId('artifact-edit-merge').click()
      await expect(editor(page)).toContainText('of Mia, second window')
      await expect(editor(page)).toContainText('By Olivia. First window.')
      await view(page).getByTestId('artifact-edit-save').click()
      await expect(view(page).getByTestId('artifact-version-label')).toHaveText('v5 of 5')
    } finally {
      await other.close()
    }
  })

  test('a viewer sees a page and its rows, changes nothing with it, and an editor is not asked what only the owner answers', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(300_000)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    for (const [email, role] of [['member@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
      const userId = await addMember(org, email, role)
      await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role } }))
    }
    const made = await page.evaluate(async () => {
      interface Api {
        getWindowWorkspace(): Promise<string | null>
        createPage(ws: string, input: unknown): Promise<{ slug: string }>
        createArtifact(ws: string, input: unknown): Promise<{ id: string }>
        setArtifactCapabilityGrant(ws: string, id: string, capability: string, decision: string): Promise<unknown>
        callArtifactCapability(ws: string, call: unknown): Promise<{ ok: boolean }>
      }
      const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
      const ws = (await api.getWindowWorkspace())!
      const board = await api.createPage(ws, { name: 'Stock board', kind: 'interactive', content: '<!doctype html><html><head><title>Stock</title></head><body><h1 id="h">Stock 仓库</h1><button onclick="document.getElementById(\'h\').textContent = \'pressed\'">Press</button></body></html>' })
      const script = 'const say = e => { document.getElementById("e").textContent = e.code };'
        + 'const draw = () => nexgile.db.list("points").then(rows => { document.getElementById("l").textContent = rows.map(row => row.data.text).join(", ") }, say);'
        + 'draw(); document.getElementById("b").onclick = () => nexgile.db.add("points", { text: "another" }).then(draw, say)'
      const points = await api.createArtifact(ws, { type: 'html', name: 'Open points', description: 'What is still open.', icon: 'list', content: '<!doctype html><html><head><meta name="nexgile-capabilities" content="db"><title>Points</title></head><body><p id="l"></p><p id="e"></p><button id="b">Add</button><script>' + script + '</' + 'script></body></html>' })
      const write = { id: points.id, base: 1, capability: 'db', method: 'add', args: ['points', { text: 'Regal 7' }] }
      await api.setArtifactCapabilityGrant(ws, points.id, 'db', 'allow')
      const added = await api.callArtifactCapability(ws, write)
      // Asked again from here on: the owner took the answer back
      await api.setArtifactCapabilityGrant(ws, points.id, 'db', 'reset')
      return { ws, board: board.slug, points: points.id, added: added.ok }
    })
    expect(made.added).toBe(true)
    const address = (id: string) => `/o/${org.slug}/agents/w/${workspace.id}?route=artifacts/${id}`
    const drawn = (of: Page) => of.getByTestId('artifact-view').frameLocator('iframe')
    const notice = (of: Page, key: 'cloud.workspace.viewOnlyRefused' | 'cloud.workspace.ownerOnlyRefused') => of.locator('[data-sonner-toast]').filter({ hasText: en(key) })
    const rows = (of: Page) => of.evaluate(async ({ ws, id }) => {
      const api = (globalThis as unknown as { electronAPI: { callArtifactCapability(ws: string, call: unknown): Promise<{ value?: Array<{ data: { text: string } }> }> } }).electronAPI
      return (await api.callArtifactCapability(ws, { id, base: 1, capability: 'db', method: 'list', args: ['points'] })).value?.map(row => row.data.text)
    }, { ws: made.ws, id: made.points })
    const contexts = [await browser.newContext(), await browser.newContext()]
    try {
      const [mia, victor] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page]
      // The page itself, not its source, and it works as a page
      await signInAs(victor, 'viewer@acme.test', address(made.board))
      await expect(drawn(victor).getByRole('heading', { name: 'Stock 仓库' })).toBeVisible({ timeout: 60_000 })
      await drawn(victor).getByRole('button', { name: 'Press' }).click()
      await expect(drawn(victor).getByRole('heading', { name: 'pressed' })).toBeVisible()

      // Its rows are there when it opens, with no question; a change is refused and said so
      await victor.goto(address(made.points))
      await expect(drawn(victor).getByText('Regal 7')).toBeVisible({ timeout: 60_000 })
      await expect(toastsHere(victor)).toHaveCount(0)
      await drawn(victor).getByRole('button', { name: 'Add' }).click()
      await expect(drawn(victor).getByText('read_only')).toBeVisible()
      await expect(notice(victor, 'cloud.workspace.viewOnlyRefused')).toBeVisible()
      await expect(victor.getByTestId('artifact-capability-question')).toHaveCount(0)

      // An editor may change rows once the owner allowed it; the question itself is the owner's
      await signInAs(mia, 'member@acme.test', address(made.points))
      await expect(drawn(mia).getByText('Regal 7')).toBeVisible({ timeout: 60_000 })
      await drawn(mia).getByRole('button', { name: 'Add' }).click()
      await expect(drawn(mia).getByText('not_granted')).toBeVisible()
      await expect(notice(mia, 'cloud.workspace.ownerOnlyRefused')).toBeVisible()
      await expect(mia.getByTestId('artifact-capability-question')).toHaveCount(0)
      expect(await rows(page)).toEqual(['Regal 7'])

      // The owner is asked, allows it, and then the editor's press adds a row the viewer sees
      await page.goto(address(made.points))
      await expect(drawn(page).getByText('Regal 7')).toBeVisible({ timeout: 60_000 })
      await drawn(page).getByRole('button', { name: 'Add' }).click()
      await page.getByTestId('artifact-capability-question').getByTestId('artifact-capability-allow').click()
      await expect(drawn(page).getByText('Regal 7, another')).toBeVisible()
      await drawn(mia).getByRole('button', { name: 'Add' }).click()
      await expect(drawn(mia).getByText('Regal 7, another, another')).toBeVisible()
      await victor.reload()
      await expect(drawn(victor).getByText('Regal 7, another, another')).toBeVisible({ timeout: 60_000 })
    } finally {
      await Promise.all(contexts.map(context => context.close()))
    }
  })

  test('the route of a workspace the person may not open is the not-found page, with no WebSocket and no name', async ({ page, org, fakeGithub, addMember, signInAs, consoleGuard }) => {
    // The browser logs the platform's 404 for the workspace, which is what this test is about
    consoleGuard.allow(/status of 404/)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const workspace = await createSettledWorkspace(org, { name: 'secret-creations', repositoryIds: [installed.repositories[0]!.id] })
    const query = 'workspaceId=00000000-0000-4000-8000-000000000001&artifactWindow=art-1&route=artifacts%2Fart-1'
    const sockets: string[] = []
    page.on('websocket', socket => sockets.push(socket.url()))
    const notFound = async () => {
      await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('secret-creations')).toHaveCount(0)
      expect(await page.title()).not.toContain('secret-creations')
    }

    // A member of another organisation
    await signInAs(page, 'member@globex.test', `/o/${org.slug}/agents/w/${workspace.id}/creation?${query}`)
    await notFound()
    // An admin of this organisation who was not added (`myAccess: 'manage'`)
    await addMember(org, 'admin@acme.test', 'admin')
    await signInAs(page, 'admin@acme.test', `/o/${org.slug}/agents/w/${workspace.id}/creation?${query}`)
    await notFound()
    await expectNoSeriousViolations(page)
    expect(sockets.filter(url => RPC.test(url))).toEqual([])
  })
})
