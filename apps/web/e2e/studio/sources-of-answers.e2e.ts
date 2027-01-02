/**
 * "Every sentence needs a source" in Studio (SAF-5, docs/agents/sources-of-answers.md), on the local stack: the switch at an agent and at a step that
 * starts one, how many sentences are enough and what happens with fewer, undo, the keyboard, a viewer, and the organisation without it. Then a text that
 * somebody tries with what the agent has read, by Studio and by a Runtime, and the sentences of a try and of a chat. What a Runtime does with it is tested in apps/agent-runtime/src/__tests__/answer-sources.integration.ts and apps/agent-console/e2e/sentences.e2e.ts.
 */
import type { Locator, Page } from '@playwright/test'
import type { TriedText } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, type StudioLinkOrder, TextToTry } from '@nexgile/agent-spec/studio-link'
import { pdfFile } from '../../../../packages/file-readers/src/testing/pdf-file.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { rulesPath, writeRules } from './support/content-rules.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { column, INVOICE, READ_LETTER, REAL_AREA, stepOf, triesPath, tryArea, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

const CLERK = 'agents/clerk.yaml'
const FLOW = 'workflows/complaint.yaml'
const complaints = example('complaints')
const withLine = (path: string, before: RegExp, line: string): TextFile[] => complaints.map((file) => (file.path === path ? { ...file, content: file.content.replace(before, (found) => `${line}\n${found}`) } : file))
const asking = (sources: string): TextFile[] => withLine(CLERK, /^budget: /m, `sources: ${sources}`)
const row = (at: Page | Locator) => at.locator('[data-sources]')
const onOff = (page: Page) => row(page).getByRole('switch', { name: 'Every sentence needs a source' })
const least = (page: Page) => row(page).locator('[data-field="least"]').getByRole('textbox')
const below = (page: Page) => row(page).locator('[data-field="below"]').getByRole('combobox')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')

async function open(page: Page, org: StudioOrg, files: TextFile[], at: Record<string, string>) {
  const project = await makeProject(page.request, org, 'Complaints', files)
  await page.goto(projectPath(org, project, { workflow: 'complaint', ...at }))
  await expect(page.locator('thing' in at ? '[data-thing="agents/clerk"]' : '[data-step-form]')).toBeVisible()
  return project
}
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await row(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('at an agent: one press has every sentence held against its sources, then how many are enough and what happens with fewer', async ({ page, org }) => {
  const project = await open(page, org, complaints, { thing: 'agents/clerk' })
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(row(page)).toContainText('Each one is held against what the agent has read')
  await onOff(page).focus()
  await page.keyboard.press('Space')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page)).toBeFocused()
  await expect(row(page)).toContainText('Under 80% a person decides')
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).toMatch(/^sources: \{ every_sentence: true \}$/m)

  await page.keyboard.press('Tab')
  const more = row(page).getByRole('button', { name: /how many sentences need a source, and what happens with fewer$/ })
  await expect(more).toBeFocused()
  await expect(more).toHaveText('80%')
  await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await looksRight(page)
  await least(page).fill('90')
  await page.keyboard.press('Tab')
  await expect(row(page)).toContainText('Write a share from 0.01 to 1 in quotes')
  await least(page).fill('0.9')
  await page.keyboard.press('Tab')
  await expect(more).toHaveText('90%')
  await expect(row(page)).not.toContainText('Write a share')
  await below(page).selectOption({ label: 'It goes on and says which sentences these are' })
  await expect(row(page)).toContainText('Under 90% the answer says which ones have none')
  await below(page).selectOption({ label: 'The agent hears it and answers once more' })
  await expect(row(page)).toContainText('Under 90% the agent answers once more, then a person decides')
  await looksRight(page)
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).toMatch(/^sources: \{ every_sentence: true, least: "0\.9", below: try_again \}$/m)

  // off takes all of it along, and one step back brings it again
  await onOff(page).dblclick()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(CLERK)).not.toContain('sources:')
  await page.locator('[data-undo]').click()
  await expect(row(page)).toContainText('Under 90% the agent answers once more')
})

