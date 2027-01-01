/**
 * One person has the same thing open twice (QAL): in two tabs, in a tab that they duplicated, or on a computer and a phone. What
 * they do in one place is in the other one without a reload, and nothing tells them that "somebody" was faster when it was them:
 *
 * - a chat with the agent: a question, one that waits in the queue, Cancel and Delete in one tab are in the other one, and what
 *   stands in the box there stays; asked on the phone meanwhile, the computer shows the answer that is being written;
 * - the dialogs Approve and Send back that stayed open in a second tab say that there is nothing left to do, with a reason that was
 *   typed there to copy;
 * - the caret of the other tab says "You, elsewhere" there, and the person's name to everybody else;
 * - a comment that was begun before the tab was duplicated is sent once: the copy empties its box;
 * - a notification that was read on the phone leaves the bell on the computer.
 *
 * Two people at the same thing: `specs-two-people.e2e.ts`. No runner is needed: an answer is ended or canceled here.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { finishWith, shareConnection } from './support/chat-turns.ts'
import { pressStep, stepsOffered } from './support/document-actions.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { expectPanelOpen } from './support/side-panel.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const ADAM = 'admin@acme.test'
const SENTENCE = 'WHEN a basket is empty THEN the shop SHALL say so'
const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'A basket is kept for thirty days.', '', '## Requirements', '', '### Requirement 1', '', '**User Story:** As a customer, I want to find my basket again, so that I can go on.', '', '#### Acceptance Criteria', '', `1. ${SENTENCE}`, ''].join('\n')

/** The same browser: a second tab of the same person. */
const secondTab = (page: Page) => page.context().newPage()
/** Another device: signed in as the same person, and no tab of the first browser hears it. */
const phoneOf = async (browser: Browser, page: Page) => (await browser.newContext({ storageState: await page.context().storageState() })).newPage()

const messages = (page: Page) => page.locator('[data-agent-chat] [data-chat-messages]')
const asked = (page: Page, text: string) => messages(page).locator('[data-chat-message="person"]').filter({ hasText: text })
const waiting = (page: Page) => messages(page).locator('[data-chat-waiting]')
const box = (page: Page) => page.locator('[data-agent-chat] [data-chat-question]')
const cancel = (page: Page) => page.locator('[data-agent-chat] [data-chat-cancel]')
const soon = { timeout: 5_000 }

async function chatOf(team: SpecsTeam, target: EditorSpec) {
  const client = clientOf(team, team.people[ANA])
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  const params = { orgId: team.orgId, chatId: chat.id }
  const ask = (text: string) => client.call('specs.agentChats.send', { params, body: { text } }, { idempotencyKey: crypto.randomUUID() })
  await ask('How long is a basket kept?')
  await finishWith(chat.id, 'For thirty days.', {})
  return { client, params, ask, path: `${specsPaths.project(team.orgSlug, target.project.key)}/ask?chat=${chat.id}` }
}

test('a chat with the agent in two tabs: a question, the queue, Cancel and Delete are in both, and a draft stays', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const target = await editorSpec(team, { [ANA]: 'editor' }, 'TAB')
  const chat = await chatOf(team, target)
  const one = team.people[ANA]!.page
  const two = await secondTab(one)
  for (const page of [one, two]) await openShown(page, team, chat.path, asked(page, 'How long is a basket kept?'))

  // asked in the first: the second shows the question, and the answer that is being written, with its Cancel
  await box(two).fill('What did I want to ask here?')
  await box(one).fill('And after that?')
  await box(one).press('Control+Enter')
  await expect(asked(one, 'And after that?')).toBeVisible()
  await expect(asked(two, 'And after that?')).toBeVisible(soon)
  await expect(cancel(two)).toBeVisible(soon)
  await expect(box(two)).toHaveValue('What did I want to ask here?')

  // asked in the second while the agent answers: it waits, in both
  await two.locator('[data-chat-queue]').click()
  await expect(waiting(two)).toHaveCount(1)
  await expect(waiting(one)).toContainText('What did I want to ask here?', soon)
  // taken away in the first, gone in the second
  await waiting(one).locator('[data-chat-remove-queued]').click()
  await expect(waiting(one)).toHaveCount(0)
  await expect(waiting(two)).toHaveCount(0, soon)

  // cancelled in the second: the first can ask again, and does
  await cancel(two).click()
  await expect(cancel(two)).toHaveCount(0)
  await expect(cancel(one)).toHaveCount(0, soon)
  await expect(one.locator('[data-chat-send]')).toBeVisible()
  await box(one).fill('Who decided that?')
  await one.locator('[data-chat-send]').click()
  await expect(asked(two, 'Who decided that?')).toBeVisible(soon)
  await cancel(two).click()
  await expect(cancel(one)).toHaveCount(0, soon)

  // deleted in the first: the second says so, and keeps what stands in its box
  await box(two).fill('A long question that I have not sent yet.')
  const row = one.locator(`[data-chat-row="${chat.params.chatId}"]`)
  await one.locator('[data-chat-delete]').click()
  await one.locator('[data-chat-delete-yes]').click()
  await expect(row).toHaveCount(0)
  await expect(two.getByText(en('specs.agent.chat.errors.chatDeleted'))).toBeVisible(soon)
  await expect(two.locator(`[data-chat-row="${chat.params.chatId}"]`)).toHaveCount(0)
  await expect(box(two)).toHaveValue('A long question that I have not sent yet.')
  await expectNoSeriousViolations(two)
})

