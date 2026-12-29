/**
 * A step that plans its own work and shares it out (FLW-7, docs/agents/plans.md) in Studio, on the local stack, with a made-up Runtime.
 *
 * - Its card has the two limits, and before the first try what has to come out. After a try it has the newest plan, the same in the list on a phone,
 *   while it grows and when it is done, and the picture does not move.
 * - The side page and the view of the try have the whole plan with the reason of the planner.
 * - A new one from the "+", with its limits and a person who looks at the plan first, all in the file.
 * - Without the switch none is offered, no try is read, and what the package has stays.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import type { TryPlan } from '@nexgile/agent-spec/studio-link'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { triesPath, TryRuntime, value, type ToldStep } from './support/tries.ts'

const FLOW = 'workflows/offer.yaml'
const FILES = example('parts-offer')
const INPUT = { number: 'A-1', request: 'Please offer 40 parts.' }
const BEGAN = '2026-12-28T08:12:00.000Z'

type Jobs = TryPlan['jobs']
const PRICES = { id: 'prices', title: 'Prices of 40 lines', state: 'done', workers: 3 } as const
const DAYS = { id: 'days', title: 'Delivery days of 2 plants', state: 'done', workers: 2 } as const
const DISCOUNT = { id: 'discount', title: 'Rules for the discount <b>& more</b>', state: 'works', workers: 1 } as const
const planned = (jobs: Jobs, more: Partial<TryPlan> = {}, step: Partial<ToldStep> = {}): ToldStep => ({
  key: 'work-out', kind: 'plan', state: 'running', startedAt: BEGAN, input: value({ request: INPUT.request }),
  plan: { version: 2, madeAt: BEGAN, changed: 1, why: 'The customer asked for a discount too.', isOver: false, jobs, more: 0, ...more }, ...step,
})
const DONE = planned([PRICES, DAYS, { ...DISCOUNT, state: 'done' }], { version: 3, isOver: true }, {
  state: 'done', endedAt: '2026-12-28T08:15:00.000Z',
  output: value({ result: { lines: [{ part: 'P-20', pieces: 2, price: '4.50' }] }, complete: true, missing: [], stopped: 'enough', rounds: 3, jobs: [] }),
})

async function startTry(request: APIRequestContext, org: StudioOrg, project: { id: string }, runtime: TryRuntime): Promise<{ order: string; tryId: string }> {
  const { tries: [started] } = await platformClient(request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id },
    body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'offer' }, models: [null], input: INPUT },
  })
  const [order] = await runtime.take()
  return { order: order!.id, tryId: started!.id }
}
const over = (state: 'done' | 'failed') => ({ result: { state, output: value({}), problem: null, costUsd: '0', startedAt: BEGAN, endedAt: '2026-12-28T08:16:00.000Z' } })

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const card = (page: Page, id = 'work-out') => page.locator(`[data-step="${id}"]`)
const onCard = (page: Page) => card(page).locator('[data-plan-job]')
const box = (page: Page) => page.locator('[data-plan]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('the card says how much the step may use, and after a try how its plan stands; the side page and the try have all of it', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Offer for a large order', FILES)
  const path = projectPath(org, project, { workflow: 'offer' })
  await page.goto(path)
  await expect(card(page)).toContainText(en('studio.canvas.kind.plan'))
  await expect(card(page)).toContainText('at most 40 workers')
  await expect(card(page)).toContainText(/at most (EUR|€)\s?2\.00/)
  await expect(card(page)).toContainText('Work out one offer with a line for each part of the request.')
  await expect(onCard(page)).toHaveCount(0)
  const before = await card(page).boundingBox()

  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { link: 9 })
  const { order, tryId } = await startTry(page.request, org, project, runtime)

  await test.step('in the view of the try the plan grows', async () => {
    await page.goto(triesPath(org, project, { open: tryId }))
    await runtime.tell(order, { steps: [planned([PRICES], { version: 1, changed: 0, why: 'There are 40 lines.' })] })
    await expect(box(page)).toContainText('There are 40 lines.')
    await expect(box(page).locator('[data-plan-job="prices"]')).toHaveText(/Prices of 40 lines.*done · 3 workers/)
    await runtime.tell(order, { steps: [planned([PRICES, DAYS, DISCOUNT])] })
    await expect(box(page).locator('[data-plan-job]')).toHaveCount(4)
    await expect(box(page).locator('[data-plan-job="discount"]')).toHaveText(/Rules for the discount <b>& more<\/b>.*at work · 1 worker/)
    await expect(box(page).locator('[data-plan-job=""]')).toHaveText(/Put it together.*waits/)
    await expect(box(page)).toContainText('changed once')
    await expectAccessible(page)
    await shot(page, 'try')
  })

  await test.step('on the card, and nothing else of the picture moves', async () => {
    await runtime.end(order, over('failed'))
    await page.goto(path)
    await expect(onCard(page)).toHaveCount(4)
    await expect(onCard(page).first()).toHaveText(/Prices of 40 lines.*3 workers/)
    await expect(onCard(page).last()).toHaveText(/Put it together/)
    await expect(card(page)).toContainText(/In the newest try: Plan ?made .* · changed once/)
    expect(await card(page).boundingBox()).toEqual(before)
    await expectAccessible(page)
    await shot(page, 'canvas')
  })

  await test.step('the whole plan beside the picture, with the keyboard', async () => {
    await card(page).focus()
    await page.keyboard.press('Enter')
    await expect(box(page)).toContainText('The customer asked for a discount too.')
    await expect(box(page)).toContainText('The plan is in the record. Workers may only use the tools of this step.')
    await expect(box(page).locator('[data-plan-job="days"]')).toHaveText(/Delivery days of 2 plants.*done · 2 workers/)
    await expect(page.locator('[data-to-last-try]')).toHaveAttribute('href', new RegExp(`/try\\?open=${tryId}$`))
    await expectAccessible(page)
    await shot(page, 'side')
    // a smaller screen, and twice the size on it
    for (const width of [1280, 720]) {
      await page.setViewportSize({ width, height: width === 720 ? 450 : 800 })
      await expect(box(page)).toContainText('The customer asked for a discount too.')
      await expectNoSidewaysScroll(page, `the page beside the picture at ${width} pixels`)
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
  })

  await test.step('a newer try that came to its end takes the place of the one before', async () => {
    const next = await startTry(page.request, org, project, runtime)
    await runtime.tell(next.order, { steps: [DONE] })
    await runtime.end(next.order, over('done'))
    await page.goto(path)
    await expect(card(page).locator('[data-job-state="done"]')).toHaveCount(4)
    // the closed card of the step in the try has one line about it
    await page.goto(triesPath(org, project, { open: next.tryId }))
    await expect(page.locator('[data-try-step="work-out"] [data-step-line]')).toHaveText('3 parts · 6 workers · changed once')
  })

  await test.step('the list on a phone says the same', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(path)
    await expect(onCard(page)).toHaveCount(4)
    await expect(card(page)).toContainText('at most 40 workers')
    await expectNoSidewaysScroll(page, 'the list with a plan')
    await expectNoSeriousViolations(page)
    await shot(page, 'phone')
    await page.setViewportSize({ width: 1440, height: 1000 })
  })

  await test.step('without the switch there is nothing of it, no try is read, and the step stays', async () => {
    await setGaps(page.request, org, 'flw', false)
    const asked: string[] = []
    page.on('request', (request) => { if (/\/tries(\?|$)/.test(request.url())) asked.push(request.url()) })
    await page.goto(path)
    await expect(card(page)).toContainText('8 workers at once, at most 40 in all')
    await page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/studio/projects/${project.id}`))
    await expect(onCard(page)).toHaveCount(0)
    expect(asked).toEqual([])
    await page.locator('[data-insert="after:work-out"]').click()
    const fresh = page.locator('[data-new-step]')
    await expect(fresh.getByText(en('studio.canvas.kind.agent'), { exact: true })).toBeVisible()
    await expect(fresh.getByText(en('studio.canvas.kind.plan'), { exact: true })).toHaveCount(0)
    await setGaps(page.request, org, 'flw', true)
  })
})

test('a new step that plans its own work: what has to be there is asked for, and its limits stand in the file', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Offers', FILES)
  await page.goto(projectPath(org, project, { workflow: 'offer' }))
  await page.locator('[data-insert="after:work-out"]').click()
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en('studio.canvas.kind.plan'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Look for the risks')
  await fresh.locator('[data-add-step]').click()
  const form = page.locator('[data-step-form][data-step-details="look-for-the-risks"]')
  const field = (path: string) => form.locator(`[data-field="${path}"]`)
  for (const name of ['agent', 'goal', 'at_once', 'max', 'budget']) await expect(field(name), name).toContainText(en('studio.form.isMissing'))
  await field('agent').locator('select').first().selectOption('offer-writer')
  await field('goal').getByRole('textbox').fill('Say what can go wrong with this offer.')
  const type = async (path: string, words: string) => {
    await field(path).getByRole('textbox').fill(words)
    await page.keyboard.press('Enter')
  }
  const more = (path: string, name: string) => (path === '' ? form : field(path)).locator(`[data-more-field="${name}"]`).first().click()
  await type('at_once', '4')
  await type('max', '12')
  await type('budget.money.amount', '1.50')
  await type('budget.money.currency', 'EUR')
  await expect(field('budget')).not.toContainText(en('studio.form.isMissing'))
  await more('', 'tools')
  await field('tools').locator('[data-add]').click()
  await field('tools').locator('select').first().selectOption('read:get-part')
  await type('with.request', '${input.request}')
  // what one worker may use up
  await more('', 'worker')
  await more('worker', 'max_model_calls')
  await type('worker.max_model_calls', '5')
  // a person looks at the plan first
  await more('', 'approval')
  for (const name of ['approval.to', 'approval.deadline']) await expect(field(name), name).toContainText(en('studio.form.isMissing'))
  await type('approval.to', 'role:sales-lead')
  await type('approval.deadline', '4h')
  await expect(card(page, 'look-for-the-risks')).toContainText('at most 12 workers')
  await expect(card(page, 'look-for-the-risks')).toContainText(/at most (EUR|€)\s?1\.50/)
  await expect(card(page, 'look-for-the-risks')).toContainText('Say what can go wrong with this offer.')
  await expectAccessible(page)
  await shot(page, 'form')
  // all of it is in the file, and nothing that the person did not say
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(FLOW)).toContain('deadline: 4h')
  const written = (await filesOf(page, org, project)).files.get(FLOW)!
  const step = written.slice(written.indexOf('  - id: look-for-the-risks'), written.indexOf('  # a program adds up'))
  for (const line of ['kind: plan', 'agent: offer-writer', 'goal: Say what can go wrong with this offer.', 'at_once: 4', 'max: 12', 'worker: { max_model_calls: 5 }', 'approval: { to: role:sales-lead, deadline: 4h }']) expect(step).toContain(line)
  expect(step).toMatch(/tools:\s*(\[ ?|- )read:get-part/)
  expect(step).toMatch(/money: \{ amount: "1\.50", currency: EUR \}/)
  expect(step).toContain('request: ${input.request}')
  expect(step).not.toMatch(/rounds|timeout|stand_in|give_up|on_failure/)
  await expect(page.getByText(/to repair/)).toHaveCount(0)
})