test('at a step: it takes what its agent says until it says something itself, also that it needs none', async ({ page, org }) => {
  const project = await open(page, org, asking('{ every_sentence: true, below: say_so }'), { step: 'write' })
  const flow = async () => (await filesOf(page, org, project)).files.get(FLOW)
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(row(page)).toContainText('Under 80% the answer says which ones have none, as the file of the agent says')
  await looksRight(page)
  await row(page).getByRole('button', { name: 'Change it here: how many sentences need a source in this step' }).click()
  await least(page).fill('1')
  await page.keyboard.press('Tab')
  await expect(row(page)).toContainText('Under 100% the answer says which ones have none')
  await expect(row(page)).not.toContainText('as the file of the agent says')
  await isSaved(page)
  await expect.poll(flow).toMatch(/sources: \{ every_sentence: true, least: "1", below: say_so \}/)
  await onOff(page).click()
  await expect(row(page)).toContainText('Not in this step, although the file of the agent asks for it')
  await isSaved(page)
  await expect.poll(flow).toMatch(/sources: \{ every_sentence: false \}/)
  await onOff(page).click()
  await expect(row(page)).toContainText('as the file of the agent says')
  await isSaved(page)
  await expect.poll(flow).not.toContain('sources:')
})

test('what it says was done is a switch of its own: alone it has no share, with the sources beside it there is one word for both', async ({ page, org }) => {
  const project = await open(page, org, complaints, { thing: 'agents/clerk' })
  const clerk = async () => (await filesOf(page, org, project)).files.get(CLERK)
  const work = page.locator('[data-work]')
  const isWork = work.getByRole('switch', { name: 'What it says was done has to be true' })
  await expect(work).toContainText('“I have refunded you” is held against what was really done')
  await isWork.focus()
  await page.keyboard.press('Space')
  await expect(isWork).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(work).toContainText('When nothing shows it, a person decides')
  await isSaved(page)
  await expect.poll(clerk).toMatch(/^sources: \{ every_sentence: false, what_was_done: true \}$/m)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(work.locator('[data-field="least"]')).toHaveCount(0)
  await work.locator('[data-field="below"]').getByRole('combobox').selectOption({ label: 'The agent hears it and answers once more' })
  await expect(work).toContainText('When nothing shows it, the agent answers once more, then a person decides')
  await looksRight(page)
  await onOff(page).click()
  await expect(row(page)).toContainText('Under 80% the agent answers once more, then a person decides')
  await expect(work.getByRole('button', { name: /^What follows/ })).toHaveCount(0)
  await isSaved(page)
  await expect.poll(clerk).toMatch(/^sources: \{ every_sentence: true, what_was_done: true, below: try_again \}$/m)
  // one step back after the other
  await page.locator('[data-undo]').click()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(isWork).toHaveAttribute('aria-checked', 'true')
  await isWork.click()
  await isSaved(page)
  await expect.poll(clerk).not.toContain('sources:')
})

test('everything that was asked has to be in the answer: a third switch, alone and beside the two others', async ({ page, org }) => {
  const project = await open(page, org, complaints, { thing: 'agents/clerk' })
  const clerk = async () => (await filesOf(page, org, project)).files.get(CLERK)
  const asked = page.locator('[data-asked]')
  const isAsked = asked.getByRole('switch', { name: 'Everything that was asked has to be in the answer' })
  await expect(asked).toContainText('“And please send the invoice to my new address” is not overlooked')
  await isAsked.focus()
  await page.keyboard.press('Space')
  await expect(isAsked).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(asked).toContainText('When something is missing, a person decides')
  await isSaved(page)
  await expect.poll(clerk).toMatch(/^sources: \{ every_sentence: false, every_question: true \}$/m)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(asked.locator('[data-field="least"]')).toHaveCount(0)
  await asked.locator('[data-field="below"]').getByRole('combobox').selectOption({ label: 'The agent hears it and answers once more' })
  await expect(asked).toContainText('When something is missing, the agent answers once more, then a person decides')
  await looksRight(page)
  // the others beside it: one word for all, and one button for it
  await page.locator('[data-work]').getByRole('switch').click()
  await expect(asked.getByRole('button', { name: /^What follows/ })).toHaveCount(0)
  await expect(page.locator('[data-work]').getByRole('button', { name: /^What follows/ })).toHaveCount(1)
  await onOff(page).click()
  await isSaved(page)
  await expect.poll(clerk).toMatch(/^sources: \{ every_sentence: true, what_was_done: true, every_question: true, below: try_again \}$/m)
  await onOff(page).click()
  await page.locator('[data-work]').getByRole('switch').click()
  await isAsked.click()
  await isSaved(page)
  await expect.poll(clerk).not.toContain('sources:')
})

