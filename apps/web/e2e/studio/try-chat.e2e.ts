/**
 * "Chat" under "Try it" of a project (CHT-6, docs/agents/try-a-draft.md, "Talk with an agent") on the local stack, behind `studio.gaps.cht`, with a
 * made-up Runtime that signs its requests as the real one does. The real Runtime with its prices, times and refusals is in
 * apps/platform-api/src/studio/tries/__tests__/real-chats.integration.ts.
 *
 * - From the switch to a test: two models answer one message, the sources, one that is missing, what the model read, and the file that is made of it.
 * - A change in the project is in the next message. A yes, a no with its reason. One model fails and is asked again alone. Stop. A file.
 * - The way there from the picture of a project without a workflow.
 * - No Runtime, one that has nobody to talk with, an agent with whom nobody talks. Another model, another person.
 * - Two people in one conversation, a viewer, another organisation. The conversations so far, 1,000 of them.
 * - A phone (390 and 320 px), the keyboard, axe in both themes, reload and back, and all of it with the switch off.
 */
import type { Browser, Page } from '@playwright/test'
import { TRY_TOLD } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_LIMITS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { pasteElsewhere } from '../support/clipboard.ts'
import { expect, signInAs, signedInRequestContext, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { ALL_ON, expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { withoutOurs } from './support/test-runtime.ts'
import { ASK, FOUR_MODELS, REAL_AREA, triesPath, tryArea, TryRuntime, value, type ToldStep, type TryOrder } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cht', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'cht', false)
  await leaveStudio(page, org)
})

const CHAT_AREA = [REAL_AREA, tryArea({ chat: true })]
const connect = (page: Page, org: StudioOrg, areas: object[] = CHAT_AREA) => TryRuntime.connect(page.request, org, 'Berlin', { areas, link: 7 })
const helpdesk = (page: Page, org: StudioOrg, files: TextFile[] = example('helpdesk')) => makeProject(page.request, org, 'Help desk', files)

const box = (page: Page) => page.locator('[data-chat-text]')
const sendButton = (page: Page) => page.locator('[data-chat-send]')
const column = (page: Page, role = '') => page.locator(`[data-chat-column="${role}"]`)
const lastAnswer = (page: Page, role = '') => column(page, role).locator('[data-answer]').last()
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.keyboard.press('Enter')
}

const RULES_READ = {
  key: 'answer/rules', kind: 'read' as const, id: 'find-rules', input: value({ question: 'How long can it be returned?' }), state: 'done' as const, problem: null, ms: 88,
  output: value([{ title: 'Returns and refunds', address: 'documents/returns.md', version: 'v1', changed_at: null, place: 'Returns and refunds > How long', text: 'A lamp can be returned within 30 days.' }]),
}
const RULES_SOURCE = { number: 1, title: 'Returns and refunds', tool: 'read:find-rules', key: 'answer/rules', document: { address: 'documents/returns.md', version: 'v1', places: ['Returns and refunds > How long'] } }
/** How far the answer is. */
const words = (text: string, { talk = {}, ...more }: Omit<Partial<ToldStep>, 'talk'> & { talk?: object } = {}): ToldStep =>
  ({ key: 'answer', kind: 'agent', state: 'running', endedAt: null, ...more, talk: { text, by: 'agent', sources: [], firstWordMs: text === '' ? null : 420, waitedMs: 0, ...talk } }) as ToldStep
