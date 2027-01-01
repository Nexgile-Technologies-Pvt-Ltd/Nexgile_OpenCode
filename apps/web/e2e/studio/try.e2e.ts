/**
 * "Try it" of a project (STU-10) on the local stack, with a made-up Runtime that signs its requests as the real one does. The real Runtime
 * and its refusals are in apps/platform-api/src/studio/tries/__tests__/real-tries.integration.ts.
 *
 * - From the form to the result: each step as it comes, "go on now" for a wait of two days, an approval marked as a test, the cost, and a
 *   test case made of it.
 * - A question of the package, a no with its reason, and another start from a step with another input. A test case of a try that began in the
 *   middle. Several letters at the same time.
 * - An agent that reads a file, which no try takes. Up to four models side by side. Stopped from the page. An input of 5 MB. A newer version while it runs.
 * - No Runtime, one that is too old or away, one that refuses; two people with one try; a viewer; another organisation.
 * - Somebody without a Runtime, in the test Runtime of ours: the real program, a scripted model and a made-up finance system. There, too, an
 *   agent whose helper needs an approval.
 * - A phone (320 px), the keyboard, axe in both themes, reload and back.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signedInRequestContext, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { example, makeProject, runnableExample } from './support/projects.ts'
import { ALL_ON, leaveStudio, expectNoSidewaysScroll, openStudio, type StudioOrg } from './support/studio.ts'
import { startTestRuntime } from './support/test-runtime.ts'
import { ASK, BOOK, BOOKED, column, DECIDE, FOUR_MODELS, INVOICE, LETTER, READ_LETTER, REAL_AREA, refundWithPause, REST, stepOf, triesPath, tryArea, TryRuntime, value, withClerk } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/** The window of a project scrolls by itself, so a picture of all of it needs a tall browser. */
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
const field = (page: Page, id: string) => page.locator(`[data-input-field="${id}"]`)
const startButton = (page: Page) => page.locator('[data-start-try]')
const ready = (page: Page) => page.locator('[data-try-view="all"] [data-ready], [data-try-view="again"] [data-ready]')
async function fill(page: Page): Promise<void> {
  await field(page, 'invoiceId').fill('INV-7')
  await field(page, 'letter').fill(LETTER)
}
/** One without the page. */
const startTry = async (request: APIRequestContext, org: StudioOrg, project: { id: string }, runtime: TryRuntime, more: object = {}) =>
  (await platformClient(request).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], input: { invoiceId: 'INV-7', letter: LETTER }, ...more } })).tries
