/**
 * LIV-3 (#1895) and LIV-4 (#1896): the helpers of an answer, in the browser on the local stack, on the new screens
 * (`specs.new_screens`). What they do is played through the platform's own code (`support/answer-progress.ts`), so the test knows
 * when each event came; the last test runs a real turn, whose agent asks three helpers, with a scripted model in a runner container.
 *
 * - One to four helpers show a card each within a second of their start, each with its own state, the same as the platform has,
 *   after a reload and in a second tab too; four that work are under 220 pixels high. One is stopped with the keyboard while the
 *   others go on: a server that takes 3 seconds shows a waiting state and is asked once. One fails with a red word and a
 *   sentence. What one told the agent opens with its links. When all have ended, together, they are one line, which opens.
 *   Under the answer stands what it cost, as it is stored. A screen reader is told each state once.
 * - A title of 120 characters, a helper of half a second, 320 to 1440 pixels, the zoom of 200 % (640 pixels), light and dark,
 *   less motion, a finger's 44 pixels; with the switch off the chat is as before.
 * - The panel is closed or folded while they work: its button and its edge say so, on a page, in the editor and on a phone.
 * - An owner sets how many helpers an answer may have; everybody else reads it.
 * - A reader of the chat's copy on a work item sees cards without titles, results or costs.
 */
import type { Browser, Page } from '@playwright/test'
import { AGENT_CHAT_HELPER_LIMITS, type AgentChatHelper, type AgentChatMessage } from '@nexgile/platform-client'
import type { SpecAgentChatStep } from '@nexgile/shared/specs/agent-chat-steps'
import { SPEC_AGENT_HELPER_TOOLS, type SpecAgentChatHelper } from '@nexgile/shared/specs/agent-helpers'
import { offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { StartScriptedModel } from '../support/fixtures.ts'
import { startInInterFont } from '../support/font.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { answerPlayer, type AnswerPlayer } from './support/answer-progress.ts'
import { shareConnection } from './support/chat-turns.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
import { showTab } from './support/side-panel.ts'

const ANA = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const cards = (page: Page) => answer(page).locator('[data-helper]')
const card = (page: Page, id: string) => answer(page).locator(`[data-helper="${id}"]`)
const line = (page: Page) => answer(page).locator('[data-answer-fold="helpers"]')
const states = (page: Page) => cards(page).evaluateAll((els) => els.map((el) => `${el.getAttribute('data-helper')} ${el.getAttribute('data-helper-state')}`))

const TITLES = ['Basket and its 2 parts', 'Checkout and its 4 parts', 'The code that makes prices', 'What the meeting said']
const helper = (n: number, over: Partial<SpecAgentChatHelper> = {}): SpecAgentChatHelper => ({ id: `h${n}`, title: TITLES[n - 1]!, state: 'running', reason: null, costUsd: 0, ...over })
const reads = (id: string, n: number, documentId: string): SpecAgentChatStep => ({ id, state: 'running', tool: 'read_spec_document', target: { kind: 'document', ref: documentId }, helper: `h${n}` })
const ends = (id: string): SpecAgentChatStep => ({ id, state: 'done' })

interface Given {
  browser: Browser
  specsTeam: SpecsTeamBuilder
  scriptedModel: StartScriptedModel
  consoleGuard: ConsoleGuard
}

async function setUp({ browser, specsTeam, scriptedModel, consoleGuard }: Given, key: string, withViewer = false): Promise<{ team: SpecsTeam; target: EditorSpec; ana: Page }> {
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, ...(withViewer ? [{ email: VIEWER, orgRole: 'viewer' as const }] : [])])
  // Docker's networks come and go beside the test (support/workspace.ts)
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  // where the stack has runners, a real turn must not write into the answer that is played: its model never answers
  await shareConnection(team, await scriptedModel(() => ({ content: '', holdUntil: new Promise<void>(() => undefined) }), { reply: 'ok' }))
  const target = await editorSpec(team, { [ANA]: 'editor', ...(withViewer ? { [VIEWER]: 'viewer' as const } : {}) }, key)
  await setNewScreens(team, true)
  return { team, target, ana: team.people[ANA]!.page }
}