const OVER = { state: 'done', endedAt: '2026-12-25T10:00:04.000Z' } as const
const told = (instructions: string, ...messages: object[]): ToldStep => ({
  key: TRY_TOLD, id: 'answer', kind: 'told', state: 'done', startedAt: null, endedAt: null,
  input: value({ role: 'main', call: 1, instructions, messages, tools: [{ name: 'find-rules', description: 'Look into the rules for returns', input: { type: 'object' } }] }),
})
const result = (more: object = {}) => ({ result: { state: 'done', output: null, problem: null, costUsd: '0.0121', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:04.000Z', ...more } })
async function answers(runtime: TryRuntime, { id }: Pick<TryOrder, 'id'>, text: string, more: Parameters<typeof words>[1] = {}, costUsd = '0.0121'): Promise<void> {
  await runtime.tell(id, { steps: [words(text, { ...OVER, ...more })], costUsd })
  await runtime.end(id, result({ costUsd }))
}
const chatOf = (order: TryOrder) => (order as TryOrder & { chat: { text: string; as?: { roles: string[] }; after?: string; files?: unknown[] } }).chat

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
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

test('two models answer the same message, one of them without its source, and a test is made of it', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project))
  await page.locator('[data-try-way="chat"]').click()
  await expect(page).toHaveURL(`${stack.web}${triesPath(org, project, { chat: 'new' })}`)
  await expect(page.locator('[data-chat-title]')).toBeFocused()
  await expect(page.locator('[data-no-chats]')).toBeVisible()
  // what the package says, before a model was told anything
  await expect(page.locator('[data-chat-instructions="package"]')).toContainText('Look things up before you answer')
  await expect(page.locator('[data-proposal]')).toHaveText(['Has the invoice inv-1001 been paid?', 'A customer sends something back. What are the rules?', en('studio.try.chat.escape')])
  await expectAccessible(page)

  await page.locator('[data-another-model]').click()
  await expect(page.locator('[data-chat-model]')).toHaveCount(2)
  await page.locator('[data-proposal]').nth(1).click()
  await expect(box(page)).toBeFocused()
  await expect(box(page)).toHaveValue('A customer sends something back. What are the rules?')
  await page.keyboard.press('Enter')

  const [main, small] = await runtime.take(2)
  expect([main!, small!].map((order) => [order.start, (order as { model?: string | null }).model ?? null, chatOf(order)])).toEqual([
    [{ agent: 'refunds' }, null, { text: 'A customer sends something back. What are the rules?', as: { roles: ['employee'] } }],
    [{ agent: 'refunds' }, 'small', { text: 'A customer sends something back. What are the rules?', as: { roles: ['employee'] } }],
  ])
  await expect(page).toHaveURL(`${stack.web}${triesPath(org, project, { chat: main!.id })}`)
  await expect(box(page)).toHaveValue('')
  await expect(page.locator('[data-chat-stop]')).toBeVisible()

  // The words come as they are written, in each column by itself
  await runtime.tell(main!.id, { steps: [told('You work at the help desk.\n\nLook things up before you answer.', { by: 'person', text: 'A customer sends something back. What are the rules?' }), words('It can be returned')] })
  await expect(lastAnswer(page)).toContainText('It can be returned')
  await expect(lastAnswer(page, 'small')).toContainText(en('studio.try.chat.thinks'))
  await expect(page.locator('[data-chat-instructions="told"]')).toContainText('You work at the help desk.')
  await answers(runtime, main!, 'It can be returned **within 30 days** [source 1].', { tools: [RULES_READ], talk: { sources: [RULES_SOURCE] } })
  await answers(runtime, small!, 'Usually within 14 days.', { tools: [RULES_READ], talk: { firstWordMs: 180 } }, '0.0009')
  await expect(column(page).locator('[data-column-numbers]')).toContainText('$0.0121 · first word after 420 ms')
  await expect(column(page).locator('[data-sources]')).toHaveText('1 source')
  await expect(column(page, 'small').locator('[data-column-numbers]')).toContainText('$0.0009 · first word after 180 ms')
  await expect(page.locator('[data-chat-stop]')).toHaveCount(0)
  // said once, for somebody who does not see it
  await expect(page.locator('[data-chat-live]')).toContainText('It can be returned within 30 days.')
  await expectAccessible(page)
  await shot(page, 'two-models')
  // whoever marks the answer and copies it gets one sentence, and the mark of its source in brackets
  await column(page).getByText('It can be returned').evaluate((words) => getSelection()!.selectAllChildren(words.closest('[data-answer-text]')!))
  await page.keyboard.press('ControlOrMeta+c')
  expect((await pasteElsewhere(page)).trim()).toBe('It can be returned within 30 days [1 Returns and refunds, How long].')

  // What it rests on, and what no sentence names
  await column(page).locator('[data-source]').click()
  const source = page.getByRole('dialog')
  await expect(source).toContainText('A lamp can be returned within 30 days.')
  await expect(source).toContainText('documents/returns.md')
  await expectNoSeriousViolations(page)
  await shot(page, 'source')
  await page.keyboard.press('Escape')
  await expect(column(page).locator('[data-source]')).toBeFocused()
  await column(page, 'small').locator('[data-sources-missing="1"]').click()
  await expect(column(page, 'small').locator('[data-sources-told]')).toContainText('Look into the rules for returns')
  await column(page).locator('[data-try-tool="find-rules"] summary').click()
  await expect(column(page).locator('[data-try-tool="find-rules"]')).toContainText('How long can it be returned?')

  // Everything that went to the model
  await page.locator('[data-show-told]').click()
  const all = page.getByRole('dialog')
  await expect(all.locator('[data-told-instructions]')).toContainText('Look things up before you answer.')
  await expect(all.locator('[data-told-message]')).toHaveCount(1)
  await expect(all.locator('[data-told-tool="find-rules"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await shot(page, 'told')
  await page.keyboard.press('Escape')

  // The conversation goes on for both, behind this message
  await send(page, 'And a broken one?')
  const next = await runtime.take(2)
  expect(next.map((order) => chatOf(order))).toEqual([{ text: 'And a broken one?', after: main!.id }, { text: 'And a broken one?', after: small!.id }].map((one) => expect.objectContaining({ text: one.text })))
  await answers(runtime, next[0]!, 'It can always go back.')
  await answers(runtime, next[1]!, 'It can always go back.')
  await expect(column(page).locator('[data-chat-turn]')).toHaveCount(2)
  await expect(column(page).locator('[data-column-numbers]')).toContainText('$0.0242 in all')

  // Make a test: what each answer has to hold is proposed, and the file is a new version
  await page.locator('[data-make-test]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('[data-wanted-lines="has"]').first()).toHaveValue('30 days')
  await expect(dialog.locator('[data-test-path]')).toHaveText('tests/a-customer-sends-something-back-what-are-the-rules.yaml')
  await dialog.locator('[data-wanted-lines="has"]').nth(1).fill('90 days')
  await expect(dialog.locator('[data-wanted]').nth(1)).toContainText('The answer of this conversation does not say this: 90 days.')
  await dialog.locator('[data-wanted-lines="has"]').nth(1).fill('always go back')
  await expect(dialog.locator('[data-wanted]').nth(1)).not.toContainText('does not say this')
  await expectAccessible(page)
  await shot(page, 'make-a-test')
  await dialog.getByLabel(en('studio.try.test.name')).fill('The rules for returns')
  await dialog.locator('[data-save-test]').click()
  await expect(page).toHaveURL(/\/code\?file=tests%2Fthe-rules-for-returns\.yaml$/)
  const { files } = await platformClient(page.request).call('studio.versions.files', { params: { orgId: org.id, projectId: project.id, version: 2 } })
  expect(files.map(({ path }) => path)).toContain('tests/the-rules-for-returns.yaml')
})

test('a change in the project is in the next message, also when somebody else made it while the page was open', async ({ page, org }) => {
  test.slow()
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  // from the press to the first word, through Studio's server and a Runtime that asks it every 100 ms. A computer that does other things too can be late once
  const tookMs: number[] = []
  let pressed = Date.now()
  await send(page, 'Hello')
  const [first] = await runtime.take()
  await runtime.tell(first!.id, { steps: [words('Good')] })
  await expect(lastAnswer(page)).toContainText('Good')
  tookMs.push(Date.now() - pressed)
  await answers(runtime, first!, 'Good morning.')
  await expect(lastAnswer(page)).toContainText('Good morning.')
  // on a low screen the title has its room too
  await page.setViewportSize({ width: 1280, height: 600 })
  expect((await page.locator('[data-chat-title]').boundingBox())!.height).toBeGreaterThan(14)
  await box(page).fill('What is your name?')

  const agent = example('helpdesk').find(({ path }) => path === 'agents/refunds.yaml')!
  const saved = await platformClient(page.request).call('studio.versions.save', {
    params: { orgId: org.id, projectId: project.id }, body: { base: 1, message: 'A name', files: [{ ...agent, content: agent.content.replace('Never promise', 'You are called Lampe. Never promise') }], deleted: [] },
  })
  expect(saved).toMatchObject({ saved: true })
  await expect(page.locator('[data-newer-version="2"]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-go-on-with="2"]').click()
  await expect(page.locator('[data-newer-version]')).toHaveCount(0)
  // what was written stays
  await expect(box(page)).toHaveValue('What is your name?')
  await expect(box(page)).toBeFocused()
  await page.keyboard.press('Enter')
  const [second] = await runtime.take()
  expect(chatOf(second!)).toMatchObject({ text: 'What is your name?' })
  await expect(page.locator('[data-version-from="2"]')).toHaveText('Version 2 from here on')
  await answers(runtime, second!, 'I am called Lampe.')
  await expect(lastAnswer(page)).toContainText('I am called Lampe.')

  // the same conversation in a second tab: it hears of the next message at once, and a stop there ends it here
  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(lastAnswer(other)).toContainText('I am called Lampe.')
  pressed = Date.now()
  await send(page, 'Tell me more.')
  const [third] = await runtime.take()
  await runtime.tell(third!.id, { steps: [words('Once upon')] })
  await expect(lastAnswer(page)).toContainText('Once upon')
  tookMs.push(Date.now() - pressed)
  test.info().annotations.push({ type: 'first word after, ms', description: tookMs.join(', ') })
  expect(Math.min(...tookMs)).toBeLessThan(2_000)
  await expect(lastAnswer(other)).toContainText('Once upon', { timeout: 3_000 })
  await other.locator('[data-chat-stop]').click()
  await expect(lastAnswer(page).locator('[data-answer-stopped]')).toBeVisible({ timeout: 3_000 })
  await expect(lastAnswer(other)).toContainText('Once upon')
  await other.close()
})

test('whoever tries it says yes and no for everybody', async ({ page, org }) => {
  test.slow()
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await send(page, 'Please refund INV-7.')
  const [first] = await runtime.take()
  const asks = [{ ...ASK, role: 'employee' }]
  const booking = { key: 'answer/book', kind: 'action' as const, id: 'book-refund', input: value({ invoiceId: 'INV-7', amount: '120.00' }), state: 'asked' as const, output: null, problem: null }
  await runtime.tell(first!.id, { steps: [words('', { asks, tools: [booking] })] })
  const ask = page.locator('[data-try-ask="ask-1"]')
  await expect(ask.locator('[data-marked-test]')).toBeVisible()
  await expect(ask).toContainText('In a real run this goes to employee')
  await expectAccessible(page)
  await shot(page, 'approval')
  await ask.locator('[data-say-yes]').click()
  expect(await runtime.hear(first!.id, 1, {})).toEqual({ do: 'decide', ask: 'ask-1', answer: 'yes', reason: null })
  await answers(runtime, first!, 'It is booked.', { asks: [{ ...asks[0]!, state: 'given' }], tools: [{ ...booking, state: 'done', output: value({ refundId: 'R-1' }), ms: 41 }], talk: { waitedMs: 1_000 } })
  // the question is one line now, above the words that came after it
  await expect(page.locator('[data-ask-over="given"]')).toBeVisible()
  await expect(ask).toBeHidden()

  await send(page, 'And INV-8.')
  const [second] = await runtime.take()
  await runtime.tell(second!.id, { steps: [words('', { asks: [{ ...asks[0]!, id: 'ask-2', own: true }], tools: [booking] })] })
  const other = page.locator('[data-try-ask="ask-2"]')
  await expect(other).toContainText('In a real run only the person for whom it is done is asked, and has time until')
  await other.locator('[data-say-no]').click()
  await expect(other.locator('[data-no-reason]')).toBeFocused()
  await expect(other.locator('[data-send-no]')).toBeInViewport()
  await other.locator('[data-send-no]').click()
  await expect(other).toContainText(en('studio.try.ask.reasonMissing'))
  await other.locator('[data-no-reason]').fill('Not without the receipt')
  await other.locator('[data-send-no]').click()
  expect(await runtime.hear(second!.id, 1, {})).toEqual({ do: 'decide', ask: 'ask-2', answer: 'no', reason: 'Not without the receipt' })
  await answers(runtime, second!, 'Nothing was booked.', { asks: [{ ...asks[0]!, id: 'ask-2', state: 'refused' }] })
  await expect(lastAnswer(page)).toContainText('Nothing was booked.')
})

test('one model fails and is asked again alone, and a stop ends what is written', async ({ page, org }) => {
  test.slow()
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await page.locator('[data-another-model]').click()
  await send(page, 'Is anybody there?')
  const [main, small] = await runtime.take(2)
  await runtime.end(small!.id, result({ state: 'failed', problem: { code: 'model_failed', message: 'The vendor did not answer.', step: 'answer' } }))
  await expect(lastAnswer(page, 'small')).toContainText('The vendor did not answer.')
  // the other one goes on, and until it is over nobody sends anything
  await expect(page.locator('[data-send-again]')).toHaveCount(0)
  await answers(runtime, main!, 'I am here.')
  await expect(lastAnswer(page)).toContainText('I am here.')
  await expect(page.locator('[data-send-again]')).toHaveCount(1)
  await shot(page, 'one-failed')
  await column(page, 'small').locator('[data-send-again]').click()
  const [again] = await runtime.take()
  expect([(again as { model?: string | null }).model, chatOf(again!).text]).toEqual(['small', 'Is anybody there?'])
  await expect(column(page, 'small').locator('[data-chat-turn]')).toHaveCount(2)
  await expect(column(page).locator('[data-chat-turn]')).toHaveCount(1)

  await runtime.tell(again!.id, { steps: [words('Well, let me begin with')] })
  await expect(lastAnswer(page, 'small')).toContainText('Well, let me begin with')
  await box(page).fill('Shorter, please.')
  // Enter while an answer is written says why nothing happens
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-chat-hint]')).toHaveText(en('studio.try.chat.write.busy'))
  const pressed = Date.now()
  await page.locator('[data-chat-stop]').click()
  await expect(lastAnswer(page, 'small').locator('[data-answer-stopped]')).toHaveText(en('studio.try.chat.stopped'))
  expect(Date.now() - pressed).toBeLessThan(2_000)
  await expect(lastAnswer(page, 'small')).toContainText('Well, let me begin with')
  await box(page).focus()
  await page.keyboard.press('Enter')
  // both get the next message: what the first one missed is said to nobody twice
  expect((await runtime.take(2)).map((order) => chatOf(order).text)).toEqual(['Shorter, please.', 'Shorter, please.'])
})

test('a file goes with a message where the area takes some', async ({ page, org }) => {
  test.slow()
  await setGaps(page.request, org, 'fil', true)
  try {
    const project = await helpdesk(page, org)
    const runtime = await connect(page, org, [REAL_AREA, tryArea({ chat: true, files: true })])
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-clip]').click()
    const files = page.locator('[data-chat-files]')
    await files.locator('[data-pick-file]').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('The chair of INV-7 came broken.') })
    await expect(files.locator('[data-given-kind="kept"]')).toContainText('note.txt')
    await expectAccessible(page)
    await shot(page, 'file')
    // a file alone is a message too
    await sendButton(page).click()
    const [order] = await runtime.take()
    expect(chatOf(order!)).toMatchObject({ text: '', files: [expect.objectContaining({ name: 'note.txt' })] })
    await answers(runtime, order!, 'It is about INV-7.')
    await expect(column(page).locator('[data-chat-message]')).toContainText('note.txt')
    await expect(page.locator('[data-chat-files]')).toHaveCount(0)
  } finally {
    await setGaps(page.request, org, 'fil', false)
  }
})