const result = (more: object = {}) => ({ result: { state: 'done', output: value({ refundId: 'R-1' }), problem: null, costUsd: '0.0052', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:09.000Z', ...more } })

test('from the form to the result, step by step, and a test case of it', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', refundWithPause())
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin 柏林')
  await page.goto(triesPath(org, project))
  await expect(ready(page)).toBeVisible()
  await expect(page.locator('[data-no-tries]')).toBeVisible()
  // the page says what becomes of what is typed in
  await expect(page.locator('[data-try-days]')).toContainText('deleted after 30 days')
  await expectAccessible(page)
  await shot(page, 'form')

  // Nothing filled in: the first field that is missing has the focus
  await startButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(field(page, 'invoiceId')).toBeFocused()
  await expect(page.getByText(en('studio.try.input.missing'))).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await field(page, 'invoiceId').fill('x'.repeat(41))
  await field(page, 'letter').fill(LETTER)
  await startButton(page).click()
  await expect(field(page, 'invoiceId')).toBeFocused()
  await expect(field(page, 'invoiceId')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText(en('studio.try.input.missing'))).toHaveCount(0)
  await field(page, 'invoiceId').fill('INV-7')
  // twice by mistake, and still one try
  await startButton(page).dblclick()
  await expect(page.locator('[data-try-state="waiting"]')).toBeVisible()
  await expect(page.locator('[data-try-now]')).toContainText('Berlin 柏林 takes it')
  await expect(page.getByRole('heading', { name: 'Try of “Refund a customer”' })).toBeFocused()

  const orders = await runtime.take()
  expect(orders).toEqual([expect.objectContaining({ area: 'try-out', start: { workflow: 'refund' }, input: { invoiceId: 'INV-7', letter: LETTER } })])
  const { id } = orders[0]!
  await expect(page).toHaveURL(`${stack.web}${triesPath(org, project, { open: id })}`)
  await runtime.tell(id, { steps: [{ ...READ_LETTER, state: 'running', endedAt: null, output: null, costUsd: '0' }] })
  await expect(stepOf(page, 'read-letter')).toHaveAttribute('data-step-state', 'running')
  await expect(stepOf(page, 'read-letter')).toContainText('مرحبا 👋')

  // A wait of two days: the person goes on now
  await runtime.tell(id, { steps: [READ_LETTER, INVOICE, DECIDE, REST], costUsd: '0.0031' })
  await expect(page.locator('[data-try-now]')).toHaveText('“Wait two days” waits. You can go on now.')
  await expect(stepOf(page, 'read-letter').locator('[data-step-line]')).toContainText('1,200.00')
  await stepOf(page, 'decide').getByRole('button').click()
  await expect(stepOf(page, 'decide').locator('[data-step-rule="refund-allowed"]')).toHaveText('The rule “When a refund is allowed” decided, by its row “paid”.')
  await shot(page, 'waits')
  await stepOf(page, 'rest').locator('[data-go-on]').click()
  await expect(stepOf(page, 'rest').locator('[data-go-on]')).toBeDisabled()
  expect(await runtime.hear(id, 1, { steps: [{ ...REST, state: 'done', endedAt: '2026-12-25T10:00:04.000Z', waits: null }, BOOK] })).toEqual({ do: 'go_on', step: 'rest' })

  // The approval is part of the test, and says so
  const ask = page.locator('[data-try-ask="ask-1"]')
  await expect(ask.locator('[data-marked-test]')).toHaveText(en('studio.try.ask.test'))
  await expect(ask).toContainText('EUR 1,200.00')
  await expect(ask).toContainText('In a real run this goes to finance-lead')
  await expect(page.locator('[data-try-now]')).toHaveText('“Book the refund” waits for your answer.')
  await expectAccessible(page)
  await shot(page, 'approval')
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'a try at 320 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'approval-320')
  await page.setViewportSize({ width: 1280, height: 800 })
  await ask.locator('[data-say-yes]').click()
  await expect(ask).toContainText(en('studio.try.ask.sent'))
  expect(await runtime.hear(id, 2, { steps: BOOKED, costUsd: '0.0052' })).toEqual({ do: 'decide', ask: 'ask-1', answer: 'yes', reason: null })
  await runtime.end(id, result())

  const end = page.locator('[data-try-result="done"]')
  await expect(end).toContainText('R-1')
  await expect(page.locator('[data-try-cost]')).toHaveText('$0.0052')
  await expect(page.locator('[data-stop-try]')).toHaveCount(0)
  await expect(page.locator('[data-proves-nothing]')).toContainText('One try proves nothing.')
  await expect(page.locator('[data-try-gone]')).toContainText('deleted after 30 days, on ')
  await expectAccessible(page)
  await shot(page, 'result')
  await page.reload()
  await expect(page.locator('[data-try-steps="6"]')).toBeVisible()

  // The list has it, and back leads to it
  await page.locator('[data-try-back]').click()
  await expect(page.locator(`[data-try-line="${id}"]`)).toHaveAttribute('data-try-state', 'done')
  await expect(page.locator('[data-try-line]')).toHaveCount(1)
  await expect(page.getByRole('heading', { name: en('studio.try.start.title') })).toBeFocused()
  await page.goBack()
  await expect(end).toBeVisible()

  // A test case of it, which the package can read
  await page.locator('[data-make-test]').click()
  const dialog = page.locator('[data-settings-dialog="studio-try-test"]')
  await dialog.getByLabel(en('studio.try.test.name')).fill('')
  await expect(dialog.getByText(en('studio.try.test.nameMissing'))).toBeVisible()
  await dialog.getByLabel(en('studio.try.test.name')).fill('Lampe kam kaputt an: Rückzahlung')
  await expect(dialog.locator('[data-test-path]')).toHaveText('tests/lampe-kam-kaputt-an-ruckzahlung.yaml')
  await expectAccessible(page)
  await shot(page, 'test-case')
  await dialog.locator('[data-save-test]').click()
  await expect(page).toHaveURL(/\/code\?file=tests%2Flampe-kam-kaputt-an-ruckzahlung\.yaml$/)
  await expect(page.getByText('# Made from a try in Studio.')).toBeVisible()
  const pack = await platformClient(page.request).call('studio.versions.package', { params: { orgId: org.id, projectId: project.id, version: 2 } })
  const made = pack.files.find(({ path }) => path.startsWith('tests/lampe'))!.content
  for (const part of ['workflow: refund', 'invoiceId: INV-7', 'answer: "yes"', 'result: booked', 'action: book-refund']) expect(made).toContain(part)
})

test('a question, a no with its reason, and again from a step with another input', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  const [first] = await startTry(page.request, org, project, runtime)
  await runtime.take()
  const question = {
    ...ASK, id: 'ask-2', title: 'Ask finance what to do',
    about: { kind: 'question' as const, text: 'The refund was not booked. What happens now?', form: { type: 'object', properties: { note: { type: 'string', title: 'What happens now?', maxLength: 1_000 }, again: { type: 'boolean', title: 'Try it again?' } }, required: ['note', 'again'] }, details: {} },
  }
  await runtime.tell(first!.id, { steps: [READ_LETTER, INVOICE, DECIDE, BOOK] })
  await page.goto(triesPath(org, project, { open: first!.id }))

  // A no by the keyboard, first without a reason
  await page.locator('[data-say-no]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-no-reason]')).toBeFocused()
  await page.locator('[data-send-no]').click()
  await expect(page.getByText(en('studio.try.ask.reasonMissing')).first()).toBeVisible()
  await expect(page.locator('[data-no-reason]')).toBeFocused()
  await page.locator('[data-no-reason]').fill('Zu viel <b>Geld</b> 💶')
  await page.locator('[data-send-no]').click()
  expect(await runtime.hear(first!.id, 1, {
    steps: [{ ...BOOK, state: 'failed', endedAt: '2026-12-25T10:00:03.000Z', asks: [{ ...ASK, state: 'refused' }], problem: { code: 'refused', message: 'Somebody said no: Zu viel <b>Geld</b> 💶' } }, { key: 'ask-finance', kind: 'ask', state: 'waiting', asks: [question] }],
  })).toEqual({ do: 'decide', ask: 'ask-1', answer: 'no', reason: 'Zu viel <b>Geld</b> 💶' })
  await expect(stepOf(page, 'book').locator('[data-step-problem]')).toContainText('Zu viel <b>Geld</b> 💶')

  // An answer that the Runtime does not take, and one that it takes
  const form = page.locator('[data-try-question]')
  await form.locator('[data-answer-field="note"] textarea').fill('We book it by hand.')
  await expectAccessible(page)
  await shot(page, 'question')
  await form.locator('[data-send-answer]').click()
  expect(await runtime.hear(first!.id, 2, { problem: '"Try it again?" is missing.' })).toEqual({ do: 'answer', ask: 'ask-2', answer: { note: 'We book it by hand.' } })
  await expect(page.locator('[data-said-problem]')).toHaveText('"Try it again?" is missing.')
  await expect(form.locator('[data-answer-field="note"] textarea')).toHaveValue('We book it by hand.')
  await form.getByLabel(en('studio.tests.value.no'), { exact: true }).check()
  await form.locator('[data-send-answer]').click()
  expect(await runtime.hear(first!.id, 3, { steps: [{ key: 'ask-finance', kind: 'ask', state: 'done', endedAt: '2026-12-25T10:00:05.000Z', asks: [{ ...question, state: 'answered' }], output: value({ note: 'We book it by hand.', again: false }) }] })).toEqual({ do: 'answer', ask: 'ask-2', answer: { note: 'We book it by hand.', again: false } })
  await runtime.end(first!.id, result({ state: 'failed', output: null, problem: { code: 'refused', message: 'Somebody said no.', step: 'book' } }))
  await expect(page.locator('[data-try-result="failed"]')).toContainText('“Book the refund” failed: Somebody said no.')

  // Again from the rule, with a smaller amount. A step inside of a branch has no such link
  await expect(stepOf(page, 'book').locator('[data-again-from]')).toHaveCount(0)
  await stepOf(page, 'decide').getByRole('button').click()
  await page.locator('[data-again-from="decide"]').click()
  await expect(page.getByRole('heading', { name: 'Try again from “Is the refund allowed?”' })).toBeFocused()
  await expect(field(page, 'amount')).toHaveValue('1200.00')
  await expect(page.locator('[data-try-what]')).toBeDisabled()
  await field(page, 'amount').fill('a lot')
  await startButton(page).click()
  await expect(field(page, 'amount')).toBeFocused()
  // five thousand, or five: nobody but the person knows
  await field(page, 'amount').fill('5.000')
  await startButton(page).click()
  await expect(page.getByText('"5.000" can mean 5.0000 or 5000. Write one of the two.')).toBeVisible()
  await field(page, 'amount').fill('120,00 $')
  await startButton(page).click()
  await expect(page.getByText('"120,00 $" is in $, and this field is in EUR.')).toBeVisible()
  // what was understood stands there as soon as the person goes on
  await field(page, 'amount').fill('120,00\u00a0€')
  await field(page, 'amount').blur()
  await expect(field(page, 'amount')).toHaveValue('120.00')
  await expectAccessible(page)
  await shot(page, 'again-from')
  await startButton(page).click()
  const [second] = await runtime.take()
  expect(second).toMatchObject({ from: { order: first!.id, step: 'decide', input: { amount: '120.00', status: 'paid' } } })
  await runtime.tell(second!.id, { steps: [{ ...READ_LETTER, state: 'taken_over' }, { ...INVOICE, state: 'taken_over' }, { ...DECIDE, state: 'running', endedAt: null }] })
  await expect(stepOf(page, 'read-letter')).toHaveAttribute('data-step-state', 'taken_over')
  await expect(page.locator('[data-try-from]')).toContainText('It began at the step “Is the refund allowed?”.')
  await page.locator('[data-try-before]').click()
  await expect(page).toHaveURL(`${stack.web}${triesPath(org, project, { open: first!.id })}`)
  await expect(page.locator('[data-try-result="failed"]')).toBeVisible()

  // Everything again: the input of the earlier try is there
  await page.locator('[data-try-again]').click()
  await expect(field(page, 'letter')).toHaveValue(LETTER)
  await expect(page.getByRole('heading', { name: en('studio.try.start.again') })).toBeFocused()
})

