/**
 * Pinned answers of a project's tries (FLW-10) on the local stack, with a made-up Runtime. What a Runtime does with a pin is in
 * packages/agent-runtime/src/tries/__tests__ and apps/agent-runtime/test.
 *
 * - From a try to the next one: the answer of a step and that of a system are pinned, the form has both ticked, the order names them, the try
 *   says so, the picture has a mark, and a pin that is taken out is in no order.
 * - A pin of the person is nobody else's. One of the project is everybody's, a viewer only sees it. One that somebody took out meanwhile.
 * - A Runtime that is too old, a step at which the try begins, and a draft that changed.
 * - A phone (320 px), the keyboard, axe in both themes. Without its switch there is nothing of it.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { DECIDE, INVOICE, LETTER, READ_LETTER, stepOf, triesPath, tryArea, TryRuntime, value } from './support/tries.ts'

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

const NEW_ENOUGH = 5
const RESULT = { result: { state: 'done', output: value({ refundId: 'R-1' }), problem: null, costUsd: '0.0052', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:05.000Z' } }
const connect = (request: APIRequestContext, org: StudioOrg, more: object = {}) => TryRuntime.connect(request, org, 'Berlin', { areas: [tryArea()], link: NEW_ENOUGH, ...more })
const startTry = async (request: APIRequestContext, org: StudioOrg, project: { id: string }, runtime: TryRuntime, more: object = {}) =>
  (await platformClient(request).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], input: { invoiceId: 'INV-7', letter: LETTER }, ...more } })).tries[0]!
/** A try that is over, with an agent that asked a system, a read and a rule. */
async function overTry(request: APIRequestContext, org: StudioOrg, project: { id: string }, runtime: TryRuntime): Promise<string> {
  const { id } = await startTry(request, org, project, runtime)
  await runtime.take()
  await runtime.tell(id, { steps: [READ_LETTER, INVOICE, DECIDE], costUsd: '0.0052' })
  await runtime.end(id, RESULT)
  return id
}
const pinsOf = async (request: APIRequestContext, org: StudioOrg, project: { id: string }) => (await platformClient(request).call('studio.tryPins.list', { params: { orgId: org.id, projectId: project.id } })).pins
const pin = (request: APIRequestContext, org: StudioOrg, project: { id: string }, body: { tryId: string; step: string; read?: string; for: 'me' | 'project' }) => platformClient(request).call('studio.tryPins.add', { params: { orgId: org.id, projectId: project.id }, body })
async function asPerson(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email, path)
    await use(theirs)
  } finally {
    await context.close()
  }
}
const line = (page: Page, of: 'read' | 'step') => page.locator(`[data-try-pins] [data-pin-of="${of}"]`)
async function shot(page: Page, name: string): Promise<void> {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: before.width, height: 2_000 })
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  await page.setViewportSize(before)
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('an answer of a try is pinned, the next one has it, and without its pin it is asked again', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await connect(page.request, org)
  const first = await overTry(page.request, org, project, runtime)
  await page.goto(triesPath(org, project, { open: first }))

  // the step by the keyboard, for the person
  await stepOf(page, 'read-letter').getByRole('button').first().click()
  const step = page.locator('[data-pin-here="step:refund:read-letter"]')
  await expect(step).toContainText(en('studio.try.pins.aboutStep'))
  await step.locator('[data-pin-for="me"]').focus()
  await page.keyboard.press('Enter')
  await expect(step).toContainText(en('studio.try.pins.ofMe'))
  // the answer of the system that it asked, for everybody
  await page.locator('[data-try-tool="get-invoice"] summary').first().click()
  const read = page.locator('[data-pin-here="read:get-invoice"]').first()
  await read.locator('[data-pin-for="project"]').click()
  await expect(read).toContainText('Pinned for the project by ')
  await expectAccessible(page)
  await shot(page, 'pinned-at-the-step')
  expect((await pinsOf(page.request, org, project)).map((one) => [one.for, one.what.kind, one.output])).toEqual(expect.arrayContaining([
    ['me', 'step', { amount: '1200.00', reason: 'broken' }], ['project', 'read', { invoiceId: 'INV-7', amount: '1200.00', status: 'paid' }],
  ]))

  // the next try: both ticked, with the words of the answer
  await page.locator('[data-try-again]').click()
  await expect(line(page, 'read')).toContainText('“Read an invoice” always gives the answer of ')
  await expect(line(page, 'step')).toContainText('“Read the letter” always gives the answer of ')
  await expect(page.locator('[data-try-pins] input[type="checkbox"]:checked')).toHaveCount(2)
  await expect(page.locator('[data-try-pins]')).toContainText('Only tries know pinned answers. A release never has one.')
  await line(page, 'read').locator('summary').click()
  await expect(line(page, 'read')).toContainText('1,200.00')
  await expectAccessible(page)
  await shot(page, 'pins-in-the-form')
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'the pins at 320 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'pins-in-the-form-320')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('[data-start-try]').click()
  const [second] = await runtime.take()
  expect(second!.pins).toEqual({ steps: [{ step: 'read-letter', output: { amount: '1200.00', reason: 'broken' } }], reads: [{ read: 'get-invoice', output: { invoiceId: 'INV-7', amount: '1200.00', status: 'paid' } }] })
  await runtime.tell(second!.id, { steps: [{ ...READ_LETTER, state: 'pinned', models: [], tools: [], costUsd: '0' }, INVOICE, DECIDE] })
  await expect(stepOf(page, 'read-letter')).toHaveAttribute('data-step-state', 'pinned')
  await expect(stepOf(page, 'read-letter')).toContainText(en('studio.try.step.pinned'))
  await expect(page.getByText('2 answers in it were pinned.')).toBeVisible()
  await runtime.end(second!.id, RESULT)
  await expect(page.locator('[data-try-result="done"]')).toBeVisible()
  await shot(page, 'a-try-with-pins')

  // the picture of the workflow
  await page.goto(projectPath(org, project))
  const node = page.locator('[data-workflow-canvas] [data-step="read-letter"]')
  await expect(node).toContainText(en('studio.try.pins.mark'))
  await expect(page.locator('[data-workflow-canvas] [data-step="decide"]')).not.toContainText(en('studio.try.pins.mark'))
  await node.click()
  const about = page.locator('[data-pins-at-step]')
  await expect(about).toContainText('“Read the letter” always gives the answer of ')
  await expectAccessible(page)
  await shot(page, 'pins-in-the-picture')
  await about.locator('[data-take-out]').first().click()
  await expect.poll(async () => (await pinsOf(page.request, org, project)).length).toBe(1)

  // one that the person leaves out once stays pinned, and is not in the order
  await page.goto(triesPath(org, project))
  await expect(page.locator('[data-try-pins="1"]')).toBeVisible()
  await page.locator('[data-try-pins] input[type="checkbox"]').uncheck()
  await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
  await page.locator('[data-input-field="letter"]').fill(LETTER)
  await page.locator('[data-start-try]').click()
  const [third] = await runtime.take()
  expect(third!.pins).toBeUndefined()
  expect(await pinsOf(page.request, org, project)).toHaveLength(1)
})