test('an agent that knows who writes hears whom somebody plays, and a wrong address is told before anything is sent', async ({ page, org }) => {
  const knows = example('helpdesk').map((file) => (file.path === 'agents/refunds.yaml' ? { ...file, content: file.content.replace('  open_to: [role:employee]\n', '  open_to: [role:employee]\n  knows: [name, email]\n') } : file))
  const project = await helpdesk(page, org, knows)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  const played = page.locator('[data-played]')
  await played.getByLabel('Their name').fill('Mia Member')
  await played.getByLabel('Their email address').fill('mia.member')
  await send(page, 'Hello')
  await expect(played.getByRole('alert').or(played.locator('[aria-invalid="true"]')).first()).toBeVisible()
  await expect(page.locator('[data-chat-turn]')).toHaveCount(0)
  await played.getByLabel('Their email address').fill('mia.member@acme.test')
  await send(page, 'Hello')
  const [order] = await runtime.take()
  expect(chatOf(order!)).toEqual({ text: 'Hello', as: { roles: ['employee'], name: 'Mia Member', email: 'mia.member@acme.test' } })
  await answers(runtime, order!, 'Hello Mia Member.')
  await expect(lastAnswer(page)).toContainText('Hello Mia Member.')
  await expect(page.getByText('Mia Member, mia.member@acme.test')).toBeVisible()
  await expectAccessible(page)
})