const askPage = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.project(team.orgSlug, target.project.key)}/ask`

/** Asks in the open chat; the player of its answer. */
async function ask(page: Page, team: SpecsTeam, projectId: string, text: string): Promise<{ player: AnswerPlayer; chatId: string }> {
  await box(page).fill(text)
  await expect(chat(page).locator('[data-chat-send]')).toBeEnabled()
  await chat(page).locator('[data-chat-send]').click()
  await expect(answer(page).locator('[data-answer-waiting]')).toBeVisible({ timeout: 15_000 })
  const [made] = (await clientOf(team, team.people[ANA]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
  return { player: await answerPlayer(team.orgId, made!.id), chatId: made!.id }
}

/** The answer as the platform has it. */
async function stored(team: SpecsTeam, chatId: string): Promise<AgentChatMessage> {
  const { messages } = await clientOf(team, team.people[ANA]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId } })
  return messages.findLast((m) => m.role === 'agent')!
}
const storedStates = (m: AgentChatMessage) => (m.helpers ?? []).map((h: AgentChatHelper) => `${h.id} ${h.state}`)

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Nothing of the answer is wider than the chat, and nothing of a card lies over something else of it. */
async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: no sideways scroll`).toBeLessThanOrEqual(1)
  const found = await answer(page).evaluate((li) => {
    const room = li.getBoundingClientRect()
    const wide = [...li.querySelectorAll('[data-answer-progress] *')].filter((el) => el.getBoundingClientRect().right > room.right + 1 && el.getBoundingClientRect().width > 1).map((el) => el.outerHTML.slice(0, 120))
    const over = [...li.querySelectorAll('[data-helper]')].flatMap((el) => {
      const [title, state] = ['[data-helper-title]', '[data-helper-state-words]'].map((s) => el.querySelector(s)!.getBoundingClientRect())
      return title!.right > state!.left + 1 && title!.bottom > state!.top + 1 && title!.top < state!.bottom - 1 ? [el.getAttribute('data-helper')] : []
    })
    return { wide, over }
  })
  expect(found, `${what}: nothing is cut or overlaps`).toEqual({ wide: [], over: [] })
}

/** What the live region of the chat says, one after the other. */
const listen = (page: Page) =>
  page.evaluate(() => {
    const said: string[] = []
    Object.assign(window, { saidInChat: said })
    const region = document.querySelector('[data-chat-todo-live]')!
    new MutationObserver(() => {
      const now = region.textContent ?? ''
      if (now && said.at(-1) !== now) said.push(now)
    }).observe(region, { childList: true, characterData: true, subtree: true })
  })
const said = (page: Page) => page.evaluate(() => (window as unknown as { saidInChat: string[] }).saidInChat)

