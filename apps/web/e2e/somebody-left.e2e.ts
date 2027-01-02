/**
 * Somebody leaves the organisation in the middle of their work (LST-3, docs/specs/handover.md "What they had started in Cowork"), with real workspaces, the fake
 * GitHub and a scripted model. What is listed and passed on is `handover.e2e.ts`; the workspace alone is in `workspace-access.e2e.ts`.
 *
 * - In a colleague's workspace: a chat that works goes on to its end, with what was written behind it, and a question waits for a colleague. But its agent, which
 *   has just merged for them, merges nothing for them any more, and neither does "Merge when ready" that they had turned on. A colleague turns it on again, and it merges.
 * - Their own workspace stops for everybody in it, and says why and who can help. With a new owner it starts, and a colleague's thread goes on where it stood.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { Browser, Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, test, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, hasTools, landingPush, lastToolCallName, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadBranchIn, threadCard } from './support/scripted.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { onThread, threadsOf } from './support/stacks.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall, shareModel, trustRepositories } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const MIA = 'member@acme.test'
const EDDIE = 'editor@acme.test'
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const said = (page: Page, words: string) => page.getByRole('paragraph').filter({ hasText: words })
const allow = (page: Page) => page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
const addressOf = (org: TestOrg, workspace: Pick<Workspace, 'id'>, route?: string) => `/o/${org.slug}/agents/w/${workspace.id}${route ? `?route=${encodeURIComponent(route)}` : ''}`
const sleeps = (seconds: number, then: string) => `for i in $(seq 1 ${seconds}); do sleep 1; done; ${then}`

async function pageOf(browser: Browser, signIn: (page: Page) => Promise<unknown>): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  await signIn(page)
  return page
}
const remove = (org: TestOrg, userId: string) => asOwner(org, client => client.call('orgs.members.remove', { params: { orgId: org.id, userId } }))
const access = (org: TestOrg, workspace: Workspace, userId: string) =>
  asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } }))

async function begin(page: Page, title: string): Promise<void> {
  await page.getByTestId('project-chat-input').fill(`Begin ${title}`)
  await page.getByTestId('project-chat-input').press('Enter')
  await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
}

/** The coordinator starts a thread for "Begin <title>", once for each; the reviewer of Auto allows; a chat runs what stands behind "Run: ", one command after the other. */
function scripted(thread: FakeResponder): FakeResponder {
  const begun = new Set<string>()
  return (body, ...more) => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { content: 'A chat' }
    if (who === 'thread') return thread(body, ...more)
    if (who === 'coordinator') {
      const title = /Begin ([\w ]+)/.exec(personSaid(body))?.[1]?.trim()
      if (!title || begun.has(title)) return { content: 'NO_REPLY' }
      begun.add(title)
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: `Work on ${title}.` } }] }
    }
    const commands = [...lastUserText(body).matchAll(/Run: (.+)/g)].at(-1)?.[1]?.split(' THEN ') ?? []
    const results = resultsOf(body)
    const next = commands[results.length]
    return next ? bash(body, next) : { content: commands.length ? `It said ${results.at(-1)?.trim().slice(-400)}.` : 'Fine.' }
  }
}
/** What the tools answered since the person's last message. */
function resultsOf(body: unknown): string[] {
  const { messages } = body as { messages: Array<{ role: string }> }
  return toolResultTexts({ messages: messages.slice(messages.findLastIndex(one => one.role === 'user') + 1) })
}
const bash = (body: unknown, command: string) => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] })
const report = (body: unknown, summary: string) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary, did: 'It.' } }] })

