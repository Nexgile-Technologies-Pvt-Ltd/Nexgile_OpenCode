/**
 * The rights of an own role inside a workspace (CTL-3, docs/cloud/roles.md, "In a workspace") with a real workspace and a scripted model. The page of the roles is
 * `roles.e2e.ts`. Mia is a Viewer of the organisation with one own role, and works in Olivia's workspace.
 *
 * - "Reviewer": Mia answers what an agent asks and starts nothing. Her page has no message box and no "New chat", and a call that the page does not offer is refused
 *   at the server, one for each right;
 * - a changed role holds in the open page, within seconds, and in the workspace, within a minute: what she gains is there, what she loses is gone and refused;
 * - what the agent does for her: it merges only when she may, and Olivia's own words in the same workspace go on as before;
 * - each right of a workspace: its call is answered with it alone and refused without it, and its control in the page is there and not there; publishing a skill too;
 * - the container is killed: after its start the same holds;
 * - the switch off: the own role counts for nothing, and Mia only looks on.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { execFileSync } from 'node:child_process'
import type { Browser, Page } from '@playwright/test'
import { COWORK_RIGHTS, RIGHTS, type CoworkRight, type OwnRole, type RightId, type Workspace } from '@nexgile/platform-client'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { giveRole, makeRole, ROLES_FLAG, rolesOn } from './support/roles.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { asOwner, deleteWorkspaces, runnerCall, shareModel, trustRepositories } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const mayNotStart = (page: Page) => page.getByTestId('no-start-right').locator('visible=true').first()
const allow = (page: Page) => page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
const waits = (page: Page) => page.getByTestId('waits-for-others').locator('visible=true').first()
const route = (page: Page) => new URL(page.url()).searchParams.get('route')
const sessionOf = (page: Page) => /\/session\/([^/?]+)/.exec(route(page) ?? '')![1]!
const newChatButton = (page: Page) => page.locator('[data-tutorial="new-chat-button"]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const said = (page: Page, words: string) => page.getByRole('paragraph').filter({ hasText: words })
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const containerOf = (workspace: Workspace) => docker('ps', '-q', '--filter', `label=nexgile.workspace=${workspace.id}`, '--filter', 'name=^nexgile-runner-')

const openWorkspace = (page: Page, org: TestOrg, workspace: Workspace, at?: string | null) => loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}${at ? `?route=${encodeURIComponent(at)}` : ''}`), page.locator('[data-workspace-app]'), { timeout: 120_000 })

async function newChat(page: Page): Promise<void> {
  // the first page of the workspace is there: until then its own address may still come
  await expect(composer(page).or(page.getByTestId('project-chat-input')).first()).toBeVisible({ timeout: 60_000 })
  const before = route(page)
  await page.keyboard.press('Alt+n')
  await expect.poll(() => route(page), { timeout: 30_000 }).not.toBe(before)
  await expect.poll(() => route(page) ?? '').toContain('/session/')
  await expect(composer(page)).toBeFocused({ timeout: 30_000 })
}

async function write(page: Page, words: string): Promise<void> {
  await composer(page).fill(words)
  await page.keyboard.press('Enter')
}

interface Place { workspace: Workspace; target: { orgId: string; workspaceId: string }; repo: string; results: string[] }

/** Olivia's workspace, open on `page`. The model runs the command that stands in a message as "Run: …", and then says "Done." with what came back. */
async function place(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel): Promise<Place> {
  const results: string[] = []
  const respond: FakeResponder = (body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { text: 'A chat' }
    if (lastMessageRole(body) === 'tool') {
      results.push(toolResultTexts(body).at(-1) ?? '')
      return { text: `Done number ${results.length}.` }
    }
    const command = [...lastUserText(body).matchAll(/Run: (.+)/g)].at(-1)?.[1]
    return command ? { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] } : { text: 'Fine.' }
  }
  await shareModel(org, await scriptedModel(respond))
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const workspace = await asOwner(org, async (client) => {
    const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] } })).workspace
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
    return created
  })
  await openWorkspace(page, org, workspace)
  await trustRepositories(page)
  return { workspace, target: { orgId: org.id, workspaceId: workspace.id }, repo: `${installed.account}/hello-world`, results }
}

/** Mia, a Viewer of the organisation with one own role of these rights, who works in the workspace; and her page. */
async function mia(browser: Browser, org: TestOrg, workspace: Workspace, member: { add: (email: string) => Promise<string>; signIn: (page: Page) => Promise<unknown> }, rights: readonly RightId[]): Promise<{ page: Page; role: OwnRole; change: (rights: readonly RightId[]) => Promise<void> }> {
  await rolesOn(org)
  const userId = await member.add('member@acme.test')
  let role = await asOwner(org, async (client) => {
    const made = await makeRole(client, org, { name: 'Reviewer', rights: [...rights] })
    await giveRole(client, org, made.id, [userId])
    await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } })
    return made
  })
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  await member.signIn(page)
  return {
    page, role,
    change: async (next) => {
      role = await asOwner(org, client => client.call('roles.update', { params: { orgId: org.id, roleId: role.id }, body: { expectedVersion: role.version, rights: [...next] } }))
    },
  }
}

