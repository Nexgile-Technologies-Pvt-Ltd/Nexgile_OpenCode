/**
 * LIV-2 (#1894): what the agent does while it writes an answer, in the browser on the local stack.
 * The steps, the to-do list and the text of the answers are played (`support/answer-progress.ts`), so
 * the test knows when each came; the last test runs a real turn with a scripted model in a runner container.
 *
 * - From the press of Ask to the first sign of work under a second; the present step until the list comes; each line changes
 *   within a second; the line that sums up; the opened steps lead to the document and back; a reload in the middle and a
 *   second tab show the same; the finished answer is one line, which opens, also after a reload; no short answer has a card.
 * - The connection breaks for 20 seconds: "Connecting again", then everything that happened meanwhile, once.
 * - The same chat in seven tabs: a tab that nobody sees gives its connection back, so the seventh opens too.
 * - An answer that breaks off says where, and **Go on from here** asks once however often it is pressed, with a server that
 *   takes 3 seconds.
 * - 320, 390, 1280 and 1440 pixels, the zoom of 200 % (640 pixels), the drawer at its narrowest and wide; light and dark;
 *   less motion; axe.
 */
import type { Page } from '@playwright/test'
import type { AgentChatTodo, AgentChatTodoState } from '@nexgile/platform-client'
import type { SpecAgentChatStep } from '@nexgile/shared/specs/agent-chat-steps'
import { offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { StartScriptedModel } from '../support/fixtures.ts'
import { OFFLINE_ERRORS, type ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { answerPlayer, type AnswerPlayer } from './support/answer-progress.ts'
import { shareConnection } from './support/chat-turns.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const card = (page: Page) => answer(page).locator('[data-answer-todo]')
const lines = (page: Page) => card(page).locator('[data-todo-line]')
const sum = (page: Page) => answer(page).locator('[data-answer-fold]:not([data-answer-fold="model"]) [data-answer-sum]')
const fold = (page: Page, part: 'steps' | 'answer') => answer(page).locator(`[data-answer-fold="${part}"]`)

const LINES = ['Read the requirements', 'Find what the meeting changed', 'Update Dark mode toggle', 'Update the design', 'Check the tasks', 'Say what is still open']
const todoOf = (states: readonly AgentChatTodoState[], words: readonly string[] = LINES): AgentChatTodo => ({ lines: states.map((state, i) => ({ id: `t${i + 1}`, words: words[i] ?? `Line ${i + 1}`, state })), more: 0 })
/** `done` lines are done and the next one is being done. */
const at = (done: number, of = 6): AgentChatTodo => todoOf(Array.from({ length: of }, (_, i) => (i < done ? 'done' : i === done ? 'doing' : 'open')))
const starts = (id: string, documentId: string): SpecAgentChatStep => ({ id, state: 'running', tool: 'read_spec_document', target: { kind: 'document', ref: documentId } })
const searches = (id: string): SpecAgentChatStep => ({ id, state: 'running', tool: 'search_code' })
const ends = (id: string, state: 'done' | 'failed' = 'done'): SpecAgentChatStep => ({ id, state })

async function setUp(team: SpecsTeam, scriptedModel: StartScriptedModel, ownerGuard: ConsoleGuard, key: string): Promise<EditorSpec> {
  // Docker's networks come and go beside the test (support/workspace.ts)
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  // where the stack has runners, a real turn must not write into the answer that is played: its model never answers
  await shareConnection(team, await scriptedModel(() => ({ content: '', holdUntil: new Promise<void>(() => undefined) }), { reply: 'ok' }))
  const target = await editorSpec(team, { [ANA]: 'editor' }, key)
  return target
}

const askPage = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.project(team.orgSlug, target.project.key)}/ask`

/** Asks in the open chat; the player of its answer, and how long the first sign of work took. */
async function ask(page: Page, team: SpecsTeam, projectId: string, text: string): Promise<{ player: AnswerPlayer; chatId: string; firstSignMs: number }> {
  await box(page).fill(text)
  await expect(chat(page).locator('[data-chat-send]')).toBeEnabled()
  const pressed = Date.now()
  await chat(page).locator('[data-chat-send]').click()
  await expect(answer(page).locator('[data-answer-waiting]')).toBeVisible({ timeout: 15_000 })
  const firstSignMs = Date.now() - pressed
  const [made] = (await clientOf(team, team.people[ANA]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
  return { player: await answerPlayer(team.orgId, made!.id), chatId: made!.id, firstSignMs }
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Nothing of the answer's progress is wider than the chat, and every button of it can be hit. */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: no sideways scroll`).toBeLessThanOrEqual(1)
  const over = await answer(page).evaluate((li) => {
    const room = li.getBoundingClientRect()
    return [...li.querySelectorAll('[data-answer-progress] *')].filter((el) => el.getBoundingClientRect().right > room.right + 1 && el.getBoundingClientRect().width > 1).map((el) => el.outerHTML.slice(0, 120))
  })
  expect(over, `${what}: nothing is cut`).toEqual([])
}