test('in a colleague’s workspace the work goes on for the others, and nothing is merged for whoever left', async ({ page, org, browser, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  consoleGuard.allow(CONNECTION_LOST)
  consoleGuard.allow(/status of 40[34]/)
  const model = await scriptedModel(scripted((body) => {
    if (lastToolCallName(body)?.endsWith('report_to_project')) return { content: 'Reported.' }
    const results = toolResultTexts(body)
    switch (results.length) {
      case 0: return bash(body, `echo one > when-ready.txt && git add when-ready.txt && git commit -qm "One file" && ${SHOW_BRANCH}`)
      case 1: return bash(body, landingPush(body))
      case 2: return bash(body, `gh pr create --base main --head ${threadBranchIn(results)} --title 'when-ready' --body 'One file.'`)
      default: return report(body, 'The pull request is open.')
    }
  }))
  const { workspace, route, installed } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const repo = installed.repositories[0]!.fullName
  await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })
  const miaId = await addMember(org, MIA, 'editor')
  await access(org, workspace, miaId)
  const mia = await pageOf(browser, one => signInAs(one, MIA, addressOf(org, workspace, route)))
  await expect(mia.getByTestId('project-chat-input')).toBeVisible({ timeout: 120_000 })

  // Mia's pull request waits for its checks, with "Merge when ready" of hers
  const requestOf = async (title: string) => (await fakeGithub.pullRequests(repo)).find(one => one.title === title)
  await begin(mia, 'Merge when ready')
  await expect.poll(() => requestOf('when-ready'), { timeout: 120_000, intervals: [1_000] }).toBeTruthy()
  const waiting = (await requestOf('when-ready'))!
  await fakeGithub.changePullRequest(repo, waiting.number, 'checks', { conclusion: 'failure' })
  await expect(cardState(mia, 'Merge when ready')).not.toHaveAttribute('data-thread-state', 'working', { timeout: 90_000 })
  const isOn = async () => (await threadsOf(page, route)).find(one => one.title === 'Merge when ready')?.pr?.mergeWhenReady ?? false
  await expect.poll(() => onThread(mia, route, 'Merge when ready', 'setPrSwitch', 'mergeWhenReady', true), { timeout: 60_000, intervals: [2_000] }).toBe('')
  expect(await isOn()).toBe(true)

  // a chat that works, with words behind it; one that asks; and one that merges now and once more in half a minute
  const target = { orgId: org.id, workspaceId: workspace.id }
  const engine = await mia.evaluate(async () => (await (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI.getWorkspaces())[0]!.id)
  const call = async (channel: string, ...args: unknown[]) => {
    const answer = await runnerCall(mia, target, channel, args)
    expect([channel, answer.kind]).toEqual([channel, 'result'])
    return (answer as { result: unknown }).result
  }
  const chat = async () => (await call('sessions:create', engine, {}) as { id: string }).id
  const [works, asks, merges] = [await chat(), await chat(), await chat()]
  await call('sessions:command', asks, { type: 'setPermissionMode', mode: 'ask' })
  await call('sessions:sendMessage', asks, 'Run: touch asked && echo ASKED-ONE')
  const byHand = [
    await fakeGithub.openPullRequest(repo, { title: 'while she is there', head: 'while-there', files: { 'there.txt': 'one\n' } }),
    await fakeGithub.openPullRequest(repo, { title: 'after she left', head: 'after-left', files: { 'left.txt': 'two\n' } }),
  ]
  await call('sessions:command', merges, { type: 'setPermissionMode', mode: 'allow-all' })
  await call('sessions:sendMessage', merges, `Run: gh pr merge ${byHand[0]} --squash THEN ${sleeps(30, 'echo waited')} THEN gh pr merge ${byHand[1]} --squash`)
  await call('sessions:sendMessage', works, `Run: ${sleeps(20, 'echo WORKED-ONE')}`)
  await call('sessions:sendMessage', works, 'Run: echo WORKED-TWO')
  await expect.poll(async () => (await requestOf('while she is there'))!.state, { timeout: 60_000, intervals: [1_000] }).toBe('closed')

  await remove(org, miaId)
  await expect(mia.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 30_000 })
  await shot(mia, 'mia')
  expect((await runnerCall(mia, target, 'sessions:get', [engine])).kind).toBe('closed')

  // the others read all of it, and answer what was asked
  await loadUntilShown(page, () => page.goto(addressOf(org, workspace, `allSessions/session/${asks}`)), allow(page))
  await allow(page).click()
  await expect(said(page, 'It said ASKED-ONE.')).toBeVisible({ timeout: 60_000 })
  await loadUntilShown(page, () => page.goto(addressOf(org, workspace, `allSessions/session/${works}`)), said(page, 'It said WORKED-TWO.'), { timeout: 90_000 })
  await expect(said(page, 'It said WORKED-ONE.')).toBeVisible()
  await shot(page, 'chat-went-on')

  // the agent merges nothing for her any more
  await loadUntilShown(page, () => page.goto(addressOf(org, workspace, `allSessions/session/${merges}`)), said(page, 'does not work in this workspace any more'), { timeout: 90_000 })
  expect((await requestOf('after she left'))!.state).toBe('open')
  // and nothing merges by itself for her, once the checks pass; the project chat says why
  await fakeGithub.changePullRequest(repo, waiting.number, 'checks', { conclusion: 'success' })
  await loadUntilShown(page, () => page.goto(addressOf(org, workspace, route)), threadCard(page, 'Merge when ready'))
  await expect(page.getByText('or has left. Somebody who may merge can turn it on again.').first()).toBeVisible({ timeout: 180_000 })
  expect((await requestOf('when-ready'))!.state).toBe('open')
  await shot(page, 'not-merged')
  await expectNoSeriousViolations(page)

  // somebody who works there takes it over
  for (const on of [false, true]) expect(await onThread(page, route, 'Merge when ready', 'setPrSwitch', 'mergeWhenReady', on)).toBe('')
  await expect.poll(async () => (await requestOf('when-ready'))!.state, { timeout: 180_000, intervals: [2_000] }).toBe('closed')

  // the record names whom it was not done for
  const rows = await asOwner(org, client => client.call('audit.list', { params: { orgId: org.id }, query: { action: 'workspace.work_refused' } }))
  expect(rows.items.map(row => [row.actor.id, (row.details as { what?: string }).what])).toEqual(expect.arrayContaining([[miaId, 'merge']]))
  await mia.context().close()
})