test('LIV-4: one to four helpers: a card for each within a second, stop one with the keyboard, one fails, read what one told, one line at the end, and what it cost', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, target, ana } = await setUp({ browser, specsTeam, scriptedModel, consoleGuard }, 'HPA')
  const requirements = target.documents.requirements!
  const design = target.documents.design!
  await seedDocument(team, requirements, '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Prices\n\nA price SHALL be rounded up.\n')
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player, chatId } = await ask(ana, team, target.project.id, 'Do the basket and the checkout agree on prices?')
  try {
    // cards against events, for one to four
    await listen(ana)
    const took: number[] = []
    for (let n = 1; n <= 4; n++) {
      await player.play({ helpers: [helper(n, { state: n === 4 ? 'waiting' : 'running' })] })
      const from = Date.now()
      await expect(cards(ana)).toHaveCount(n, { timeout: 1_000 })
      took.push(Date.now() - from)
      expect(await states(ana)).toEqual(storedStates(await stored(team, chatId)))
    }
    expect(Math.max(...took)).toBeLessThan(1_000)
    await expect(card(ana, 'h4')).toContainText('waits')
    await expect(card(ana, 'h4').locator('[data-helper-line]')).toHaveText('Begins when another one has ended')
    // each at a step of its own
    await player.play({ helpers: [helper(4)], steps: [reads('a', 1, requirements), reads('b', 2, design), ends('b'), { id: 'c', state: 'running', tool: 'search_code', helper: 'h3' }] })
    await expect(card(ana, 'h1').locator('[data-helper-line]')).toHaveText('Reading Dark mode toggle › Requirements')
    await expect(card(ana, 'h2').locator('[data-helper-line]')).toHaveText('Read Dark mode toggle › Design')
    await expect(card(ana, 'h3').locator('[data-helper-line]')).toHaveText('Searching the code')
    await expect(card(ana, 'h4').locator('[data-helper-line]')).toHaveText('Begins its work')
    const high = await answer(ana).locator('[data-answer-helpers]').evaluate((el) => el.getBoundingClientRect().height)
    expect(high, 'four cards that work').toBeLessThan(220)
    // the panel beside a document is narrower: they are under it there too
    const panel = await team.people[ANA]!.context.newPage()
    await startInInterFont(panel)
    await openShown(panel, team, `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/requirements`, panel.locator('[data-frame-tab="agent"]'))
    if ((await panel.locator('[data-chat-item]').count()) === 0) await panel.locator('[data-frame-tab="agent"]').click()
    await panel.locator('[data-chat-item]').first().click()
    await expect(cards(panel)).toHaveCount(4, { timeout: 15_000 })
    const narrow = await answer(panel).locator('[data-answer-helpers]').evaluate((el) => ({ high: el.getBoundingClientRect().height, wide: el.getBoundingClientRect().width }))
    expect(narrow.high, `four cards in a panel, ${narrow.wide} px wide`).toBeLessThan(220)
    await fits(panel, 'the panel beside a document')
    await panel.close()
    console.log(`[liv-4] in the panel of a document, ${Math.round(narrow.wide)} px wide, they are ${Math.round(narrow.high)} px high`)
    console.log(`[liv-4] a card ${took.join(', ')} ms after its event; four cards that work are ${Math.round(high)} px high`)
    await expectNoSeriousViolations(ana)

    // the same after a reload and in a second tab
    const before = await states(ana)
    await reloadShown(ana, team, cards(ana).first())
    await expect.poll(() => states(ana)).toEqual(before)
    await expect(card(ana, 'h1').locator('[data-helper-line]')).toHaveText('Reading Dark mode toggle › Requirements')
    const second = await team.people[ANA]!.context.newPage()
    await openShown(second, team, ana.url(), cards(second).first())
    await expect.poll(() => states(second)).toEqual(before)

    // Stop with the keyboard: the platform takes 3 seconds, is pressed twice and asked once; the runner of this test does not
    // know the played helper, so its "stopped" is said here and the end is played, as the runner sends it
    let stops = 0
    await ana.route(/\/helpers\/h2\/stop$/, async (route) => {
      stops++
      const answered = (await (await route.fetch()).json()) as object
      await new Promise((done) => setTimeout(done, 3_000))
      await route.fulfill({ json: { ...answered, stopped: true } })
    })
    await listen(ana)
    const stop = card(ana, 'h2').locator('[data-helper-stop]')
    await card(ana, 'h2').locator('[data-helper-open]').focus()
    await ana.keyboard.press('Tab')
    await expect(stop).toBeFocused()
    await expect(stop).toHaveCSS('opacity', '1')
    await expect(stop).toHaveAccessibleName('Stop this one: Checkout and its 4 parts')
    await ana.keyboard.press('Enter')
    await ana.keyboard.press('Enter')
    await expect(stop).toHaveText('Stopping…')
    await expect(stop).toBeFocused()
    await holds(() => stops, 1, 1_000, 'the requests to stop')
    await player.play({ helpers: [helper(2, { state: 'stopped', reason: 'person', costUsd: 0.03 })] })
    for (const page of [ana, second]) {
      await expect(card(page, 'h2')).toHaveAttribute('data-helper-state', 'stopped', { timeout: 2_000 })
      await expect(card(page, 'h2').locator('[data-helper-line]')).toHaveText(/^Stopped by /)
      expect(await states(page)).toEqual(['h1 running', 'h2 stopped', 'h3 running', 'h4 running'])
    }
    await expect(card(ana, 'h2').locator('[data-helper-stop]')).toHaveCount(0)

    // a stop that reaches nobody says so at that card, and the helper goes on
    await card(ana, 'h4').hover()
    await card(ana, 'h4').locator('[data-helper-stop]').click()
    await expect(card(ana, 'h4').getByRole('alert')).toHaveText('It could not be stopped. Try again.', { timeout: 20_000 })
    await expect(card(ana, 'h4')).toHaveAttribute('data-helper-state', 'running')

    // one fails, one is done; the last goes on
    await player.play({ helpers: [helper(3, { state: 'failed', reason: 'error', costUsd: 0.05 }), helper(1, { state: 'done', costUsd: 0.12, result: `The basket rounds up, see [doc:${requirements}#requirement-1-prices]. The checkout rounds down.` })], steps: [ends('a')] })
    await expect(card(ana, 'h3').locator('[data-helper-state-words]')).toHaveText(/^failed/)
    await expect(card(ana, 'h3').locator('[data-helper-line]')).toHaveText('It broke off. The agent goes on without it.')
    expect(await states(ana)).toEqual(['h1 done', 'h2 stopped', 'h3 failed', 'h4 running'])
    const told = await said(ana)
    expect(told).toEqual([expect.stringContaining('Checkout and its 4 parts: stopped.'), expect.stringMatching(/Basket and its 2 parts: done\..*The code that makes prices: failed\./)])

    // what the first told the agent, with its link; a server that takes its time shows that it is read
    let read = 0
    await ana.route(/\/helpers\/h1$/, async (route) => {
      read++
      await new Promise((done) => setTimeout(done, 1_500))
      await route.continue()
    })
    await card(ana, 'h1').locator('[data-helper-open]').click()
    await expect(card(ana, 'h1').locator('[data-helper-told="reading"]')).toContainText('Reading what it told the agent…')
    await expect(card(ana, 'h1').locator('[data-helper-told="ready"]')).toContainText('What the helper told the agent')
    await expect(card(ana, 'h1').locator('[data-helper-told="ready"]')).toContainText('The checkout rounds down.')
    await expect(card(ana, 'h1').locator('[data-helper-told]').getByRole('link')).toHaveAttribute('href', new RegExp(`/s/${target.spec.slug}/requirements`))
    await expect(card(ana, 'h1').locator('[data-answer-step]')).toHaveText([/^Read Dark mode toggle › Requirements/])
    await card(ana, 'h1').locator('[data-helper-open]').click()
    await card(ana, 'h1').locator('[data-helper-open]').click()
    expect(read, 'read once').toBe(1)
    await expectNoSeriousViolations(ana)

    // the last one ends: one line for who did not open a card; who did still sees them
    await player.play({ helpers: [helper(4, { state: 'done', costUsd: 0.02, result: 'Nothing about prices was said.' })], text: 'They do not agree. The checkout was not looked at: that helper was stopped.' })
    await expect(line(second)).toHaveText(/^4 helpers, 1 failed, 1 stopped, /)
    await expect(cards(second)).toHaveCount(0)
    await expect(line(ana)).toHaveAttribute('aria-expanded', 'true')
    await expect(card(ana, 'h1').locator('[data-helper-told="ready"]')).toBeVisible()

    // the answer ends: what it cost is what is stored
    await player.play({ end: { status: 'done', costUsd: 0.42 } })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
    const end = await stored(team, chatId)
    expect(end.costUsd).toBe(0.42)
    await expect(answer(ana).locator('[data-answer-cost]')).toHaveText('This answer cost $0.42, 4 helpers included')
    await expect(answer(ana).locator('[data-answer-cost]')).toHaveAttribute('data-answer-cost', String(end.costUsd))
    await expectNoSeriousViolations(ana)

    // after a reload the cards stand as before, with their results
    await reloadShown(ana, team, cards(ana).first())
    await expect.poll(() => states(ana)).toEqual(['h1 done', 'h2 stopped', 'h3 failed', 'h4 done'])
    expect(storedStates(end)).toEqual(await states(ana))
    await expect(card(ana, 'h1').locator('[data-helper-told="ready"]')).toContainText('The checkout rounds down.')
    await expect(answer(ana).locator('[data-helper-stop]')).toHaveCount(0)
    await line(ana).click()
    await expect(cards(ana)).toHaveCount(0)
    await second.close()
  } finally {
    await player.close()
  }
})