test('LIV-2: a long answer: the present step, the list that ticks itself, the steps with their links, after a reload and in a second tab the same, one line at the end', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'LVA')
  const requirements = target.documents.requirements!
  const design = target.documents.design!
  const ana = team.people[ANA]!.page
  await openShown(ana, team, askPage(team, target), box(ana))
  const asked = Date.now()
  const { player, firstSignMs } = await ask(ana, team, target.project.id, 'Bring the requirements and the design in line with this meeting.')
  try {
    expect(firstSignMs, 'the first sign of work').toBeLessThan(1_000)

    // until the list comes: what the agent is at
    await player.play({ steps: [starts('a', requirements)] })
    await expect(answer(ana).locator('[data-answer-waiting]')).toContainText('Reading Dark mode toggle › Requirements', { timeout: 1_000 })
    await expect(card(ana)).toHaveCount(0)

    await player.play({ steps: [ends('a')], todo: at(0) })
    await expect(lines(ana)).toHaveCount(6, { timeout: 1_000 })
    const listMs = Date.now() - asked
    expect(listMs, 'the list after the question').toBeLessThan(10_000)
    await expect(card(ana).locator('[data-todo-count]')).toHaveText('0 of 6 done')

    // each line within a second of its event
    const took: number[] = []
    for (let done = 1; done <= 4; done++) {
      await player.play({ steps: [starts(`d${done}`, done % 2 ? design : requirements), ends(`d${done}`), searches(`s${done}`), ends(`s${done}`)], todo: at(done) })
      const from = Date.now()
      await expect(card(ana).locator(`[data-todo-line="t${done}"]`)).toHaveAttribute('data-todo-state', 'done', { timeout: 1_000 })
      took.push(Date.now() - from)
    }
    await expect(card(ana).locator('[data-todo-line="t5"]')).toHaveAttribute('data-todo-state', 'doing')
    await expect(card(ana).locator('[data-todo-count]')).toHaveText('4 of 6 done')
    await expect(sum(ana)).toHaveText('Read 2 documents, searched the code 4 times')
    console.log(`[liv-2] first sign ${firstSignMs} ms, list ${listMs} ms after the question, each line ${took.join(', ')} ms after its event`)
    await expectNoSeriousViolations(ana)

    // the steps: in their order, with times and links; to the document and back
    await fold(ana, 'steps').click()
    const steps = answer(ana).locator('[data-answer-step]')
    await expect(steps).toHaveCount(9)
    await expect(steps.first()).toContainText('Read Dark mode toggle › Requirements')
    await expect(steps.first().locator('time')).toContainText(/0:\d\d/)
    await expectNoSeriousViolations(ana)
    await steps.first().getByRole('link').click()
    await expect(ana).toHaveURL(new RegExp(`/s/${target.spec.slug}/requirements`))
    await ana.goBack()
    await expect(steps).toHaveCount(9, { timeout: 45_000 })

    // after a reload, and in a second tab: the same list, the same line, the same fold
    const shownNow = async (page: Page) => ({
      lines: await lines(page).evaluateAll((els) => els.map((el) => `${el.getAttribute('data-todo-state')} ${el.textContent}`)),
      sum: await sum(page).textContent(),
      steps: await page.locator('[data-answer-step]').evaluateAll((els) => els.map((el) => el.textContent)),
    })
    const before = await shownNow(ana)
    await reloadShown(ana, team, lines(ana).first())
    await expect(steps).toHaveCount(9)
    expect(await shownNow(ana)).toEqual(before)
    const second = await team.people[ANA]!.context.newPage()
    await openShown(second, team, ana.url(), lines(second).first())
    await expect(second.locator('[data-answer-step]')).toHaveCount(9)
    expect(await shownNow(second)).toEqual(before)

    // both go on
    await player.play({ steps: [starts('e', design)], todo: at(5), text: 'The design now keeps the higher number.' })
    for (const page of [ana, second]) {
      await expect(card(page).locator('[data-todo-count]')).toHaveText('5 of 6 done', { timeout: 2_000 })
      await expect(answer(page).locator('[data-answer-body]')).toContainText('keeps the higher number')
    }
    // the agent goes back and writes its words again: the list and the steps stay
    await player.play({ from: '', text: 'The design keeps the lower number.' })
    await expect(answer(ana).locator('[data-answer-body]')).toHaveText('The design keeps the lower number.')
    await expect(lines(ana)).toHaveCount(6)

    // the end: one line over the answer; opened, all of it; the same after a reload
    await player.play({ steps: [ends('e')], todo: todoOf(Array(6).fill('done')), end: { status: 'done' } })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
    await expect(fold(ana, 'answer')).toHaveText(/^10 steps, (\d+ min )?\d+ s$/)
    await expect(card(ana)).toHaveCount(0)
    await fold(ana, 'answer').focus()
    await ana.keyboard.press('Enter')
    await expect(card(ana).locator('[data-todo-count]')).toHaveText('6 of 6 done')
    await expect(steps).toHaveCount(10)
    await expect(answer(ana).locator('p[data-answer-sum]')).toHaveText('Read 2 documents, searched the code 4 times')
    await expectNoSeriousViolations(ana)
    await reloadShown(ana, team, card(ana))
    await expect(steps).toHaveCount(10)
    await fold(ana, 'answer').click()
    await reloadShown(ana, team, fold(ana, 'answer'))
    await expect(card(ana)).toHaveCount(0)
    await second.close()
  } finally {
    await player.close()
  }

  // a short answer has neither a card nor a line
  const short = await ask(ana, team, target.project.id, 'Is there a lockout?')
  await short.player.play({ text: 'Yes, after five tries.', end: { status: 'done' } })
  await short.player.close()
  await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
  await expect(answer(ana).locator('[data-answer-progress]')).toHaveCount(0)
})

