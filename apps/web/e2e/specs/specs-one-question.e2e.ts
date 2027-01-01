/**
 * EAS-2 (#2276): the agent asks one question at a time, on the local stack with `specs.full_depth` on for the team's organisation.
 *
 * - Six questions in a row: a press, a number key with Enter, own words, "I do not know: ask somebody", "Decide for me", Skip; what is chosen and
 *   typed is there after a reload; "Enough, write now".
 * - **Already decided**: each answer with what holds; another answer to an earlier question; a question that is open meanwhile goes away.
 * - A card with several questions, back and forth, sent once. A message of one's own in place of an answer.
 * - The keyboard alone, 320, 390, 768 and 1440 pixels, light and dark, large letters, axe.
 * - A phone: the question has the screen, and the box under it is one line until somebody touches it (WLK-1).
 * - An answer that does not reach the server, a slow one, and the same chat in two tabs.
 * - A Viewer, and the switch off: the card of before.
 *
 * No agent runs here: its answers are ended as the stack ends them (`support/chat-turns.ts`). What the agent reads and may ask is tested against the
 * database (`one-question.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { AgentChatQuestion } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { holds } from '../support/waits.ts'
import { finishWith, shareConnection } from './support/chat-turns.ts'
import { editorSpec, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'

type Choice = Extract<AgentChatQuestion, { kind: 'choice' }>
const APPROVES: Choice = {
  id: 'q1',
  kind: 'choice',
  topic: 'Who approves what',
  text: 'Who approves an invoice above 5,000 euros?',
  why: 'Your brief says "the manager", the meeting of 12 December says "two people". The audit note asks for two.',
  more: 4,
  options: [
    { id: 'a', label: 'Two different people, always', pro: 'Closes the audit finding', con: 'Slower when somebody is away', from: 'Meeting, 14:05' },
    { id: 'b', label: 'Two people, and one from the second approval on', pro: 'Common and quick', con: 'A rule more to explain' },
    { id: 'c', label: 'The manager alone', pro: 'Fast', con: 'The finding stays open' },
  ],
  recommended: 'a',
  other: true,
}
const choice = (text: string, more: Partial<Choice> = {}): Choice => ({ ...APPROVES, text, topic: 'What comes in', options: [{ id: 'a', label: `${text} Yes` }, { id: 'b', label: `${text} No` }], more: 3, ...more })
const LONG = 'Datenschutzgrundverordnungskonformitätsprüfungsprotokoll'

const chatOn = (page: Page) => page.locator('[data-agent-chat]')
/** The question that waits. */
const open = (page: Page) => chatOn(page).locator('[data-questions-state="open"]')
const part = (page: Page, name: string) => open(page).locator(`[data-course-${name}]`)
const option = (page: Page, n: number) => open(page).locator(`[data-course-choice="${n}"]`)
const decided = (page: Page) => chatOn(page).locator('[data-decided]')
const row = (page: Page, text: string) => decided(page).locator('[data-decided-row]').filter({ hasText: text })
const lastSaid = (page: Page) => chatOn(page).locator('[data-chat-message="person"]').last()
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const isFocused = (target: Locator) => expect(target).toBeFocused()
/** It stands between the upper edge of the panel's text and the question box at its lower end. */
const isUncovered = (target: Locator, message: string) =>
  expect.poll(() => target.evaluate((el) => {
    const [box, seat, dock] = [el.getBoundingClientRect(), el.closest('[data-agent-drawer-body]')!.getBoundingClientRect(), document.querySelector('[data-agent-drawer] [data-chat-dock]')!.getBoundingClientRect()]
    return box.top >= seat.top - 1 && box.bottom <= dock.top + 1
  }), { message }).toBe(true)

/** A model that never answers: with runner containers nothing but the test ends an answer. */
const silent = () => ({ content: 'ok', holdUntil: new Promise<void>(() => undefined) })

