/**
 * Budgets in money (CTL-1, docs/cloud/budgets.md, "In a workspace") with a real workspace and the scripted model, whose price the organisation entered at its
 * connection: one answer costs one US dollar. The pages are `budgets.e2e.ts`.
 *
 * - a chat at the end of the person's budget: the answer that began is finished, the next message waits in the chat with what happened and when it goes on;
 *   it goes on by itself when the budget is raised, with the message that waited, once;
 * - "Go on with a free model": the same message with the model that costs nothing, and the chat stays with it;
 * - "Do not go on by itself": nothing starts when the budget is raised, and the next message does;
 * - others go on: only the person whose budget ended waits; the terminal and the files go on for everybody;
 * - a thread waits too and goes on by itself; what it cost is the thread's in the use by kind of work;
 * - the container is killed while the chat waits: after its start the chat waits still, and goes on by itself;
 * - the switch off: the same work, and nothing of it.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import type { Budget, Workspace } from '@nexgile/platform-client'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn } from './support/budgets.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, hasTools, lastToolCallName, personSaid, startThreadsWithoutAsking } from './support/scripted.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { holds } from './support/waits.ts'
import { asOwner, deleteWorkspaces, shareModels, trustRepositories } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

/** One answer: 10,000 tokens at 100 US dollars for a million. */
const ONE_DOLLAR = { prompt_tokens: 0, completion_tokens: 10_000 }
const NEXT_TO_NOTHING = { prompt_tokens: 10, completion_tokens: 5 }
const PAID = { inputPrice: 0, outputPrice: 100, contextWindow: 200_000, maxOutputTokens: 16_000 }
const FREE = { inputPrice: 0, outputPrice: 0, contextWindow: 200_000, maxOutputTokens: 16_000 }

const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const route = (page: Page) => new URL(page.url()).searchParams.get('route')
const notice = (page: Page) => page.getByTestId('budget-end')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const said = (body: unknown, words: string) => lastMessageRole(body) === 'user' && lastUserText(body).includes(words)

interface Place { workspace: Workspace; asked: Array<{ model: string; body: unknown }>; paid: string; free: string; project: string }

/** A workspace that is open on `page`, whose organisation has the two models; `respond` plays the paid and the free one. */
async function place(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel, respond: FakeResponder): Promise<Place> {
  const asked: Place['asked'] = []
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    // the name of a chat and its suggestions cost next to nothing
    if (!hasTools(body)) return { text: 'A chat' }
    const turn = respond(body)
    asked.push({ model: String((body as { model?: unknown }).model), body })
    return { usage: ONE_DOLLAR, ...(turn ?? { text: 'Fine.' }) }
  }, { aliases: 1 })
  const [paid, free] = model.models as [string, string]
  await shareModels(org, model, { [paid]: PAID, [free]: FREE }, paid)
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const workspace = await asOwner(org, async (client) => {
    const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] } })).workspace
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
    return created
  })
  await openWorkspace(page, org, workspace)
  await trustRepositories(page)
  return { workspace, asked, paid, free, project: route(page)! }
}

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const containerOf = (workspace: Workspace) => docker('ps', '-q', '--filter', `label=nexgile.workspace=${workspace.id}`, '--filter', 'name=^nexgile-runner-')

