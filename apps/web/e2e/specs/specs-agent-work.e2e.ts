/**
 * TIM-1 (#2261): a request to write that takes longer than one turn, in the browser on the local stack, with the switch `specs.full_depth` on for the
 * team's organisation. What the agent does is played (`support/answer-progress.ts`), so the test knows when each came; the parts themselves, their money
 * and what a server that is gone leaves behind are tested with the platform (`work.integration.ts`).
 *
 * - The card says for how long it writes, what it cost and how far the page is, each within a second; the page that the agent writes in says so under its
 *   name and in its bar. Somebody who closes the page and comes back finds the same. A question meanwhile waits.
 * - Stopped with the keyboard: what is there, what is missing, **Go on**, once however often it is pressed.
 * - Out of money: how much is needed, and who can allow it: an editor reads it, an owner gets the way to the settings.
 * - 320 to 1440 pixels, a page with a name of 200 characters, light and dark, less motion, axe. What is read out changes once a minute.
 * - With the switch off a request to write is an answer as before.
 */
import type { Page } from '@playwright/test'
import type { AgentChatTodo } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { holds } from '../support/waits.ts'
import { answerPlayer, type AnswerPlayer, type Played } from './support/answer-progress.ts'
import { shareConnection } from './support/chat-turns.ts'
import { editorSpec, openDocument, type EditorSpec } from './support/spec-editor.ts'
import { showTab } from './support/side-panel.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const REQUEST = 'Write a complete specification of trying a failed payment again. Read the handbook and the code first.'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const card = (page: Page) => answer(page).locator('[data-answer-work]')
const end = (page: Page) => answer(page).locator('[data-work-end]')
const askPage = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.project(team.orgSlug, target.project.key)}/ask`

const LIST: AgentChatTodo = {
  lines: [
    { id: 't1', words: 'Read the handbook and 14 files', state: 'done' },
    { id: 't2', words: 'List the requirements, 14', state: 'done' },
    { id: 't3', words: 'Write them', state: 'doing' },
    { id: 't4', words: 'Go through the 13 cases', state: 'open' },
    { id: 't5', words: 'A second agent checks', state: 'open' },
  ],
  more: 0,
}
const TITLES = ['Tell the customer why', 'Keep the order', 'Try the payment again', 'Offer another card', 'Charge once', 'Send a link', 'Ask before the last try', 'Tell the shop', 'Keep a record', 'Stop after three tries', 'Give the products back', 'Say it in every language', 'Work without a mouse', 'Answer in two seconds']
/** The page `title` with `written` of its 14 requirements: on a card, or the document `documentId`. */
const pageOf = (written: number, documentId: string | null = null, title = 'Failed payment retry'): NonNullable<Played['pages']>[number] => ({
  key: documentId ? `doc:${documentId}` : 'card:failed payment retry', title, documentId, proposalId: null, unit: 'requirements', planned: TITLES, written: TITLES.slice(0, written),
})
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

async function setUp(team: SpecsTeam, scriptedModel: StartScriptedModel, ownerGuard: ConsoleGuard, key: string, isOn = true): Promise<EditorSpec> {
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  await setFlag('specs.full_depth', '--enabled', 'true', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  // where the stack has runners, a real turn must not write into the answer that is played: its model never answers
  await shareConnection(team, await scriptedModel(() => ({ content: '', holdUntil: new Promise<void>(() => undefined) }), { reply: 'ok' }))
  return editorSpec(team, { [ANA]: 'editor' }, key)
}

/** Asks in the chat of `page`; the player of its answer. `as`: who asks. */
async function ask(page: Page, team: SpecsTeam, projectId: string, text: string, as: Page = page): Promise<{ player: AnswerPlayer; chatId: string }> {
  await box(page).fill(text)
  await expect(chat(page).locator('[data-chat-send]')).toBeEnabled()
  await chat(page).locator('[data-chat-send]').click()
  await expect(answer(page)).toHaveAttribute('data-answer-status', 'streaming', { timeout: 15_000 })
  const [made] = (await clientOf(team, as).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
  return { player: await answerPlayer(team.orgId, made!.id), chatId: made!.id }
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Nothing of the answer is wider than the chat. */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: no sideways scroll`).toBeLessThanOrEqual(1)
  const over = await answer(page).evaluate((li) => {
    const room = li.getBoundingClientRect()
    return [...li.querySelectorAll('[data-answer-work] *, [data-work-end] *')].filter((el) => el.getBoundingClientRect().right > room.right + 1 && el.getBoundingClientRect().width > 1).map((el) => el.outerHTML.slice(0, 120))
  })
  expect(over, `${what}: nothing is cut`).toEqual([])
}