const isRefused = async (page: Page, target: Place['target'], channel: string, args: unknown[] = []) => {
  const answer = await runnerCall(page, target, channel, args)
  expect([channel, answer]).toEqual([channel, { kind: 'error', code: 'FORBIDDEN_ROLE', message: expect.any(String) as unknown as string }])
}

test('whoever only reviews answers what an agent asks, and starts nothing; a changed role holds at once in the open page', async ({ page, org, browser, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }) => {
  test.setTimeout(420_000)
  consoleGuard.allow(CONNECTION_LOST)
  const { workspace, target, results } = await place(page, org, fakeGithub, scriptedModel)
  const her = await mia(browser, org, workspace, { add: email => addMember(org, email, 'viewer'), signIn: one => signInAs(one, 'member@acme.test') }, ['cowork.approve'])

  // Olivia's agent asks before it runs a command
  await expect(newChatButton(page).first()).toBeVisible()
  await newChat(page)
  const chat = route(page)!
  const session = sessionOf(page)
  expect((await runnerCall(page, target, 'sessions:command', [session, { type: 'setPermissionMode', mode: 'ask' }])).kind).toBe('result')
  await write(page, 'Run: touch asked-one && echo CTL3-ONE')
  await expect(allow(page)).toBeVisible({ timeout: 90_000 })

  await openWorkspace(her.page, org, workspace, chat)
  await expect(allow(her.page)).toBeVisible({ timeout: 60_000 })
  await shot(her.page, 'reviewer-asked')
  await allow(her.page).click()
  await expect(said(page, 'Done number 1.')).toBeVisible({ timeout: 60_000 })
  expect(results[0]).toContain('CTL3-ONE')
  await expect(said(her.page, 'Done number 1.')).toBeVisible()
  await expect(mayNotStart(her.page)).toContainText(en('cloud.workspace.noStartRight'))
  await expect(composer(her.page)).toHaveCount(0)
  await expect(newChatButton(her.page)).toHaveCount(0)
  await expectNoSeriousViolations(her.page)
  await shot(her.page, 'reviewer-light')
  await her.page.emulateMedia({ colorScheme: 'dark' })
  await shot(her.page, 'reviewer-dark')
  await her.page.emulateMedia({ colorScheme: 'light' })
  await her.page.setViewportSize({ width: 390, height: 844 })
  await shot(her.page, 'reviewer-390')
  await her.page.setViewportSize({ width: 1280, height: 800 })

  // the page offers none of this, and the server does none of it either
  await isRefused(her.page, target, 'sessions:sendMessage', [session, 'Run: touch by-hand'])
  await isRefused(her.page, target, 'sessions:create', [workspace.id, {}])
  await isRefused(her.page, target, 'sessions:command', [session, { type: 'setPermissionMode', mode: 'allow-all' }])
  await isRefused(her.page, target, 'workbench:writeTextFile', [workspace.id, 'by-hand.txt', 'x'])
  await isRefused(her.page, target, 'terminal:open', [workspace.id, {}])
  await isRefused(her.page, target, 'browser-pane:create', [])
  await isRefused(her.page, target, 'prWatch:setAutoMerge', [workspace.id, 'nothing', true])
  await isRefused(her.page, target, 'LLM_Connection:save', [{}])

  // gained: the message box comes without loading the page again, and what is written there is done
  let from = Date.now()
  await her.change(['cowork.approve', 'cowork.threads.start'])
  await expect(composer(her.page)).toBeVisible({ timeout: 60_000 })
  console.log(`[roles] the message box was there ${Date.now() - from} ms after the right was given`)
  await write(her.page, 'Run: touch asked-two && echo CTL3-TWO')
  await expect(allow(her.page)).toBeVisible({ timeout: 60_000 })
  await allow(her.page).click()
  await expect(said(her.page, 'Done number 2.')).toBeVisible({ timeout: 60_000 })

  // lost while an agent asks: the question stays to be read, and waits for somebody else
  await write(page, 'Run: touch asked-three && echo CTL3-THREE')
  await expect(allow(her.page)).toBeVisible({ timeout: 60_000 })
  from = Date.now()
  await her.change(['cowork.comment'])
  await expect(waits(her.page)).toHaveText(en('cloud.workspace.waitsForOthers'), { timeout: 60_000 })
  console.log(`[roles] the answer was not hers any more ${Date.now() - from} ms after the right was taken`)
  await expect(allow(her.page)).toHaveCount(0)
  await shot(her.page, 'waits-for-others')
  await isRefused(her.page, target, 'sessions:sendMessage', [session, 'Go on'])
  await allow(page).click()
  await expect(said(page, 'Done number 3.')).toBeVisible({ timeout: 60_000 })

  // the switch off: the own role counts for nothing, and she only looks on
  await setFlag(ROLES_FLAG, '--enabled', 'false')
  try {
    await expect(async () => isRefused(her.page, target, 'sessions:command', [session, { type: 'addAnnotation' }])).toPass({ timeout: 60_000 })
  } finally {
    await rolesOn(org)
  }
  await her.page.context().close()
})

