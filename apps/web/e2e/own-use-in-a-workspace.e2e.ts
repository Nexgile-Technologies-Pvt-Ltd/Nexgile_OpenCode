/**
 * What everybody used themself (CTL-12, docs/cloud/budgets.md) with a real workspace and the scripted model, whose price the organisation entered at its
 * connection: one answer costs one US dollar. The page is `own-use.e2e.ts`.
 *
 * - a chat, a thread and a dictation are each on the page with their name, their sum and their time, and open from there;
 * - what the chat and the thread cost says which part of it counts for the person's own budget; of another person in the same chat it is their own part;
 * - the sign beside the box of a chat comes as soon as the answer that passed the warning ended, and leads to the page;
 * - the switch off: the same work, and nothing of it.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { sayInTones, type MadeUpSentence } from '../../../infra/dev/made-up-speech.ts'
import { autoModeVerdict, lastUserText, offeredToolName, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn, seedSpend } from './support/budgets.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { madeUpMicrophone, say } from './support/microphone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, hasTools, lastToolCallName, personSaid, startThreadsWithoutAsking } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { asOwner, deleteWorkspaces, shareModels, trustRepositories } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.beforeEach(({ consoleGuard }) => { consoleGuard.allow(/\/api\/v1\/orgs\/[^/]+\/flags$/) }) // see own-use.e2e.ts
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

/** One answer: 10,000 tokens at 100 US dollars for a million. */
const ONE_DOLLAR = { prompt_tokens: 0, completion_tokens: 10_000 }
const NEXT_TO_NOTHING = { prompt_tokens: 10, completion_tokens: 5 }
const PAID = { inputPrice: 0, outputPrice: 100, contextWindow: 200_000, maxOutputTokens: 16_000 }

const u = (key: string, values?: Record<string, string | number>) => en(`web.account.usage.${key}`, values)
const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const route = (page: Page) => new URL(page.url()).searchParams.get('route')
const sign = (page: Page) => page.locator('[data-use-sign]')
const part = (page: Page) => page.locator('[data-own-part]')
const partWords = (used: number, today = used) => en('web.budgets.part.some', { used: budgetAmount(used, 'en'), today: budgetAmount(today, 'en') })
const line = (page: Page, name: string) => page.locator('[data-use-places] [data-use-line]').filter({ hasText: name })
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const answers = (page: Page, words: string) => page.getByRole('paragraph').filter({ hasText: words })