test('LIV-4: a title of 120 characters, half a second, four that end together, at every width, light and dark, with a finger and less motion; with the switch off as before', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, target, ana } = await setUp({ browser, specsTeam, scriptedModel, consoleGuard }, 'HPB')
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player, chatId } = await ask(ana, team, target.project.id, 'Compare everything.')
  const long = 'Compare every price of the basket with the rules for prices, the checkout, the letters to the customer and the old shop'.padEnd(AGENT_CHAT_HELPER_LIMITS.titleChars, '.')
  const four = [helper(1, { title: long }), helper(2, { title: 'x'.repeat(AGENT_CHAT_HELPER_LIMITS.titleChars) }), helper(3), helper(4, { state: 'waiting' })]
  try {
    await player.play({ helpers: four, steps: [reads('a', 1, target.documents.requirements!), ends('a')] })
    await expect(cards(ana)).toHaveCount(4)
    await expect(card(ana, 'h1').locator('[data-helper-title]')).toHaveText(long)
    for (const width of [320, 390, 640, 1280, 1440]) {
      await ana.setViewportSize({ width, height: 900 })
      await fits(ana, `${width} px`)
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await ana.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(ana)
    }
    const ring = card(ana, 'h1').locator('[data-goes-on]')
    await expect(ring).toBeVisible()
    await ana.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await expect(ring).toBeHidden()
    await ana.emulateMedia({ reducedMotion: 'no-preference' })

    // with a finger there is no hover: Stop stands there, big enough
    const phone = await browser.newContext({ storageState: await team.people[ANA]!.context.storageState(), viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
    try {
      const page = await phone.newPage()
      await openShown(page, team, ana.url(), cards(page).first())
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        await fits(page, `a phone of ${width} px`)
        const small = await answer(page).evaluate((li) =>
          [...li.querySelectorAll('[data-helper-open], [data-helper-stop], [data-answer-fold]')].map((el) => el.getBoundingClientRect()).filter((r) => r.height < 44 || r.width < 44).map((r) => `${Math.round(r.width)} x ${Math.round(r.height)}`),
        )
        expect(small, `${width} px: buttons that a thumb misses`).toEqual([])
        await expect(card(page, 'h3').locator('[data-helper-stop]')).toHaveCSS('opacity', '1')
      }
      await expectNoSeriousViolations(page)
    } finally {
      await phone.close()
    }

    // one that is over in half a second, and all that end at the same moment
    await player.play({ helpers: [helper(1, { title: long, state: 'done', result: 'x' }), helper(2, { state: 'done', result: 'x' }), helper(3, { state: 'done', result: 'x' }), helper(4), helper(4, { state: 'done', result: 'x' })] })
    await expect(line(ana)).toHaveText(/^4 helpers, /)
    await line(ana).click()
    expect(await states(ana)).toEqual(['h1 done', 'h2 done', 'h3 done', 'h4 done'])
    await expect(card(ana, 'h4').locator('[data-helper-state-words]')).toHaveText(/^done, 0 s$/)
    expect(storedStates(await stored(team, chatId))).toEqual(await states(ana))

    // the switch off: the chat of before
    await setNewScreens(team, false)
    await openShown(ana, team, askPage(team, target), box(ana))
    if ((await answer(ana).count()) === 0) await chat(ana).locator('[data-chat-item]').first().click()
    await player.play({ text: 'They agree.', end: { status: 'done', costUsd: 0.42 } })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
    await expect(answer(ana).locator('[data-answer-body]')).toHaveText('They agree.')
    for (const part of ['[data-answer-helpers]', '[data-answer-fold]', '[data-answer-cost]']) await expect(chat(ana).locator(part)).toHaveCount(0)
  } finally {
    await player.close()
  }
})