test('LIV-2: the connection breaks for 20 seconds: "Connecting again", then everything that happened meanwhile, once', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'LVB')
  const { page: ana, context, consoleGuard: guard } = team.people[ANA]!
  guard.allow(OFFLINE_ERRORS)
  // Chromium's offline mode refuses new requests only: the stream that is open is cut here
  await ana.addInitScript(() => {
    const open: AbortController[] = []
    const { fetch } = window
    let isCut = false
    Object.assign(window, { cutStreams: () => (isCut = true, open.forEach((one) => one.abort())) })
    window.fetch = Object.assign((input: RequestInfo | URL, init?: RequestInit) => {
      if (isCut || !/\/agent-chats\/[^/]+\/events/.test(input instanceof Request ? input.url : String(input))) return fetch(input, init)
      const own = new AbortController()
      init?.signal?.addEventListener('abort', () => own.abort())
      open.push(own)
      return fetch(input, { ...init, signal: own.signal })
    }, fetch)
  })
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player } = await ask(ana, team, target.project.id, 'Bring the design in line.')
  try {
    await player.play({ steps: [starts('a', target.documents.requirements!)], todo: at(0), text: 'I read. ' })
    await expect(lines(ana)).toHaveCount(6)
    await context.setOffline(true)
    await ana.evaluate(() => (window as unknown as { cutStreams(): void }).cutStreams())
    const again = chat(ana).locator('[data-chat-connecting-again]')
    await expect(again).toHaveText(en('specs.agent.chat.progress.connectingAgain'), { timeout: 3_000 })
    await player.play({ steps: [ends('a'), searches('b')], todo: at(1) })
    const count = () => card(ana).locator('[data-todo-count]').textContent()
    await holds(count, '0 of 6 done', 10_000, 'the list without a connection')
    await player.play({ steps: [ends('b'), starts('c', target.documents.design!), ends('c')], todo: at(3), text: 'Then I wrote. ' })
    await holds(count, '0 of 6 done', 10_000, 'the list without a connection')
    await expect(again).toBeVisible()
    await context.setOffline(false)
    await expect(again).toHaveCount(0, { timeout: 10_000 })
    await expect(card(ana).locator('[data-todo-count]')).toHaveText('3 of 6 done')
    await expect(answer(ana).locator('[data-answer-body]')).toHaveText('I read. Then I wrote.')
    await expect(sum(ana)).toHaveText('Read 2 documents, searched the code once')
    await fold(ana, 'steps').click()
    await expect(answer(ana).locator('[data-answer-step]')).toHaveCount(3)
    await player.play({ end: { status: 'done' } })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
  } finally {
    await context.setOffline(false)
    await player.close()
  }
})

