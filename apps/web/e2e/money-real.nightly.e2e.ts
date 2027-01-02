/**
 * The money that the app shows is the money that the provider takes (#2305, docs/cloud/budgets.md), with a real model in a real workspace container (`realModel`:
 * `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`; skipped without the key). Every call to the model goes through the test's own proxy, which keeps
 * what the provider says that it counted: an answer with tools, a helper agent, a thread, a summary of a chat, the name of a chat, and whatever else the product
 * asks a model beside them. Their sum is held against what the person reads on "What you used".
 *
 * - One that a person stops has no count of the provider. What is counted for it is near to what was sent and what had come.
 * - A budget of one dollar ends at one dollar: with prices so high that a few calls take it, one call more is the most that goes over it.
 */
import type { Page } from '@playwright/test'
import { budgetsOn } from './support/budgets.ts'
import { newChat, say } from './support/databases-page.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { startThreadsWithoutAsking } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { steady } from './support/waits.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces, onlySharedModels, shareModels } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await deleteWorkspaces(org)
})

/** A hundred times those of DeepSeek, so that a difference of one call is seen. US dollars for a million tokens. */
const PRICES = { inputPrice: 30, outputPrice: 120, cachedInputPrice: 0.6 }
type Counted = { input: number; cached: number; output: number }
/** About ten cents for each call of a chat, so that a dollar lasts for some of them. */
const DEAR_CACHE = { inputPrice: 4, outputPrice: 12, cachedInputPrice: 2 }
const usdOf = ({ input, cached, output }: Counted, prices = PRICES): number => ((input - cached) * prices.inputPrice + cached * prices.cachedInputPrice + output * prices.outputPrice) / 1e6
const FILES = {
  'README.md': '# The lamp shop\n\nA small shop for lamps. `prices.txt` has a price for each lamp, in euros.\n',
  'prices.txt': 'Moon 49\nSun 89\nStar 29\nComet 120\n',
}

const used = async (page: Page, org: TestOrg) => platformClient(page.request).call('budgets.use', { params: { orgId: org.id }, query: { period: 'day' } })
const works = (page: Page) => page.getByRole('button', { name: en('chat.stopResponse') })
/** The answer is there. What the agent asks the person before it does it is allowed. */
async function isDone(page: Page): Promise<void> {
  const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
  await expect(works(page).first()).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => {
    if (await allow.isVisible()) await allow.click({ timeout: 2_000 }).catch(() => {})
    return (await works(page).count()) + (await allow.count())
  }, { timeout: 300_000, intervals: [1_000], message: 'the agent is done' }).toBe(0)
}