test('LIV-4: the panel is closed or folded while they work: its button and its edge say so, on a page, beside a sheet, in the editor and on a phone', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, target, ana } = await setUp({ browser, specsTeam, scriptedModel, consoleGuard }, 'HPC')
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Keep the basket' } })
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player } = await ask(ana, team, target.project.id, 'Look into three parts.')
  const works = en('specs.agent.chat.helpers.works')
  const button = (page: Page) => page.locator('[data-agent-drawer-toggle]:visible')
  try {
    await player.play({ helpers: [helper(1), helper(2), helper(3)] })
    await expect(cards(ana)).toHaveCount(3)

    // the drawer on a page of the project: closed, its button says it; opened it does not have to
    const list = `${specsPaths.project(team.orgSlug, target.project.key)}/items`
    await ana.evaluate(() => localStorage.setItem('nexgile.specs.agentDrawer', JSON.stringify({ open: true, width: 400 })))
    /** After a load the drawer shows the person's chats; the one that is answered is opened. */
    const openChat = async (page: Page) => {
      await page.locator('[data-chat-item]').first().click()
      await expect(cards(page)).toHaveCount(3, { timeout: 15_000 })
    }
    await openShown(ana, team, list, ana.locator('[data-agent-drawer] [data-chat-item]').first())
    await openChat(ana)
    await expect(button(ana).locator('[data-ring-around]')).toHaveCount(0)
    await ana.locator('[data-agent-drawer-close]').click()
    await expect(button(ana)).toHaveAccessibleName(new RegExp(works))
    await expect(button(ana).locator('[data-ring-around]')).toBeVisible()
    await expectNoSeriousViolations(ana)
    // without room for the button its menu says it, and so does the entry
    await ana.setViewportSize({ width: 320, height: 800 })
    await expect(ana.locator('[data-page-bar-menu]')).toHaveAccessibleName(new RegExp(works))
    await expect(ana.locator('[data-page-bar] [data-ring-around]:visible')).toHaveCount(1)
    await ana.locator('[data-page-bar-menu]').click()
    await expect(ana.locator('[data-bar-entry="agent"]')).toContainText(works)
    await ana.keyboard.press('Escape')
    await ana.setViewportSize({ width: 1440, height: 900 })
    await button(ana).click()
    await expect(ana.locator('[data-agent-drawer] [data-helper]')).toHaveCount(3)
    await expect(button(ana).locator('[data-ring-around]')).toHaveCount(0)

    // a sheet takes the room of the drawer: the edge that is left of it says it
    await ana.setViewportSize({ width: 1280, height: 900 })
    await ana.locator(`[data-work-item-row="${item.key}"] [data-work-item-title]`).click()
    const edge = ana.locator('[data-agent-drawer-edge]')
    await expect(edge).toHaveAccessibleName(new RegExp(works), { timeout: 30_000 })
    await expect(edge.locator('[data-ring-around]')).toBeVisible()
    await expectNoSeriousViolations(ana)

    // in the editor: the other tab, the folded panel, and a phone
    await openShown(ana, team, `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/requirements`, ana.locator('[data-agent-drawer] [data-chat-item]').first())
    await openChat(ana)
    await showTab(ana, 'comments')
    await expect(ana.locator('[data-frame-tab="agent"]')).toHaveAccessibleName(new RegExp(works))
    await ana.locator('[data-frame-tab="agent"]').click()
    await expect(cards(ana)).toHaveCount(3)
    await expect(ana.locator('[data-frame-tab="agent"]')).toHaveAccessibleName('Agent')
    await ana.locator('[data-frame-close-panel]').click()
    await expect(ana.locator('[data-frame-edge] [data-frame-open="agent"]')).toHaveAccessibleName(new RegExp(works))
    await expect(ana.locator('[data-frame-edge] [data-ring-around]')).toBeVisible()
    await expectNoSeriousViolations(ana)
    await ana.setViewportSize({ width: 390, height: 800 })
    const opens = ana.locator('.frame-bar [data-frame-open]')
    await expect(opens).toHaveAccessibleName(new RegExp(works))
    await expect(opens.locator('[data-ring-around]')).toBeVisible()
    expect(await sideways(ana)).toBeLessThanOrEqual(1)

    // the answer ends while its panel is closed: nothing says that it works any more
    await player.play({ text: 'All three agree.', end: { status: 'done' } })
    await expect(ana.locator('[data-ring-around]')).toHaveCount(0, { timeout: 15_000 })
    await expect(opens).not.toHaveAccessibleName(new RegExp(works))
  } finally {
    await player.close()
  }
})