async function setUp(team: SpecsTeam, model: Parameters<typeof shareConnection>[1], roles: Parameters<typeof editorSpec>[1], isOn = true): Promise<EditorSpec> {
  await shareConnection(team, model)
  await setFlag('specs.full_depth', '--enabled', 'true', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  return editorSpec(team, roles, 'ONQ')
}

/** A chat in which the agent asked this, and the page with it. */
async function askedIn(team: SpecsTeam, target: EditorSpec, email: string, questions: readonly AgentChatQuestion[]): Promise<{ page: Page; chatId: string }> {
  const { page } = team.people[email]!
  const client = clientOf(team, team.people[email]!)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'Get started' } }, { idempotencyKey: randomUUID() })
  await asks(chat.id, questions)
  const item = page.locator(`[data-chat-item="${chat.id}"]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/ask`, item)
  await item.click()
  await expect(open(page)).toBeVisible({ timeout: 20_000 })
  return { page, chatId: chat.id }
}
/** The same chat beside the home of the project, where the question box stands over the lower end of it. */
async function besideHome(page: Page, team: SpecsTeam, target: EditorSpec, chatId: string, press: (at: Locator) => Promise<void> = (at) => at.click({ timeout: 5_000 })): Promise<void> {
  const way = page.locator('[data-agent-drawer-toggle]').filter({ visible: true }).first()
  const dots = page.locator('[data-page-bar-menu]').filter({ visible: true }).first()
  await openShown(page, team, specsPaths.project(team.orgSlug, target.project.key), way.or(dots).first())
  const chat = page.locator(`[data-agent-drawer] [data-chat-item="${chatId}"]`)
  // a narrow page with wide letters has the agent's button behind the three dots of its bar
  await expect(async () => {
    if (await chat.isHidden()) {
      if (!(await way.isVisible())) await press(dots)
      await press(way)
    }
    await expect(chat).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 45_000 })
  await press(chat)
  await expect(open(page)).toBeVisible({ timeout: 20_000 })
}
const asks = (chatId: string, questions: readonly AgentChatQuestion[], text = 'I read your files.') => finishWith(chatId, text, { questions })

/** The agent's next question is on the screen, and it is this one. */
async function isAsked(page: Page, question: AgentChatQuestion): Promise<{ isLive: boolean }> {
  const isLive = await expect(part(page, 'question')).toHaveText(question.text, { timeout: 10_000 }).then(() => true, () => false)
  // a stack without any runner (`local:dev`) has failed the answer before it was ended: the page sees the end when it is opened again
  if (!isLive) await page.reload()
  await expect(part(page, 'question')).toHaveText(question.text, { timeout: 20_000 })
  return { isLive }
}
/** What the person sent is in the chat, and the agent writes. */
const isSent = (page: Page, text: string | RegExp) => expect(lastSaid(page)).toContainText(text, { timeout: 20_000 })

/** Enter takes the answer, and the next question of the card is there. A press right after a question came is for the one before, so it is pressed again. */
async function enterTo(page: Page, next: AgentChatQuestion): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('Enter')
    await expect(part(page, 'question')).toHaveText(next.text, { timeout: 250 })
  }).toPass({ timeout: 10_000 })
}

/** Nothing is cut, nothing scrolls sideways. */
async function wellMade(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const [width, height, colorScheme] of [[320, 700, 'light'], [390, 844, 'dark'], [768, 1024, 'light'], [1440, 900, 'dark'], [1440, 900, 'light']] as const) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme })
    expect(await sideways(page), `${width}`).toBeLessThanOrEqual(1)
    for (const card of await chatOn(page).locator('[data-chat-questions], [data-decided]').all()) {
      const over = await card.evaluate((el) => [...el.querySelectorAll('*')].filter((one) => !one.closest('.sr-only') && one.getBoundingClientRect().width > 0 && one.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map((one) => one.outerHTML.slice(0, 120)))
      expect(over, `${width}`).toEqual([])
    }
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize(before)
}