test('a test case of a try that went on in the middle has the answers from before, and says so when they are gone', async ({ page, org, consoleGuard }) => {
  const first = { id: 'is-it-right', title: 'Is the letter right?', kind: 'ask', to: 'role:finance-lead', question: 'Is the letter right?', form: [{ id: 'note', label: 'Note', kind: 'text', required: true, max_length: 200 }], deadline: '48h' }
  const files = example('refund').map((file) => (file.path === 'workflows/refund.yaml' ? { ...file, content: file.content.replace('  - id: allowed\n', `  - ${JSON.stringify(first)}\n\n  - id: allowed\n`) } : file))
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  const [before] = await startTry(page.request, org, project, runtime)
  await runtime.take()
  const question = { ...ASK, id: 'ask-0', title: first.title, about: { kind: 'question' as const, text: first.question, form: { type: 'object', properties: { note: { type: 'string', title: 'Note', maxLength: 200 } }, required: ['note'] }, details: {} } }
  const asked = { key: 'is-it-right', kind: 'ask' as const, asks: [question] }
  await runtime.tell(before!.id, { steps: [READ_LETTER, INVOICE, DECIDE, { ...asked, state: 'waiting' }] })
  await page.goto(triesPath(org, project, { open: before!.id }))
  await page.locator('[data-answer-field="note"] textarea').fill('Yes, the lamp is broken.')
  await page.locator('[data-send-answer]').click()
  const answered = { ...asked, state: 'done' as const, endedAt: '2026-12-25T10:00:02.700Z', asks: [{ ...question, state: 'answered' as const }], output: value({ note: 'Yes, the lamp is broken.' }) }
  await runtime.hear(before!.id, 1, { steps: [answered, { key: 'allowed', kind: 'choose', state: 'failed', problem: { code: 'NO_NETWORK', message: 'No network.' } }] })
  await runtime.end(before!.id, result({ state: 'failed', output: null, problem: { code: 'NO_NETWORK', message: 'No network.', step: 'allowed' } }))

  const { tries: [second] } = await platformClient(page.request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id },
    body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], from: { tryId: before!.id, step: 'allowed' } },
  })
  await runtime.take()
  await runtime.tell(second!.id, { steps: [...[READ_LETTER, INVOICE, DECIDE, { ...answered, asks: [] }].map((step) => ({ ...step, tools: [], state: 'taken_over' as const })), { key: 'allowed', kind: 'choose', state: 'running' }, BOOK] })
  await page.goto(triesPath(org, project, { open: second!.id }))
  await page.locator('[data-say-yes]').click()
  await runtime.hear(second!.id, 1, { steps: BOOKED })
  await runtime.end(second!.id, result())
  await expect(page.locator('[data-try-result="done"]')).toBeVisible()

  const dialog = page.locator('[data-settings-dialog="studio-try-test"]')
  const text = dialog.locator('[data-test-path] + pre')
  await page.locator('[data-make-test]').click()
  await expect(dialog.locator('[data-from-middle="whole"]')).toContainText('This try began at “Allowed or not”.')
  await expect(text).toContainText('step: is-it-right')
  for (const part of ['note: Yes, the lamp is broken.', 'step: book', 'result: booked']) await expect(text).toContainText(part)
  await expectAccessible(page)
  await shot(page, 'test-from-middle')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // without the try before it, the page says what is missing
  consoleGuard.allow(/the server responded with a status of 404/)
  await page.route(`**/tries/${before!.id}*`, (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'It is not there.' } } }))
  await page.locator('[data-make-test]').click()
  await expect(dialog.locator('[data-from-middle="gone"]')).toContainText('the try before it is not there any more')
  await expect(text).toContainText('step: book')
  await expect(text).not.toContainText('is-it-right')
})