test('LIV-4: a reader of the chat’s copy on a work item sees that there were helpers and how they ended: no title, result, stop or cost', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, target, ana } = await setUp({ browser, specsTeam, scriptedModel, consoleGuard }, 'HPD', true)
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Keep the basket' } })
  await openShown(ana, team, askPage(team, target), box(ana))
  const { player, chatId } = await ask(ana, team, target.project.id, 'What do the documents say?')
  try {
    await player.play({
      helpers: [helper(1, { title: 'A secret plan', state: 'done', result: 'The secret is out.', costUsd: 0.1 }), helper(2, { title: 'Another plan' })],
      steps: [reads('a', 1, target.documents.requirements!), ends('a')],
    })
    await player.play({ helpers: [helper(2, { title: 'Another plan', state: 'failed', reason: 'time' })], text: 'They say the same.', end: { status: 'done', costUsd: 0.42 } })
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done')
  } finally {
    await player.close()
  }
  await clientOf(team, team.people[ANA]!).call('specs.agentChats.share', { params: { orgId: team.orgId, chatId }, body: { item: item.key } })
  const victor = team.people[VIEWER]!.page
  const copy = victor.locator('[data-shared-message="agent"]')
  // The chats of an item are folded on the new screens (WRK-2)
  const chats = victor.locator('[data-item-fold="chats"]').getByRole('button', { name: en('specs.workItems.sharedChats.title') })
  await openShown(victor, team, specsPaths.item(team.orgSlug, target.project.key, item.key), chats)
  await chats.click()
  await victor.locator('[data-shared-chat-toggle]').click()
  await expect(copy.locator('[data-answer-fold="helpers"]')).toHaveText(/^2 helpers, 1 failed, /)
  await copy.locator('[data-answer-fold="helpers"]').click()
  await expect(copy.locator('[data-helper-title]')).toHaveText(['Helper 1', 'Helper 2'])
  await copy.locator('[data-helper-open]').first().click()
  await expect(copy.locator('[data-answer-step]')).toHaveText([/^Read Dark mode toggle › Requirements/])
  await expect(copy).not.toContainText(/secret|Another plan|cost|told the agent/i)
  await expect(copy.locator('[data-helper-stop]')).toHaveCount(0)
  await expectNoSeriousViolations(victor)
  // with the switch off the copy is as before
  await setNewScreens(team, false)
  await victor.reload()
  await victor.locator('[data-shared-chat-toggle]').click()
  await expect(copy).toContainText('They say the same.')
  await expect(copy.locator('[data-answer-fold]')).toHaveCount(0)
})