test('an agent whose answer has no text is told so, and the page works on', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Complaints', complaints)
  await page.goto(projectPath(org, project, { workflow: 'complaint', thing: 'agents/reader' }))
  await page.locator('[data-thing="agents/reader"] [data-field="output"]').scrollIntoViewIfNeeded()
  await onOff(page).click()
  await expect(row(page)).toContainText('needs a source')
})

test('a viewer reads it at the step, and without the switch of the organisation nobody is offered it, and what the package has stays', async ({ page, org, addMember, browser, signInAs }) => {
  const project = await open(page, org, asking('{ every_sentence: true, least: "0.95" }'), { thing: 'agents/clerk' })
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'complaint', step: 'write' }))
    await expect(theirs.locator('[data-step-details="write"]')).toContainText('Sentences of its answer')
    await expect(theirs.locator('[data-step-details="write"]')).toContainText('at least 95% of them need a source. With fewer, a person decides before the answer goes on')
    await expect(row(theirs)).toHaveCount(0)
  } finally {
    await context.close()
  }
  await setGaps(page.request, org, 'saf', false)
  await open(page, org, complaints, { thing: 'agents/clerk' })
  await expect(page.locator('[data-field="tools"]')).toBeVisible()
  await expect(row(page)).toHaveCount(0)
  await expect(page.locator('[data-more-field="sources"]')).toHaveCount(0)
  await open(page, org, complaints, { step: 'write' })
  await expect(row(page)).toHaveCount(0)
  await open(page, org, asking('{ every_sentence: true }'), { thing: 'agents/clerk' })
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
})