test('an agent that reads a file: its field says that a try takes none, and the test case gives the words as a file', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund').map((file) => ({ ...file, content: file.content.replace('letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file, title: The letter }') })))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await page.locator('[data-try-what]').selectOption({ label: 'Reads the letter of the customer' })
  await expect(field(page, 'letter')).toHaveAccessibleDescription(en(ALL_ON ? 'studio.files.notInArea' : 'studio.try.input.noFile'))
  await fill(page)
  await expectAccessible(page)
  await shot(page, 'file-in-input')
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'the field for a file at 320 px')
  await page.setViewportSize({ width: 1280, height: 800 })
  await startButton(page).click()
  await expect(page.locator('[data-try-state="waiting"]')).toBeVisible()
  const [order] = await runtime.take()
  expect(order).toMatchObject({ start: { agent: 'letter-reader' }, input: { invoiceId: 'INV-7', letter: LETTER } })
  await runtime.end(order!.id, result({ output: value({ amount: '1200.00', reason: 'broken' }) }))
  await page.locator('[data-make-test]').click()
  const dialog = page.locator('[data-settings-dialog="studio-try-test"]')
  await expect(dialog.locator('pre')).toContainText('name: letter.txt')
  await expect(dialog.locator('pre')).toContainText(LETTER)
  await dialog.getByLabel(en('studio.try.test.name')).fill('A letter as a file')
  await dialog.locator('[data-save-test]').click()
  await expect(page).toHaveURL(/\/code\?file=tests%2Fa-letter-as-a-file\.yaml$/)
  // the check of the package has nothing to say about it
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-code-findings', '0 0')
})