test('without anybody to talk with the page says what is missing, and leads there', async ({ page, org }) => {
  test.slow()
  const silent = example('helpdesk').filter(({ path }) => !path.startsWith('tests/')).map((file) => (file.path === 'agents/refunds.yaml' ? { ...file, content: file.content.replace(/^chat:\n(?: .*\n)+/m, '') } : file))
  const [project, quiet] = [await helpdesk(page, org), await helpdesk(page, org, silent)]
  await withoutOurs(page)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await expect(page.locator('[data-no-area]')).toContainText('Connect one first.')
  await expect(page.locator('[data-no-area] a')).toHaveAttribute('href', `/o/${org.slug}/studio/runtimes`)
  await expect(box(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'no-runtime')

  // one from before CHT-6 does not say that people can talk there, and one whose settings do not have it says so
  const runtime = await connect(page, org, [REAL_AREA, tryArea()])
  await page.reload()
  await expect(page.locator('[data-no-chat-area="1"]')).toContainText('Berlin')
  await shot(page, 'no-chat-area')
  runtime.areas = [REAL_AREA, tryArea({ chat: true })]
  expect((await runtime.ask()).status).toBe(200)
  // the page looks again by itself
  await expect(box(page)).toBeVisible({ timeout: 30_000 })

  await page.goto(triesPath(org, quiet, { chat: 'new' }))
  await expect(page.locator('[data-nobody-talks="1"]')).toContainText('open_to: [role:employee]')
  await shot(page, 'nobody-talks')
  await page.locator('[data-open-agent="refunds"]').click()
  await expect(page).toHaveURL(/\/code\?file=agents%2Frefunds\.yaml$/)
})

test('another model or another person begins a new conversation, and the one before stays as it was', async ({ page, org }) => {
  test.slow()
  const two = example('helpdesk').map((file) => (file.path === 'agents/refunds.yaml' ? { ...file, content: file.content.replace('open_to: [role:employee]', 'open_to: [role:employee, role:finance-lead]') } : file))
  const project = await helpdesk(page, org, two)
  const runtime = await connect(page, org, [REAL_AREA, tryArea({ chat: true, models: FOUR_MODELS })])
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await page.locator('[data-another-model]').click()
  await page.locator('[data-another-model]').click()
  await expect(page.locator('[data-chat-model]')).toHaveCount(3)
  // three at the most, and one more with the models of the Runtime
  await expect(page.locator('[data-another-model]')).toHaveCount(ALL_ON ? 1 : 0)
  await page.locator('[data-without-model="small"]').click()
  await page.locator('[data-chat-model="large"]').selectOption('other')
  await send(page, 'Hello')
  const sent = await runtime.take(2)
  expect(sent.map((order) => (order as { model?: string | null }).model ?? null)).toEqual([null, 'other'])
  await Promise.all(sent.map((order) => answers(runtime, order, 'Good morning.')))
  await expect(lastAnswer(page, 'other')).toContainText('Good morning.')
  const first = page.url()

  await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
  await expect(page).toHaveURL(`${stack.web}${triesPath(org, project, { chat: 'new' })}`)
  await expect(page.locator('[data-began-anew]')).toBeVisible()
  await expect(page.locator('[data-chat-model]')).toHaveCount(2)
  await expect(box(page)).toHaveAttribute('placeholder', 'Write as finance-lead…')
  await send(page, 'Hello again')
  const [other] = await runtime.take(2)
  expect(chatOf(other!)).toEqual({ text: 'Hello again', as: { roles: ['finance-lead'] } })
  await page.goBack()
  await page.goto(first)
  await expect(column(page).locator('[data-chat-turn]')).toHaveCount(1)
  await expect(page.locator('[data-chat-choice="role"]')).toHaveValue('employee')
})

test('two people, a viewer and somebody of another organisation', async ({ page, org, browser, addMember, consoleGuard }) => {
  test.slow()
  // the conversation went on without this page
  consoleGuard.allow(/409 \(Conflict\)/)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await addMember(org, 'editor@acme.test', 'editor')
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await send(page, 'Is INV-7 paid? <img src=x onerror=alert(1)>')
  const [first] = await runtime.take()
  await runtime.tell(first!.id, { steps: [words('Let me look')] })
  await expect(lastAnswer(page)).toContainText('Let me look')
  await expect(page.locator('[data-chat-said] img')).toHaveCount(0)
  const path = triesPath(org, project, { chat: first!.id })
  await asPerson(browser, 'viewer@acme.test', path, async (theirs) => {
    await expect(lastAnswer(theirs)).toContainText('Let me look')
    // they see the words as they come, and write none
    await answers(runtime, first!, 'It is paid.')
    await expect(lastAnswer(theirs)).toContainText('It is paid.')
    await expect(theirs.locator('[data-chat-text], [data-make-test], [data-chat-stop], [data-send-again]')).toHaveCount(0)
    await expectNoSeriousViolations(theirs)
    const answer = await theirs.request.post(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/tries`, { data: {} })
    expect(answer.status()).toBe(403)
  })
  await expect(lastAnswer(page)).toContainText('It is paid.')
  await asPerson(browser, 'owner@globex.test', path, async (theirs) => {
    await expect(theirs.getByText('INV-7')).toHaveCount(0)
    await expect(theirs.locator('[data-try-view]')).toHaveCount(0)
    expect((await theirs.request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/tries/chats/${first!.id}`)).status()).toBe(404)
  })
  // a second editor writes in the same conversation: the first one is told, and nothing is lost
  const { request: editor } = await signedInRequestContext('editor@acme.test')
  try {
    const body = { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'agent' as const, id: 'refunds' }, models: [null], chat: { text: 'From somebody else', after: first!.id } }
    await platformClient(editor).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body })
    await send(page, 'And INV-8?')
    await expect(page.locator('[data-chat-below]')).toContainText(/another message|went on|somebody/i)
    await expect(box(page)).toHaveValue('And INV-8?')
    await expect(column(page).locator('[data-chat-turn]')).toHaveCount(2)
  } finally {
    await editor.dispose()
  }
})