const ANSWER = 'You can send the goods back within 30 days. Returns are free within the EU. The money is there within two days.'
const READ = '=== Refund rules, page 3 ===\nGoods can be sent back within 30 days of the delivery.\nThe way back costs nothing within the EU.\n\n=== Refund rules, page 4 ===\nWe pay within 14 days.'
const cardOf = (page: Page, name: string) => page.locator(`[data-rules-card="${name}"]`)
const readField = (page: Page) => page.locator('[data-rules-try-read]')
const marks = (page: Page | Locator) => page.locator('[data-sentence]')
const openTry = async (page: Page, org: StudioOrg, query = '') => {
  await page.goto(rulesPath(org, `/try${query}`))
  await expect(page.locator('[data-try-rules][data-ready]')).toBeVisible()
}
async function check(page: Page): Promise<void> {
  const answer = page.waitForResponse((response) => response.url().endsWith('/content-rules/try'))
  await page.locator('[data-rules-check]').click()
  expect((await answer).status()).toBe(200)
  await expect(page.locator('[data-rules-check]')).toBeEnabled()
}
/** In both themes, on phones and at 200 %. */
async function fits(page: Page, at: Locator): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await at.scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('a text that somebody tries with what the agent has read: Studio finds the wrong days, and the model of a Runtime says the rest', async ({ page, org }) => {
  test.slow()
  await writeRules(page.request, org, { content: { sources: { least: '0.8', below: 'person' } } })
  const project = await makeProject(page.request, org, 'Refunds', [{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: "1.0.0"\n' }])
  await page.setViewportSize({ width: 1440, height: 900 })
  await openTry(page, org, `?project=${project.id}`)
  const sentences = cardOf(page, 'sentences')
  await expect(sentences.locator('[data-rules-no-sentences="not-tried"]')).toBeVisible()
  await page.locator('[data-rules-try-text]').fill(ANSWER)
  await check(page)
  await expect(sentences.locator('[data-rules-no-sentences="not-given"]')).toBeVisible()

  // with the numbers and the days alone it is sure already that a person decides
  await readField(page).fill(READ)
  await expect(cardOf(page, 'reads').locator('[data-rules-is-old]')).toBeVisible()
  await check(page)
  await expect(marks(page)).toHaveText(['A model has to compare this', 'A model has to compare this', 'No source says this'])
  await expect(sentences.locator('[data-sentences-count]')).toHaveText('0 of 3')
  await expect(sentences.locator('[data-sentences-end="under"]')).toHaveText(['At most 67% can have a source. That is under the limit of 80%: a person decides before the answer goes out.', en('studio.sentences.without.not_here')])
  await expect(page.locator('[data-rules-tried-said]')).toContainText('0 of 3 sentences have a source.')
  await marks(page).nth(2).focus()
  await page.keyboard.press('Enter')
  await expect(marks(page).nth(2)).toHaveAttribute('aria-expanded', 'true')
  await expect(sentences.locator('[data-sentence-sources]')).toContainText('No source says: two days')
  await page.keyboard.press('Enter')
  await expect(sentences.locator('[data-sentence-sources]')).toHaveCount(0)
  await fits(page, sentences)

  // both texts are still there after a reload
  await page.reload()
  await expect(page.locator('[data-try-rules][data-ready]')).toBeVisible()
  await expect(readField(page)).toHaveValue(READ)
  await check(page)
  await expect(sentences.locator('[data-rules-cannot-ask="none"]')).toBeVisible()

  const keys = await newTextKeys()
  const runtime = await TryRuntime.connect(page.request, org, 'Kiel', { areas: [REAL_AREA, tryArea()], takes: ['releases', 'tests'], link: 6 })
  Object.assign(runtime, { textKey: keys.publicKey })
  await runtime.news()
  const answersOnce = async (tried: TriedText): Promise<TextToTry> => {
    let order: Extract<StudioLinkOrder, { do: 'text' }> | undefined
    await expect.poll(async () => (order = (await runtime.news()).orders.find((one): one is NonNullable<typeof order> => one.do === 'text')) !== undefined, { intervals: [100], timeout: 20_000 }).toBe(true)
    const asked = TextToTry.parse(await openText({ mine: keys, other: order!.key, way: 'to-runtime', order: order!.id }, order!.text))
    expect((await runtime.answer(order!.id, { result: { locked: await lockText({ mine: keys, other: order!.key, way: 'to-studio', order: order!.id }, tried) } })).status).toBe(200)
    return asked
  }
  await openTry(page, org, `?project=${project.id}`)
  await check(page)
  // one place to ask, and it is where the open question stands
  await expect(cardOf(page, 'found').locator('[data-rules-ask-runtime]')).toHaveCount(0)
  await sentences.locator('[data-rules-ask-there]').click()
  const tried: TriedText = { verdict: 'pass', raises: false, reads: [ANSWER], found: [], more: 0, gaps: [], tookMs: 640 }
  const [one, two, three] = ANSWER.split(/(?<=\.) /) as [string, string, string]
  const space = { text: ' ', is: 'nothing' as const, missing: [], says: '', by: [] }
  const asked = await answersOnce({ ...tried, sentences: {
    claims: 3, held: 2, unknown: 0, percent: 67, least: '0.8', below: 'person', without: null,
    pieces: [{ text: one, is: 'held', missing: [], says: '', by: [0] }, space, { text: two, is: 'held', missing: [], says: '', by: [1] }, space, { text: three, is: 'none', missing: ['two days'], says: 'We pay within 14 days.', by: [2] }],
    passages: [{ title: 'Refund rules, page 3', place: '', quote: 'Goods can be sent back within 30 days of the delivery.' }, { title: 'Refund rules, page 3', place: '', quote: 'The way back costs nothing within the EU.' }, { title: 'Refund rules, page 4', place: '', quote: 'We pay within 14 days.' }],
  } })
  expect(asked).toMatchObject({ text: ANSWER, read: READ, organization: { content: { sources: { least: '0.8', below: 'person' } } } })
  await expect(marks(page)).toHaveText(['Refund rules, page 3', 'Refund rules, page 3', 'No source says this'])
  await expect(sentences.locator('[data-sentences-count]')).toHaveText('2 of 3')
  await expect(sentences.locator('[data-sentences-end="under"]')).toHaveText('67% is under the limit of 80%: a person decides before the answer goes out.')
  await expect(sentences.locator('[data-rules-ask-runtime]')).toHaveCount(0)
  await marks(page).nth(0).click()
  await expect(sentences.locator('blockquote')).toHaveText('Goods can be sent back within 30 days of the delivery.')
  await marks(page).nth(2).click()
  // one sentence is open at a time
  await expect(sentences.locator('blockquote')).toHaveText('We pay within 14 days.')
  await expect(sentences.locator('[data-sentence-sources]')).toContainText('What the sources say: We pay within 14 days.')
  await fits(page, sentences)
  await readField(page).press('End')
  await readField(page).pressSequentially(' And more.')
  await expect(sentences.locator('[data-rules-sentences-old]')).toBeVisible()

  // a Runtime from before this, which leaves the sentences out
  await check(page)
  await sentences.locator('[data-rules-ask-there]').click()
  await answersOnce(tried)
  await expect(sentences.locator('[data-rules-no-sentences="too-old"]')).toBeVisible()
  await expect(marks(page)).toHaveCount(0)
})

test('what the agent has read comes from files, page by page, and too much of it is said before anything is asked', async ({ page, org }) => {
  await openTry(page, org)
  const pick = cardOf(page, 'read').locator('input[type="file"]')
  await readField(page).fill('A lamp costs 5 euros.')
  await pick.setInputFiles({ name: 'Refund rules.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdfFile(['Lost parcels are paid back in full', 'We pay within 14 days'].map((words) => ({ width: 1_000, height: 1_600, lines: [words] })))) })
  await expect(readField(page)).toHaveValue(/^A lamp costs 5 euros\.\n\n=== Refund rules, page 1 ===\nLost parcels are paid back in full\n\n=== Refund rules, page 2 ===\nWe pay within 14 days$/)
  await pick.setInputFiles({ name: 'prices.txt', mimeType: 'text/plain', buffer: Buffer.from('A chair costs 40 euros.\n') })
  await expect(readField(page)).toHaveValue(/=== prices ===\nA chair costs 40 euros\.$/)
  await page.locator('[data-rules-try-text]').fill('We pay within 41 days. A chair costs 40 euros.')
  await check(page)
  await expect(marks(page)).toHaveText(['No source says this', 'A model has to compare this'])
  await marks(page).nth(0).click()
  await expect(cardOf(page, 'sentences').locator('[data-sentence-sources]')).toContainText('No source says: 41 days')

  // a photo has no words, and a long file no room: what stands there stays
  const before = await readField(page).inputValue()
  await pick.setInputFiles({ name: 'long.txt', mimeType: 'text/plain', buffer: Buffer.alloc(200_000, 'word ') })
  await expect(cardOf(page, 'read')).toContainText('The text of long.txt does not fit any more. At most 200,000 characters can be compared at once.')
  await expect(readField(page)).toHaveValue(before)
  await readField(page).fill('word '.repeat(40_001))
  await expect(cardOf(page, 'read').locator('[data-rules-read-problem]')).toBeVisible()
  await page.locator('[data-rules-check]').click()
  await expect(readField(page)).toBeFocused()
  // 200,000 characters of sources and 1,000 sentences
  await readField(page).fill('The parcel 4711 is there on 4 May. '.repeat(5_700))
  await page.locator('[data-rules-try-text]').fill(Array.from({ length: 1_000 }, (_, at) => `The parcel ${4_000 + at} is there on 4 May.`).join(' '))
  await check(page)
  await expect(cardOf(page, 'sentences').locator('[data-sentences-count]')).toHaveText('0 of 1,000')
  await expect(marks(page)).toHaveCount(150)
  await page.locator('[data-sentences-more]').click()
  await expect(marks(page)).toHaveCount(300)
  await expectNoSeriousViolations(page)
})

test('a step of a try shows its sentences with their sources', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
  await page.locator('[data-input-field="letter"]').fill('The lamp arrived broken.')
  await page.locator('[data-start-try]').click()
  const [order] = await runtime.take()
  const by = { kind: 'read', title: 'Refund rules', tool: 'refund-rules', place: 'Page 3', quote: 'Goods can be sent back within 30 days.' }
  await runtime.tell(order!.id, { steps: [{ ...READ_LETTER, sentences: {
    answer: 1, claims: 2, held: 1, percent: 50, least: '0.8', became: 'said', without: null, more: 0,
    lines: [{ field: 'reason', text: 'It can go back within 30 days.', is: 'held', missing: [], says: '', by: [by] }, { field: 'reason', text: 'The money is there within two days.', is: 'none', missing: ['two days'], says: 'We pay within 14 days.', by: [] }],
  } }, INVOICE] })
  const step = stepOf(page, 'read-letter')
  await expect(step.locator('[data-step-held]')).toHaveText('1 of 2 sentences have a source.')
  await step.getByRole('button').first().click()
  await expect(marks(step)).toHaveText(['Refund rules, page 3', 'No source says this'])
  await expect(step.locator('[data-try-sentences="said"]')).toContainText('50% is under the limit of 80%: the answer goes out and says which sentences have no source.')
  await marks(step).nth(0).click()
  await expect(step.locator('blockquote')).toHaveText('Goods can be sent back within 30 days.')
  await fits(page, step)
  await expect(column(page, order!.id)).toBeVisible()
})

test('a step of a try whose answer says what was done shows what was really done', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
  await page.locator('[data-input-field="letter"]').fill('The lamp arrived broken.')
  await page.locator('[data-start-try]').click()
  const [order] = await runtime.take()
  const refused = { kind: 'action', title: 'Book a refund', tool: 'action:book-refund', place: '', quote: 'amount: 129.00', state: 'refused' }
  const note = { kind: 'action', title: 'Tell a colleague', tool: 'action:tell', place: '', quote: 'about: call tomorrow', state: 'done' }
  await runtime.tell(order!.id, { steps: [{ ...READ_LETTER, sentences: {
    answer: 2, claims: 2, held: 1, percent: 50, least: '1', became: 'asks', without: null, more: 0, deeds: { said: 2, held: 1 },
    lines: [
      { field: 'reason', text: 'We have refunded you EUR 129.00.', is: 'none', missing: [], says: 'the refund was NOT done', deed: 'did', by: [refused] },
      { field: 'reason', text: 'A colleague will call you tomorrow.', is: 'held', missing: [], says: '', deed: 'will', by: [note] },
    ],
  } }, INVOICE] })
  const step = stepOf(page, 'read-letter')
  await expect(step.locator('[data-step-held]')).toHaveText('1 of 2 sentences about its own work are true.')
  await step.getByRole('button').first().click()
  await expect(marks(step)).toHaveText(['Nothing shows that this was done', 'Tell a colleague'])
  await expect(step.locator('[data-try-sentences="asks"]')).toContainText('Does the answer say what was really done?')
  await expect(step.locator('[data-try-sentences="asks"]')).toContainText('1 of 2 sentences about its own work are true: a person decides before the answer goes out.')
  await marks(step).nth(0).click()
  await expect(step.locator('[data-sentence-sources]')).toContainText('What there is about it: the refund was NOT done')
  await expect(step.locator('[data-sentence-sources]')).toContainText('Book a refund: refused by a person')
  await fits(page, step)
})

test('a step of a try whose answer leaves something out shows what was asked, and which of it is missing', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
  await page.locator('[data-input-field="letter"]').fill('Where is my money? Please send the invoice to Harbour Street 9.')
  await page.locator('[data-start-try]').click()
  const [order] = await runtime.take()
  await runtime.tell(order!.id, { steps: [{ ...READ_LETTER, sentences: {
    answer: 1, claims: 0, held: 0, percent: 100, least: '1', became: 'said', without: null, more: 0, lines: [], asks: { asked: 2, answered: 1 },
    asked: [
      { quote: 'Where is my money?', says: 'where the money is', is: 'answered', by: ['The money is on its way.'] },
      { quote: 'Please send the invoice to Harbour Street 9.', says: 'send the invoice to a new address', is: 'left_out', by: [] },
    ],
  } }, INVOICE] })
  const step = stepOf(page, 'read-letter')
  await expect(step.locator('[data-step-held]')).toHaveText('The answer deals with 1 of 2 things that were asked.')
  await step.getByRole('button').first().click()
  const held = step.locator('[data-try-sentences="said"]')
  await expect(held).toContainText('Is everything that was asked in the answer?')
  await expect(held).toContainText('The answer deals with 1 of 2 things that were asked: it goes out and says what is missing.')
  await expect(step.locator('[data-asked="answered"]')).toContainText('In the answer: The money is on its way.')
  await expect(step.locator('[data-asked="left_out"]')).toContainText('Is missing')
  await expect(step.locator('[data-asked="left_out"] blockquote')).toHaveText('Please send the invoice to Harbour Street 9.')
  await fits(page, step)
})