test('a chat that went on on the phone: the computer shows the answer that is being written instead of only refusing', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const target = await editorSpec(team, { [ANA]: 'editor' }, 'TEL')
  const chat = await chatOf(team, target)
  const { page, consoleGuard } = team.people[ANA]!
  consoleGuard.allow('the server responded with a status of 409')
  await openShown(page, team, chat.path, asked(page, 'How long is a basket kept?'))
  await chat.ask('Asked on the phone')

  await box(page).fill('Asked on the computer')
  await page.locator('[data-chat-send]').click()
  await expect(asked(page, 'Asked on the phone')).toBeVisible(soon)
  await expect(page.locator('[data-agent-chat]').getByText(en('specs.agent.chat.errors.turnInProgress'))).toBeVisible()
  await expect(cancel(page)).toBeVisible()
  // what was written is still there, and waits with the next press
  await expect(box(page)).toHaveValue('Asked on the computer')
  await page.locator('[data-chat-queue]').click()
  await expect(waiting(page)).toContainText('Asked on the computer')
  await expect(asked(page, 'Asked on the phone')).toHaveCount(1)

  // the phone cancels both: back in the window the computer knows
  await chat.client.call('specs.agentChats.removeQueued', { params: { ...chat.params, messageId: (await chat.client.call('specs.agentChats.get', { params: chat.params })).messages.find((m) => m.status === 'queued')!.id } })
  await chat.client.call('specs.agentChats.cancel', { params: chat.params })
  await expect(cancel(page)).toHaveCount(0, soon)
})

test('Approve and Send back that stayed open in a second tab say that nothing is left to do, and keep a reason to copy', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await editorSpec(team, { [ANA]: 'editor' }, 'OVR')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const one = team.owner.page
  const two = await secondTab(one)
  const approve = (page: Page) => page.locator('[data-settings-dialog="approve-phase"]')
  const over = (page: Page) => page.locator('[data-settings-dialog="nothing-left"]')
  for (const page of [one, two]) await openDocument(page, team, target, 'requirements')

  // Approve is open in both; it is pressed in the first
  for (const page of [two, one]) {
    await pressStep(page, 'requirements', 'approve')
    await expect(approve(page).locator('[data-approve-confirm]')).toBeEnabled()
  }
  await approve(one).locator('[data-approve-confirm]').click()
  await expect(approve(one)).toBeHidden()
  await expect(over(two)).toBeVisible({ timeout: 10_000 })
  await expect(approve(two)).toHaveCount(0)
  await expect(over(two)).toContainText(en('specs.approvals.over.title'))
  await expect(over(two).locator('[data-nothing-left="approve"]')).toHaveText(/ is approved already\.$/)
  await expectNoSeriousViolations(two)
  await two.keyboard.press('Enter')
  await expect(over(two)).toHaveCount(0)
  await expect.poll(() => stepsOffered(two, 'requirements')).toContain('reopen')

  // Reopen in both, with a reason that was typed for nothing
  const reopen = (page: Page) => page.locator('dialog[open]').filter({ has: page.locator('[data-reopen-reason]') })
  await pressStep(two, 'requirements', 'reopen')
  await reopen(two).locator('[data-reopen-reason]').fill('The price was wrong.')
  await pressStep(one, 'requirements', 'reopen')
  await reopen(one).locator('[data-reopen-reason]').fill('The price of the day was wrong.')
  await reopen(one).locator('[data-reopen-confirm]').click()
  await expect(reopen(one)).toHaveCount(0)
  await expect(over(two).locator('[data-nothing-left="reopen"]')).toHaveText(/ is open again already\.$/, { timeout: 10_000 })
  await expect(over(two).locator('[data-nothing-left-written]')).toContainText('The price was wrong.')
  // whoever closes it at once, with a letter that they were typing, gets the words back on a card (closed-typing.ts); here they are read first
  await holds(() => over(two).isVisible(), true, 600, 'what nothing is left of stays until it is closed')
  await over(two).getByRole('button', { name: en('specs.approvals.over.close') }).click()
  await expect(over(two)).toHaveCount(0)
  await expect.poll(() => stepsOffered(two, 'requirements')).toContain('approve')
})