test('the agent merges for whoever may, and for nobody else, also after its container was killed', async ({ page, org, browser, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }) => {
  test.setTimeout(480_000)
  consoleGuard.allow(CONNECTION_LOST)
  const { workspace, repo, results } = await place(page, org, fakeGithub, scriptedModel)
  const her = await mia(browser, org, workspace, { add: email => addMember(org, email, 'viewer'), signIn: one => signInAs(one, 'member@acme.test') }, ['cowork.threads.start', 'cowork.approve'])
  const heads = async () => (await fakeGithub.commits(repo, 'main')).map(c => c.commit.message.split('\n')[0])
  const before = await heads()
  const push = (name: string) => `Run: git commit -q --allow-empty -m "${name}" && git push origin HEAD:main`

  await openWorkspace(her.page, org, workspace)
  await newChat(her.page)
  // nobody asks a second time in this chat: what holds the push back is the right alone
  const ask = async (words: string) => {
    const count = results.length
    await write(her.page, words)
    await expect.poll(async () => {
      if (await allow(her.page).isVisible()) await allow(her.page).click()
      return results.length
    }, { timeout: 90_000, intervals: [500] }).toBe(count + 1)
    return results.at(-1)!
  }
  expect(await ask(push('Without the right'))).toContain('may not merge here')
  expect(await heads()).toEqual(before)
  await shot(her.page, 'agent-may-not-merge')

  // the workspace hears of a right within one heartbeat (30 s)
  await her.change(['cowork.threads.start', 'cowork.approve', 'cowork.merge'])
  const from = Date.now()
  let tries = 0
  // written at the moment in which the page loads again for the new right: it is sent, or it is back in the box
  const at = results.length
  // `fill` waits for ever when the page goes while it looks at the box
  await expect(() => composer(her.page).fill('Run: echo at-this-moment', { timeout: 3_000 })).toPass({ timeout: 30_000 })
  await her.page.keyboard.press('Enter')
  await expect.poll(async () => results.length > at || (await composer(her.page).textContent().catch(() => ''))?.includes('at-this-moment'), { timeout: 60_000, intervals: [500] }).toBe(true)
  await expect.poll(() => her.page.evaluate(() => performance.timeOrigin), { timeout: 60_000 }).toBeGreaterThan(from)
  await expect(async () => {
    await expect(composer(her.page)).toBeVisible()
    if (results.length === at) {
      await expect(composer(her.page)).toContainText('at-this-moment')
      console.log('[roles] the words were back in the box')
      await composer(her.page).press('Enter')
    }
    await expect.poll(() => results.length, { timeout: 20_000 }).toBeGreaterThan(at)
  }).toPass({ timeout: 90_000 })
  await expect(async () => {
    await ask(push(`With the right ${++tries}`))
    expect(await heads()).toContain(`With the right ${tries}`)
  }).toPass({ timeout: 60_000, intervals: [3_000] })
  console.log(`[roles] the agent merged ${Date.now() - from} ms after the right was given, at try ${tries}`)

  // taken away, and the container killed: it comes back without the right
  await her.change(['cowork.threads.start', 'cowork.approve'])
  const old = containerOf(workspace)
  docker('kill', old)
  await expect.poll(() => containerOf(workspace), { timeout: 120_000, intervals: [2_000] }).not.toBe('')
  await expect(composer(her.page)).toBeVisible({ timeout: 120_000 })
  const now = await heads()
  expect(await ask(push('After the kill'))).toMatch(/may not merge here|could not be read from the platform/)
  expect(await heads()).toEqual(now)
  await her.page.context().close()
})