test('the same chat in seven tabs while its answer is written: the seventh opens too, over the six connections that a browser has to a server, and each one in front shows what has come', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'LVT')
  const { page: ana, context } = team.people[ANA]!
  // in a test every tab is in front. So each one is told that another one is now
  await context.addInitScript(() => {
    let isSeen = true
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (isSeen ? 'visible' : 'hidden') })
    Object.assign(window, { look: (to: boolean) => ((isSeen = to), document.dispatchEvent(new Event('visibilitychange'))) })
  })
  const look = (tab: Page, to: boolean) => tab.evaluate((to) => (window as unknown as { look(to: boolean): void }).look(to), to)
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player } = await ask(ana, team, target.project.id, 'Bring the design in line.')
  const tabs = [ana]
  try {
    await player.play({ todo: at(0), text: 'I read. ' })
    for (let tab = 2; tab <= 7; tab++) {
      await look(tabs.at(-1)!, false)
      const next = await context.newPage()
      tabs.push(next)
      await openShown(next, team, ana.url(), lines(next).first())
    }
    const last = tabs.at(-1)!
    await player.play({ todo: at(2), text: 'Then I wrote.' })
    await expect(answer(last).locator('[data-answer-body]')).toHaveText('I read. Then I wrote.')
    // the first one, which was out of sight all the time, has it a moment after somebody looks, without a reload
    await look(last, false)
    await look(ana, true)
    await expect(answer(ana).locator('[data-answer-body]')).toHaveText('I read. Then I wrote.')
    await expect(card(ana).locator('[data-todo-count]')).toHaveText('2 of 6 done')
    await player.play({ text: ' Done.', end: { status: 'done' } })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
    await look(ana, false)
    await look(last, true)
    await expect(answer(last)).toHaveAttribute('data-answer-status', 'done')
    await expect(answer(last).locator('[data-answer-body]')).toHaveText('I read. Then I wrote. Done.')
  } finally {
    await player.close()
    for (const tab of tabs.slice(1)) await tab.close()
  }
})