test('TIM-1: the card says how long, what it cost and how far; the page it writes in says so too; closed and opened again it is the same', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'WRA')
  const requirements = target.documents.requirements!
  const ana = team.people[ANA]!.page
  await openDocument(ana, team, target, 'requirements')
  await showTab(ana, 'agent')
  await expect(box(ana)).toBeVisible()
  const { player } = await ask(ana, team, target.project.id, REQUEST)
  try {
    // from the first moment: it works, and the person can leave
    await expect(card(ana)).toBeVisible()
    await expect(card(ana).locator('[data-work-since]')).toHaveText('Works for less than a minute')
    await expect(card(ana).locator('[data-work-leave]')).toHaveText('You can close this page. What is written stays, and you get a message when it is done.')
    await expect(ana.locator('[data-agent-writes]')).toHaveCount(0)

    await player.play({ todo: LIST, work: { startedAt: ago(11.2), spentUsd: 0.42 }, pages: [pageOf(9, requirements)] })
    await expect(card(ana).locator('[data-work-since]')).toHaveText('Writes for 11 minutes', { timeout: 1_000 })
    await expect(card(ana).locator('[data-work-cost]')).toContainText('$0.42')
    await expect(card(ana).locator('[data-todo-line="t3"]')).toContainText('Write them, 9 of 14')
    await expect(card(ana).locator('[data-todo-line]')).toHaveCount(5)
    // the page: in its bar and under its name. The card in the chat does not say the second a second time
    const bar = ana.locator('.page-bar-state')
    await expect(bar).toHaveText('The agent writes here, 9 of 14 requirements', { timeout: 1_000 })
    await expect(ana.locator('[data-agent-writes-note]')).toHaveText('You can close this page. What is written stays, and you get a message when it is done.')
    await expect(card(ana).locator('[data-work-leave]')).toHaveCount(0)
    for (const colorScheme of ['light', 'dark'] as const) {
      await ana.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(ana)
    }
    await ana.emulateMedia({ colorScheme: 'light' })
    const shots = process.env.TIM1_SHOTS
    if (shots) await ana.screenshot({ path: `${shots}/card-and-page.png` })

    // another requirement: both within a second
    await player.play({ pages: [pageOf(10, requirements)], work: { spentUsd: 0.47 } })
    await expect(bar).toHaveText('The agent writes here, 10 of 14 requirements', { timeout: 1_000 })
    await expect(card(ana).locator('[data-todo-line="t3"]')).toContainText('10 of 14', { timeout: 1_000 })

    // a question meanwhile waits for it
    await box(ana).fill('Which limit holds for gift cards?')
    await box(ana).press('Enter')
    await expect(chat(ana).locator('[data-chat-message="person"]').last()).toContainText('Which limit holds for gift cards?')
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'streaming')
    await expect(chat(ana).locator('[data-chat-message="agent"]')).toHaveCount(1)

    // the page is closed, the agent goes on, and somebody comes back
    const context = ana.context()
    const url = ana.url()
    await ana.goto('about:blank')
    await player.play({ pages: [pageOf(12, requirements)], work: { spentUsd: 0.6 } })
    const again = await context.newPage()
    await again.goto(url)
    await expect(answer(again).locator('[data-todo-line="t3"]')).toContainText('Write them, 12 of 14', { timeout: 45_000 })
    await expect(again.locator('.page-bar-state')).toHaveText('The agent writes here, 12 of 14 requirements')

    // done: the page has its own state again, the answer its one line, and the next question starts
    await player.play({ todo: { ...LIST, lines: LIST.lines.map((l) => ({ ...l, state: 'done' as const })) }, pages: [pageOf(14, requirements)], work: { endedWhy: 'done' }, text: 'All 14 requirements are suggested on the page. ' })
    await player.play({ end: { status: 'done', costUsd: 0.7 } })
    await expect(chat(again).locator('[data-answer-work]')).toHaveCount(0, { timeout: 5_000 })
    await expect(again.locator('[data-agent-writes]')).toHaveCount(0)
    await expect(again.locator('[data-agent-writes-note]')).toHaveCount(0)
    await expect(chat(again).locator('[data-answer-progress="folded"]').first()).toContainText('5 of 5 done')
    await expect(chat(again).locator('[data-work-end]')).toHaveCount(0)
    await again.close()
  } finally {
    await player.close()
  }
})