test('LIV-3: an owner sets how many helpers an answer may have at work; a slow server is asked once; everybody else reads it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const owner = team.owner.page
  const ana = team.people[ANA]!.page
  const settings = `/o/${team.orgSlug}/settings/ai`
  const panel = (page: Page) => page.locator('[data-agent-helpers]')
  await openShown(owner, team, settings, panel(owner))
  await expect(panel(owner)).toHaveAttribute('data-agent-helpers', '3')
  const save = panel(owner).getByRole('button', { name: en('web.settings.ai.helpers.save') })
  await expect(save).toBeDisabled()
  let asked = 0
  await owner.route(/\/settings\/agent-helpers$/, async (route) => {
    if (route.request().method() !== 'GET') {
      asked++
      await new Promise((done) => setTimeout(done, 3_000))
    }
    await route.continue()
  })
  await panel(owner).getByRole('combobox').selectOption('0')
  await save.focus()
  await owner.keyboard.press('Enter')
  await owner.keyboard.press('Enter')
  await expect(panel(owner).getByRole('button')).toHaveText(en('web.settings.general.saving'))
  await expect(panel(owner).getByRole('status')).toHaveText(en('web.settings.ai.helpers.savedNone'), { timeout: 15_000 })
  expect(asked).toBe(1)
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(owner)).toBeLessThanOrEqual(1)
  await reloadShown(owner, team, panel(owner))
  await expect(panel(owner)).toHaveAttribute('data-agent-helpers', '0')

  await openShown(ana, team, settings, panel(ana))
  await expect(panel(ana)).toContainText(en('web.settings.ai.helpers.readOnlyNone'))
  await expect(panel(ana).locator('select, button')).toHaveCount(0)
  await expectNoSeriousViolations(ana)
})