test('the caret of the other tab says "You, elsewhere" there, and the name to a colleague', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: ADAM, orgRole: 'admin' }])
  const target = await editorSpec(team, { [ANA]: 'editor', [ADAM]: 'admin' }, 'CAR')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const one = team.people[ANA]!.page
  const two = await secondTab(one)
  const adam = team.people[ADAM]!.page
  for (const page of [one, two, adam]) await openDocument(page, team, target, 'requirements')
  const label = (page: Page) => editorContent(page).locator(`[data-caret-user="${team.people[ANA]!.userId}"] .collaboration-carets__label`).first()
  await caretAtEndOf(one, SENTENCE)
  await one.keyboard.type(' in one sentence')
  await expect(label(two)).toHaveText(en('specs.editor.presence.elsewhere'))
  await expect(label(adam)).not.toHaveText(en('specs.editor.presence.elsewhere'))
  await expect(label(adam)).not.toHaveText('')
  await expect(editorContent(two)).toContainText(`${SENTENCE} in one sentence`)
})

test('a comment that was begun before the tab was duplicated is sent once', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await editorSpec(team, { [ANA]: 'editor' }, 'DUP')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const at = { orgId: team.orgId, documentId }
  const thread = await clientOf(team).call('specs.comments.createThread', { params: at, body: { anchor: { type: 'document' }, body: 'How long is a basket kept?' } })
  const reply = (page: Page) => page.locator('[data-comment-thread-view] [data-comment-input]').last()
  const one = team.people[ANA]!.page
  await openShown(one, team, `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')}?thread=${thread.id}`, one.locator('[data-comment-thread-view]'))
  await expectPanelOpen(one, 'comments')
  await reply(one).fill('Thirty days, says the contract.')
  // Duplicate tab: what the tab keeps for itself is copied with it
  const [two] = await Promise.all([one.waitForEvent('popup'), one.evaluate(() => void window.open(location.href))])
  await expect(reply(two)).toHaveValue('Thirty days, says the contract.', { timeout: 30_000 })

  await one.locator('[data-comment-thread-view] [data-comment-send]').last().click()
  await expect(reply(one)).toHaveValue('')
  await expect(reply(two)).toHaveValue('', soon)
  await expect(two.locator('[data-comment-thread-view] [data-comment-id]')).toHaveCount(2)
  // and it does not come back
  await two.reload()
  await expect(two.locator('[data-comment-thread-view] [data-comment-id]')).toHaveCount(2, { timeout: 30_000 })
  await expect(reply(two)).toHaveValue('')
  const { items } = await clientOf(team).call('specs.comments.listThreads', { params: at, query: { status: 'all' } })
  expect(items.flatMap((one) => one.comments.map((comment) => comment.body))).toEqual(['How long is a basket kept?', 'Thirty days, says the contract.'])
})

test('notifications that were read on the phone leave the bell on the computer', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await editorSpec(team, { [ANA]: 'editor' }, 'BEL')
  const computer = team.people[ANA]!.page
  const phone = await phoneOf(browser, computer)
  const bell = (page: Page) => page.locator('[data-notification-bell]')
  const home = specsPaths.project(team.orgSlug, target.project.key)
  for (const page of [computer, phone]) await openShown(page, team, home, bell(page))
  await expect(bell(computer)).toHaveAttribute('data-unread', /^\d+$/)
  await bell(phone).click()
  const all = phone.locator('[data-notification-mark-all]')
  if (await all.isEnabled()) await all.click()
  else await phone.keyboard.press('Escape')
  await expect(bell(computer)).toHaveAttribute('data-unread', '0')

  const body = `@[Ana](user:${team.people[ANA]!.userId}) please look`
  await clientOf(team).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: target.documents.requirements! }, body: { anchor: { type: 'document' }, body } })
  await expect(bell(computer)).toHaveAttribute('data-unread', '1', { timeout: 15_000 })
  await expect(bell(phone)).toHaveAttribute('data-unread', '1', { timeout: 15_000 })
  // the menu of before is closing or closed
  await expect(phone.locator('[data-notification-menu]')).toHaveCount(0)
  await bell(phone).click()
  await all.click()
  await expect(bell(phone)).toHaveAttribute('data-unread', '0')
  await expect(bell(computer)).toHaveAttribute('data-unread', '0', soon)
  await phone.context().close()
})