test('one’s own pins are nobody else’s, those of the project are everybody’s, and one that is gone is not taken silently', async ({ page, browser, org, addMember, consoleGuard }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await connect(page.request, org)
  const first = await overTry(page.request, org, project, runtime)
  await pin(page.request, org, project, { tryId: first, step: 'read-letter', for: 'me' })
  await pin(page.request, org, project, { tryId: first, step: 'invoice', for: 'project' })
  await page.goto(triesPath(org, project, { again: first }))
  await expect(page.locator('[data-try-pins="2"]')).toBeVisible()
  // somebody takes one out while the form is open
  const [mine] = (await pinsOf(page.request, org, project)).filter((one) => one.for === 'me')
  await platformClient(page.request).call('studio.tryPins.delete', { params: { orgId: org.id, projectId: project.id, pinId: mine!.id } })
  consoleGuard.allow(/the server responded with a status of 4\d\d/)
  await page.locator('[data-start-try]').click()
  await expect(page.getByText(en('studio.try.pins.refused.gone'))).toBeVisible()
  await expect(page.locator('[data-try-pins="1"]')).toBeVisible()
  await page.locator('[data-start-try]').click()
  const [second] = await runtime.take()
  expect(second!.pins).toEqual({ steps: [{ step: 'invoice', output: expect.objectContaining({ status: 'paid' }) }], reads: [] })

  // another person: only that of the project. They pin their own, and it is theirs alone
  await pin(page.request, org, project, { tryId: first, step: 'read-letter', for: 'me' })
  await addMember(org, 'editor@acme.test', 'editor')
  await asPerson(browser, 'editor@acme.test', triesPath(org, project, { again: first }), async (theirs) => {
    await expect(theirs.locator('[data-try-pins="1"]')).toContainText('Pinned for the project by ')
    await pin(theirs.request, org, project, { tryId: first, step: 'decide', for: 'me' })
    expect((await pinsOf(theirs.request, org, project)).map(({ what }) => what.kind === 'step' && what.step).toSorted()).toEqual(['decide', 'invoice'])
  })
  expect((await pinsOf(page.request, org, project)).map(({ what }) => what.kind === 'step' && what.step).toSorted()).toEqual(['invoice', 'read-letter'])
  await addMember(org, 'viewer@acme.test', 'viewer')
  await asPerson(browser, 'viewer@acme.test', triesPath(org, project, { open: first }), async (theirs) => {
    await stepOf(theirs, 'invoice').getByRole('button').first().click()
    await expect(theirs.locator('[data-pin-here="step:refund:invoice"]')).toContainText('Pinned for the project by ')
    await expect(theirs.locator('[data-pin-for], [data-take-out]')).toHaveCount(0)
    await expectNoSeriousViolations(theirs)
    const refused = await theirs.request.post(`${stack.web}/api/v1/orgs/${org.id}/studio/projects/${project.id}/try-pins`, { data: { tryId: first, step: 'decide', for: 'me' }, failOnStatusCode: false })
    expect(refused.status()).toBe(403)
  })
})

test('an old Runtime, the step at which a try begins, and a project without the part', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await connect(page.request, org)
  const first = await overTry(page.request, org, project, runtime)
  await pin(page.request, org, project, { tryId: first, step: 'invoice', for: 'me' })
  await page.goto(triesPath(org, project, { again: first, step: 'invoice' }))
  await expect(page.locator('[data-pin-why="begins_here"]')).toHaveText(en('studio.try.pins.why.beginsHere'))
  await expect(page.locator('[data-try-pins] input[type="checkbox"]')).toHaveCount(0)

  runtime.link = 4
  await runtime.ask()
  await page.goto(triesPath(org, project, { again: first }))
  await expect(page.locator('[data-pins-too-old]')).toHaveText(en('studio.try.pins.tooOld'))
  await page.locator('[data-start-try]').click()
  expect((await runtime.take())[0]!.pins).toBeUndefined()

  await setGaps(page.request, org, 'flw', false)
  await page.goto(triesPath(org, project, { open: first }))
  await stepOf(page, 'read-letter').getByRole('button').first().click()
  await expect(stepOf(page, 'read-letter').locator('[data-step-details]')).toBeVisible()
  await expect(page.locator('[data-pin-here]')).toHaveCount(0)
})
