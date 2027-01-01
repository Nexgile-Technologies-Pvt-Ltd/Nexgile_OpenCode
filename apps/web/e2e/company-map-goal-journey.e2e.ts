/**
 * USE-6 (#2470), as the walk of the epic USE (#2431) goes through it: one number of the company map that somebody watches, that starts a task, and that is the goal of a workstream, in a real
 * workspace. Everything is done on the pages, and nothing is written behind the back of the product.
 *
 * The number falls: the message says it, the task begins once and reads the value, the next round of the goal measures the same source, and the page of the number shows all of it.
 *
 * The page Goal with other ways to measure: workstream-goal.e2e.ts. The card on the page of the number, with each state of it: company-map-goals.e2e.ts. The clock, and a fall that is told once
 * however often a service is stopped: apps/platform-api/src/company-map/watched-numbers/__tests__.
 */
import type { Locator, Page } from '@playwright/test'
import { lastUserText } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { button, choose, deliveries, type Deliveries, limit, lookNow, openNumber, openPart, rows, says, TITLE, words } from './support/company-map-watched.ts'
import { shot, WIDE } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs } from './support/fixtures.ts'
import { GOAL_FLAG, goalAddress } from './support/goals.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { askedWith, doneAtOnce, makeTask, openTask, row, test } from './support/task-starts.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const TASK = 'Find out why'
let source: Deliveries | undefined
test.afterEach(async ({ page, startsWorkspace: { org } }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await setFlag(GOAL_FLAG, '--remove-allow-org', org.slug)
  await source?.close()
  source = undefined
})
const at = (page: Page, id: string): Locator => page.getByTestId(id)
const choice = (page: Page, key: string): Locator => at(page, 'goal-dialog').getByRole('radio', { name: en(`projectGoal.form.${key}`), exact: true })

test('a number falls: the message says it, a task begins once with the value, the goal of a workstream measures it, and the page of the number shows both', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(60_000)
  // the page of a task is there a moment before the platform heard of it from its workspace, and asks again
  consoleGuard.allow(/\/tasks\/[0-9a-z]+$/)
  const { org } = ws
  /** What the coordinator reads in each round of the goal. */
  const rounds: string[] = []
  ws.script((body) => {
    const text = lastUserText(body)
    if (askedBy(body) !== 'coordinator' || !/Round \d+ of the goal/.test(text)) return doneAtOnce(body)
    if (rounds.at(-1) !== text) rounds.push(text)
    return { content: 'I suggest to ask the people of the warehouse first.' }
  })
  await page.setViewportSize(WIDE)
  await signInAs(page, org.owner.email, '/account')
  await setFlag(GOAL_FLAG, '--enabled', 'true', '--allow-org', org.slug)
  source = await deliveries(page, org)
  const task = await makeTask(page, ws, TASK, 'Look into the deliveries: {{event.title}}.')

  // the watch: 19 of 20 were on time, which is not under 90, and a fall starts the task
  await openNumber(page, org)
  await limit(page).fill('90')
  await openPart(page, 'then')
  await choose(page, 'tasks', 'find', TASK)
  await button(page, 'save').click()
  await expect(rows(page)).toHaveAttribute('data-watch-state', 'new')
  await expect(says(rows(page), 'then')).toContainText(`“${TASK}”`)
  await lookNow(rows(page), 'fine')

  // the goal, with the number found by its name; a workspace that runs already hears of a switch with its next heartbeat, so the choice is there after at most half a minute
  await expect(async () => {
    await page.goto(goalAddress(ws, ws.route.split('/').at(-1)!))
    await at(page, 'goal-set').click()
    await expect(choice(page, 'command')).toBeVisible()
    await expect(choice(page, 'map')).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 180_000 })
  await at(page, 'goal-form-title').fill('Nearly all deliveries are on time')
  await choice(page, 'map').click()
  await expect(at(page, 'goal-form-command')).toHaveCount(0)
  await at(page, 'goal-form-number').click()
  await at(page, 'goal-number-find').fill('on time')
  await page.locator('[data-goal-number="on-time"]').click()
  await expect(at(page, 'goal-form-number')).toHaveText(TITLE)
  await expect(at(page, 'goal-form-unit')).toHaveValue('%')
  await at(page, 'goal-form-try').click()
  await expect(at(page, 'goal-form-tried')).toHaveText(`95% ${en('projectGoal.form.triedNumber')}`)
  await choice(page, 'over').click()
  await at(page, 'goal-form-target').fill('98')
  await shot(page, 'goal-of-map-form')
  await at(page, 'goal-form-save').click()
  await expect(at(page, 'goal-dialog')).toHaveCount(0)
  await expect(at(page, 'goal-how')).toContainText(`“${TITLE}”`)
  await expect(at(page, 'goal-now')).toHaveText('Now 95%. The goal is over 98%.', { timeout: 120_000 })
  await expect.poll(() => rounds.length, { timeout: 120_000 }).toBe(1)
  await shot(page, 'goal-of-map-page')
  const card = page.locator('[data-goal-card]')
  await openNumber(page, org)
  await expect(card.locator('[data-goal-value]')).toHaveText('95%')
  await expect(card.locator('[data-goal-target]')).toContainText('over 98%')
  await expect(card.locator('[data-goal-rights]')).toHaveText(words('goal.rights', { name: 'Olivia Owner' }))

  // half of the 400 of yesterday were late. Nobody was told before
  const inbox = async () => (await platformClient(page.request).call('me.notifications.list', { query: { orgId: org.id } })).items.filter(({ type }) => type === 'company_map.number_told')
  expect(await inbox()).toEqual([])
  expect(askedWith(ws, 'Look into the deliveries')).toEqual([])
  await source.yesterday(400, 200)
  await lookNow(rows(page), 'told')
  await expect(rows(page)).toContainText('50%')
  const [message, ...others] = await inbox()
  expect(others).toEqual([])
  for (const said of [TITLE, '50', '90']) expect(JSON.stringify(message)).toContain(said)

  // the task began once, and its run reads what fell
  await openTask(page, ws, task)
  await expect(row(page, 1)).toContainText(TITLE, { timeout: 60_000 })
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 120_000 })
  await expect(row(page, 2)).toHaveCount(0)
  const [run] = askedWith(ws, 'Look into the deliveries')
  for (const said of [TITLE, 'number/on-time', '50', '90', '95', 'ERP']) expect(run).toContain(said)
  await shot(page, 'goal-of-map-task')

  // the next round measures the fall over its own 7 days: 314 of 520 were on time. The page of the number says the same
  await page.goto(goalAddress(ws, ws.route.split('/').at(-1)!))
  await at(page, 'goal-round-now').click()
  await expect(at(page, 'goal-now')).toHaveText('Now 60.38%, −34.6 points since the beginning: not better. The goal is over 98%.', { timeout: 120_000 })
  await openNumber(page, org)
  await expect(card.locator('[data-goal-value]')).toHaveText('60.38%')
  await card.scrollIntoViewIfNeeded()
  await shot(page, 'goal-of-map-number')
})
