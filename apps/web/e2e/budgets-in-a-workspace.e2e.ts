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
 * - what a group shares (CTL-2): at its end everybody of the group waits and nobody else; somebody asks for more in the chat, gets less, and goes on without a
 *   new start, until the end again; then the answer is no. Somebody else gets more by the rule, and goes on at once;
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
import { makeGroup } from './support/roles.ts'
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
  await expect(page.locator('[data-use-sign="end"]')).toBeVisible()
  expect(await page.locator('[data-use-sign="end"]').evaluate((sign) => {
    const at = sign.getBoundingClientRect()
    return [...document.querySelectorAll('button')].filter((one) => {
      const { left, right, top, bottom, width } = one.getBoundingClientRect()
      return width > 0 && left < at.right - 2 && right > at.left + 2 && top < at.bottom && bottom > at.top && !one.closest('[data-sonner-toaster]')
    }).map((one) => one.getAttribute('aria-label') ?? one.textContent)
  }), 'buttons under the sign').toEqual([])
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
  await page.goto(`/account/usage?space=${org.slug}`)
  await expect(page.locator(`[data-account-usage-of="${org.slug}"] [data-use-by="work"] [data-use-line="chat"]`)).toContainText('4')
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
  // its repository was trusted beside it, and the workstream that is open knows that
  await expect(page.getByTestId('project-chat-input')).toBeVisible()
  await expect(page.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  await page.getByTestId('project-chat-input').fill('Count to six')
  await page.keyboard.press('Enter')
  const waits = page.locator('[data-retry-kind="budget"]')
  await expect(cardState(page, 'Count to six')).toHaveAttribute('data-thread-state', 'working', { timeout: 60_000 })
  await expect(waits.first()).toBeVisible({ timeout: 60_000 })
  await expect(waits.first()).toContainText(en('chat.budgetEnd.organization.month'))
  await expect(page.locator('[data-use-sign="end"]').first()).toBeVisible()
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

test('at the end of what a group shares somebody asks for more in the chat, gets less, and goes on without a new start until the end again', async ({ page, org, addMember, signInAs, browser, fakeGithub, scriptedModel }) => {
  test.setTimeout(480_000)
  await budgetsOn(org)
  const [eddie, mia, olivia] = [await addMember(org, 'editor@acme.test', 'editor'), await addMember(org, 'member@acme.test', 'editor'), (await asOwner(org, client => client.call('me.get', {}))).user.id]
  await asOwner(org, async (client) => {
    await client.call('budgets.groups.create', { params: { orgId: org.id }, body: { groupId: await makeGroup(client, org, 'Mobile', [olivia, eddie]), share: 'shared', work: 'all', period: 'month', amountUsd: 2, warnPercent: 80, ownerId: eddie } })
  })
  const { workspace, asked, paid } = await place(page, org, fakeGithub, scriptedModel, body => ({ text: `Answer to: ${[...lastUserText(body).matchAll(/question \w+/g)].at(-1)?.[0] ?? 'something'}.` }))
  await asOwner(org, async (client) => {
    for (const userId of [eddie, mia]) await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } })
  })
  const answers = (on: Page, words: string) => on.getByRole('paragraph').filter({ hasText: `Answer to: ${words}.` })
  const askedFor = (words: string) => asked.filter(a => said(a.body, words))
  const container = containerOf(workspace)

  await newChat(page)
  for (const n of ['one', 'two']) {
    await write(page, `This is question ${n}`)
    await expect(answers(page, `question ${n}`)).toBeVisible({ timeout: 60_000 })
  }
  await expect.poll(async () => (await usedOf(org)).month.usedUsd, { timeout: 30_000 }).toBeGreaterThanOrEqual(2)
  await write(page, 'This is question three')
  await expect(notice(page)).toHaveAttribute('data-waits', 'yes', { timeout: 60_000 })
  await expect(notice(page)).toHaveAttribute('data-scope', 'group')
  await expect(notice(page)).toContainText('Mobile')
  expect(askedFor('question three')).toEqual([])

  // asks where the work stopped
  await notice(page).locator('[data-ask-for-more]').click()
  const asking = page.locator('dialog[data-settings-dialog="ask-for-more"]')
  await expect(asking.locator('[data-ask-decides]')).toContainText('Eddie Editor')
  await asking.locator('[data-ask-amount]').fill('4')
  await asking.locator('[data-ask-reason]').fill('Three questions are left.')
  await expectNoSeriousViolations(page)
  await shot(page, 'chat-ask')
  await asking.locator('[data-ask-send]').click()
  await expect(asking).toHaveCount(0)
  await expect(notice(page).locator('[data-ask-in-chat]')).toHaveAttribute('data-ask-in-chat', 'waiting')
  await expect(notice(page)).toContainText('Eddie Editor')
  await expect(notice(page).locator('[data-ask-for-more]')).toHaveCount(0)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `chat-asked-${colorScheme}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await sideways(page)).toEqual([])
  await shot(page, 'chat-asked-390')
  await page.setViewportSize({ width: 1280, height: 800 })

  // Eddie says less, on a page of their own; the chat goes on by itself, once, in the same container
  const eddies = await (await browser.newContext()).newPage()
  await signInAs(eddies, 'editor@acme.test')
  await loadUntilShown(eddies, () => eddies.goto(`/account/usage?space=${org.slug}`), eddies.locator('[data-budget-request]'), { timeout: 60_000 })
  await eddies.locator('[data-ask-answer="less"]').click()
  await expect(eddies.locator('[data-budget-request]')).toHaveCount(0)
  const from = Date.now()
  await expect(answers(page, 'question three')).toBeVisible({ timeout: 90_000 })
  const waited = Date.now() - from
  console.log(`[group-budgets] from the answer to the work that goes on, with the page open: ${waited} ms`)
  expect(waited).toBeLessThan(25_000) // not only with the next word of the platform to the workspace, which comes every half minute
  expect(askedFor('question three').map(a => a.model)).toEqual([paid])
  expect(containerOf(workspace)).toBe(container)
  await write(page, 'This is question four')
  await expect(answers(page, 'question four')).toBeVisible({ timeout: 60_000 })

  // the end again: this time the answer is no, and the chat says so and waits
  await write(page, 'This is question five')
  const again = notice(page).last()
  await expect(again).toHaveAttribute('data-waits', 'yes', { timeout: 60_000 })
  await again.locator('[data-ask-for-more]').click()
  await asking.locator('[data-ask-send]').click()
  await expect(again.locator('[data-ask-in-chat]')).toHaveAttribute('data-ask-in-chat', 'waiting')
  await expect(eddies.locator('[data-budget-request]')).toBeVisible({ timeout: 30_000 })
  await eddies.locator('[data-ask-answer="no"]').click()
  await expect(again).toContainText(en('web.budgets.asks.saidNo', { name: 'Eddie Editor' }), { timeout: 30_000 })
  await expect(again.locator('[data-ask-for-more]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await shot(page, 'chat-refused')
  expect(askedFor('question five')).toEqual([])

  // Eddie is in the group too and waits; Mia is in none and goes on
  await openWorkspace(eddies, org, workspace)
  await newChat(eddies)
  await write(eddies, 'This is question six')
  await expect(notice(eddies)).toHaveAttribute('data-waits', 'yes', { timeout: 60_000 })
  expect(askedFor('question six')).toEqual([])
  await eddies.context().close()
  const mias = await (await browser.newContext()).newPage()
  await signInAs(mias, 'member@acme.test')
  await openWorkspace(mias, org, workspace)
  await newChat(mias)
  await write(mias, 'This is question seven')
  await expect(answers(mias, 'question seven')).toBeVisible({ timeout: 60_000 })

  // Mia's own budget is at its end, and the rule of the organisation gives more at once: the work goes on without anybody
  await setBudget(org, 1)
  await asOwner(org, client => client.call('budgets.rule.set', { params: { orgId: org.id }, body: { on: true, amountUsd: 5 } }))
  await write(mias, 'This is question eight')
  await expect(notice(mias)).toHaveAttribute('data-waits', 'yes', { timeout: 60_000 })
  await expect(notice(mias)).toHaveAttribute('data-scope', 'person')
  await notice(mias).locator('[data-ask-for-more]').click()
  await expect(mias.locator('[data-ask-amount]')).toHaveValue('5')
  const pressed = Date.now()
  await mias.locator('[data-ask-send]').click()
  await expect(answers(mias, 'question eight')).toBeVisible({ timeout: 60_000 })
  const took = Date.now() - pressed
  console.log(`[group-budgets] from the press to the answer, by the rule: ${took} ms`)
  expect(took).toBeLessThan(15_000)
  expect(askedFor('question eight').map(a => a.model)).toEqual([paid])
  await mias.context().close()

  // the report names what it went to: the group, and nobody's group
  const report = await asOwner(org, client => client.call('budgets.report', { params: { orgId: org.id }, query: { by: 'group' } }))
  expect(report.items.find(line => line.name === 'Mobile')?.usedUsd).toBeCloseTo(4, 1)
  const repositories = await asOwner(org, client => client.call('budgets.report', { params: { orgId: org.id }, query: { by: 'repository' } }))
  expect(repositories.items.find(line => line.name?.includes('hello-world'))?.usedUsd).toBeCloseTo(6, 1)
  expect(repositories.totalUsd).toBeCloseTo(report.totalUsd, 6)
})