const people = [{ email: EDDIE, orgRole: 'editor' as const }, { email: MIA, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

test('six questions one by one: chosen, by a key, in own words, somebody else asked, decided by the agent, skipped; and enough', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, people)
  const target = await setUp(team, await scriptedModel(silent, { reply: 'ok' }), { [EDDIE]: 'editor', [MIA]: 'editor' })
  const { page, chatId } = await askedIn(team, target, EDDIE, [APPROVES])

  await test.step('the card says where the person is, what it is about, why, and both sides of each answer', async () => {
    await isAsked(page, APPROVES)
    await expect(open(page).locator('[data-course-stand]')).toHaveText(/Question 1, about 4 more/)
    await expect(part(page, 'topic')).toHaveText('Who approves what')
    await expect(part(page, 'why')).toContainText('The audit note asks for two.')
    await expect(option(page, 1).locator('[data-course-recommended]')).toBeVisible()
    await expect(option(page, 1).locator('[data-course-pro]')).toContainText('Closes the audit finding')
    await expect(option(page, 1).locator('[data-course-con]')).toContainText('Slower when somebody is away')
    await expect(option(page, 1).locator('[data-course-from]')).toContainText('Meeting, 14:05')
    await expect(option(page, 1).getByRole('radio')).toBeChecked()
    await expect(decided(page)).toHaveCount(0)
    await wellMade(page)
  })

  await test.step('what is chosen is there after a reload; two presses are one', async () => {
    await option(page, 3).click()
    await reloadShown(page, team, open(page))
    await expect(option(page, 3).getByRole('radio')).toBeChecked()
    await part(page, 'take').dblclick()
    await isSent(page, 'The manager alone')
    await expect(chatOn(page).locator('[data-chat-message="person"]')).toHaveCount(2)
    await expect(row(page, APPROVES.text)).toContainText('The manager alone')
  })

  const second = choice('Do invoices arrive by email?')
  await test.step('a number key chooses, Enter takes it', async () => {
    await asks(chatId, [second])
    const { isLive } = await isAsked(page, second)
    await expect(open(page).locator('[data-course-stand]')).toHaveText(/Question 2, about 3 more/)
    // who answered the card before goes on with the keyboard
    if (isLive) await isFocused(part(page, 'question'))
    else await part(page, 'question').focus()
    await page.keyboard.press('2')
    await isFocused(option(page, 2).getByRole('radio'))
    await page.keyboard.press('Enter')
    await isSent(page, second.options[1]!.label)
  })

  const third = choice(`Which law holds for the ${LONG}${LONG}?`, { why: LONG.repeat(3) })
  const words = 'Both. 両方です 🙂\nAnd <b>nothing</b> else'
  await test.step('own words go before what is chosen; Shift+Enter is a new line; they are there after a reload', async () => {
    await asks(chatId, [third])
    await isAsked(page, third)
    await wellMade(page)
    await option(page, 2).click()
    await part(page, 'own').click()
    await page.keyboard.type(words.split('\n')[0]!)
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type(words.split('\n')[1]!)
    await expect(option(page, 2).getByRole('radio')).not.toBeChecked()
    await reloadShown(page, team, open(page))
    await expect(part(page, 'own')).toHaveValue(words)
    await part(page, 'own').press('Enter')
    await isSent(page, '<b>nothing</b> else')
  })

  const fourth = choice('Who owns the refunds?', { more: 1 })
  await test.step('somebody else is asked: they have an open point, and the agent goes on', async () => {
    await asks(chatId, [fourth])
    await isAsked(page, fourth)
    await part(page, 'ask').click()
    const form = open(page).locator('[data-walk-ask-form]')
    await expect(form).toBeVisible()
    await expectNoSeriousViolations(page)
    // Escape goes back, and the button has the focus again
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await isFocused(part(page, 'ask'))
    await page.keyboard.press('Enter')
    await form.locator('[data-person-input]').fill('Mia')
    await page.getByRole('option', { name: /Mia/ }).first().click()
    await form.locator('[data-walk-ask-note]').fill('You were in that meeting.')
    await form.locator('[data-walk-ask-send]').click()
    await isSent(page, 'OP-1')
    const { point } = await clientOf(team).call('specs.openPoints.get', { params: { orgId: team.orgId, projectId: target.project.id, number: 1 } })
    expect([point.title, point.ownerId, point.assumed, point.state]).toEqual([fourth.text, team.people[MIA]!.userId, fourth.options[0]!.label, 'open'])
    await expect(row(page, fourth.text)).toContainText('OP-1')
  })

  const fifth = choice('Is VAT shown on the list?', { more: 0 })
  await test.step('"Decide for me", and Skip', async () => {
    await asks(chatId, [fifth])
    await isAsked(page, fifth)
    await expect(open(page).locator('[data-course-stand]')).toHaveText(/Question 5, the last one/)
    await part(page, 'decide').click()
    await isSent(page, /The agent decides/)
    const sixth = choice('Is there an export?')
    await asks(chatId, [sixth])
    await isAsked(page, sixth)
    await part(page, 'skip').click()
    await expect(row(page, sixth.text)).toContainText('Nobody knows yet')
  })

  await test.step('"Enough, write now" takes nothing that only stood there chosen', async () => {
    const seventh = choice('Do you need an archive?')
    await asks(chatId, [seventh])
    await isAsked(page, seventh)
    await part(page, 'enough').click()
    await isSent(page, 'Enough, write now')
    const { messages } = await clientOf(team, team.people[EDDIE]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })
    expect(messages.at(-2)!.answers).toMatchObject({ enough: true, answers: [] })
    await finishWith(chatId, 'The page is written.', {})
    // the list closes when the agent is done, and can be opened
    await expect(decided(page).locator('[data-decided-toggle]')).toHaveAttribute('aria-expanded', 'false', { timeout: 20_000 })
    await decided(page).locator('[data-decided-toggle]').click()
    await expect(decided(page).locator('[data-decided-row]')).toHaveCount(5)
    await decided(page).locator('[data-decided-all]').click()
    await expect(decided(page).locator('[data-decided-row]')).toHaveCount(7)
    await wellMade(page)
  })
})

