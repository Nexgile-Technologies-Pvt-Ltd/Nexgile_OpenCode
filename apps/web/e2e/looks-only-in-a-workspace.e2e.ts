/**
 * Inside a workspace with something in it, whoever only looks at it is offered nothing that its server would refuse, on a computer and on a
 * phone: the pages and menus of chats, workstreams, tasks, specs, steering files, hooks and workflows. What is there is read as before. The
 * owner finds each of these controls on the same page, so that none of them is missed because it has another name by now.
 *
 * Needs runner containers (`NEEDS_RUNNER_CONTAINERS`). What the server answers to each call of a role is `roles-in-a-workspace.e2e.ts`; the
 * menus alone, for each right, are in `packages/app-ui/src/renderer/host/__tests__/role-menus.test.tsx`.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from './support/downloads.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { engineWorkspace, openRpc } from './support/sources.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const CHAT = 'Tables of the shop'

test('whoever only looks on is offered nothing in the whole workspace that is refused, on a computer and on a phone @slow', async ({ page, org, addMember, browser, fakeGithub, scriptedModel }) => {
  test.setTimeout(600_000)
  const model = await scriptedModel(() => undefined, { reply: 'There are two tables.' })
  const { workspace, route: home } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const target = { orgId: org.id, workspaceId: workspace.id }
  const rpc = await openRpc(page, target)
  const engine = await engineWorkspace(rpc)
  const [project] = await rpc.call<Array<{ config: { id: string; slug: string; name: string; workingDirectory: string } }>>('projects:get', engine)
  const { slug, name: projectName, workingDirectory: folder } = project!.config
  await rpc.call('specs:create', engine, { name: 'payments', type: 'feature', description: 'Pay by card', workingDirectory: folder, flow: 'requirements-first' })
  await rpc.call('steering:create', engine, folder, 'workspace', { name: 'style', inclusion: 'always', body: 'Write briefly.' })
  await rpc.call('hooks:save', engine, { scope: 'project', id: 'say-hello', hook: { name: 'Say hello', trigger: 'manual', action: { type: 'shell', command: 'echo hello' } } }, folder)
  await rpc.call('projects:addUrl', engine, slug, { url: 'https://example.com/notes', title: 'Notes' })
  const chat = await rpc.call<{ id: string }>('sessions:create', engine, { name: CHAT, workingDirectory: folder })
  await rpc.call('sessions:sendMessage', chat.id, 'Which tables are there?')

  /** Each page: what everybody reads there, the controls that change something, and what an empty one asks for. */
  const PAGES: Array<{ route: string; reads: string; changes: Array<string | RegExp>; asks?: string }> = [
    { route: `projects/project/${slug}`, reads: projectName, changes: [], asks: en('threads.chat.empty') },
    { route: `allSessions/session/${chat.id}`, reads: 'There are two tables.', changes: [CHAT, en('chat.statusButton', { status: en('status.todo') })] },
    { route: 'board', reads: CHAT, changes: [en('kanban.newTask')] },
    { route: 'projects', reads: projectName, changes: [en('projectsPage.newProject')] },
    { route: 'specs/spec/payments', reads: 'payments', changes: [en('specs.newSpec')] },
    { route: 'steering/file/workspace/style', reads: 'style', changes: [en('steering.newFile'), en('steering.generate.title')] },
    { route: 'hooks/hook/project/say-hello', reads: 'Say hello', changes: [en('hooks.newHook')] },
    { route: 'workflows', reads: en('workflows.title'), changes: [new RegExp(`^${en('workflows.useRecipe')}: `)], asks: en('workflows.noWorkflows') },
    { route: 'settings/mcp', reads: en('mcpServers.description'), changes: [en('mcpServers.installedPanel.add'), en('mcpServers.editFolderMCP'), en('mcpServers.refreshMCP')] },
    { route: 'settings/skills', reads: en('settings.skills.noGlobalSkills'), changes: [en('settings.skills.addSkill'), en('settings.skills.org.add')] },
  ]
  /** Pages of Settings whose every switch, menu and field is the whole workspace's. */
  const SETTINGS = ['workspace', 'permissions', 'modes', 'agents', 'skills', 'slash-commands', 'plugins', 'hooks', 'artifacts', 'preferences', 'memory', 'threads']
  /** What of a page can be changed, in the window of the settings or in the page that they are on a phone. How a person sorts a list, and what it or the page shows, is no setting. */
  const controls = (at: Page) => at.locator('[data-settings-modal], [data-radix-scroll-area-viewport]:has([data-testid="settings-owner-only"])')
    .locator('[role="switch"], [role="combobox"], [role="radio"], [aria-haspopup="dialog"], textarea:not([readonly])')
    .and(at.locator(`:enabled:visible:not([aria-label="${en('settings.skills.overrides.filterLabel')}"], [aria-label="${en('settings.skills.usage.sortLabel')}"], [data-testid="mode-select-trigger"])`))
  const open = async (at: Page, route: string) => {
    await at.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    await hasLoaded(at)
  }
  /** The changes of the chat's folder, beside the chat. */
  const sourceControl = async (at: Page) => {
    await open(at, `allSessions/session/${chat.id}`)
    await at.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
    const panel = at.getByRole('region', { name: en('sourceControl.title'), exact: true })
    await expect(panel.getByText('main', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
    return [panel.getByRole('textbox', { name: en('sourceControl.commitMessage') }), panel.getByRole('button', { name: en('sourceControl.branch.pick', { branch: 'main' }) })]
  }
  /** Beside the chat, the editor: who may put a file into the workspace may pick one of the own computer there. */
  const editorOf = async (at: Page) => {
    await open(at, `allSessions/session/${chat.id}`)
    const toggle = at.getByRole('button', { name: en('workbench.toggle'), exact: true })
    if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
    await expect(at.getByRole('button', { name: en('workbench.closeEditor'), exact: true })).toBeVisible()
    return at.getByRole('button', { name: en('workbench.openFile'), exact: true })
  }
  // the name of a chat is also a button in the side bar, which opens it; the one above the chat renames it
  const buttons = (at: Page, name: string | RegExp) => name === CHAT ? at.getByRole('heading', { level: 1 }).getByRole('button', { name }) : at.getByRole('button', { name, exact: true }).locator('visible=true')

  // the owner finds each of them: none is missed below because it has another name or another place by now
  for (const { route, reads, changes, asks } of PAGES) {
    await open(page, route)
    await expect(page.getByText(reads).locator('visible=true').first()).toBeVisible({ timeout: 60_000 })
    for (const name of changes) await expect(buttons(page, name).first(), `${name} on ${route}`).toBeVisible()
    if (asks) await expect(page.getByText(asks)).toBeVisible()
  }
  for (const one of SETTINGS) {
    await open(page, `settings/${one}`)
    await expect(controls(page).first(), one).toBeVisible()
  }
  for (const control of await sourceControl(page)) await expect(control).toBeVisible()

  await expect(await editorOf(page)).toBeVisible()

  const viewer = await addMember(org, 'viewer@acme.test', 'viewer')
  await asOwner(org, (client) => client.call('workspaces.access.set', { params: { ...target, userId: viewer }, body: { role: 'viewer' } }))
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 800 }]) {
    const victor = await (await browser.newContext({ viewport })).newPage()
    await signInAs(victor, 'viewer@acme.test', '/account')
    // a call that is refused never leaves the page: the web app says so itself, in a message that goes away again
    await victor.addInitScript((words) => {
      new MutationObserver(() => {
        for (const one of document.querySelectorAll('[data-sonner-toast]')) if (words.some((word) => one.textContent?.includes(word))) console.log(`REFUSED ${location.search} ${one.textContent}`)
      }).observe(document, { childList: true, subtree: true })
    }, [en('cloud.workspace.viewOnlyRefused'), en('cloud.workspace.ownerOnlyRefused')])
    const asked = new Map<string, string>()
    const refused: string[] = []
    victor.on('console', (line) => { if (line.text().startsWith('REFUSED ')) refused.push(line.text()) })
    victor.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => { const one = JSON.parse(String(payload)) as { id: string; type?: string; channel?: string }; if (one.type === 'request') asked.set(one.id, one.channel!) })
      socket.on('framereceived', ({ payload }) => { const one = JSON.parse(String(payload)) as { id: string; error?: { code?: string } }; if (one.error) refused.push(`${asked.get(one.id)}: ${one.error.code}`) })
    })
    for (const { route, reads, changes, asks } of PAGES) {
      await open(victor, route)
      await expect(victor.getByText(reads).locator('visible=true').first()).toBeVisible({ timeout: 60_000 })
      for (const name of changes) await expect(buttons(victor, name), `${name} on ${route} at ${viewport.width}`).toHaveCount(0)
      if (asks) await expect(victor.getByText(asks), `${asks} at ${viewport.width}`).toHaveCount(0)
    }
    // by keyboard: there is no New, so Tab stops at the next entry, and the arrows go past the menus to the chats
    if (viewport.width > 1000) {
      await open(victor, 'projects')
      await expect(victor.getByText(projectName).locator('visible=true').first()).toBeVisible()
      const bar = victor.locator('[data-focus-zone="sidebar"]')
      await victor.getByRole('navigation', { name: en('web.a11y.organisations') }).getByRole('button').first().focus()
      for (let i = 0; i < 3; i++) await victor.keyboard.press('Tab')
      await expect(bar.getByRole('button', { name: en('sidebar.search') }).first()).toBeFocused()
      await victor.keyboard.press('ArrowUp')
      await expect(bar.getByRole('button', { name: en('sidebar.settings') })).toBeFocused()
      await victor.keyboard.press('ArrowUp')
      await expect(bar.locator('[data-session-id]').getByRole('button').first()).toBeFocused()
      await victor.keyboard.press('Enter')
      await expect(victor.getByText('There are two tables.')).toBeVisible()
    }
    // on a phone the rows are the same ones, in a page of their own
    for (const one of viewport.width > 1000 ? SETTINGS : SETTINGS.slice(0, 4)) {
      await open(victor, `settings/${one}`)
      await expect(victor.getByTestId('settings-owner-only').locator('visible=true'), one).toBeVisible()
      await expect(controls(victor), `${one} at ${viewport.width}`).toHaveCount(0)
    }
    if (viewport.width > 1000) {
      for (const control of await sourceControl(victor)) await expect(control).toHaveCount(0)
      await expect(await editorOf(victor)).toHaveCount(0)
      // what one reads one may also take along, and nothing of it changes the chat
      for (const [item, name] of [['sessionMenu.exportMarkdown', /\.md$/], ['sessionMenu.exportHtml', /\.html$/]] as const) {
        await victor.getByRole('button', { name: en('chat.export'), exact: true }).click()
        const [file] = await Promise.all([victor.waitForEvent('download'), victor.getByRole('menuitem', { name: en(item) }).click()])
        expect(file.suggestedFilename()).toMatch(name)
        expect(await readFile(await savedAt(file), 'utf8')).toContain('There are two tables.')
      }
    }
    expect(refused).toEqual([])
    await victor.context().close()
  }
})
