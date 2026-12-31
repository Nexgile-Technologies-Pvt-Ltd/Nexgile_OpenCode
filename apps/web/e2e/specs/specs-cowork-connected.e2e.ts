/**
 * CWK-1 on the local stack in provider mode (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise): a chat of a cloud workspace
 * knows the specs of the workspace's repository, with nothing to set up. The model is played by the test.
 *
 * - A new workspace and the first message "build SHOP-2": the agent is told of the project, finds the tools, and reads the item,
 *   the requirement and the design that it links. A question about the requirement is answered from it.
 * - No program that the agent runs finds the access: one looks through its environment, every process it sees and every file it
 *   can read. From outside its sandbox, no file of the runner has it either, nor the chat's transcript.
 * - The line over the message box names the projects, opens one, and switches the specs off and on for the workspace; "@" finds
 *   an item and a requirement. A second person in the workspace has what they may open and no more: nothing at first, then as a
 *   Viewer who reads the item and may not take it, then nothing again. The kill switch ends it for a chat that is open.
 * - What Cowork opens first, the workspace of one's own chats, has no repository: the agent knows the projects that the person can
 *   open and no other, reads what comes next there, and says where it is built instead of looking for code.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { closeMenu } from '../support/menu.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, hasTools } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { createReadyWorkspace, deleteWorkspaces, shareModel } from '../support/workspace.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const REQUIREMENTS = [
  '# Requirements Document: Baskets', '', '## Requirements', '',
  '### Requirement 1: Old baskets', '', '**User Story:** As a shopper, I want my basket kept, so that I need not search again.', '', '#### Acceptance Criteria', '',
  '1. WHEN a basket is older than 45 days THE SYSTEM SHALL empty it', '',
].join('\n')
const DESIGN = '# Design Document: Baskets\n\n## Overview\n\nThe basket sweeper runs every night at two.\n'

/** An access or a refresh token of platform-api's (`TOKEN_PREFIXES`): the words of a test that looks for one are none. */
const ACCESS = '\\bng(at|rt)_[A-Za-z0-9_-]{20,}'
/** What a program of the repository could look at: its own environment, every process it sees, and every file it may read. */
const LOOK_AROUND = [
  `echo "environment $(env | grep -cE '${ACCESS}')"`,
  `echo "processes $(cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' '\\n' | grep -cE '${ACCESS}')"`,
  `echo "files $(grep -rlE '${ACCESS}' / --exclude-dir=proc --exclude-dir=sys --exclude-dir=dev --exclude-dir=node_modules --exclude-dir=usr 2>/dev/null | wc -l)"`,
].join('; ')

async function newChat(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
}

async function say(page: Page, text: string): Promise<void> {
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(text)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
}

/** What the agent was told of the specs with its newest message, or ''. */
const toldOf = (body: unknown): string => /<nexgile_specs state="[^"]+">[\s\S]*?<\/nexgile_specs>/.exec(lastUserText(body))?.[0] ?? ''

/** How many tools the agent called since the person's newest message. */
function stepOf(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string }> }).messages ?? []
  const asked = messages.findLastIndex(message => message.role === 'user')
  return messages.slice(asked).filter(message => message.role === 'tool').length
}

/** The tool that the agent called last. */
function lastCalled(body: unknown): string | null {
  const messages = (body as { messages?: Array<{ tool_calls?: Array<{ function?: { name?: string } }> }> }).messages ?? []
  return messages.findLast(message => message.tool_calls?.length)?.tool_calls?.at(-1)?.function?.name ?? null
}

/** Everything that was sent to the model. */
const sentTo = (model: ScriptedModel): string => JSON.stringify(model.requests.map(request => request.body))