test('each right of a workspace opens its call and its control; without it the call is refused and the control is not there', async ({ page, org, browser, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }) => {
  test.setTimeout(480_000)
  consoleGuard.allow(CONNECTION_LOST)
  await setFlag('specs.skills_library', '--allow-org', org.slug)
  const { workspace, target } = await place(page, org, fakeGithub, scriptedModel)
  const her = await mia(browser, org, workspace, { add: email => addMember(org, email, 'viewer'), signIn: one => signInAs(one, 'member@acme.test') }, ['cowork.comment'])
  const id = workspace.id
  // None of them does anything: they name what is not there, or only what the test may leave behind
  const CALLS: Record<CoworkRight, [channel: string, args: unknown[]]> = {
    'cowork.threads.start': ['sessions:cancel', ['nothing']],
    'cowork.comment': ['artifacts:deleteComment', [id, 'nothing', 'nothing']],
    'cowork.approve': ['threads:answerAsk', [id, 'nothing', 'nothing', {}]],
    'cowork.merge': ['prWatch:setAutoMerge', [id, 'nothing', true]],
    'cowork.files.change': ['workbench:writeTextFile', [id, 'by-hand.txt', 'x']],
    'cowork.terminal': ['terminal:close', ['nothing']],
    'cowork.browser.use': ['browser-pane:close-session', ['nothing']],
    'cowork.browser.sign_ins': ['browser-settings:forget-sign-in', [id, 'nothing']],
    'cowork.sources.use': ['sources:test', [id, 'nothing']],
    'cowork.settings': ['memory:deleteEntry', [id, 'nothing']],
  }
  await her.page.goto(`/o/${org.slug}/settings/members`)
  const wrong: string[] = []
  for (const right of COWORK_RIGHTS) {
    const has = new Set<RightId>([right, ...('takes' in RIGHTS[right] ? (RIGHTS[right].takes as readonly RightId[]) : [])])
    await her.change([...has])
    for (const [other, [channel, args]] of Object.entries(CALLS) as Array<[CoworkRight, [string, unknown[]]]>) {
      const answer = await runnerCall(her.page, target, channel, args)
      const isRefusedHere = answer.kind === 'error' && answer.code === 'FORBIDDEN_ROLE'
      if (answer.kind === 'closed') wrong.push(`${right}: ${channel} was not answered: ${answer.code} ${answer.reason}`)
      else if (isRefusedHere === has.has(other)) wrong.push(`${right}: ${channel} ${isRefusedHere ? 'refused' : 'answered'}`)
    }
  }
  expect(wrong).toEqual([])

  // the controls, in a chat of Olivia's: first with everything but these four rights, then with them
  await page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createSkill(workspaceId: string, input: object): Promise<unknown> } }).electronAPI
    await api.createSkill((await api.getWindowWorkspace())!, { name: 'release-notes', description: 'Writes the release notes', location: 'workspace' })
  })
  await newChat(page)
  const chat = route(page)!
  const FOUR: RightId[] = ['cowork.files.change', 'cowork.terminal', 'cowork.browser.use', 'skills.publish']
  const rest = COWORK_RIGHTS.filter(right => !FOUR.includes(right) && right !== 'cowork.browser.sign_ins')
  const button = (name: string) => her.page.getByRole('button', { name: en(name), exact: true })
  for (const has of [false, true]) {
    await her.change(has ? [...rest, ...FOUR] : [...rest])
    await openWorkspace(her.page, org, workspace, chat)
    await expect(composer(her.page)).toBeVisible({ timeout: 60_000 })
    // a terminal can be read by everybody who may look on, and typed in by whoever has the right
    await button('terminal.togglePane').click()
    await expect(her.page.locator('[data-terminal]').first()).toBeVisible()
    await expect(her.page.locator('[data-terminal-view-only]')).toHaveCount(has ? 0 : 1)
    await button('terminal.togglePane').click()
    await button('browser.togglePane').click()
    await expect(button('browser.newTab')).toHaveCount(has ? 1 : 0)
    await shot(her.page, `browser-${has ? 'with' : 'without'}`)
    await button('browser.togglePane').click()
    await her.page.getByText('Toolkit', { exact: true }).click()
    await her.page.getByRole('menuitem', { name: 'Skills', exact: true }).click()
    await her.page.getByText('release-notes', { exact: true }).first().click({ timeout: 60_000 })
    await expect(her.page.getByRole('heading', { name: 'release-notes' }).first()).toBeVisible()
    await expect(her.page.getByTestId('skill-publish')).toHaveCount(has ? 1 : 0)
    await shot(her.page, `skill-${has ? 'with' : 'without'}`)
    await openWorkspace(her.page, org, workspace, chat)
    await button('workbench.toggle').click()
    await her.page.keyboard.press('Control+p')
    const find = her.page.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
    await find.getByRole('combobox').fill('README')
    await find.getByRole('option', { name: /README/ }).first().click()
    const line = her.page.getByRole('complementary', { name: en('workbench.title'), exact: true }).locator('.view-line').first()
    await line.click()
    await her.page.keyboard.type('mine')
    if (has) await expect(line).toContainText('mine')
    else await expect(line).not.toContainText('mine')
    await shot(her.page, `editor-${has ? 'with' : 'without'}`)
  }
  await her.page.context().close()
})