test('letters that are worked on at the same time: each with its own steps below it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Letters of a day', runnableExample('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  const letters = [1, 2, 3].map((number) => ({ letterId: `letter-${number}`, customerId: 'cus-1', letter: LETTER }))
  const [one] = await startTry(page.request, org, project, runtime, { start: { kind: 'workflow', id: 'letters-of-a-day' }, input: { day: '2026-12-01', letters } })
  await runtime.take()
  await page.goto(triesPath(org, project, { open: one!.id }))
  const at = (key: string, state: 'running' | 'done' = 'running') => ({ key, state, kind: key.includes('>') ? 'agent' as const : key === 'letters' ? 'each' as const : 'workflow' as const, ...(state === 'done' && { endedAt: '2026-12-25T10:00:02.500Z' }) })
  const shown = () => page.locator('[data-try-step]').evaluateAll((all) => all.map((step) => step.getAttribute('data-try-step')))
  await runtime.tell(one!.id, { steps: [at('letters'), at('one-letter/1'), at('one-letter/2')], costUsd: '0' })
  await expect.poll(shown).toEqual(['letters', 'one-letter/1', 'one-letter/2'])
  // the third begins, and only then the first two go on: the second is faster
  await runtime.tell(one!.id, { steps: [at('one-letter/3'), at('one-letter/2>read-letter', 'done'), at('one-letter/1>read-letter'), at('one-letter/2>decide'), at('one-letter/3>read-letter')], costUsd: '0.0031' })
  const all = ['letters', 'one-letter/1', 'one-letter/1>read-letter', 'one-letter/2', 'one-letter/2>read-letter', 'one-letter/2>decide', 'one-letter/3', 'one-letter/3>read-letter']
  await expect.poll(shown).toEqual(all)
  await expect(page.locator('[data-try-cost]')).toHaveText('$0.0031')
  await page.reload()
  await expect.poll(shown).toEqual(all)
  await shot(page, 'letters')
  await runtime.end(one!.id, result({ output: null, costUsd: '0.0062' }))
  await expect(page.locator('[data-try-result="done"]')).toBeVisible()
  await expect(page.locator('[data-try-cost]')).toHaveText('$0.0062')
})