test('a workspace whose owner left says who can help, and a colleague’s thread goes on with the new owner', async ({ page, org, browser, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  consoleGuard.allow(CONNECTION_LOST)
  const turns: string[] = []
  const model = await scriptedModel(scripted((body) => {
    if (lastToolCallName(body)?.endsWith('report_to_project')) return { content: 'Reported.' }
    turns.push(lastMessageRole(body) ?? '')
    return toolResultTexts(body).at(-1)?.includes('STOOD-HERE') ? report(body, 'The long work is done.') : bash(body, sleeps(30, 'echo STOOD-HERE'))
  }))
  await shareModel(org, model)
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const [miaId, eddieId] = [await addMember(org, MIA, 'editor'), await addMember(org, EDDIE, 'editor')]
  const { request } = await signedInRequestContext(MIA)
  let workspace: Workspace
  const now = async () => (await asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } }))).workspace
  const runs = () => expect.poll(async () => (await now()).state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
  try {
    const client = platformClient(request)
    workspace = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'mias-shop', repositoryIds: [installed.repositories[0]!.id] } })).workspace
    await runs()
    await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: eddieId }, body: { role: 'editor' } })
  } finally {
    await request.dispose()
  }
  const mia = await pageOf(browser, one => signInAs(one, MIA, addressOf(org, workspace)))
  await trustRepositories(mia)
  await expect(mia.getByTestId('project-chat-input')).toBeVisible({ timeout: 120_000 })
  const route = new URL(mia.url()).searchParams.get('route')!
  await startThreadsWithoutAsking(mia, route)
  const eddie = await pageOf(browser, one => signInAs(one, EDDIE, addressOf(org, workspace, route)))
  await expect(eddie.getByTestId('project-chat-input')).toBeVisible({ timeout: 120_000 })
  await begin(eddie, 'Long work')
  await expect.poll(() => turns.length, { timeout: 90_000 }).toBe(1)
  await expect(cardState(eddie, 'Long work')).toHaveAttribute('data-thread-state', 'working')

  await remove(org, miaId)
  await expect(eddie.getByText(en('cloud.workspace.startup.ownerLeft'))).toBeVisible({ timeout: 60_000 })
  await expect(eddie.getByText(en('cloud.workspace.reason.owner_left'))).toBeVisible()
  await expect(eddie.getByRole('button', { name: en('cloud.agents.action.start'), exact: true })).toHaveCount(0)
  await expectNoSeriousViolations(eddie)
  await shot(eddie, 'eddie-waits')

  await asOwner(org, client => client.call('workspaces.transfer', { params: { orgId: org.id, workspaceId: workspace.id }, body: { toUserId: eddieId } }))
  await eddie.getByRole('button', { name: en('cloud.agents.action.start'), exact: true }).click({ timeout: 60_000 })
  await runs()
  await expect(cardState(eddie, 'Long work')).not.toHaveAttribute('data-thread-state', 'working', { timeout: 180_000 })
  await expect(eddie.getByText('The long work is done.').first()).toBeVisible()
  await shot(eddie, 'eddie-goes-on')
  await Promise.all([mia.context().close(), eddie.context().close()])
})