/** The project `SHOP` on the workspace's repository: a spec with a requirement and a design, and SHOP-2 for it. */
async function shopOn(team: SpecsTeam, repositoryId: string) {
  const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
  const client = clientOf(team)
  await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repositoryId } })
  const spec = await createSpec(team, project.id, { name: 'Baskets', type: 'feature' })
  for (const [kind, text] of [['requirements', REQUIREMENTS], ['design', DESIGN]] as const) await seedDocument(team, spec.documents.find(document => document.kind === kind)!.id, text)
  for (const title of ['Count the baskets', 'Empty old baskets']) {
    await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, status: 'ready', specId: spec.id } })
  }
  return { project, spec }
}

/** The container of the workspace's runner on this machine. */
async function inRunner(workspaceId: string, command: string): Promise<string> {
  const run = promisify(execFile)
  const { stdout: names } = await run('docker', ['ps', '--filter', `label=nexgile.workspace=${workspaceId}`, '--format', '{{.Names}}'])
  const { stdout } = await run('docker', ['exec', names.trim().split('\n')[0]!, 'sh', '-c', command])
  return stdout
}

const line = (page: Page) => page.locator('[data-cowork-specs]')
/** Coming back to the window asks again what the chat knows; an answer is used for half a minute. */
async function backInWindow(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')) })
    await check()
  }).toPass({ timeout: 60_000, intervals: [1_000, 3_000] })
}
const nothingShown = (page: Page) => backInWindow(page, () => expect(line(page)).toHaveCount(0, { timeout: 1_000 }))

const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: args }] })

test('a new workspace and the words "build SHOP-2": the agent reads the item, its requirement and its design, and no program finds the access', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
    const step = stepOf(body)
    const results = toolResultTexts(body)
    // After the workspace slept, the first message carries what was said before it
    const awake = lastUserText(body).includes('this morning')
    if (lastUserText(body).includes('build SHOP-2') && !awake) {
      const read = offeredToolName(body, /^mcp__nexgile-specs__read_spec_document$/)
      if (step === 0) return call('tool_search', { query: 'get work item, read spec document', limit: 20 })
      if (step === 1) return call('mcp__nexgile-specs__get_work_item', { item: 'SHOP-2' })
      // The item names its documents as files of the folder that has the spec's name
      const spec = /\.nexgile\/specs\/([^/]+)\//.exec(results.find(text => text.includes('Empty old baskets')) ?? '')?.[1]
      if (step === 2) return call(read!, { spec, kind: 'requirements', project: 'SHOP' })
      if (step === 3) return call(read!, { spec, kind: 'design', project: 'SHOP' })
      if (step === 4) return call('bash', { command: LOOK_AROUND })
      return { content: `I read SHOP-2. ${/older than \d+ days/.exec(results.join('\n'))?.[0]}; ${/runs every night at \w+/.exec(results.join('\n'))?.[0]}.` }
    }
    if (step === 0) return awake ? call('tool_search', { query: 'read spec document', limit: 20 }) : call('mcp__nexgile-specs__search_specs', { query: 'old baskets', project: 'SHOP' })
    if (step === 1) return call('mcp__nexgile-specs__read_spec_document', { spec: 'baskets', kind: 'requirements', project: 'SHOP' })
    return { content: `The requirement says: ${/WHEN a basket[^"\\]*?empty it/.exec(results.at(-1) ?? '')?.[0]}.` }
  }, { reply: 'NONE' })
  const team = await specsTeam(browser, [])
  try {
    const { installed, workspace } = await createReadyWorkspace(page, team.org, { fakeGithub, model, guard: consoleGuard })
    await shopOn(team, installed.repositories[0]!.id)
    await newChat(page)
    // The project was connected after the page opened
    await backInWindow(page, () => expect(line(page)).toHaveText(en('chat.coworkSpecs.knows_zero', { name: 'Storefront checkout' }), { timeout: 1_000 }))
    await say(page, 'build SHOP-2')
    await expect(page.getByText('I read SHOP-2. older than 45 days; runs every night at two.')).toBeVisible({ timeout: 60_000 })

    const turns = model.requests.filter(request => askedBy(request.body) === 'chat' && hasTools(request.body)).map(request => request.body)
    expect(toldOf(turns[0])).toContain('- SHOP: "Storefront checkout"')
    const found = toolResultTexts(turns.at(-1)).at(-1)!
    expect(found).toContain('environment 0')
    expect(found).toContain('processes 0')
    expect(found).toContain('files 0')
    // Outside the sandbox of the agent's commands too: what the runner keeps on its disk, the transcript of the chat among it
    expect(await inRunner(workspace.id, `grep -rlE '${ACCESS}' /data /tmp /run 2>/dev/null | wc -l`)).toMatch(/^\s*0\s*$/)
    expect(sentTo(model)).not.toMatch(new RegExp(ACCESS))

    const requirement = page.getByText('The requirement says: WHEN a basket is older than 45 days THE SYSTEM SHALL empty it.')
    await say(page, 'What does the requirement say about old baskets?')
    await expect(requirement).toBeVisible({ timeout: 60_000 })

    // The workspace sleeps and wakes up: the same chat goes on, and the runner, which kept no access, gets a new one
    const chat = page.url()
    await page.goto('about:blank')
    const client = clientOf(team)
    const at = { params: { orgId: team.orgId, workspaceId: workspace.id } }
    await client.call('workspaces.stop', at)
    await expect.poll(async () => (await client.call('workspaces.get', at)).workspace.state, { timeout: 120_000, intervals: [1_000] }).toBe('stopped')
    await page.goto(chat)
    await expect(requirement).toBeVisible({ timeout: 120_000 })
    await expect(line(page)).toHaveAttribute('data-cowork-specs', 'on', { timeout: 60_000 })
    await say(page, 'And what does the requirement say about them this morning?')
    await expect(requirement).toHaveCount(2, { timeout: 60_000 })
  } finally {
    await page.close()
    await deleteWorkspaces(team.org)
  }
})