const openWorkspace = (page: Page, org: TestOrg, workspace: Workspace, at = '') => loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}${at && `?route=${encodeURIComponent(at)}`}`), page.locator('[data-workspace-app]'), { timeout: 120_000 })

/** A workspace that is open on `page`; `respond` plays the model. */
async function place(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel, respond: FakeResponder): Promise<{ workspace: Workspace; project: string }> {
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    // the name of a chat costs next to nothing
    if (!hasTools(body)) return { text: 'Voucher total' }
    return { usage: ONE_DOLLAR, ...(respond(body) ?? { text: 'Fine.' }) }
  }, { aliases: 0 })
  const [paid] = model.models as [string]
  await shareModels(org, model, { [paid]: PAID }, paid)
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const workspace = await asOwner(org, async (client) => {
    const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] } })).workspace
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
    return created
  })
  await openWorkspace(page, org, workspace)
  await trustRepositories(page)
  return { workspace, project: route(page)! }
}

async function newChat(page: Page): Promise<string> {
  const before = route(page)
  await page.keyboard.press('Alt+n')
  await expect.poll(() => route(page), { timeout: 30_000 }).not.toBe(before)
  await expect.poll(() => route(page) ?? '').toContain('/session/')
  await expect(composer(page)).toBeFocused({ timeout: 30_000 })
  return route(page)!
}

async function write(page: Page, words: string): Promise<void> {
  await composer(page).fill(words)
  await page.keyboard.press('Enter')
}

const answerTo: FakeResponder = body => ({ text: `Answer to: ${[...lastUserText(body).matchAll(/question \w+/g)].at(-1)?.[0] ?? 'something'}.` })
const usedOf = (org: TestOrg) => asOwner(org, client => client.call('budgets.mine', { params: { orgId: org.id } }))

test('a chat, a thread and a dictation are found with their sums; the chat and the thread say which part counts; the sign comes with the answer that passed the warning', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(420_000)
  await budgetsOn(org)
  await setFlag('cloud.dictation_languages', '--enabled', 'true', '--allow-org', org.slug)
  await asOwner(org, async (client) => {
    await client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', work: 'all', period: 'month', amountUsd: 10, warnPercent: 80 } })
    await client.call('ai.connections.create', { params: { orgId: org.id }, body: { slug: 'speech', name: 'Our speech service', presetId: 'openai', providerType: 'pi', workspaceScope: 'all', apiKey: `made-up-${org.slug}` } })
  })
  await madeUpMicrophone(page)
  const { project } = await place(page, org, fakeGithub, scriptedModel, (body) => {
    const who = askedBy(body)
    if (who === 'coordinator') {
      const start = offeredToolName(body, /start_thread$/)
      return personSaid(body).includes('Count to two') && start && lastToolCallName(body) !== start ? { toolCalls: [{ name: start, arguments: { title: 'Count to two', task: 'Count to two.', budget: 5 } }], usage: NEXT_TO_NOTHING } : { content: 'NO_REPLY', usage: NEXT_TO_NOTHING }
    }
    if (who === 'thread') {
      const report = offeredToolName(body, /report_to_project$/)!
      return lastToolCallName(body) === report ? { text: 'Done.' } : { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Counted to two.', did: 'Counted.' } }] }
    }
    return answerTo(body)
  })

  // a thread: two answers, two dollars, and next to nothing for whoever gave it out
  await startThreadsWithoutAsking(page, project)
  await page.reload()
  await page.getByTestId('project-chat-input').fill('Count to two, for 5 dollars at most')
  await page.keyboard.press('Enter')
  await expect(cardState(page, 'Count to two')).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
  await expect.poll(async () => (await usedOf(org)).month.usedUsd, { timeout: 60_000 }).toBeCloseTo(2, 1)
  await cardState(page, 'Count to two').click()
  await expect(part(page).first()).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => Number(await part(page).first().getAttribute('data-own-part'))).toBeCloseTo(2, 1)
  await expect(sign(page)).toHaveCount(0)
  await shot(page, 'thread-part')
  // what the whole workstream cost says it too
  await page.getByTestId('project-chat-input').fill('/usage')
  await page.keyboard.press('Enter')
  const spent = page.getByTestId('project-usage-spent').locator('xpath=..')
  await expect(spent.locator('[data-own-part]')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => Number(await spent.locator('[data-own-part]').getAttribute('data-own-part'))).toBeCloseTo(2, 1)
  await shot(page, 'workstream-part')
  await page.keyboard.press('Escape')

  // a chat: one answer, and its part
  const chat = await newChat(page)
  await write(page, 'This is question one')
  await expect(answers(page, 'Answer to: question one.')).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => (await usedOf(org)).month.usedUsd, { timeout: 60_000 }).toBeCloseTo(3, 1)
  await page.getByRole('button', { name: en('chat.sessionInfo'), exact: true }).click()
  await expect(part(page)).toHaveText(partWords(1), { timeout: 30_000 })
  await expectNoSeriousViolations(page)
  await shot(page, 'chat-part')
  await page.keyboard.press('Escape')
  await expect(part(page)).toHaveCount(0)

  // four more made up: 7 of 10; the next answer passes the warning, and the sign is there without a reload
  const { id: me } = (await asOwner(org, client => client.call('me.get', {}))).user
  await seedSpend(org, [{ userId: me, usd: 4 }])
  await expect(sign(page)).toHaveCount(0)
  await write(page, 'This is question two')
  await expect(answers(page, 'Answer to: question two.')).toBeVisible({ timeout: 60_000 })
  await expect(sign(page).first()).toHaveAttribute('data-use-sign', 'warned', { timeout: 60_000 })
  await expect(sign(page).first()).toContainText(/(^|\D)(2|1\.9\d) left/)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `sign-in-a-chat-${colorScheme}`)
  }
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await sideways(page)).toEqual([])
    await expect(sign(page).first()).toBeInViewport()
    await shot(page, `sign-in-a-chat-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // a dictation, in the quick chat
  await page.goto(`/o/${org.slug}/agents/open`)
  const box = page.locator('[data-direct-chat]').getByRole('textbox')
  await expect(box).toBeFocused({ timeout: 30_000 })
  await expect(sign(page)).toBeVisible()
  await page.locator('[data-dictation-mic]').click()
  await expect(page.locator('[data-dictation-bar]')).toHaveAttribute('data-dictation-bar', 'listening', { timeout: 30_000 })
  const words: MadeUpSentence = ['de', 0, 1, 2, 3, 4, 5, 6, 7]
  await say(page, sayInTones([words], { sampleRate: 48_000 }), 48_000)
  await expect(box).toContainText('Rundung', { timeout: 30_000 })
  await page.keyboard.press('Escape')

  // all of it on the page, by its name; the chat opens from there
  await sign(page).click()
  await expect(page).toHaveURL(new RegExp(`/account/usage\\?space=${org.slug}`))
  await expect(async () => {
    await page.reload()
    await expect(page.locator('[data-use-by="work"] [data-use-line="transcription"]')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  await expect(page.locator('[data-own-budget="all"]')).toHaveAttribute('data-own-state', 'warned')
  await expect(line(page, 'Count to two')).toContainText(u('kind.thread'))
  await expect(line(page, 'Count to two').locator('[data-use-usd]')).toHaveText(/^2(\.0\d)?$/)
  await expect(line(page, 'Count to two').locator('[data-use-time]')).toBeVisible()
  await expect(line(page, 'Voucher total').locator('[data-use-usd]')).toHaveText(/^2(\.0\d)?$/)
  await expect(line(page, 'Voucher total').locator('[data-use-time]')).toBeVisible()
  await expect(line(page, u('coordinator', { workstream: 'hello-world' })).first()).toBeVisible()
  await shot(page, 'the-page')
  await line(page, 'Voucher total').getByRole('link').click()
  await expect(answers(page, 'Answer to: question two.')).toBeVisible({ timeout: 90_000 })
  expect(route(page)).toContain(chat.split('/session/')[1]!.split('/')[0]!)
  // the administrator's sum is the same, to the last digit that is told
  const own = (await usedOf(org)).month.usedUsd
  expect((await asOwner(org, client => client.call('budgets.each', { params: { orgId: org.id }, query: {} }))).items.map(e => e.usedUsd)).toEqual([own])
})

test('two people in one chat: each reads their own part; the switch off: the same work, and nothing of it', async ({ page, org, addMember, fakeGithub, scriptedModel, signInAs, browser }) => {
  test.setTimeout(300_000)
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  const { workspace } = await place(page, org, fakeGithub, scriptedModel, answerTo)
  // the switch is off: no part, no sign
  const chat = await newChat(page)
  await write(page, 'This is question one')
  await expect(answers(page, 'Answer to: question one.')).toBeVisible({ timeout: 60_000 })
  const info = (on: Page) => on.getByRole('button', { name: en('chat.sessionInfo'), exact: true })
  await info(page).click()
  await expect(page.locator('[data-usage-row="chat"]')).toBeVisible({ timeout: 30_000 })
  await expect(part(page)).toHaveCount(0)
  await expect(sign(page)).toHaveCount(0)
  await page.keyboard.press('Escape')

  await budgetsOn(org)
  await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: eddie }, body: { role: 'editor' } } as never))
  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'editor@acme.test')
  await openWorkspace(theirs, org, workspace, chat)
  await expect(answers(theirs, 'Answer to: question one.')).toBeVisible({ timeout: 90_000 })
  for (const n of ['two', 'three']) {
    await write(theirs, `This is question ${n}`)
    await expect(answers(theirs, `Answer to: question ${n}.`)).toBeVisible({ timeout: 60_000 })
  }
  await openWorkspace(page, org, workspace, chat)
  await write(page, 'This is question four')
  await expect(answers(page, 'Answer to: question four.')).toBeVisible({ timeout: 60_000 })
  for (const [on, dollars] of [[theirs, 2], [page, null]] as const) {
    await expect(async () => {
      await on.reload()
      await info(on).click({ timeout: 20_000 })
      const counted = Number(await part(on).getAttribute('data-own-part', { timeout: 10_000 }))
      // the owner's first answer was given while the switch was off; it was counted all the same, so it is theirs too
      if (dollars === null) expect([1, 2]).toContain(Math.round(counted))
      else expect(counted).toBeCloseTo(dollars, 1)
    }).toPass({ timeout: 120_000 })
  }
  await shot(theirs, 'part-of-a-shared-chat')
  await context.close()
})