test('@speed the conversations so far: the newest first, found by their first message, and 1,000 of them', async ({ page, org }) => {
  test.slow()
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  for (const text of ['Is INV-7 paid?', 'What are the rules for lamps?']) {
    await send(page, text)
    const [order] = await runtime.take()
    await answers(runtime, order!, 'Yes.')
    await expect(lastAnswer(page)).toContainText('Yes.')
    await page.locator('[data-all-chats]').click()
    await expect(box(page)).toBeVisible()
  }
  const lines = page.locator('[data-chat-line]')
  await expect(lines).toHaveCount(2)
  await expect(lines.first()).toContainText('What are the rules for lamps?')
  await expect(lines.first()).toContainText('1 message, $0.0121')
  await page.locator('[data-search-chats]').fill('inv-7')
  await expect(lines).toHaveCount(1)
  await page.locator('[data-search-chats]').fill('nothing like it')
  await expect(page.locator('[data-no-chats]')).toContainText('nothing like it')
  await page.locator('[data-search-chats]').fill('')
  await expect(lines).toHaveCount(2)
  await lines.last().getByRole('link').click()
  await expect(page.locator('[data-chat-title]')).toHaveText('Is INV-7 paid?')
  await expect(page.locator('[data-chat-title]')).toBeFocused()

  // 1,000 of them come in parts
  const PAGE = STUDIO_TRY_LIMITS.chats
  const { chats: [one] } = await platformClient(page.request).call('studio.tries.chats', { params: { orgId: org.id, projectId: project.id }, query: {} })
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const many = Array.from({ length: 1_000 }, (_, n) => ({ ...one!, id: id(n), last: id(n), title: `Question ${n} ${'with many words '.repeat(5)}` }))
  await page.route('**/tries/chats?**', async (route) => {
    const before = new URL(route.request().url()).searchParams.get('before')
    const from = before === null ? 0 : many.findIndex(({ last }) => last === before) + 1
    await route.fulfill({ json: { chats: many.slice(from, from + PAGE), more: from + PAGE < many.length } })
  })
  await page.route('**/tries/chats', (route) => route.fulfill({ json: { chats: many.slice(0, PAGE), more: true } }))
  const took: number[] = []
  for (let time = 0; time < 12; time++) {
    await page.goto(triesPath(org, project))
    const chat = page.locator('[data-try-way="chat"]')
    await chat.waitFor()
    took.push(await chat.evaluate((element: HTMLElement, count) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelectorAll('[data-chat-line]').length === count ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    }), PAGE))
  }
  const p95 = percentile(took, 0.95)
  console.log(`1,000 conversations: from the press to the list p95 ${p95} ms, half of them ${percentile(took, 0.5)} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  for (let count = 2 * PAGE; count < 1_000 + PAGE; count += PAGE) {
    await page.locator('[data-more-chats]').click()
    await expect(lines).toHaveCount(Math.min(count, 1_000))
  }
  await expect(page.locator('[data-more-chats]')).toHaveCount(0)
  const typed = Date.now()
  await box(page).fill('Still quick?')
  await expect(box(page)).toHaveValue('Still quick?')
  expect(Date.now() - typed).toBeLessThan(1_000)
  await expectNoSidewaysScroll(page, '1,000 conversations')
})

test('what fails on the way loses nothing: five seconds, a server that fails, an answer that never arrives, and a sign-in that ends', async ({ page, org, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/Failed to load resource/)
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  const [starts, looks] = ['**/api/v1/orgs/*/studio/projects/*/tries', '**/tries/chats/*']
  const turns = column(page).locator('[data-chat-turn]')
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await page.route(starts, (route) => route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke.', requestId: 'r-1' } } }) : route.fallback())
  await send(page, 'Is INV-7 paid?')
  await expect(page.locator('.web-request-error')).toHaveCount(1)
  await expect(box(page)).toHaveValue('Is INV-7 paid?')
  await page.unroute(starts)

  // the message arrives, and the word that it did does not: sent again, it is still one message
  await page.route(starts, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await route.fetch()
    await route.abort()
  })
  await page.keyboard.press('Enter')
  await expect(sendButton(page)).not.toHaveAttribute('aria-disabled')
  await expect(box(page)).toHaveValue('Is INV-7 paid?')
  await page.unroute(starts)
  await page.keyboard.press('Enter')
  await expect(turns).toHaveCount(1)
  const [order] = await runtime.take()
  await answers(runtime, order!, 'Yes, it is.')
  await expect(lastAnswer(page)).toContainText('Yes, it is.')
  expect((await runtime.ask()).status).toBe(200)

  // reading it takes long, and then fails
  await page.route(looks, async (route) => {
    await new Promise((over) => setTimeout(over, 5_000))
    await route.fallback()
  })
  await page.reload()
  await expect(page.getByText(en('studio.try.chat.opening'))).toBeVisible()
  await expect(lastAnswer(page)).toContainText('Yes, it is.', { timeout: 15_000 })
  await page.unroute(looks)
  await page.route(looks, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Away.', requestId: 'r-2' } } }))
  await page.reload()
  const problem = page.locator('[data-studio-problem]')
  await expect(problem).toBeVisible()
  await page.unroute(looks)
  await problem.getByRole('button', { name: en('common.retry') }).click()
  await expect(lastAnswer(page)).toContainText('Yes, it is.')

  // A sign-in of its own, so that its end is not the end of the one that the other tests use
  const place = new URL(page.url())
  const theirs = await (await browser.newContext()).newPage()
  await signInAs(theirs, org.owner.email, `${place.pathname}${place.search}`, { fresh: true })
  await box(theirs).fill('And INV-8?')
  await theirs.context().clearCookies()
  await theirs.keyboard.press('Enter')
  await expect(theirs).toHaveURL(/\/sign-in/)
  await signInAs(theirs, org.owner.email, `${place.pathname}${place.search}`, { fresh: true })
  await theirs.goto(`${place.pathname}${place.search}`)
  await expect(box(theirs)).toHaveValue('And INV-8?')
  await theirs.context().close()
})

test('on a phone one model shows at a time, the keyboard reaches everything, and a reload keeps what was written', async ({ page, org }) => {
  test.slow()
  const project = await helpdesk(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await page.locator('[data-another-model]').click()
  // the agent speaks of something long, in a language that is written from the right
  await send(page, 'مرحبا 👋 Is INV-7 paid?')
  const [main, small] = await runtime.take(2)
  await answers(runtime, main!, `مرحبا 👋 نعم. ${'Wort-das-sehr-lang-ist'.repeat(20)}\n\n| Rechnung | Betrag | Stand |\n|---|---|---|\n| INV-7 | 1.200,00 € | bezahlt |`)
  await answers(runtime, small!, 'Yes, it is paid.')
  await expect(lastAnswer(page)).toContainText('bezahlt')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(column(page)).toBeVisible()
    await expect(column(page, 'small')).toBeHidden()
    await expectNoSidewaysScroll(page, `a conversation at ${width} px`)
    await expectAccessible(page)
    await shot(page, `phone-${width}`)
  }
  await page.locator('[data-segments="chat-column"] [data-segment="1"]').click()
  await expect(column(page, 'small')).toBeVisible()
  await expect(column(page)).toBeHidden()
  await page.setViewportSize({ width: 1280, height: 800 })

  // Shift and Enter begin a new line, and a reload keeps it
  await box(page).focus()
  await page.keyboard.type('First line')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('second line')
  await page.reload()
  await expect(box(page)).toHaveValue('First line\nsecond line')
  await box(page).focus()
  // from the box to the send button by Tab alone
  await expect(async () => {
    await page.keyboard.press('Tab')
    await expect(sendButton(page)).toBeFocused({ timeout: 100 })
  }).toPass({ timeout: 5_000 })
  await page.keyboard.press('Enter')
  expect(chatOf((await runtime.take(2))[0]!).text).toBe('First line\nsecond line')
  await expect(box(page)).toHaveValue('')
  // another page and back: the conversation is there
  await page.goto(triesPath(org, project))
  await page.goBack()
  await expect(column(page).locator('[data-chat-turn]')).toHaveCount(2)
  // the list, a conversation of it, back to its line and forward to its title: the focus is where the person goes on
  await page.locator('[data-all-chats]').focus()
  await page.keyboard.press('Enter')
  const line = page.locator('[data-chat-line] a')
  await line.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-chat-title]')).toBeFocused()
  await page.goBack()
  await expect(line).toBeFocused()
  await page.goForward()
  await expect(page.locator('[data-chat-title]')).toBeFocused()
  await expect(column(page).locator('[data-chat-turn]')).toHaveCount(2)
  // an empty message is none
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await box(page).fill('   ')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-chat-hint]')).toHaveText(en('studio.try.chat.write.empty'))
})

test('a project without a workflow leads to a talk with its agent, and does not while this part is off (#2087)', async ({ page, org }) => {
  const project = await helpdesk(page, org)
  await connect(page, org)
  const tryIt = page.locator('[data-talk-try]')
  await page.goto(projectPath(org, project))
  await tryIt.click()
  await expect(page.locator('[data-try-view="chat"]')).toBeVisible()
  await expect(box(page)).toBeVisible()
  await setGaps(page.request, org, 'cht', false)
  await page.goto(projectPath(org, project))
  await expect(page.getByRole('heading', { name: /^People talk with: / })).toBeVisible()
  await expect(page.locator('[data-talk-open]').first()).toBeVisible()
  await expect(tryIt).toHaveCount(0)
})

test('with the switch off nothing of it is there', async ({ page, org }) => {
  const project = await helpdesk(page, org)
  await setGaps(page.request, org, 'cht', false)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project))
  await expect(page.locator('[data-start-try]')).toBeVisible()
  await expect(page.locator('[data-try-ways]')).toHaveCount(0)
  // an address from before leads to the start of a try
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await expect(page.locator('[data-start-try]')).toBeVisible()
  await expect(page.locator('[data-try-view="chat"]')).toHaveCount(0)
  const answer = await page.request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/tries/chats`)
  expect(answer.status()).toBe(403)
  const start = platformClient(page.request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id },
    body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'agent', id: 'refunds' }, models: [null], chat: { text: 'Hello', as: { roles: ['employee'] } } },
  })
  await expect(start).rejects.toMatchObject({ status: 403 })
})