test('the line, "@" and the switches; a second person has what they may open, from one message to the next', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(400_000)
  /** What the item's tool answered to each person, newest last. */
  const answers: string[] = []
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
    const last = stepOf(body) > 0 ? lastCalled(body) : null
    if (last?.endsWith('get_work_item') && lastUserText(body).includes('take SHOP-2')) return call('mcp__nexgile-specs__update_work_item_status', { item: 'SHOP-2', status: 'in_progress' })
    if (last?.startsWith('mcp__nexgile-specs__')) {
      answers.push(toolResultTexts(body).at(-1)!)
      return { content: `Answer ${answers.length}.` }
    }
    if (offeredToolName(body, /^mcp__nexgile-specs__get_work_item$/)) return call('mcp__nexgile-specs__get_work_item', { item: 'SHOP-2' })
    const told = /state="([^"]+)"/.exec(toldOf(body))?.[1]
    if (told === 'connected' && last === null) return call('tool_search', { query: 'get work item, update work item status', limit: 20 })
    answers.push(told ? `no tool, told ${told}` : 'no tool')
    return { content: `Answer ${answers.length}.` }
  }, { reply: 'NONE' })
  /** Writes a message and waits until the agent answered it; what the item's tool said. */
  const asked = async (as: Page, text: string): Promise<string> => {
    const next = answers.length + 1
    await say(as, text)
    await expect(as.getByText(`Answer ${next}.`)).toBeVisible({ timeout: 60_000 })
    return answers[next - 1]!
  }

  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }])
  const eddie = team.people['editor@acme.test']!
  const client = clientOf(team)
  try {
    const { installed, workspace } = await createReadyWorkspace(page, team.org, { fakeGithub, model, guard: consoleGuard })
    const { project } = await shopOn(team, installed.repositories[0]!.id)
    const back = await createProject(team, { name: 'Back office', key: 'BACK' })
    await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: back.id }, body: { gitRepositoryId: installed.repositories[0]!.id } })
    await newChat(page)

    await test.step('the line names the projects and opens one', async () => {
      await backInWindow(page, () => expect(line(page)).toHaveText(en('chat.coworkSpecs.knows_one', { name: 'Storefront checkout', count: 1 }), { timeout: 1_000 }))
      await expectNoSeriousViolations(page)
      await line(page).getByRole('button').click()
      const menu = page.getByRole('menu')
      await expect(menu.locator('[data-cowork-specs-project]')).toHaveCount(2)
      const opened = page.context().waitForEvent('page')
      await menu.getByRole('menuitem', { name: en('chat.coworkSpecs.open', { name: 'Storefront checkout' }) }).click()
      const tab = await opened
      await tab.waitForURL(`**/o/${team.orgSlug}/specs/SHOP`)
      await tab.close()
    })

    await test.step('on a narrow phone it stays inside the page', async () => {
      const before = page.viewportSize()!
      await page.setViewportSize({ width: 320, height: 640 })
      await expect(line(page)).toBeVisible()
      expect(await sideways(page)).toEqual([])
      await line(page).getByRole('button').click()
      await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 })
      await closeMenu(page.getByRole('menu'))
      await page.setViewportSize(before)
    })

    await test.step('"@" finds an item and a requirement, and puts their names into the message', async () => {
      const box = page.locator('[contenteditable="true"]').first()
      await box.click()
      await page.keyboard.type('@old bas')
      await expect(page.getByText('Empty old baskets', { exact: true })).toBeVisible()
      await page.keyboard.press('Enter')
      await expect(box).toHaveText(/^SHOP-2\s*$/)
      await page.keyboard.type('and @baskets')
      await page.getByText(`${en('chat.mentionSpecs.requirements')} · SHOP`).click()
      await expect(box).toHaveText(/^SHOP-2 and SHOP\/baskets\/requirements\s*$/)
      // Words that name nothing go to the agent as they are
      await page.keyboard.type('@olivia look')
      await expect(page.getByText('Empty old baskets', { exact: true })).toHaveCount(0)
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.press('Delete')
    })

    await test.step('switched off for the workspace: the agent has nothing, and on again it has it', async () => {
      expect(await asked(page, 'read SHOP-2')).toContain('Empty old baskets')
      await line(page).getByRole('button').click()
      await page.getByRole('menuitem', { name: en('chat.coworkSpecs.switchOff') }).click()
      await expect(line(page)).toContainText(en('chat.coworkSpecs.off'))
      expect(await asked(page, 'read SHOP-2 again')).toBe('no tool, told not connected')
      await line(page).getByRole('button', { name: en('chat.coworkSpecs.switchOn') }).click()
      await expect(line(page)).toHaveAttribute('data-cowork-specs', 'on')
      expect(await asked(page, 'and now')).toContain('Empty old baskets')
    })

    await test.step('a second person who cannot open the project: no line, and the agent knows of none', async () => {
      await client.call('workspaces.access.set', { params: { orgId: team.orgId, workspaceId: workspace.id, userId: eddie.userId }, body: { role: 'editor' } })
      await openShown(eddie.page, team, `/o/${team.orgSlug}/agents/w/${workspace.id}`, eddie.page.getByTestId('project-threads-button'))
      await newChat(eddie.page)
      await expect(eddie.page.locator('[contenteditable="true"]').first()).toBeVisible()
      expect(await asked(eddie.page, 'read SHOP-2')).toBe('no tool')
      await nothingShown(eddie.page)
    })

    await test.step('a Viewer of the project reads the item and may not take it; the other project is not named', async () => {
      await addProjectMember(team, project.id, eddie.email, 'viewer')
      await backInWindow(eddie.page, () => expect(line(eddie.page)).toHaveText(en('chat.coworkSpecs.knows_zero', { name: 'Storefront checkout' }), { timeout: 1_000 }))
      // Not the owner of the workspace: nothing to switch
      await line(eddie.page).getByRole('button').click()
      await expect(eddie.page.locator('[data-cowork-specs-project]')).toHaveCount(1)
      await expect(eddie.page.locator('[data-cowork-specs-off]')).toHaveCount(0)
      await closeMenu(eddie.page.getByRole('menu'))
      expect(await asked(eddie.page, 'read SHOP-2 now')).toContain('Empty old baskets')
      const refused = await asked(eddie.page, 'take SHOP-2')
      expect(refused).toContain('forbidden')
      expect((await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: 'SHOP-2' } })).status).toBe('ready')
    })

    await test.step('taken off the project: the next message has nothing, while the owner reads on', async () => {
      await client.call('specs.members.remove', { params: { orgId: team.orgId, projectId: project.id, userId: eddie.userId } })
      expect(await asked(eddie.page, 'read SHOP-2 once more')).not.toContain('Empty old baskets')
      await nothingShown(eddie.page)
      expect(await asked(page, 'read it for me')).toContain('Empty old baskets')
    })

    await test.step('the kill switch ends it for the open chat, and Cowork works on', async () => {
      await setFlag('specs.cowork_connected', '--deny-org', team.orgSlug)
      try {
        await expect(line(page)).toHaveCount(0, { timeout: 90_000 })
        expect(await asked(page, 'read it now')).toBe('no tool, told not connected')
      } finally {
        await setFlag('specs.cowork_connected', '--remove-deny-org', team.orgSlug)
      }
      await expect(line(page)).toBeVisible({ timeout: 90_000 })
    })
  } finally {
    await page.close()
    await eddie.page.close()
    await deleteWorkspaces(team.org)
  }
})