test('LIV-2: an answer that breaks off says where, and Go on from here asks once, however often it is pressed and slow as the server may be', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'LVC')
  const ana = team.people[ANA]!.page
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player, chatId } = await ask(ana, team, target.project.id, 'Bring the design in line.')
  await player.play({ steps: [starts('a', target.documents.requirements!), ends('a'), searches('b')], todo: at(3) })
  await player.play({ end: { status: 'failed', errorCode: 'timeout' } })
  await player.close()
  await expect(answer(ana)).toHaveAttribute('data-answer-status', 'failed')
  await expect(card(ana).locator('[data-todo-line="t4"]')).toHaveAttribute('data-todo-state', 'stopped')
  await expect(card(ana).locator('[data-todo-line="t4"]')).toContainText('stopped here')
  await expect(answer(ana).locator('[data-goes-on]')).toHaveCount(0)
  await expectNoSeriousViolations(ana)
  // the same after a reload: the steps are read, the one that went on was stopped
  await reloadShown(ana, team, card(ana))
  await expect(sum(ana)).toHaveText('Read 1 document')
  await fold(ana, 'steps').click()
  await expect(answer(ana).locator('[data-answer-step="2"]')).toHaveAttribute('data-step-state', 'stopped')

  await ana.route('**/agent-chats/*/messages', async (route) => {
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  const goOn = answer(ana).locator('[data-answer-go-on]')
  await goOn.dblclick()
  await expect(goOn).toBeDisabled()
  await expect(chat(ana).locator('[data-chat-message="person"]').last()).toContainText('Go on from where you stopped.', { timeout: 15_000 })
  await expect(chat(ana).locator('[data-chat-message="person"]').last()).toContainText(`- ${LINES[3]}`)
  const read = () => clientOf(team, team.people[ANA]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })
  await holds(async () => (await read()).messages.filter((m) => m.role === 'person').length, 2, 3_500, 'the number of questions')
  const { messages } = await read()
  expect(messages.filter((m) => m.role === 'person').map((m) => m.text.split('\n')[0])).toEqual(['Bring the design in line.', 'Go on from where you stopped.'])
  expect(messages.filter((m) => m.role === 'person')[1]!.text).toBe(`Go on from where you stopped.\n\nStill to do:\n${LINES.slice(3).map((l) => `- ${l}`).join('\n')}`)
  // the answer that broke off is one line now, and offers nothing any more
  await expect(goOn).toHaveCount(0)
  await expect(chat(ana).locator('[data-answer-progress="folded"]')).toHaveCount(1)
})

test('QAL-1: a finished answer says on its line that steps did not work, at once and after a reload, before anybody opens it', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'LVF')
  const ana = team.people[ANA]!.page
  await openShown(ana, team, askPage(team, target), box(ana))
  const line = fold(ana, 'answer')
  const answered = async (question: string, states: ReadonlyArray<'done' | 'failed'>, says: RegExp) => {
    const { player } = await ask(ana, team, target.project.id, question)
    await player.play({ steps: states.flatMap((state, i) => [searches(`s${i}`), ends(`s${i}`, state)]), text: 'That is all. ', end: { status: 'done' } })
    await player.close()
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
    await expect(line).toHaveText(says)
    await reloadShown(ana, team, line)
    await expect(line).toHaveText(says)
    await expect(line).toHaveAttribute('aria-expanded', 'false')
  }
  await answered('Which prices differ?', ['failed', 'failed', 'failed'], /^3 steps, and none of them worked, /)
  await line.click()
  await expect(answer(ana).locator('[data-step-state="failed"]')).toHaveCount(3)
  await answered('And now?', ['done', 'failed', 'done'], /^3 steps, 1 of them did not work, /)
  await answered('And the taxes?', ['done', 'done'], /^2 steps, \d/)
  await expectNoSeriousViolations(ana)
})