/** The turn of the test with a runner: three helpers, one of them held until it is stopped, then an answer from what they told. */
test.describe('with a runner container', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('LIV-3 and LIV-4: a real turn: the agent asks three helpers that only read; one is stopped, the answer says what is missing', async ({ browser, browserName, specsTeam, scriptedModel, consoleGuard }) => {
    test.skip(browserName !== 'chromium', 'the scripted run is Chromium only')
    test.setTimeout(600_000)
    const mark = `basket-${crypto.randomUUID().slice(0, 8)}`
    let target!: EditorSpec
    const agent = { step: 0, told: '' }
    const helpers: Record<string, { step: number; offered: string[]; began: number }> = {}
    const task = (n: number, words: string) => `${mark} part ${n}: ${words}`
    const model = await scriptedModel((body) => {
      const messages = (body as { messages?: Array<{ role: string; content: unknown }> }).messages ?? []
      const asked = JSON.stringify(messages.find((m) => m.role === 'user')?.content ?? '')
      if (!asked.includes(mark)) return undefined
      const call = (pattern: RegExp, args: Record<string, unknown>) => ({ name: offeredToolName(body, pattern) ?? 'not_offered', arguments: args })
      const part = new RegExp(`${mark} part (\\d)`).exec(asked)?.[1]
      if (!part) {
        if (agent.step++ === 0) {
          return {
            toolCalls: [call(/ask_helpers$/, {
              tasks: [
                { title: TITLES[0], find_out: task(1, 'Read the requirements and tell what they say about prices.') },
                { title: TITLES[1], find_out: task(2, 'Read the design and tell what it says about prices.') },
                { title: TITLES[2], find_out: task(3, 'Look at the code.') },
              ],
            })],
          }
        }
        agent.told = toolResultTexts(body).join('\n')
        return { content: 'The requirements and the design agree. The code is missing here: that helper was stopped.' }
      }
      const tools = ((body as { tools?: Array<{ function?: { name?: string }; name?: string }> }).tools ?? []).map((t) => t.function?.name ?? t.name ?? '')
      const own = (helpers[part] ??= { step: 0, offered: tools, began: Date.now() })
      if (part === '3') return { content: '', holdUntil: new Promise<void>(() => undefined) }
      if (own.step++ === 0) return { toolCalls: [call(/read_spec_document$/, { document: part === '1' ? target.documents.requirements! : target.documents.design! })] }
      return { content: `Part ${part} says that a price is rounded up, see [doc:${part === '1' ? target.documents.requirements! : target.documents.design!}].` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    target = await editorSpec(team, { [ANA]: 'editor' }, 'HPE')
    await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\n## Requirements\n\n### Requirement 1: Prices\n\nA price SHALL be rounded up.\n')
    await setNewScreens(team, true)
    const ana = team.people[ANA]!.page
    await openShown(ana, team, askPage(team, target), box(ana))
    await box(ana).fill(`Do the parts of ${mark} agree?`)
    await chat(ana).locator('[data-chat-send]').click()

    await expect(cards(ana)).toHaveCount(3, { timeout: 180_000 })
    await expect(card(ana, 'h1')).toHaveAttribute('data-helper-state', 'done', { timeout: 60_000 })
    await expect(card(ana, 'h2')).toHaveAttribute('data-helper-state', 'done', { timeout: 60_000 })
    await expect(card(ana, 'h3')).toHaveAttribute('data-helper-state', 'running')
    await expect.poll(() => Object.keys(helpers).length, { timeout: 60_000 }).toBe(3)
    const starts = Object.values(helpers).map((h) => h.began)
    expect(Math.max(...starts) - Math.min(...starts), 'they work at the same time').toBeLessThan(10_000)

    // a helper reads and nothing else: whatever is offered to it is on the list of what helpers may call, or reads files and code
    const mayRead = new Set<string>([...SPEC_AGENT_HELPER_TOOLS, 'read', 'ls', 'grep', 'find', 'glob', 'lsp', 'update_todo_list', 'nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact', 'code_history'])
    for (const [part, { offered }] of Object.entries(helpers)) {
      expect(offered.filter((name) => /read_spec_document$/.test(name)), `helper ${part} reads`).toHaveLength(1)
      expect(offered.filter((name) => !mayRead.has(name.replace(/^mcp__.+?__/, ''))), `helper ${part}: offered and not for helpers`).toEqual([])
    }
    console.log(`[liv-3] three helpers began within ${Math.max(...starts) - Math.min(...starts)} ms; each is offered ${helpers['1']!.offered.length} tools`)

    await card(ana, 'h1').locator('[data-helper-open]').click()
    await expect(card(ana, 'h1').locator('[data-helper-told="ready"]')).toContainText('Part 1 says that a price is rounded up')
    await expect(card(ana, 'h1').locator('[data-helper-told]').getByRole('link')).toBeVisible()
    await expect(card(ana, 'h1').locator('[data-answer-step]')).toHaveText([/^Read Dark mode toggle › Requirements/])
    if (process.env.LIV_PICTURES) await ana.screenshot({ path: `${process.env.LIV_PICTURES}/real-run.png` })

    await card(ana, 'h3').hover()
    await card(ana, 'h3').locator('[data-helper-stop]').click()
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'done', { timeout: 60_000 })
    await expect(answer(ana).locator('[data-answer-body]').last()).toContainText('The code is missing here')
    expect(agent.told).toContain('Part 1 says that a price is rounded up')
    expect(agent.told).toContain('Part 2 says that a price is rounded up')
    expect(agent.told).toMatch(/stopped by the person.*Name in your answer what is missing: "The code that makes prices"/is)
    expect(await states(ana)).toEqual(['h1 done', 'h2 done', 'h3 stopped'])
    await expect(card(ana, 'h3').locator('[data-helper-line]')).toHaveText(/^Stopped by /)
    const [made] = (await clientOf(team, team.people[ANA]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: {} })).items
    const end = await stored(team, made!.id)
    expect(storedStates(end)).toEqual(['h1 done', 'h2 done', 'h3 stopped'])
    // the made-up model has no price: with one, the line would say what the platform stored
    await expect(answer(ana).locator('[data-answer-cost]')).toHaveCount(end.costUsd ? 1 : 0)
  })
})