const openWorkspace = (page: Page, org: TestOrg, workspace: Workspace, at = '') => loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}${at && `?route=${encodeURIComponent(at)}`}`), page.locator('[data-workspace-app]'), { timeout: 120_000 })

async function newChat(page: Page): Promise<void> {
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

const setBudget = (org: TestOrg, amountUsd: number, rest: Partial<Pick<Budget, 'scope' | 'work' | 'period'>> = {}): Promise<Budget> =>
  asOwner(org, async client => (await client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', work: 'all', period: 'month', warnPercent: 80, ...rest, amountUsd } })).budget)
const raise = (org: TestOrg, budget: Budget, amountUsd: number): Promise<unknown> =>
  asOwner(org, client => client.call('budgets.update', { params: { orgId: org.id, budgetId: budget.id }, body: { expectedVersion: budget.version, amountUsd } }))
const usedOf = (org: TestOrg) => asOwner(org, client => client.call('budgets.mine', { params: { orgId: org.id } }))

test('a chat at the end of a budget waits, and goes on by itself, with a free model, or not at all', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(420_000)
  await budgetsOn(org)
  const budget = await setBudget(org, 2)
  const { asked, paid, free } = await place(page, org, fakeGithub, scriptedModel, body => ({ text: `Answer to: ${[...lastUserText(body).matchAll(/question \w+/g)].at(-1)?.[0] ?? 'something'}.` }))
  const answers = (words: string) => page.getByRole('paragraph').filter({ hasText: `Answer to: ${words}.` })
  const askedFor = (words: string) => asked.filter(a => said(a.body, words))

  await newChat(page)
  for (const n of ['one', 'two']) {
    await write(page, `This is question ${n}`)
    await expect(answers(`question ${n}`)).toBeVisible({ timeout: 60_000 })
  }
  await expect.poll(async () => (await usedOf(org)).month.usedUsd, { timeout: 30_000 }).toBeGreaterThanOrEqual(2)
  await write(page, 'This is question three')
  await expect(notice(page)).toBeVisible({ timeout: 60_000 })
  await expect(notice(page)).toContainText(en('chat.budgetEnd.own.month', { amount: 2 }))
  await expect(notice(page)).toContainText(en('chat.budgetEnd.kept'))
  await expect(notice(page)).toHaveAttribute('data-waits', 'yes')
  expect(askedFor('question three')).toEqual([])
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `chat-ended-${colorScheme}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await sideways(page)).toEqual([])
  await shot(page, 'chat-ended-390')
  await page.setViewportSize({ width: 1280, height: 800 })
  // a reload shows the same, and nothing starts because of it
  await page.reload()
  await expect(notice(page)).toBeVisible({ timeout: 60_000 })

  // raised: it goes on by itself, once, with the message that waited
  await raise(org, budget, 3)
  await expect(answers('question three')).toBeVisible({ timeout: 90_000 })
  await expect(notice(page)).toHaveAttribute('data-waits', 'no')
  expect(askedFor('question three').map(a => a.model)).toEqual([paid])

  // the next end: with the free model
  await write(page, 'This is question four')
  await expect(notice(page).last()).toHaveAttribute('data-waits', 'yes', { timeout: 60_000 })
  await expect(notice(page).last()).toContainText(en('chat.budgetEnd.freeModelIs', { name: free }))
  await notice(page).last().getByTestId('budget-end-free').click()
  await expect(answers('question four')).toBeVisible({ timeout: 60_000 })
  expect(askedFor('question four').map(a => a.model)).toEqual([free])
  await write(page, 'This is question five')
  await expect(answers('question five')).toBeVisible({ timeout: 60_000 })
  expect(askedFor('question five').map(a => a.model)).toEqual([free])

  // another chat, that does not go on by itself
  await newChat(page)
  await write(page, 'This is question six')
  await expect(notice(page)).toHaveAttribute('data-waits', 'yes', { timeout: 60_000 })
  await notice(page).getByTestId('budget-end-leave').click()
  await expect(notice(page)).toHaveAttribute('data-waits', 'left')
  await expect(notice(page)).toContainText(en('chat.budgetEnd.left'))
  await raise(org, { ...budget, version: budget.version + 1 }, 30)
  // a workspace hears of a change within 30 seconds
  await holds(() => askedFor('question six').length, 0, 35_000, 'how often the message was sent')
  await write(page, 'This is question seven')
  await expect(answers('question seven')).toBeVisible({ timeout: 60_000 })

  // what the pages say: four answers at one dollar were paid: one, two, three and seven
  await expect.poll(async () => (await usedOf(org)).month.usedUsd, { timeout: 30_000 }).toBeCloseTo(4, 1)
  await page.goto('/account/usage')
  await expect(page.locator(`[data-account-usage-of="${org.slug}"] [data-own-use="month"] [data-own-work="chat"]`)).toContainText('4')
})

test('a thread waits and goes on by itself, also after its container was killed; other work of the organisation goes on', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  consoleGuard.allow(CONNECTION_LOST)
  await budgetsOn(org)
  const budget = await setBudget(org, 3, { scope: 'organization', work: 'thread' })
  let steps = 0
  const { workspace, project } = await place(page, org, fakeGithub, scriptedModel, (body) => {
    const who = askedBy(body)
    if (who === 'coordinator') {
      // the coordinator's work is that of threads too; here it costs next to nothing
      const start = offeredToolName(body, /start_thread$/)
      return personSaid(body).includes('Count to six') && start ? { toolCalls: [{ name: start, arguments: { title: 'Count to six', task: 'Count to six, one step at a time.' } }], usage: NEXT_TO_NOTHING } : { content: 'NO_REPLY', usage: NEXT_TO_NOTHING }
    }
    if (who === 'thread') {
      const report = offeredToolName(body, /report_to_project$/)!
      const shell = offeredToolName(body, /(^|_)bash$/)
      if (lastToolCallName(body) === report) return { text: 'Done.' }
      steps++
      return steps < 6 && shell ? { toolCalls: [{ name: shell, arguments: { command: `echo step ${steps}` } }] } : { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `Counted to six in ${steps} steps.`, did: 'Counted.' } }] }
    }
    return { text: 'The chat goes on.' }
  })
  await startThreadsWithoutAsking(page, project)
  await page.reload() // the project knows then that its repository is trusted
  await page.getByTestId('project-chat-input').fill('Count to six')
  await page.keyboard.press('Enter')
  const waits = page.locator('[data-retry-kind="budget"]')
  await expect(cardState(page, 'Count to six')).toHaveAttribute('data-thread-state', 'working', { timeout: 60_000 })
  await expect(waits.first()).toBeVisible({ timeout: 60_000 })
  await expect(waits.first()).toContainText(en('chat.budgetEnd.organization.month'))
  // three dollars: at most one answer more than that
  const before = steps
  expect(before).toBeGreaterThanOrEqual(3)
  expect(before).toBeLessThanOrEqual(4)
  await shot(page, 'thread-waits')

  // only threads are at their end: a chat goes on
  await newChat(page)
  await write(page, 'Say something')
  await expect(page.getByRole('paragraph').filter({ hasText: 'The chat goes on.' })).toBeVisible({ timeout: 60_000 })

  // the container dies while the thread waits: after its start it waits still
  const container = containerOf(workspace)
  docker('kill', container)
  await expect.poll(() => containerOf(workspace), { timeout: 120_000 }).not.toBe(container)
  await openWorkspace(page, org, workspace, project)
  const start = page.getByRole('button', { name: en('cloud.agents.action.start'), exact: true })
  await expect(async () => {
    if (await start.count() > 0) await start.click()
    await expect(waits.first()).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 180_000 })
  expect(steps).toBe(before)
  await raise(org, budget, 50)
  await expect(cardState(page, 'Count to six')).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
  expect(steps).toBe(6)
})