test('LIV-2: one, seven, eight and thirty lines and a line of 200 characters at every width, light and dark, with less motion', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'LVD')
  const ana = team.people[ANA]!.page
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player } = await ask(ana, team, target.project.id, 'Bring everything in line.')
  try {
    for (const n of [1, 7, 8, 30]) {
      await player.play({ todo: at(Math.floor(n / 2), n), ...(n === 1 ? { steps: [starts('a', target.documents.requirements!), ends('a')], text: 'One word.' } : {}) })
      const folds = n > 7
      await expect(card(ana).locator('[data-todo-count]')).toHaveText(`${Math.floor(n / 2)} of ${n} done`)
      await expect(lines(ana)).toHaveCount(folds ? n - Math.floor(n / 2) : n)
      await expect(card(ana).locator('[data-todo-fold]')).toHaveCount(folds ? 1 : 0)
    }
    await card(ana).locator('[data-todo-fold]').click()
    await expect(lines(ana)).toHaveCount(30)

    const long = `${'Compare every price of the basket with the rules for prices and say which of them differ, '.repeat(3)}`.slice(0, 200)
    await player.play({ todo: todoOf(['done', 'doing', 'open'], ['Read', long, `${'x'.repeat(120)}`]) })
    await expect(card(ana)).toContainText(long)
    await fold(ana, 'steps').click()
    for (const width of [320, 390, 640, 1280, 1440]) {
      await ana.setViewportSize({ width, height: 900 })
      await fits(ana, `${width} px`)
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await ana.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(ana)
    }
    // a ring that turns, or a dot for who wants less motion
    const ring = card(ana).locator('[data-goes-on]')
    await expect(ring).toBeVisible()
    await ana.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await expect(ring).toBeHidden()
    await expect(ring.locator('xpath=following-sibling::span')).toBeVisible()
    await ana.emulateMedia({ reducedMotion: 'no-preference' })

    // the drawer, at its narrowest and wide
    await ana.setViewportSize({ width: 1440, height: 900 })
    for (const width of [320, 640]) {
      await ana.evaluate((w) => localStorage.setItem('nexgile.specs.agentDrawer', JSON.stringify({ open: true, width: w })), width)
      await openShown(ana, team, specsPaths.project(team.orgSlug, target.project.key), ana.locator('[data-agent-drawer] [data-agent-chat]'))
      if ((await card(ana).count()) === 0) await ana.locator('[data-agent-drawer] [data-chat-item]').first().click()
      await expect(card(ana)).toContainText(long, { timeout: 15_000 })
      await fits(ana, `the drawer at ${width} px`)
    }

  } finally {
    await player.close()
  }
})

/** The turn of the test with a runner: a list, two documents read, a search, words, all with the tools the session offers. */
test.describe('with a runner container', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('LIV-1 and LIV-2: a real turn: the list and the steps of the agent show while it works, and stay with the answer', async ({ browser, browserName, specsTeam, scriptedModel, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'the scripted run is Chromium only')
    test.setTimeout(600_000)
    const mark = `basket-${crypto.randomUUID().slice(0, 8)}`
    let step = 0
    let target!: EditorSpec
    const list = (done: number) => ['Read the requirements', 'Read the design', 'Say what is open'].map((line, i) => `[${i < done ? 'x' : i === done ? '-' : ' '}] ${line}`).join('\n')
    const model = await scriptedModel((body) => {
      if (!JSON.stringify((body as { messages?: unknown }).messages ?? []).includes(mark)) return undefined
      const call = (pattern: RegExp, args: Record<string, unknown>) => ({ name: offeredToolName(body, pattern) ?? 'not_offered', arguments: args })
      const turn = [
        () => ({ toolCalls: [call(/update_todo_list$/, { todos: list(0) })] }),
        () => ({ toolCalls: [call(/read_spec_document$/, { document: target.documents.requirements! })] }),
        () => ({ toolCalls: [call(/update_todo_list$/, { todos: list(1) }), call(/read_spec_document$/, { document: target.documents.design! })] }),
        () => ({ toolCalls: [call(/update_todo_list$/, { todos: list(2) }), call(/search_specs$/, { query: 'dark mode' })] }),
        () => ({ toolCalls: [call(/update_todo_list$/, { todos: list(3) })] }),
      ][step++]
      return turn?.() ?? { content: `Nothing is open. ${toolResultTexts(body).length} answers of tools were read.` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    target = await editorSpec(team, { [ANA]: 'editor' }, 'LVE')
    await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Dark mode\n\nThe page SHALL be dark at night.\n')
    const ana = team.people[ANA]!.page
    await openShown(ana, team, askPage(team, target), box(ana))
    await box(ana).fill(`What is open in ${mark}?`)
    await chat(ana).locator('[data-chat-send]').click()
    await expect(lines(ana)).toHaveCount(3, { timeout: 300_000 })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 120_000 })
    await expect(answer(ana).locator('[data-answer-body]')).toContainText('Nothing is open.')
    await expect(fold(ana, 'answer')).toHaveText(/^3 steps, /)
    await fold(ana, 'answer').click()
    await expect(card(ana).locator('[data-todo-count]')).toHaveText('3 of 3 done')
    await expect(answer(ana).locator('[data-answer-step]')).toHaveText([/^Read Dark mode toggle › Requirements/, /^Read Dark mode toggle › Design/, /^Searched the specs/])
    await expect(answer(ana).locator('p[data-answer-sum]')).toHaveText('Read 2 documents, searched once')
  })
})