test('up to four models side by side, each with its time and its cost', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: [tryArea({ models: FOUR_MODELS })] })
  await page.goto(triesPath(org, project))
  await fill(page)
  const model = (role: string) => page.locator(`[data-try-model="${role}"]`)
  await expect(model('')).toBeChecked()
  // the last one cannot be taken away, and a fifth cannot be chosen
  await expect(model('')).toBeDisabled()
  for (const role of ['main', 'small', 'large']) await model(role).check()
  await expect(model('other')).toBeDisabled()
  await model('').uncheck()
  await model('other').check()
  await expectNoSeriousViolations(page)
  await startButton(page).click()
  const orders = await runtime.take(4)
  expect(orders.map((order) => order.model)).toEqual(['main', 'small', 'large', 'other'])
  for (const [index, { id }] of orders.entries()) {
    await runtime.tell(id, { steps: [{ ...READ_LETTER, costUsd: `0.00${index + 1}`, models: [{ ...READ_LETTER.models![0]!, model: FOUR_MODELS[index]!.model }] }], costUsd: `0.00${index + 1}` })
    if (index !== 1) await runtime.end(id, result({ costUsd: `0.00${index + 1}` }))
  }
  await expect(page.locator('[data-try-group="4"]')).toBeVisible()
  await expect(page.locator('[data-try-column]')).toHaveCount(4)
  await expect(column(page, orders[2]!.id).getByRole('heading', { level: 2 })).toHaveText('large: deep-3')
  await expect(column(page, orders[2]!.id).locator('[data-try-cost]')).toHaveText('$0.003')
  await expect(column(page, orders[1]!.id)).toHaveAttribute('data-try-state', 'running')
  // each column asks for itself, so each arrives at a time of its own
  for (const index of [0, 2, 3]) await expect(column(page, orders[index]!.id)).toHaveAttribute('data-try-state', 'done')
  await expect(page.locator('[data-proves-nothing]')).toContainText('One try with each model proves nothing.')
  // only the one that runs can be stopped, and the others stay
  await page.locator('[data-stop-try]').click()
  await expect(column(page, orders[1]!.id)).toHaveAttribute('data-try-state', 'stopped')
  await expectAccessible(page)
  for (const width of [1_920, 1_280, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `four models at ${width} px`)
    await shot(page, `four-models-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('[data-try-back]').click()
  await expect(page.locator('[data-try-line]')).toHaveCount(1)
  await expect(page.locator('[data-try-line]')).toContainText('main: Done, small: Stopped, large: Done, other: Done')
})

test('stopped from the page, by hand at each moment; and an input of 5 MB', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund').map((file) => (file.path === 'workflows/refund.yaml' ? { ...file, content: file.content.replace('letter: { type: string, maxLength: 20000 }', 'letter: { type: string }') } : file)))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  // Before a Runtime took it
  const [waits] = await startTry(page.request, org, project, runtime)
  await page.goto(triesPath(org, project, { open: waits!.id }))
  await page.locator('[data-stop-try]').click()
  await expect(page.locator('[data-try-state="stopped"]')).toBeVisible()
  expect((await runtime.news()).orders).toEqual([])

  // A file of 5 MB. What is no JSON, or too large, is refused by the page
  await page.goto(triesPath(org, project))
  await page.locator('[data-as-json]').click()
  await expect(page.locator('[data-try-json]')).toBeVisible()
  const choose = (name: string, buffer: Buffer) => page.locator('[data-try-choose]').setInputFiles({ name, mimeType: 'application/json', buffer })
  await choose('broken.json', Buffer.from('{"invoiceId": '))
  await expect(page.getByText('broken.json holds no JSON.')).toBeVisible()
  await choose('huge.json', Buffer.alloc(8 * 1024 * 1024 + 1, 32))
  await expect(page.getByText(/^huge\.json is too large\./)).toBeVisible()
  const large = { invoiceId: 'INV-7', letter: 'x'.repeat(5 * 1024 * 1024) }
  await choose('large.json', Buffer.from(JSON.stringify(large)))
  await expect(page.locator('[data-try-file]')).toContainText('From large.json, 5.0 MB.')
  await startButton(page).click()
  await expect(page.locator('[data-try-state="waiting"]')).toBeVisible()
  const [order] = await runtime.take()
  expect((order!.input as typeof large).letter.length).toBe(large.letter.length)
  await runtime.tell(order!.id, { steps: [{ ...READ_LETTER, state: 'running', endedAt: null, output: null, input: { cut: JSON.stringify(large).slice(0, 1_000), bytes: 5 * 1024 * 1024 } }] })
  await expect(stepOf(page, 'read-letter').locator('[data-cut]')).toContainText('The whole value has 5.0 MB.')
  await page.locator('[data-try-typed] summary').click()
  await expect(page.locator('[data-try-typed] [data-cut]')).toBeVisible()

  // The run that never ends is stopped, and the Runtime hears it
  await page.locator('[data-stop-try]').click()
  await expect(page.locator('[data-try-state="stopped"]')).toBeVisible()
  // nobody tells its end any more, and it does not say "Running" for ever
  await expect(stepOf(page, 'read-letter')).toHaveAttribute('data-step-state', 'canceled')
  expect((await runtime.news({ busy: [order!.id], free: 0 })).stopped).toEqual([order!.id])
  await expect(page.locator('[data-make-test]')).toHaveCount(0)
  // again with the same 5 MB, which stand in no field
  await page.locator('[data-try-again]').click()
  await expect(page.locator('[data-try-file]')).toContainText('5.0 MB')
})

test('two people with one try, and a newer version while it runs', async ({ page, org, addMember, browser }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  const [one] = await startTry(page.request, org, project, runtime)
  await runtime.take()
  const both = { ...ASK, about: { ...ASK.about, needed: 2 } as typeof ASK.about }
  await runtime.tell(one!.id, { steps: [READ_LETTER, { ...BOOK, asks: [both] }] })
  await page.goto(triesPath(org, project, { open: one!.id }))
  await expect(page.locator('[data-yes-given="0"]')).toBeVisible()
  await addMember(org, 'editor@acme.test', 'editor')
  await asPerson(browser, 'editor@acme.test', triesPath(org, project), async (theirs) => {
    // they find it in the list, and start one of their own next to it
    await theirs.locator('[data-try-line] a').click()
    await theirs.locator('[data-say-yes]').click()
    await expect(theirs.locator('[data-say-yes]')).toBeDisabled()
    await runtime.hear(one!.id, 1)
    // the first person sees the answer of the other, and cannot be the second by mistake before it counts
    await expect(page.locator('[data-say-yes]')).toBeDisabled()
    await runtime.tell(one!.id, { steps: [{ ...BOOK, asks: [{ ...both, about: { ...both.about, given: 1 } as typeof ASK.about }] }] })
    await expect(page.locator('[data-yes-given="1"]')).toBeVisible()
    await page.locator('[data-say-yes]').click()
    await runtime.hear(one!.id, 2, { steps: BOOKED })
    await expect(theirs.locator('[data-try-step="booked"]')).toBeVisible()
    const [other] = await startTry(theirs.request, org, project, runtime)
    expect((await runtime.take()).map(({ id }) => id)).toEqual([other!.id])
    await runtime.end(other!.id, result())
  })
  // Somebody saves: the try stays with its version, and says so
  await platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base: 1, message: 'Another title', files: [{ path: 'skills/refund-letters/SKILL.md', content: '---\nname: refund-letters\ndescription: How to read a letter.\n---\nRead it twice.\n' }], deleted: [] } })
  await expect(page.locator('[data-newer-version="2"]')).toContainText('The try stays on version 1')
  await runtime.end(one!.id, result())
  await expect(page.locator('[data-try-result="done"]')).toBeVisible()
  await page.getByRole('link', { name: 'Try version 2 with the same input' }).click()
  await expect(field(page, 'invoiceId')).toHaveValue('INV-7')
  await page.reload()
  await expect(page.locator('[data-try-start="2"]')).toBeVisible()
  await startButton(page).click()
  await expect(page.locator('[data-try-about]')).toContainText('Version 2 in Berlin')
})

test('no Runtime, one that cannot, one that refuses, and one that is lost', async ({ page, org, consoleGuard }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(triesPath(org, project))
  await expect(page.locator('[data-no-area="0"]')).toContainText('Connect one first.')
  await expectAccessible(page)
  await shot(page, 'no-runtime')
  await TryRuntime.connect(page.request, org, 'An old one', { takes: ['releases'] })
  await TryRuntime.connect(page.request, org, 'For real work', { areas: [REAL_AREA] })
  await page.reload()
  await expect(page.locator('[data-why-not="takes_no_tries"]')).toContainText('An old one takes no tries.')
  await expect(page.locator('[data-why-not="no_test_area"]')).toContainText('For real work has no area for tests.')
  await expect(startButton(page)).toHaveCount(0)

  // One that can comes while the page is open
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('[data-try-where] option')).toHaveText(['Berlin, area try-out'])
  await fill(page)
  // its area is not for tests any more, and the page does not know yet
  runtime.areas = [tryArea({ isTest: false })]
  await runtime.ask()
  consoleGuard.allow(/status of 409/)
  await startButton(page).click()
  await expect(page.locator('[data-no-area="3"], [data-try-part="start"] [role="alert"]').first()).toBeVisible()
  expect((await runtime.news({ free: 4 })).orders).toEqual([])
  runtime.areas = [tryArea()]
  await runtime.ask()
  await page.reload()
  await fill(page)
  await startButton(page).click()
  const [order] = await runtime.take()
  await runtime.end(order!.id, { failed: 'package_refused', message: 'The connection "ledgerly" is not marked as a test system.' })
  await expect(page.locator('[data-try-failure="package_refused"]')).toContainText('The connection "ledgerly" is not marked as a test system.')
  await expect(page.locator('[data-again-from], [data-make-test]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'refused')

  // The connection of the browser is away for a while: what is on the page stays
  const [next] = await startTry(page.request, org, project, runtime)
  await runtime.take()
  await runtime.tell(next!.id, { steps: [READ_LETTER] })
  await page.goto(triesPath(org, project, { open: next!.id }))
  await expect(stepOf(page, 'read-letter')).toBeVisible()
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const address = new RegExp(`/tries/${next!.id}\\?after=`)
  await page.route(address, (route) => route.abort())
  await runtime.tell(next!.id, { steps: [INVOICE] })
  await expect(page.locator('[data-no-answer]')).toBeVisible()
  await expect(stepOf(page, 'read-letter')).toBeVisible()
  await page.unroute(address)
  await expect(stepOf(page, 'invoice')).toBeVisible()
  await expect(page.locator('[data-no-answer]')).toHaveCount(0)
})

test('somebody without a Runtime tries a draft in ours: the real program, from the letter to the refund', async ({ page, org, consoleGuard }) => {
  test.slow()
  // with a pause before the money goes back
  const files = runnableExample('refund').map((file) => (file.path === 'workflows/refund.yaml' ? { ...file, content: file.content.replace(/\n( *)- id: allowed\n/, '\n$1- { id: rest, title: Wait two days, kind: wait, for: 48h }\n$&') } : file))
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  const operator = await signedInRequestContext('owner@globex.test')
  const ours = await startTestRuntime(operator.request, 'Test Runtime')
  try {
    await page.goto(triesPath(org, project))
    await expect(page.locator('[data-try-where] option')).toHaveText(['Test Runtime of Nexgile, area try-out'])
    await expect(page.locator('[data-in-ours]')).toContainText('Do not type the data of real people or of your business.')
    await expect(page.locator('[data-in-ours]')).toContainText('At most 4 tries at the same time and 40 in 24 hours')
    await expectAccessible(page)
    await shot(page, 'ours')
    await page.setViewportSize({ width: 320, height: 800 })
    await expectNoSidewaysScroll(page, 'the start in ours at 320 px')
    await page.setViewportSize({ width: 1280, height: 800 })

    await page.locator('[data-try-what]').selectOption({ label: 'Refund a customer' })
    await field(page, 'letterId').fill('letter-1')
    await field(page, 'customerId').fill('cus-1004')
    await field(page, 'letter').fill('The lamp of inv-1012 arrived broken, pay back 500.01 euros. 💶')
    // With the machine to itself (support/alone.ts): the Runtime of this test shares the machine with the other worker's test
    const { value: firstStep } = await alone(async () => {
      const began = Date.now()
      await startButton(page).click()
      await expect(page.locator('[data-try-step]').first()).toBeVisible({ timeout: 15_000 })
      return Date.now() - began
    })
    test.info().annotations.push({ type: 'first step', description: `${firstStep} ms` })
    expect(firstStep).toBeLessThan(5_000)

    // two days are over when the person says so, and the approval is asked on the same page
    await stepOf(page, 'rest').locator('[data-go-on]').click()
    const ask = page.locator('[data-try-ask]')
    await expect(ask.locator('[data-marked-test]')).toHaveText(en('studio.try.ask.test'))
    await expect(ask).toContainText('EUR 500.01')
    await expect(stepOf(page, 'read-letter')).toHaveAttribute('data-step-state', 'done')
    await shot(page, 'ours-asks')
    await ask.locator('[data-say-yes]').click()
    await expect(page.locator('[data-try-result="done"]')).toContainText(/refundIdref-\d+/, { timeout: 15_000 })
    await expect(stepOf(page, 'booked').locator('[data-step-line]')).toContainText('You get 500.01 euros back for the invoice inv-1012.')
    // a wait gives nothing, and its line says nothing
    await expect(stepOf(page, 'rest').locator('[data-step-line]')).toHaveCount(0)
    await expectAccessible(page)
    await shot(page, 'ours-done')

    // The same again: it has a finance system of its own, in which nothing was paid back yet
    const [first] = (await platformClient(page.request).call('studio.tries.list', { params: { orgId: org.id, projectId: project.id } })).tries
    const start = (more: object = {}) => platformClient(page.request).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: first!.runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], input: { letterId: 'letter-1', customerId: 'cus-1004', letter: 'The lamp of inv-1012 arrived broken, pay back 100.00 euros.' }, ...more } })
    const [again] = (await start()).tries
    await page.goto(triesPath(org, project, { open: again!.id }))
    await stepOf(page, 'rest').locator('[data-go-on]').click()
    await expect(stepOf(page, 'booked').locator('[data-step-line]')).toContainText('You get 100.00 euros back', { timeout: 15_000 })

    // four that wait, and the fifth is refused with a sentence
    for (let i = 0; i < 2; i++) await start({ models: [null, 'small'] })
    await page.goto(triesPath(org, project))
    await page.locator('[data-try-what]').selectOption({ label: 'Refund a customer' })
    for (const id of ['letterId', 'customerId', 'letter']) await field(page, id).fill('one more')
    consoleGuard.allow(/status of 422/)
    await startButton(page).click()
    await expect(page.locator('[data-try-part="start"] [role="alert"]')).toContainText('at most 4 tries for you at the same time')
    // Stopped from the page
    await page.locator('[data-try-line] a').first().click()
    await page.locator('[data-stop-try]').first().click()
    await expect(page.locator('[data-try-state="stopped"]').first()).toBeVisible()
  } finally {
    await ours.close()
    await operator.request.dispose()
  }
  // nobody lends one any more
  await page.goto(triesPath(org, project))
  await expect(page.locator('[data-no-area="0"]')).toContainText('Connect one first.')
})

test('an agent whose helper needs an approval, in ours: it is asked below the agent, and a test case of it knows the step', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', withClerk(runnableExample('refund')))
  const operator = await signedInRequestContext('owner@globex.test')
  const ours = await startTestRuntime(operator.request, 'Test Runtime')
  try {
    const begin = async (amount: string) => {
      await page.goto(triesPath(org, project))
      await page.locator('[data-try-what]').selectOption({ label: 'Leads the clerks' })
      await field(page, 'letter').fill(`inv-1002 arrived broken, pay back ${amount}`)
      await startButton(page).click()
    }
    const [lead, clerk] = [stepOf(page, 'agent'), stepOf(page, 'agent/clerk/1')]
    await begin('600.00')
    await expect(clerk.locator('[data-try-ask]')).toContainText('EUR 600', { timeout: 15_000 })
    await expect(clerk).toHaveAttribute('data-step-state', 'running')
    await expect(clerk.getByRole('heading', { level: 3 })).toContainText('Books the refund (1)')
    await expect(page.locator('[data-try-now]')).toContainText('Books the refund (1)')
    // the letter that its agent has given it, with the name of the field
    await expect(clerk.locator('[data-step-details]')).toContainText('inv-1002 arrived broken, pay back 600.00')
    await expect(clerk.locator('[data-step-details]')).toContainText('The letter')
    await expect(lead.locator('[data-try-ask]')).toHaveCount(0)
    await expectAccessible(page)
    await shot(page, 'helper-asks')
    await page.setViewportSize({ width: 320, height: 800 })
    await expectNoSidewaysScroll(page, 'a helper that asks at 320 px')
    await page.setViewportSize({ width: 1280, height: 800 })
    await clerk.locator('[data-say-yes]').click()
    await expect(page.locator('[data-try-result="done"]')).toContainText('booked', { timeout: 15_000 })
    await expect(clerk).toHaveAttribute('data-step-state', 'done')
    await shot(page, 'helper-done')
    await page.locator('[data-make-test]').click()
    await expect(page.locator('[data-settings-dialog="studio-try-test"] pre')).toContainText('step: agent')
    await page.keyboard.press('Escape')

    // stopped while the helper waits for the yes: neither goes on, and nobody is asked there any more
    await begin('700.00')
    await expect(clerk.locator('[data-say-yes]')).toBeVisible({ timeout: 15_000 })
    await page.locator('[data-stop-try]').click()
    await expect(page.locator('[data-try-state="stopped"]')).toBeVisible()
    for (const one of [lead, clerk]) await expect(one).toHaveAttribute('data-step-state', 'canceled')
    await expect(clerk.locator('[data-say-yes]')).toHaveCount(0)
    await shot(page, 'helper-stopped')
  } finally {
    await ours.close()
    await operator.request.dispose()
  }
})

test('a viewer looks and starts nothing, and another organisation sees nothing', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  const [one] = await startTry(page.request, org, project, runtime)
  await runtime.take()
  await runtime.tell(one!.id, { steps: [READ_LETTER, BOOK] })
  await addMember(org, 'viewer@acme.test', 'viewer')
  await asPerson(browser, 'viewer@acme.test', triesPath(org, project), async (theirs) => {
    await expect(theirs.locator('[data-may-not-try]')).toBeVisible()
    await expect(startButton(theirs)).toHaveCount(0)
    await expectNoSeriousViolations(theirs)
    await theirs.locator('[data-try-line] a').click()
    await expect(theirs.locator('[data-try-now]')).toHaveText('“Book the refund” waits for an answer.')
    await expect(theirs.locator('[data-try-ask]')).toBeVisible()
    await expect(theirs.locator('[data-say-yes], [data-stop-try], [data-try-again], [data-again-from], [data-make-test]')).toHaveCount(0)
    const params = { orgId: org.id, projectId: project.id, tryId: one!.id }
    const client = platformClient(theirs.request)
    await expect(client.call('studio.tries.stop', { params })).rejects.toMatchObject({ status: 403 })
    await expect(client.call('studio.tries.say', { params, body: { what: { do: 'decide', ask: 'ask-1', answer: 'yes', reason: null } } })).rejects.toMatchObject({ status: 403 })
    await expect(startTry(theirs.request, org, project, runtime)).rejects.toMatchObject({ status: 403 })
  })
  const outside = await signedInRequestContext('owner@globex.test')
  try {
    for (const rest of ['', `/${one!.id}`, `/${one!.id}/input`]) expect((await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/projects/${project.id}/tries${rest}`)).status()).toBe(404)
  } finally {
    await outside.request.dispose()
  }
})
