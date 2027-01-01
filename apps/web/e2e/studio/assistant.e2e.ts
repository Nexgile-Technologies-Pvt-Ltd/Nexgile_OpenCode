/**
 * The assistant of a Studio project (STU-3) on the local stack. The answers are written in a runner container, by a model that the test
 * plays: without `NEXGILE_DEV_RUNNERS=provider` the tests that need an answer are skipped.
 *
 * - From the first sentence to a saved version: an empty project, a question back, a draft with a mistake that the check finds and the model
 *   repairs, the draft in words, in the picture and in the files, and one version in the person's name. Nothing is saved before that.
 * - Stopping: within 2 seconds, and what was there stays.
 * - Somebody saves a version meanwhile: the draft is compared with it, and a file that both changed cannot be taken.
 * - A part of a draft is taken, and the rest is thrown away.
 * - A written procedure as the start: a picture is not taken, a PDF of four pages is read, its rules come with their sentences, and nothing
 *   is in the project before the person takes the draft.
 * - Something between the browser and the platform holds streams back: the answer comes all the same (without a runner, the test writes it).
 * - No AI connection; a viewer; the chat of somebody else; another organisation; the switch off.
 * - The keyboard alone, a phone (320 px), and axe in both themes.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { allMessagesText, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { pdfFile } from '../../../../packages/file-readers/src/testing/pdf-file.ts'
import { ACTION, change, raisedLimit, refund, WORKFLOW, type TextFiles } from '../../src/studio/changes/__tests__/made-up.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { closeMessages } from '../support/notices.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { inDatabase } from './support/all-findings.ts'
import { assistant, propose } from './support/assistant.ts'
import { shareModel } from './support/model.ts'
import { deletedBeforePress, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, leaveStudio, expectNoSidewaysScroll, openStudio, studioPaths, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  // Docker adds and removes the networks of runners while the page loads (support/workspace.ts)
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  // the critical findings that another test makes for the same person lie over the chats, and stay while the mouse waits there
  await closeMessages(page)
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const list = (files: TextFiles) => Object.entries(files).map(([path, content]) => ({ path, content }))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const assistantPath = (org: StudioOrg, project: { id: string }, query = '') => `/o/${org.slug}/studio/projects/${project.id}/assistant${query}`
const box = (page: Page) => page.locator('[data-assistant-text]')
const answers = (page: Page) => page.locator('[data-assistant-message="assistant"]')
const draftOf = (page: Page) => page.locator('[data-assistant-draft]')
const take = (page: Page) => page.locator('[data-draft-take]')
const versionsOf = async (request: APIRequestContext, org: StudioOrg, project: { id: string }) => (await platformClient(request).call('studio.versions.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).versions

/** The first answer of an organisation waits until its workspace has started. */
const FIRST_ANSWER = 180_000