test('#2500: on the page of its own the question box stands still at the lower end of the window while the answer grows', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const target = await setUp(team, scriptedModel, consoleGuard, 'LVS')
  const ana = team.people[ANA]!.page
  const form = chat(ana).locator('[data-chat-form]')
  const stands = async () => { const { y, height } = (await form.boundingBox())!; return { from: Math.round(y), to: Math.round(y + height) } }
  /** How far the page is scrolled, and how high the window of it is. */
  const scrolled = () => ana.locator('[data-page-scroll]').evaluate((el) => Math.round(el.scrollTop))
  const text = 'The requirement says one day, the meeting said two. I changed the criterion and the design, and left the tasks as they are.\n\n'
  const grows = async (player: AnswerPlayer, words: string) => {
    const lengthOf = () => answer(ana).evaluate((el) => el.textContent!.length)
    const before = await lengthOf()
    await player.play({ text: words })
    await expect.poll(lengthOf).toBeGreaterThan(before)
  }

  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await ana.setViewportSize(size)
    await openShown(ana, team, askPage(team, target), box(ana))
    const { player } = await ask(ana, team, target.project.id, `On a window of ${size.width}.`)
    try {
      // whoever asked writes on meanwhile
      await box(ana).fill('And the tasks?')
      const first = await stands()
      expect(first.to, 'near the lower end').toBeGreaterThan(size.height - 220)
      for (let line = 0; line < 3; line++) {
        await grows(player, text)
        expect(await stands()).toEqual(first)
      }
      // on a phone the list of the chats stands above, and the page is at its end from the first line on
      if (size.width > 1000) expect(await scrolled()).toBe(0)
      const short = await scrolled()
      // a longer one scrolls, and who was at its end is taken along: the box is where it was
      await grows(player, text.repeat(20))
      await expect.poll(scrolled).toBeGreaterThan(short + 300)
      await expect.poll(stands).toEqual(first)
      await expect(box(ana)).toBeFocused()
      await expectNoSeriousViolations(ana)
    } finally {
      await player.close()
    }
  }

  // in a low window there is no room between the two
  await ana.setViewportSize({ width: 1440, height: 560 })
  await chat(ana).locator('[data-chat-new]').first().click()
  await expect(box(ana)).toBeVisible()
  const { player } = await ask(ana, team, target.project.id, 'In a low window.')
  try {
    await grows(player, text)
    const gap = await ana.evaluate(() => document.querySelector('[data-chat-room]')!.getBoundingClientRect().height)
    expect(gap).toBe(0)
  } finally {
    await player.close()
  }
})