test('@nightly what the app says that the work of a day cost is what the provider counted', async ({ page, org, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(1_500_000)
  allowFakeGithubFavicon(consoleGuard)
  await budgetsOn(org)
  await asOwner(org, (client) => client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', work: 'all', period: 'month', warnPercent: 80, amountUsd: 500 } }))
  await shareModels(org, realModel, { [realModel.model]: { contextWindow: realModel.contextWindow, ...PRICES } }, realModel.model)
  await createReadyWorkspace(page, org, { fakeGithub, model: realModel, guard: consoleGuard }, { name: 'lamp-shop', files: FILES })
  await onlySharedModels(page)
  const project = page.url()
  const { responses } = realModel.proxy
  const rows: string[] = []
  /** Waits until nothing asks the model any more, and says what came since `from`, by the provider and by the app. */
  const settled = async (from: number, before: number) => {
    let [calls, since] = [responses.length, Date.now()]
    await expect.poll(async () => {
      if (responses.length !== calls || realModel.proxy.requests.length !== responses.length) [calls, since] = [responses.length, Date.now()]
      return Date.now() - since > 40_000 && (await used(page, org)).onTheWayUsd === 0
    }, { timeout: 600_000, intervals: [2_000], message: 'every call is over and reported' }).toBe(true)
    const said = (await used(page, org)).usedUsd
    const own = responses.slice(from)
    return { calls: own.length, cut: own.filter(({ cut }) => cut), provider: own.reduce((sum, { usage }) => sum + (usage ? usdOf(usage) : 0), 0), app: said - before, said, count: responses.length }
  }
  let [count, said] = [0, 0]
  const step = async (name: string, work: () => Promise<void>, isCut = false) => {
    await work()
    const now = await settled(count, said)
    ;[count, said] = [now.count, now.said]
    rows.push(`${name}: ${now.calls} calls, the provider ${now.provider.toFixed(4)} dollars, the app ${now.app.toFixed(4)}`)
    console.log(rows.at(-1))
    if (isCut) return now
    expect.soft(now.cut, `${name}: no call was cut`).toEqual([])
    expect.soft(Math.abs(now.app - now.provider), `${name}: the app counts what the provider counts`).toBeLessThan(0.0002)
    return now
  }

  await step('a question with tools', async () => {
    await newChat(page, project)
    await say(page, 'Read README.md and prices.txt, and write the two cheapest lamps with their prices into a file named cheap.txt. Then say in one sentence what you did.')
    await isDone(page)
  })
  await step('a second question in the same chat', async () => {
    await say(page, 'Which lamp is the dearest? Answer in one short sentence.')
    await isDone(page)
  })
  await step('a helper agent', async () => {
    await newChat(page, project)
    await say(page, 'Start one sub-agent (a helper agent of your own, with the tool for it) that reads prices.txt and adds up all prices. Wait for it, then tell me only the sum that it found.')
    await isDone(page)
  })
  await step('a summary of the chat', async () => {
    const before = realModel.proxy.requests.length
    await say(page, '/compact')
    await expect.poll(() => realModel.proxy.requests.length, { timeout: 60_000, message: 'the model is asked for a summary' }).toBeGreaterThan(before)
    await expect(works(page)).toHaveCount(0, { timeout: 300_000 })
  })
  await startThreadsWithoutAsking(page, new URL(project).searchParams.get('route') ?? project)
  await step('a thread', async () => {
    await newChat(page, project)
    await say(page, 'Start one thread for this task, and do nothing of it yourself: "Add the lamp Planet with the price 59 to prices.txt and commit it on your branch. Open no pull request and do not push." Then say that it has started.')
    await isDone(page)
  })
  const stopped = await step('one that a person stops', async () => {
    await newChat(page, project)
    await say(page, 'Do not use any tool. Say hello in one word.')
    await isDone(page)
    await say(page, 'Do not use any tool. Write a story of two thousand words about a lamp that is afraid of the dark.')
    await expect(works(page).first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('paragraph').filter({ hasText: /lamp|dark|light/i }).nth(4), 'some of the story is there').toBeVisible({ timeout: 120_000 })
    await works(page).first().click()
    await expect(works(page)).toHaveCount(0, { timeout: 60_000 })
  }, true)
  expect.soft(stopped.cut.length, 'the provider was told to stop').toBeGreaterThan(0)
  const open = stopped.app - stopped.provider
  // one token for each piece that came, and what the chat had sent before, which the provider still had
  const came = stopped.cut.reduce((sum, { pieces }) => sum + pieces, 0)
  const near = (came * PRICES.outputPrice) / 1e6 + 0.04
  rows.push(`  stopped after ${stopped.cut.map(({ ms }) => `${Math.round(ms / 1000)} s`).join(', ')} and ${came} pieces: near ${near.toFixed(4)} dollars, counted ${open.toFixed(4)}`)
  expect.soft(open, 'what was stopped counts for what had come').toBeGreaterThan(near * 0.6)
  expect.soft(open, 'and not for much more').toBeLessThan(near * 1.6)
  for (const row of rows) test.info().annotations.push({ type: 'money', description: row })
  console.log(rows.join('\n'))
})

test('@nightly a budget of one dollar ends at one dollar', async ({ page, org, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(900_000)
  allowFakeGithubFavicon(consoleGuard)
  await budgetsOn(org)
  await asOwner(org, (client) => client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', work: 'all', period: 'month', warnPercent: 80, amountUsd: 1 } }))
  await shareModels(org, realModel, { [realModel.model]: { contextWindow: realModel.contextWindow, ...DEAR_CACHE } }, realModel.model)
  await createReadyWorkspace(page, org, { fakeGithub, model: realModel, guard: consoleGuard }, { name: 'lamp-shop', files: FILES })
  await onlySharedModels(page)
  const project = page.url()
  const ended = page.getByTestId('budget-end').first()
  let asked = 0
  for (; asked < 30 && !(await ended.isVisible()); asked++) {
    if (asked % 3 === 0) await newChat(page, project)
    await say(page, `Read README.md and prices.txt again, each with a call of its own, and tell me the price of the ${['Moon', 'Sun', 'Star'][asked % 3]} lamp. Then write forty words about it.`)
    await expect(works(page).or(ended).first()).toBeVisible({ timeout: 60_000 })
    await expect(works(page)).toHaveCount(0, { timeout: 300_000 })
    await steady(() => ended.isVisible(), 1_500)
  }
  await expect(ended, 'the chat says that the budget is at its end').toBeVisible()
  await expect.poll(async () => (await used(page, org)).onTheWayUsd, { timeout: 120_000, intervals: [2_000] }).toBe(0)
  const counted = realModel.proxy.responses.flatMap(({ usage }) => (usage ? [usdOf(usage, DEAR_CACHE)] : []))
  const [provider, app, dearest] = [counted.reduce((sum, usd) => sum + usd, 0), (await used(page, org)).usedUsd, Math.max(...counted)]
  const row = `after ${asked} questions and ${counted.length} calls: the provider ${provider.toFixed(4)} dollars, the app ${app.toFixed(4)}; the dearest call ${dearest.toFixed(4)}`
  test.info().annotations.push({ type: 'money', description: row })
  console.log(row)
  expect.soft(Math.abs(app - provider)).toBeLessThan(0.0002 + realModel.proxy.responses.filter(({ cut }) => cut).length * dearest)
  expect(provider, 'not before its end').toBeGreaterThan(0.5)
  expect(provider, 'and one call at most above it').toBeLessThan(1 + dearest)
})