async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('from the first sentence to a saved version', async ({ page, org, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(420_000)
  const files = refund()
  const wrong = change(files, WORKFLOW, ['action: book-refund', 'action: pay-back'])
  const isRead = gate()
  const model = await scriptedModel(assistant({
    'asks for a refund': [
      { call: { name: 'read_package', arguments: {} } },
      { content: 'I can write that. One thing is missing.', call: { name: 'ask_questions', arguments: { questions: [{ question: 'Who approves above the limit?', options: ['The finance team', 'The team lead'], recommended: 0, other: true }] } } },
    ],
    'Who approves above the limit?': [
      propose('Refunds up to 5,000 euros without a person. Above that the finance team approves.', list(wrong)),
      propose('Refunds up to 5,000 euros without a person. Above that the finance team approves.', [{ path: WORKFLOW, content: files[WORKFLOW]! }]),
      { content: 'The draft is ready. Above 5,000 euros **the finance team** approves.', holdUntil: isRead.promise },
    ],
  }))
  await shareModel(page.request, org, model)

  // A new project leads to the assistant
  await page.goto(studioPaths.home(org.slug))
  await page.locator('[data-studio-new]').click()
  await page.getByLabel(en('studio.projects.title')).fill('Refund a customer')
  await page.keyboard.press('Enter')
  await page.locator('[data-to-assistant]').click()
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}\/assistant$/)
  const project = { id: /projects\/([0-9a-f-]{36})/.exec(page.url())![1]! }
  await expect(page.locator('[data-studio-assistant][data-ready]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'start')

  // Nothing, and then a sentence with the keyboard alone
  await page.locator('[data-assistant-send]').click()
  await expect(page.getByRole('alert')).toHaveText(en('studio.assistant.write.empty'))
  await expect(box(page)).toBeFocused()
  await page.keyboard.type('When a customer asks for a refund, look up the invoice and give the money back.')
  await page.keyboard.press('Control+Enter')
  await expect(page).toHaveURL(/assistant\?chat=[0-9a-f-]{36}$/)
  await expect(page.locator('[data-assistant-message="person"]')).toHaveCount(1)
  await expect(box(page)).toHaveValue('')
  await expect(page.locator('[data-assistant-stop]')).toBeVisible()

  const card = page.locator('[data-questions-state="open"]')
  await expect(card).toBeVisible({ timeout: FIRST_ANSWER })
  await expect(page.locator('[data-assistant-live]')).toHaveText(en('studio.assistant.live.asks_one'))
  await expect(card).toContainText('Who approves above the limit?')
  await expectAccessible(page)
  await shot(page, 'question')
  await card.getByRole('radio', { name: /The finance team/ }).press('Space')
  await card.locator('[data-questions-submit]').press('Enter')
  await expect(page.locator('[data-questions-state="answered"]')).toContainText('The finance team')

  // The draft is there while the assistant still writes, and cannot be decided before it is done
  await expect(draftOf(page)).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-draft-check="ok"]')).toBeVisible()
  await expect(take(page)).toBeDisabled()
  await expect(answers(page).last()).toContainText('the finance team approves')
  await shot(page, 'draft-while-writing')
  isRead.open()
  await expect(take(page)).toBeEnabled({ timeout: 30_000 })
  await expect(answers(page).last().locator('strong')).toHaveText('the finance team')
  // The model heard of its mistake from the check
  expect(toolResultTexts(model.requests.at(-1)!.body).join('\n')).toContain('pay-back')
  await expect(draftOf(page)).toContainText(en('studio.assistant.draft.noErrors'))
  const waiting = Number(await page.locator('[data-draft-waiting]').getAttribute('data-draft-waiting'))
  expect(waiting).toBeGreaterThan(0)
  await expect(page.locator('[data-draft-summary]')).toHaveText('Refunds up to 5,000 euros without a person. Above that the finance team approves.')
  await expect(page.locator('[data-sentence]').first()).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'draft-words')

  await page.locator('[data-draft-view="picture"]').click()
  await expect(page).toHaveURL(/show=picture/)
  await expect(page.locator('[data-step="ask-finance"] [data-mark]')).toHaveText(en('studio.changes.mark.new'))
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'draft-picture')
  await page.locator('[data-draft-view="files"]').click()
  await page.locator(`[data-changed-file="${ACTION}"]`).click()
  await expect(page.locator('[data-line="added"]').filter({ hasText: 'max: "5000.00"' })).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'draft-files')
  await page.goBack()
  await page.goBack()
  await expect(page.locator('[data-step="ask-finance"]')).toBeVisible()

  // Nothing is saved until the person takes it. A reload changes nothing.
  expect((await versionsOf(page.request, org, project)).map(({ version }) => version)).toEqual([1])
  await page.reload()
  await expect(take(page)).toBeEnabled({ timeout: 30_000 })
  await expect(page.locator('[data-assistant-message="person"]')).toHaveCount(1)
  // Somebody who comes back to the project later reads on its first page that the draft waits, and the whole line in the list of chats leads to it
  const chat = new RegExp(`chat=${new URL(page.url()).searchParams.get('chat')}`)
  await page.goto(projectPath(org, project))
  await expect(page.locator('[data-assistant-waits="draft"]')).toContainText(en('studio.canvas.draftWaits'))
  await expectAccessible(page)
  await shot(page, 'draft-waits')
  await page.locator('[data-to-assistant]').click()
  await expect(page).toHaveURL(chat)
  await page.locator('[data-all-chats]').click()
  const line = page.locator('[data-assistant-chats="1"]').getByRole('listitem')
  await expect(line).toContainText(/waits? for your decision/)
  // Below the title, where the words about the draft stand
  await line.click({ position: { x: 20, y: (await line.boundingBox())!.height - 12 } })
  await expect(page).toHaveURL(chat)
  await expect(take(page)).toBeEnabled({ timeout: 30_000 })
  // Two presses save once
  await take(page).dblclick()
  await expect(page.locator('[data-assistant-saved="2"]')).toBeVisible()
  await expect(page.locator('[data-assistant-saved="2"]')).toBeFocused()
  await expect(draftOf(page)).toHaveCount(0)
  await expect(page.locator('[data-assistant-note="accepted"]')).toHaveCount(1)
  await expect(page.locator('[data-project-version="2"]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'saved')
  const [saved, ...older] = await versionsOf(page.request, org, project)
  expect([saved!.version, saved!.madeBy, saved!.author?.name, saved!.message, older.length]).toEqual([2, 'assistant', 'Olivia Owner', 'Refunds up to 5,000 euros without a person. Above that the finance team approves.', 1])

  await page.locator('[data-assistant-note="accepted"] a').click()
  await expect(page.locator('[data-comparison="1-2"]')).toBeVisible()
  await expect(page.locator('[data-comparison="1-2"]')).toContainText('Olivia Owner, with the assistant')
  await page.locator('[data-project-view="picture"]').click()
  await expect(page.locator('[data-step="ask-finance"]')).toBeVisible()
  // What the draft said would wait is what is left to do now: the approval of the owners
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  await expect(page.locator('[data-package-waiting]')).toHaveAttribute('data-package-waiting', String(waiting))
  await page.locator('[data-to-rules]').click()
  await expect(page).toHaveURL(/\/map$/)
})