test('another answer to an earlier question; the one that is open goes away; a message of their own in place of an answer', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, people)
  const target = await setUp(team, await scriptedModel(silent, { reply: 'ok' }), { [EDDIE]: 'editor' })
  const { page, chatId } = await askedIn(team, target, EDDIE, [APPROVES])
  await part(page, 'take').click()
  await isSent(page, 'Two different people, always')
  const next = choice('How many days until it is paid?')
  await asks(chatId, [next])
  await isAsked(page, next)

  const change = decided(page).locator('[data-decided-change]')
  await test.step('Escape and "Keep it" leave it as it is', async () => {
    await row(page, APPROVES.text).click()
    await expect(change.locator('[data-course-choice="1"]').getByRole('radio')).toBeChecked()
    await isFocused(change.locator('[data-course-question]'))
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(change).toHaveCount(0)
    await isFocused(row(page, APPROVES.text))
    await page.keyboard.press('Enter')
    await change.locator('[data-decided-save]').click()
    await expect(change).toHaveCount(0)
    // the same answer again is no change
    await expect(chatOn(page).locator('[data-chat-message="person"]')).toHaveCount(2)
    await isAsked(page, next)
  })

  await test.step('another answer goes to the agent, and says what it was about', async () => {
    await row(page, APPROVES.text).click()
    await change.locator('[data-course-choice="3"]').click()
    await change.locator('[data-decided-save]').click()
    await isSent(page, 'The manager alone')
    await isSent(page, APPROVES.text)
    await expect(open(page)).toHaveCount(0)
    await expect(chatOn(page).locator('[data-questions-changed]')).toHaveCount(1)
    await expect(chatOn(page).locator('[data-questions-closed]')).toContainText('You changed an earlier answer here')
    await finishWith(chatId, 'Then nobody needs a deputy.', {})
    await reloadShown(page, team, decided(page))
    await decided(page).locator('[data-decided-toggle]').click()
    await expect(row(page, APPROVES.text)).toContainText('The manager alone')
  })

  await test.step('a question back is a message; the card says so', async () => {
    const client = clientOf(team, team.people[EDDIE]!)
    await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId }, body: { text: 'And now?' } }, { idempotencyKey: randomUUID() })
    const back = choice('Who may see it?')
    await asks(chatId, [back])
    await reloadShown(page, team, open(page))
    await chatOn(page).locator('[data-chat-question]').fill('What do you mean by that?')
    await chatOn(page).locator('[data-chat-send]').click()
    await isSent(page, 'What do you mean by that?')
    await expect(chatOn(page).locator('[data-questions-closed]').last()).toContainText('You went on with a message of your own.')
  })
})

