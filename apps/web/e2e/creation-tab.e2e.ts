/**
 * WEB-05: a creation's own tab in the cloud, `/o/<org>/agents/w/<workspace>/creation` (the route WEB-09 left to this
 * issue; the page is `WorkspaceCreationPage` in `cloud/agents/WorkspacePage.tsx`).
 *
 * - Open in browser on a creation, in a running workspace, opens one new tab with no opener on that route, with the
 *   creation, its version picker and Export (a download); the tab opens one runner connection, keeps the creation's
 *   name as its title, and has no serious axe violation at 1280 and 390 px.
 * - The route of a workspace the person may not open (another organisation's, or an admin's `manage` row) is the
 *   not-found page, with no WebSocket and nothing of the workspace's name.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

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
    expect(readFileSync((await file.path())!, 'utf8')).toContain(PLAN_TEXT)

    // The download's notice goes on its own; axe reads the tab without it
    await expect(tab.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    for (const width of [1280, 390]) {
      await tab.setViewportSize({ width, height: 800 })
      await expect(tab.getByTestId('artifact-browser-window')).toBeVisible()
      await expectNoSeriousViolations(tab)
    }
    await tab.close()
  })

  test('the route of a workspace the person may not open is the not-found page, with no WebSocket and no name', async ({ page, org, fakeGithub, addMember, signInAs, consoleGuard }) => {
    // The browser logs the platform's 404 for the workspace, which is what this test is about
    consoleGuard.allow(/status of 404/)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const workspace = await asOwner(org, async client => (await client.call('workspaces.create', {
      params: { orgId: org.id },
      body: { name: 'secret-creations', repositoryIds: [installed.repositories[0]!.id] },
    })).workspace)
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