test('TIM-1: stopped with the keyboard it says what is there and what is missing, and Go on asks once', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'WRB')
  const ana = team.people[ANA]!.page
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player, chatId } = await ask(ana, team, target.project.id, REQUEST)
  await player.play({ todo: LIST, work: { startedAt: ago(4), spentUsd: 0.2 }, pages: [pageOf(9)], text: 'Here is what I have so far. ' })
  await player.close()
  const stop = card(ana).locator('[data-work-stop]')
  await expect(stop).toBeVisible()
  await stop.focus()
  await ana.keyboard.press('Enter')
  await expect(end(ana)).toHaveAttribute('data-work-end', 'stopped', { timeout: 15_000 })
  await expect(end(ana)).toContainText('You stopped the agent. What is written stays.')
  await expect(end(ana)).toContainText('Failed payment retry: 9 of 14 requirements written. Still missing: Stop after three tries, Give the products back, Say it in every language, Work without a mouse, and Answer in two seconds.')
  await expect(answer(ana).locator('[data-todo-line="t3"]')).toContainText('stopped here')
  await expect(answer(ana)).not.toContainText('The answer was canceled.')
  await expectNoSeriousViolations(ana)
  const shots = process.env.TIM1_SHOTS
  if (shots) await answer(ana).screenshot({ path: `${shots}/stopped.png` })
  await reloadShown(ana, team, end(ana))

  const goOn = end(ana).locator('[data-work-go-on]')
  // the server is in trouble: it says so, what is written and the button stay
  team.people[ANA]!.consoleGuard.allow('the server responded with a status of 500')
  await ana.route('**/agent-chats/*/messages', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
  await goOn.click()
  await expect(chat(ana).locator('[data-chat-problem]')).toBeVisible({ timeout: 30_000 })
  await expect(goOn).toBeEnabled()
  await expect(end(ana)).toContainText('9 of 14 requirements written')
  await ana.unroute('**/agent-chats/*/messages')

  await ana.route('**/agent-chats/*/messages', async (route) => {
    await new Promise((done) => setTimeout(done, 2_000))
    await route.continue()
  })
  await goOn.dblclick()
  await expect(goOn).toBeDisabled()
  await expect(chat(ana).locator('[data-chat-message="person"]').last()).toContainText('Go on with what is missing.', { timeout: 15_000 })
  // it works again, as a request to write: the server took it as one
  await expect(card(ana)).toBeVisible()
  await expect(chat(ana).locator('[data-work-go-on]')).toHaveCount(0)
  const read = () => clientOf(team, team.people[ANA]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })
  await holds(async () => (await read()).messages.filter((m) => m.role === 'person').length, 2, 2_500, 'the number of questions')
  expect((await read()).messages.at(-2)?.task).toBe('go_on')
})

test('TIM-1: out of money it says how much is needed and who can allow it; nothing written says so', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'WRC')
  const ana = team.people[ANA]!.page
  await openShown(ana, team, askPage(team, target), box(ana))
  const first = await ask(ana, team, target.project.id, REQUEST)
  await first.player.play({ todo: LIST, work: { startedAt: ago(20), spentUsd: 10, maxCostUsd: 10, endedWhy: 'cost', needsUsd: 4.2 }, pages: [pageOf(9)], end: { status: 'failed', errorCode: 'cost_limit', costUsd: 10 } })
  await first.player.close()
  await expect(end(ana)).toContainText('One request may cost $10.00 at most, and that is used up.')
  await expect(end(ana)).toContainText('About $4.20 more is needed to finish. An owner or an admin of the organisation can allow more, under Settings, AI.')
  await expect(end(ana).locator('[data-work-settings]')).toHaveCount(0)
  await expect(answer(ana).locator('[data-answer-problem]')).toHaveCount(0)
  await expectNoSeriousViolations(ana)

  // the owner has the way there
  const owner = team.owner.page
  await openShown(owner, team, askPage(team, target), box(owner))
  const second = await ask(owner, team, target.project.id, REQUEST, owner)
  await second.player.play({ work: { endedWhy: 'day', needsUsd: 2 }, pages: [pageOf(3)], end: { status: 'failed', errorCode: 'cost_limit' } })
  await second.player.close()
  await expect(end(owner)).toContainText('used up what they may cost today.')
  await expect(end(owner).locator('[data-work-settings]')).toHaveAttribute('href', `/o/${team.orgSlug}/settings/ai`)

  // really nothing came of it: the reason, and the button that brings the person to the question box
  await chat(owner).locator('[data-chat-new]').click()
  const third = await ask(owner, team, target.project.id, 'Write a page about nothing in particular.', owner)
  await third.player.play({ work: { endedWhy: 'stuck' }, end: { status: 'done' } })
  await third.player.close()
  await expect(end(owner)).toHaveAttribute('data-work-nothing', '')
  await expect(end(owner)).toContainText('Nothing was written. The agent tried two more times, and nothing new came of it.')
  await expect(answer(owner).locator('[data-answer-empty], [data-answer-ask-again]')).toHaveCount(0)
  await end(owner).getByRole('button', { name: 'Say what to do differently' }).click()
  await expect(box(owner)).toBeFocused()
})