test('files are attached with the picker, by dropping and by pasting, and the ones that cannot be read say why', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(120_000)
  await shareModel(page.request, org, await scriptedModel(assistant({})))
  const project = await makeProject(page.request, org, 'Refund a customer', [])
  await page.goto(assistantPath(org, project))
  await expect(page.locator('[data-assistant-attach]')).toBeVisible()
  const files = page.locator('[data-assistant-document]')

  // A picture is not sent. A scan and a picture that calls itself a PDF come back with the reason
  consoleGuard.allow(/status of 422/)
  const picker = page.locator('[data-assistant-files]')
  await picker.setInputFiles([{ name: 'screen.png', mimeType: 'image/png', buffer: Buffer.from('x') }, { name: 'screen.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') }])
  await expect(page.locator('[data-assistant-document="failed"]')).toHaveCount(2)
  await expect(page.locator('[data-assistant-documents]')).toContainText(en('studio.assistant.documents.errors.picture'))
  await expect(page.locator('[data-assistant-documents]')).toContainText(en('studio.assistant.documents.errors.convert_error'))
  // With the keyboard alone: out with them, and the focus is on the button for others
  for (const left of [1, 0]) {
    await page.locator('[data-document-remove]').first().press('Enter')
    await expect(page.locator('[data-assistant-document]')).toHaveCount(left)
    await expect(page.locator('[data-assistant-attach]')).toBeFocused()
  }

  // Dropped and pasted
  const bring = (type: 'drop' | 'paste', name: string, text: string, words = '') => page.evaluate(([type, name, text, words]) => {
    const data = new DataTransfer()
    data.items.add(new File([text!], name!, { type: 'text/plain' }))
    if (words !== '') data.setData('text/plain', words!)
    if (type === 'drop') return void document.querySelector('[data-assistant-form]')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
    // Firefox leaves out what a made-up event is given
    if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
    document.querySelector('[data-assistant-text]')!.dispatchEvent(event)
  }, [type, name, text, words] as const)
  await bring('drop', 'Rückgabe معاملة.txt', 'Returns are refused.')
  await expect(files).toHaveCount(1)
  await expect(files.first()).toContainText('Rückgabe معاملة.txt')
  await expect(files.first()).toContainText('20 characters')
  // A table that was copied brings a picture of itself: its words count, and they are not taken away
  await bring('paste', 'table.txt', 'A picture', 'Amount\tWho decides')
  // A Mac gives the name of a copied file beside the file
  await bring('paste', 'gifts.txt', 'Gifts are allowed.', 'gifts.txt')
  await expect(page.locator('[data-assistant-document="ready"]')).toHaveCount(2)
  await expect(box(page)).toHaveValue('')

  // More than a chat takes, and what holds a password
  await picker.setInputFiles([
    { name: 'secret.txt', mimeType: 'text/plain', buffer: Buffer.from(`Returns are refused.\nAKIA${'IOSFODNN7QWERTYU'}\n`) },
    ...Array.from({ length: 9 }, (_, n) => ({ name: `rules-${n}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`Returns of type ${n} are refused.`) })),
  ])
  await expect(page.locator('[data-assistant-document="ready"]')).toHaveCount(9)
  await expect(files.filter({ hasText: 'secret.txt' })).toContainText(en('studio.assistant.documents.errors.secret'))
  await expect(files.last()).toContainText('A chat can have at most 10 documents')
  await expectAccessible(page)
  await shot(page, 'files')
  // The other tab of the person has none of them, and this one has them again
  await page.reload()
  await expect(files).toHaveCount(9)
  await page.goto(assistantPath(org, await makeProject(page.request, org, 'Another one', [])))
  await expect(page.locator('[data-assistant-attach]')).toBeVisible()
  await expect(files).toHaveCount(0)
})

test('a written procedure is the start', async ({ page, org, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(420_000)
  const RULES = { 'Partial refunds': 'It is at most 40 percent of the invoice amount.', 'Cash': 'Cash is never paid out.' }
  const lines = Array.from({ length: 60 }, (_, n) => `Clerks write the reason number ${n + 1} into the case, and they close it on the same day.`)
  const pages = [lines, ['A clerk can give a part of the money back.', RULES['Partial refunds']], ['The money goes back the same way.', RULES.Cash], lines]
  /** A model that finds the two rules in the piece where they stand, and nothing wrong between them. */
  const isRead = gate()
  const reader = (piece: string): FakeTurn => {
    const blocks = [...piece.matchAll(/^\[(\d+)\] ([\s\S]*?)(?=\n\[\d+\] |$(?![\s\S]))/gm)].map(([, id, text]) => ({ id: Number(id), text: text!.replaceAll(/\s+/g, ' ') }))
    const rules = Object.entries(RULES).flatMap(([title, quote]) => blocks.filter(({ text }) => text.includes(quote)).map(({ id }) => ({ title, quotes: [{ block: id, quote }], asks: [], gives: null, rows: [], otherwise: null, decides: null, from: null, until: null, unclear: [] })))
    const isComparison = blocks.length === 0
    return { content: JSON.stringify(isComparison ? { same: [], against: [], exceptions: [] } : { rules, objects: [], roles: [], dates: [] }), ...(rules.length === 0 && !isComparison && { holdUntil: isRead.promise }) }
  }
  const files = refund()
  const model = await scriptedModel(assistant({
    'Build the agent': [
      { call: { name: 'read_documents', arguments: {} } },
      { call: { name: 'propose_package_change', arguments: { summary: 'The rules of the procedure.', files: [{ path: 'agent-package.yaml', content: files['agent-package.yaml']! }], found: { entries: ['rule/partial-refunds', 'rule/cash'], owner: 'role:finance-head', valid_from: '2026-01-01' } } } },
      { content: 'Both rules of the procedure are in the draft.' },
    ],
  }, reader))
  await shareModel(page.request, org, model)
  const project = await makeProject(page.request, org, 'Refund a customer', [])
  await page.goto(assistantPath(org, project))
  await expect(page.locator('[data-assistant-attach]')).toBeVisible()

  const picker = page.locator('[data-assistant-files]')
  await picker.setInputFiles([{ name: 'refunds.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdfFile(pages.map((page) => ({ lines: page, width: 1_000, height: 1_600 })))) }])
  await expect(page.locator('[data-assistant-document="ready"]')).toContainText('refunds.pdf')
  await expect(page.locator('[data-assistant-document="ready"]')).toContainText('4 pages')
  await expectAccessible(page)
  await shot(page, 'attached')
  // It waits for the message, also after a reload
  await page.reload()
  await expect(page.locator('[data-assistant-document="ready"]')).toContainText('4 pages')
  await page.setViewportSize({ width: 320, height: 700 })
  await expectNoSidewaysScroll(page, 'the attached document at 320 px')
  await shot(page, 'attached-320')
  await page.setViewportSize({ width: 1_280, height: 800 })

  await page.locator('[data-assistant-send]').click()
  await expect(page.locator('[data-given-documents="1"]')).toContainText('refunds.pdf')
  await expect(page.locator('[data-assistant-message="person"]')).toContainText('Build the agent and its workflow from refunds.pdf. Ask me what is still open.')
  await expect(page.locator('[data-reading="now"]')).toBeVisible({ timeout: FIRST_ANSWER })
  await expect(page.locator('[data-assistant-live]')).toHaveText(en('studio.assistant.documents.live'))
  await expectAccessible(page)
  await shot(page, 'reading')
  expect(await versionsOf(page.request, org, project)).toHaveLength(1)
  isRead.open()
  await expect(page.locator('[data-reading="done"]')).toHaveText('2 rules were found in the documents.', { timeout: 60_000 })
  await expect(take(page)).toBeEnabled({ timeout: 60_000 })
  await expect(answers(page).last()).toContainText('Both rules of the procedure are in the draft.')
  // The assistant saw each rule with its sentence and its page
  expect(toolResultTexts(model.requests.at(-1)!.body).join('\n')).toContain(`“${RULES['Partial refunds']}” (refunds.pdf, page 2)`)
  await shot(page, 'draft-of-procedure')
  await take(page).click()
  await expect(page.locator('[data-assistant-saved="2"]')).toBeVisible()
  const saved = await platformClient(page.request).call('studio.versions.package', { params: { orgId: org.id, projectId: project.id, version: 2 } })
  const cash = saved.files.find(({ path }) => path === 'ontology/rules/cash.yaml')!.content
  expect(cash).toContain(RULES.Cash)
  expect(cash).toContain('state: draft')
  expect(cash).toContain('page 3')
})

test('stopping an answer, a part of a draft, and somebody who saves meanwhile', async ({ page, org, addMember, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(420_000)
  const files = refund()
  const limit = raisedLimit(files)
  const title = change(files, WORKFLOW, ['title: Look at the invoice', 'title: Find the invoice'])
  const never = gate()
  const model = await scriptedModel(assistant({
    Tell: [{ content: 'First I look at the invoice.', holdUntil: never.promise }],
    'Raise it': [propose('A higher limit, and a clearer name.', [{ path: ACTION, content: limit[ACTION]! }, { path: WORKFLOW, content: title[WORKFLOW]! }]), { content: 'Two files.' }],
  }))
  await shareModel(page.request, org, model)
  const project = await makeProject(page.request, org, 'Refund a customer', list(files))

  await page.goto(assistantPath(org, project))
  await box(page).fill('Tell me what it does. مرحبا 退款 😀')
  await page.locator('[data-assistant-send]').click()
  await expect(answers(page)).toContainText('First I look at the invoice.', { timeout: FIRST_ANSWER })
  await box(page).fill('A thought for later')
  const pressed = Date.now()
  await page.locator('[data-assistant-stop]').click()
  await expect(page.locator('[data-assistant-stopped]')).toBeVisible({ timeout: 2_000 })
  const took = Date.now() - pressed
  expect(took, `stopping took ${took} ms`).toBeLessThan(2_000)
  console.log(`[stu-3] stopped after ${took} ms`)
  await expect(answers(page)).toContainText('First I look at the invoice.')
  await expect(box(page)).toHaveValue('A thought for later')
  await page.reload()
  await expect(page.locator('[data-assistant-stopped]')).toBeVisible()
  await expect(box(page)).toHaveValue('A thought for later')
  await expect(page.locator('[data-assistant-message="person"]')).toContainText('مرحبا 退款 😀')
  never.open()

  // The next answer proposes two things
  await box(page).fill('Raise it to 8,000 euros.')
  await box(page).press('Control+Enter')
  await expect(take(page)).toBeEnabled({ timeout: 90_000 })
  await expect(page.locator('[data-draft-waiting="1"]')).toBeVisible()
  await expect(page.locator('[data-sentence]').first()).toContainText('8,000.00')
  await expect(page.locator('[data-draft-files="2"]')).toContainText('Compared with version 1')

  // With nothing chosen there is nothing to take
  await page.locator('[data-draft-choice] summary').click()
  for (const file of await page.locator('[data-draft-file]').all()) await file.press('Space')
  await expect(take(page)).toBeDisabled()
  await page.locator('[data-draft-file]').first().press('Space')
  await expect(take(page)).toBeEnabled()
  await expect(take(page)).toHaveAttribute('data-draft-take', '1')
  for (const file of (await page.locator('[data-draft-file]').all()).slice(1)) await file.press('Space')
  await expect(take(page)).toHaveAttribute('data-draft-take', '2')

  // Somebody else saves another change of the same place of the workflow
  await addMember(org, 'editor@acme.test', 'editor')
  const { request: editor } = await signedInRequestContext('editor@acme.test')
  await platformClient(editor).call('studio.versions.save', {
    params: { orgId: org.id, projectId: project.id },
    body: { base: 1, message: 'Another name', files: [{ path: WORKFLOW, content: change(files, WORKFLOW, ['title: Look at the invoice', 'title: Read the bill'])[WORKFLOW]! }], deleted: [] },
  })
  consoleGuard.allow(/status of 409/)
  await take(page).click()
  await expect(page.getByRole('alert').filter({ hasText: en('studio.assistant.errors.samePlace') })).toBeVisible()
  expect(await versionsOf(page.request, org, project)).toHaveLength(2)
  await expect(draftOf(page)).toContainText('Compared with version 2')
  await expect(page.locator('[data-draft-conflicts="1"]')).toHaveText(WORKFLOW)
  await expect(page.locator('[data-project-version="2"]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'conflict')

  // The other file can be taken, and the sentence for the box is ready
  await page.locator('[data-draft-write-again]').click()
  await expect(box(page)).toHaveValue(new RegExp(WORKFLOW))
  await expect(box(page)).toBeFocused()
  await box(page).fill('')
  await expect(take(page)).toHaveAttribute('data-draft-take', '1')
  await take(page).click()
  await expect(page.locator('[data-assistant-saved="3"]')).toBeVisible()
  const package3 = await platformClient(page.request).call('studio.versions.package', { params: { orgId: org.id, projectId: project.id, version: 3 } })
  const textOf = (path: string) => package3.files.find((file) => file.path === path)!.content
  expect([textOf(ACTION).includes('max: "8000.00"'), textOf(WORKFLOW).includes('title: Read the bill')]).toEqual([true, true])

  // Again, against what is there now: one is left out, and what is left is thrown away
  await box(page).fill('Raise it again.')
  await page.locator('[data-assistant-send]').click()
  await expect(page.locator('[data-assistant-stop]')).toHaveCount(0, { timeout: 90_000 })
  await expect(draftOf(page)).toBeVisible()
  await page.locator('[data-draft-refuse]').click()
  await expectAccessible(page)
  await page.getByRole('dialog').getByRole('button', { name: en('studio.assistant.draft.refuse') }).click()
  await expect(draftOf(page)).toHaveCount(0)
  await expect(page.locator('[data-assistant-note="refused"]')).toHaveCount(1)
  expect(await versionsOf(page.request, org, project)).toHaveLength(3)

  // A phone: the chat, or the draft, and nothing wider than the window
  await box(page).fill('Raise it once more.')
  await page.locator('[data-assistant-send]').click()
  await expect(take(page)).toBeEnabled({ timeout: 90_000 })
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(draftOf(page)).toBeHidden()
  await expectNoSidewaysScroll(page, 'the chat at 320 px')
  await expectAccessible(page)
  await shot(page, 'phone-chat')
  await page.locator('[data-assistant-to-draft]').click()
  await expect(draftOf(page)).toBeVisible()
  await expect(box(page)).toBeHidden()
  await expectNoSidewaysScroll(page, 'the draft at 320 px')
  await shot(page, 'phone-draft')
  await expectAccessible(page)
  await page.locator('[data-draft-view="files"]').click()
  await expectNoSidewaysScroll(page, 'the files of the draft at 320 px')
  await page.locator('[data-draft-view="picture"]').click()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the picture of the draft at 320 px')
  await page.setViewportSize({ width: 1280, height: 800 })

  // The chat is the person's own. Deleting it takes its draft with it.
  const chatId = new URL(page.url()).searchParams.get('chat')!
  await expect(platformClient(editor).call('studio.assistant.chat', { params: { orgId: org.id, projectId: project.id, chatId } })).rejects.toMatchObject({ status: 404 })
  await page.locator('[data-all-chats]').click()
  await expect(page.locator('[data-assistant-chats="1"]')).toContainText('Tell me what it does.')
  await expectAccessible(page)
  await shot(page, 'chats')
  await page.locator(`[data-delete-chat="${chatId}"]`).click()
  await page.getByRole('dialog').getByRole('button', { name: en('studio.assistant.delete.short') }).click()
  await expect(page.locator('[data-assistant-chats]')).toHaveCount(0)
  consoleGuard.allow(/404 \(Not Found\)/)
  await page.goto(assistantPath(org, project, `?chat=${chatId}`))
  await expect(page.locator('[data-studio-problem="studio.errors.gone"]')).toBeVisible()
  expect(allMessagesText(model.requests.at(-1)!.body)).toContain('Raise it once more.')
})

test('two windows, a lost request, too many words, another organisation, signed out, and a project that is deleted meanwhile', async ({ page, org, scriptedModel, consoleGuard, browser }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(420_000)
  consoleGuard.allow(/Failed to load resource/)
  const files = refund()
  const isRead = gate()
  const model = await scriptedModel(assistant({
    'Raise it': [propose('A higher limit.', [{ path: ACTION, content: raisedLimit(files)[ACTION]! }]), { content: 'It is raised.', holdUntil: isRead.promise }],
  }))
  await shareModel(page.request, org, model)
  const project = await makeProject(page.request, org, 'Refund a customer', list(files))
  await page.goto(assistantPath(org, project))

  // One character too many is said while the person writes, and nothing is sent
  await box(page).fill('x'.repeat(20_001))
  await expect(page.getByRole('alert')).toContainText('20,001')
  await page.locator('[data-assistant-send]').click()
  await expect(page).toHaveURL(/\/assistant$/)

  // The answer to the request is lost on the way: the words stay, and pressing again does not send them twice
  await box(page).fill('Raise it to 8,000 euros.')
  await page.route('**/assistant/chats', async (route) => {
    await route.fetch()
    await route.abort('connectionreset')
  })
  await page.locator('[data-assistant-send]').click()
  await expect(page.locator('[data-sonner-toast]')).toBeVisible({ timeout: 30_000 })
  await expect(box(page)).toHaveValue('Raise it to 8,000 euros.')
  await expect(page.locator('[data-assistant-send]')).toBeEnabled()
  await page.unroute('**/assistant/chats')
  await page.locator('[data-assistant-send]').click()
  await expect(page).toHaveURL(/chat=/)
  await expect(page.locator('[data-assistant-message="person"]')).toHaveCount(1)
  expect((await platformClient(page.request).call('studio.assistant.get', { params: { orgId: org.id, projectId: project.id } })).chats).toHaveLength(1)

  // The same chat in a second window: the answer grows in both, and what one takes the other cannot take again
  const second = await page.context().newPage()
  await second.goto(page.url())
  for (const one of [page, second]) await expect(answers(one).last()).toContainText('It is raised.', { timeout: FIRST_ANSWER })
  isRead.open()
  for (const one of [page, second]) await expect(take(one)).toBeEnabled({ timeout: 30_000 })
  await take(second).click()
  await expect(second.locator('[data-assistant-saved="2"]')).toBeVisible()
  await take(page).click()
  await expect(draftOf(page)).toHaveCount(0)
  await expect(page.locator('[data-assistant-note="accepted"]')).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveText(en('studio.assistant.errors.draftGone'))
  await expect(page.locator('[data-draft-gone]')).toBeFocused()
  await expect(page.locator('[data-project-version="2"]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'taken-in-the-other-window')
  expect(await versionsOf(page.request, org, project)).toHaveLength(2)
  await second.close()

  // The way back leads out of the chat, and forward into it again
  await page.locator('[data-all-chats]').click()
  await expect(page.locator('[data-assistant-chats="1"]')).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-assistant-message="person"]')).toHaveCount(1)

  // Another organisation, and nobody
  const { request: outside } = await signedInRequestContext('owner@globex.test')
  const chatId = new URL(page.url()).searchParams.get('chat')!
  const status = await platformClient(outside).call('studio.assistant.chat', { params: { orgId: org.id, projectId: project.id, chatId } }).then(() => 200, (error: { status?: number }) => error.status)
  expect([403, 404]).toContain(status!)
  const nobody = await browser.newContext()
  const stranger = await nobody.newPage()
  await stranger.goto(assistantPath(org, project))
  await expect(stranger).toHaveURL(/\/sign-in\?returnTo=/)
  await expect(stranger.locator('[data-studio-assistant]')).toHaveCount(0)
  await nobody.close()

  // Somebody deletes the project while the page is open
  await box(page).fill('Raise it again.')
  await deletedBeforePress(page.locator('[data-assistant-send]'), org, project)
  await expect(page.getByRole('alert').or(page.locator('[data-studio-problem], [data-project-deleted]')).first()).toBeVisible()
  await shot(page, 'project-gone')
})

test('where the proxy of a company holds every stream back, the words come all the same, and the end is the end', async ({ page, org, scriptedModel }) => {
  await shareModel(page.request, org, await scriptedModel(assistant({})))
  const project = await makeProject(page.request, org, 'Refund a customer', list(refund()))
  const [chat, answer, me] = [crypto.randomUUID(), crypto.randomUUID(), (await platformClient(page.request).call('me.get', {})).user.id]
  await inDatabase(`
    await sql\`insert into studio_chats (id, org_id, project_id, user_id, title) values (\${v.chat}, \${v.org}, \${v.project}, \${v.me}, 'Refunds')\`
    await sql\`insert into studio_chat_messages (id, org_id, chat_id, role, text, created_at, finished_at) values (gen_random_uuid(), \${v.org}, \${v.chat}, 'person', 'Who approves?', now() - interval '2 seconds', now())\`
    await sql\`insert into studio_chat_messages (id, org_id, chat_id, role, status) values (\${v.answer}, \${v.org}, \${v.chat}, 'assistant', 'streaming')\`
  `, { org: org.id, project: project.id, me, chat, answer })
  const writes = (text: string, status = 'streaming') => inDatabase(`
    await sql\`update studio_chat_messages set text = \${v.text}, seq = seq + 1, status = \${v.status}, finished_at = case when \${v.status} = 'done' then now() end where org_id = \${v.org} and id = \${v.answer}\`
  `, { org: org.id, answer, text, status })
  // nobody answers it, as when the proxy waits for the end of a stream that has none
  let streams = 0
  await page.route('**/assistant/chats/*/events', () => void streams++)
  await page.goto(assistantPath(org, project, `?chat=${chat}`))
  await expect(answers(page)).toHaveCount(1)
  await writes('Above 5,000 euros')
  await expect(answers(page)).toContainText('Above 5,000 euros', { timeout: 15_000 })
  await expect(page.locator('[data-assistant-stop]')).toBeVisible()
  await writes('Above 5,000 euros the finance team approves.', 'done')
  await expect(answers(page)).toContainText('the finance team approves.')
  await expect(page.locator('[data-assistant-stop]')).toHaveCount(0)
  await expect(box(page)).toBeEditable()
  expect(streams).toBe(1)
})

test('without an AI connection, as a viewer, and when Studio is turned off', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', list(refund()))
  await page.goto(assistantPath(org, project))
  const card = page.locator('[data-agent-setup]')
  await expect(card).toBeVisible()
  await expect(card.getByRole('link')).toHaveAttribute('href', `/o/${org.slug}/settings/ai`)
  await expect(box(page)).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'no-connection')

  // An editor cannot set it up, and hears who can
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    const { request } = await signedInRequestContext(email)
    const context = await browser.newContext({ storageState: await request.storageState() })
    const other = await context.newPage()
    await other.goto(assistantPath(org, project))
    if (role === 'editor') {
      await expect(other.locator('[data-agent-setup]')).toContainText(en('specs.agent.setup.askAdmin'))
      await expect(other.locator('[data-agent-setup-start]')).toHaveCount(0)
    } else {
      await expect(other.locator('[data-assistant-closed]')).toBeVisible()
      await expect(other.locator('[data-project-view="assistant"]')).toHaveCount(0)
      await expect(platformClient(request).call('studio.assistant.get', { params: { orgId: org.id, projectId: project.id } })).rejects.toMatchObject({ status: 403 })
    }
    await context.close()
  }

  await closeStudio(page.request, org)
  await page.reload()
  await expect(page.locator('[data-studio-assistant]')).toHaveCount(0)
})