test('what Cowork opens first has no repository: it knows the projects that the person can open, and says where the next item is built', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
    const step = stepOf(body)
    if (step === 0) return call('tool_search', { query: 'get next work item', limit: 20 })
    if (step === 1) return call('mcp__nexgile-specs__get_next_work_item', { project: 'SHOP' })
    return { content: `Next is ${/\*\*(SHOP-\d+)\*\*/.exec(toolResultTexts(body).at(-1) ?? '')?.[1]}. Cowork builds it at ${/https?:\/\/\S+\/specs\/[^\s",]+/.exec(/the person opens (\S+)/.exec(toolResultTexts(body).at(-1) ?? '')?.[1] ?? '')?.[0]}` }
  }, { reply: 'NONE' })
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }])
  const eddie = team.people['editor@acme.test']!
  try {
    await shareModel(team.org, model)
    const client = clientOf(team)
    const shop = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
    await createProject(team, { name: 'Back office', key: 'BACK' })
    await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: shop.id }, body: { title: 'Empty old baskets', status: 'ready', description: { purpose: 'Nobody finds a basket of last year.', acceptance: ['A basket that nobody touched for 30 days is empty'] } } })
    await addProjectMember(team, shop.id, eddie.email, 'editor')

    await eddie.page.goto(`/o/${team.orgSlug}/agents/open`)
    await expect(eddie.page.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 60_000 })
    await say(eddie.page, 'Start the next item')
    await expect(eddie.page.getByText(/^Next is SHOP-1\. Cowork builds it at http/)).toBeVisible({ timeout: 180_000 })
    // the project that Eddie cannot open is not named, neither to them nor to the agent; the line stands in the conversation itself
    await eddie.page.getByRole('link', { name: en('cloud.cowork.direct.openTask'), exact: true }).click()
    await expect(line(eddie.page)).toHaveText(en('chat.coworkSpecs.knows_zero', { name: 'Storefront checkout' }))
    const told = model.requests.map(request => toldOf(request.body)).find(text => text !== '')!
    expect(told).toContain('- SHOP: "Storefront checkout"')
    expect(told).toContain('not their code')
    expect(sentTo(model)).not.toContain('Back office')
    // nobody took the item
    expect((await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: 'SHOP-1' } })).status).toBe('ready')
  } finally {
    // their own workspace: nobody else has it in a list
    const mine = clientOf(team, eddie)
    const { items } = await mine.call('workspaces.list', { params: { orgId: team.orgId }, query: { kind: 'interactive' } })
    for (const ws of items) await mine.call('workspaces.delete', { params: { orgId: team.orgId, workspaceId: ws.id }, body: { confirmName: ws.name } })
    await eddie.page.close()
    await deleteWorkspaces(team.org)
  }
})