test('several questions on one card come one after the other, by keyboard alone, and go to the agent once', async ({ browser, browserName, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, people)
  const target = await setUp(team, await scriptedModel(silent, { reply: 'ok' }), { [EDDIE]: 'editor' })
  const card: AgentChatQuestion[] = [{ ...APPROVES, more: 0 }, { id: 'q2', kind: 'text', text: 'What is the app called?', topic: 'The name', more: 0 }, choice('Is it for one country?', { id: 'q3', more: 0 })]
  const { page, chatId } = await askedIn(team, target, EDDIE, card)
  await expect(open(page).locator('[data-course-stand]')).toHaveText(/Question 1, about 2 more/)
  await part(page, 'question').focus()
  // WLK-1: on a screen too low for the answers and their button together, the one that the keys are on is read whole
  await besideHome(page, team, target, chatId)
  await part(page, 'question').focus()
  const before = page.viewportSize()!
  await page.setViewportSize({ width: before.width, height: 640 })
  await page.keyboard.press('1')
  const last = card[0]!.kind === 'choice' ? card[0]!.options.length : 0
  // from the first answer Up leads to the last one; Safari has no way round, so there it goes the whole way down and up again
  const way = browserName === 'webkit' ? ([['ArrowDown', 2], ['ArrowDown', last], ['ArrowUp', 2], ['ArrowUp', 1]] as const) : ([['ArrowUp', last], ['ArrowDown', 1]] as const)
  for (const [key, n] of [['ArrowDown', 2], ['ArrowUp', 1], ...way] as const) {
    await page.keyboard.press(key)
    await isFocused(option(page, n).getByRole('radio'))
    await isUncovered(option(page, n), `answer ${n} after ${key}`)
  }
  await page.keyboard.press('Tab')
  await isFocused(part(page, 'own'))
  await isUncovered(part(page, 'own'), 'the field for own words after Tab')
  await page.keyboard.type('One. ')
  for (let line = 0; line < 4; line++) await page.keyboard.press('Shift+Enter')
  await isUncovered(part(page, 'own'), 'the field for own words while it grows')
  await page.setViewportSize(before)
  await part(page, 'question').focus()
  await page.keyboard.press('2')
  await enterTo(page, card[1]!)
  await isFocused(part(page, 'question'))
  // nothing to take yet
  await expect(part(page, 'take')).toBeDisabled()
  await page.keyboard.press('Tab')
  await isFocused(part(page, 'own'))
  await page.keyboard.type('Rechnungen')
  await enterTo(page, card[2]!)
  await part(page, 'back').click()
  await expect(part(page, 'own')).toHaveValue('Rechnungen')
  await part(page, 'own').focus()
  await enterTo(page, card[2]!)
  await expect(chatOn(page).locator('[data-chat-message="person"]')).toHaveCount(1)
  await isFocused(part(page, 'question'))
  await expect(async () => {
    await page.keyboard.press('Enter')
    await expect(chatOn(page).locator('[data-chat-message="person"]')).toHaveCount(2, { timeout: 1_000 })
  }).toPass({ timeout: 20_000 })
  const { messages } = await clientOf(team, team.people[EDDIE]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })
  expect(messages.at(-2)!.answers!.answers).toEqual([{ questionId: 'q1', optionId: 'b' }, { questionId: 'q2', text: 'Rechnungen' }, { questionId: 'q3', optionId: 'a' }])
})

test('an answer that does not reach the server is said and not lost; a slow one is waited for; the same chat in two tabs', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, people)
  const target = await setUp(team, await scriptedModel(silent, { reply: 'ok' }), { [EDDIE]: 'editor' })
  const { page, chatId } = await askedIn(team, target, EDDIE, [APPROVES])
  const guard = team.people[EDDIE]!.consoleGuard
  guard.allow(/500|409|ERR_FAILED/)
  const second = await page.context().newPage()
  guard.attach(second)
  await openShown(second, team, page.url(), open(second))

  const sends = `**/agent-chats/${chatId}/messages`
  await test.step('the server answers 500, then the line is gone: one sentence, the question stays with what was typed', async () => {
    await part(page, 'own').fill('Three people')
    for (const fail of ['500', 'line'] as const) {
      await page.route(sends, (route) => (fail === '500' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"x"}}' }) : route.abort()))
      await part(page, 'take').click()
      await expect(chatOn(page).locator('[data-chat-problem]')).toBeVisible()
      await expect(part(page, 'own')).toHaveValue('Three people')
      await expect(part(page, 'take')).toBeEnabled()
      await page.unroute(sends)
    }
    await expectNoSeriousViolations(page)
  })

  await test.step('it is sent once while the server takes its time, and nothing else can be pressed', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => { release = r })
    let sent = 0
    await page.route(sends, async (route) => { sent++; await held; await route.continue() })
    await part(page, 'take').click()
    await expect(part(page, 'take')).toHaveAttribute('aria-busy', 'true')
    for (const name of ['take', 'ask', 'decide', 'skip', 'enough']) await expect(part(page, name)).toBeDisabled()
    await part(page, 'question').press('Enter')
    await part(second, 'own').fill('Four people, with a stamp')
    release()
    await isSent(page, 'Three people')
    expect(sent).toBe(1)
    await page.unroute(sends)
  })

  await test.step('the other tab shows what was answered, answers nothing twice, and keeps what was being typed there', async () => {
    // the question may go away in the moment of the press: the tab hears of the answer by itself
    if (await open(second).count()) await part(second, 'take').click({ timeout: 5_000 }).catch(() => undefined)
    await expect(open(second)).toHaveCount(0, { timeout: 20_000 })
    await isSent(second, 'Three people')
    await expect(chatOn(second).locator('[data-questions-unsent]')).toContainText('Four people, with a stamp')
    await expect(chatOn(page).locator('[data-questions-unsent]')).toHaveCount(0)
    // said once: the card for what was typed in a form that closed leaves it out (shell/closed-typing.ts)
    await holds(() => second.locator('[data-kept-typing]').count(), 0, 1_000, 'the card of what was typed')
    await expect(chatOn(second).locator('[data-chat-message="person"]')).toHaveCount(2)
  })
})