test('TIM-1: at every width, with a name of 200 characters and many pages, light and dark, with less motion; read out once a minute', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'WRD')
  const ana = team.people[ANA]!.page
  await ana.clock.install()
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player } = await ask(ana, team, target.project.id, REQUEST)
  try {
    const long = `${'Ümlaut 🙂 <b>שלום</b> '.repeat(12)}${'x'.repeat(200)}`.slice(0, 200)
    await player.play({ todo: LIST, work: { startedAt: ago(1.5), spentUsd: 0.42 }, pages: [pageOf(9, null, long), pageOf(2, target.documents.design), pageOf(14, target.documents.requirements), { ...pageOf(3, target.documents.tasks), unit: 'parts' }] })
    await expect(card(ana)).toContainText('<b>שלום</b>')
    await expect(card(ana)).toContainText('1 page is finished')
    for (const width of [320, 390, 640, 1280, 1440]) {
      await ana.setViewportSize({ width, height: 900 })
      await fits(ana, `${width} px`)
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await ana.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(ana)
    }
    await ana.emulateMedia({ reducedMotion: 'reduce' })
    expect(await card(ana).evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length)).toBe(0)

    // a screen reader: the words of the region change with the minute, not with each requirement or second
    const said = await ana.locator('[data-chat-work-live]').textContent()
    expect(said).toMatch(/^(Works|Writes) for /)
    await player.play({ pages: [pageOf(11)], work: { spentUsd: 0.5 }, text: 'A whole sentence of the answer. And another one. ' })
    await expect(card(ana)).toContainText('11 of 14')
    await ana.clock.runFor(20_000)
    expect(await ana.locator('[data-chat-work-live]').textContent()).toBe(said)
    await expect(ana.locator('[data-chat-live]')).toHaveText('')
    await expect(ana.locator('[data-chat-todo-live]')).toHaveText('')
    // (the time in the words is the server's, which the page's clock does not move)
    await ana.clock.runFor(61_000)
    await expect(ana.locator('[data-chat-work-live]')).toHaveText(/^Writes for \d+ minutes?\. Failed payment retry: 11 of 14 requirements\.$/)

    // the model does not answer: when it tries again
    await player.play({ work: { waitsUntil: new Date(Date.now() + 240_000).toISOString() } })
    await expect(card(ana).locator('[data-work-waits]')).toContainText('The AI model or the workspace does not answer. The agent tries again at')
  } finally {
    await player.close()
  }
})

test('TIM-1: with the switch off a request to write is an answer as before', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'WRE', false)
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const ana = team.people[ANA]!.page
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player } = await ask(ana, team, target.project.id, REQUEST)
  await player.play({ todo: LIST })
  await expect(answer(ana).locator('[data-answer-todo]')).toContainText('2 of 5 done')
  await expect(card(ana)).toHaveCount(0)
  await expect(chat(ana).locator('[data-chat-cancel]')).toHaveText('Cancel')
  await player.play({ end: { status: 'failed', errorCode: 'timeout' } })
  await player.close()
  await expect(answer(ana).locator('[data-answer-problem]')).toBeVisible()
  await expect(answer(ana).locator('[data-answer-go-on]')).toBeVisible()
  await expect(end(ana)).toHaveCount(0)
})