test('WLK-1: on a phone the question has the screen, and the box for something else is one line until somebody touches it', async ({ browser, browserName, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, people)
  const target = await setUp(team, await scriptedModel(silent, { reply: 'ok' }), { [EDDIE]: 'editor' })
  const { page, chatId } = await askedIn(team, target, EDDIE, [APPROVES])
  const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, ...(browserName === 'firefox' ? {} : { isMobile: true }), baseURL: new URL(page.url()).origin })
  try {
    const phone = await context.newPage()
    await besideHome(phone, team, target, chatId, (at) => at.tap({ timeout: 5_000 }))
    await expect(part(phone, 'question')).toHaveText(APPROVES.text, { timeout: 20_000 })
    const dock = phone.locator('[data-agent-drawer] [data-chat-dock]')
    const box = dock.locator('[data-chat-question]')
    const actions = dock.locator('[data-chat-actions]')
    const isOneLine = async () => {
      await expect(actions).toBeHidden()
      await expect.poll(() => dock.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(72)
    }
    await expect(box).not.toBeFocused()
    await isOneLine()
    await expectNoSeriousViolations(phone)

    // touched, it is the whole box; with words in it, it stays that also while the question is answered
    await box.tap()
    await expect(actions).toBeVisible()
    await box.fill('One more thing')
    await option(phone, 2).tap()
    await expect(option(phone, 2).getByRole('radio')).toBeChecked()
    await expect(actions).toBeVisible()
    await box.fill('')
    await option(phone, 1).tap()
    await isOneLine()

    // the next question comes while the empty box has the focus: a phone would show its keyboard over it
    await part(phone, 'take').tap()
    await isSent(phone, 'Two different people, always')
    await box.focus()
    const second = choice('Do invoices arrive by email?')
    await asks(chatId, [second])
    const { isLive } = await isAsked(phone, second)
    if (isLive) await isFocused(part(phone, 'question'))
    await isOneLine()
    expect(await sideways(phone)).toBeLessThanOrEqual(1)
  } finally {
    await context.close()
  }
})

test('a Viewer answers and cannot ask somebody else; with the switch off the card is the one of before', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, people)
  const target = await setUp(team, await scriptedModel(silent, { reply: 'ok' }), { [EDDIE]: 'editor', [VICTOR]: 'viewer' })
  const victor = await askedIn(team, target, VICTOR, [APPROVES])
  await expect(part(victor.page, 'take')).toBeEnabled()
  await expect(part(victor.page, 'ask')).toHaveCount(0)
  await part(victor.page, 'take').click()
  await isSent(victor.page, 'Two different people, always')

  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const before = choice('Is there an export?', { other: false })
  const eddie = await askedIn(team, target, EDDIE, [before])
  await expect(open(eddie.page).locator('[data-questions-submit]')).toBeVisible()
  await expect(eddie.page.locator('[data-one-question]')).toHaveCount(0)
  await expect(open(eddie.page).locator('[data-questions-skip]')).toBeVisible()
})
