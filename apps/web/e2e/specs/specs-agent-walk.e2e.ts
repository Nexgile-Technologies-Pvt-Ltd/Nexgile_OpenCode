/**
 * Epic LIV (#1854): the walk over its six parts in one go, on the new screens (`specs.new_screens`), with a runner and a scripted
 * model that uses the tools the session offers. "Bring the requirements and the design in line with this meeting", with the meeting
 * from Knowledge: the to-do list ticks itself, three helpers read, a sentence goes into the answer while it is written, one helper is
 * stopped, three documents change, and the person decides all of it in one bar. Once with the mouse at 1440 pixels, once with a finger
 * at 390, once with the keyboard alone.
 *
 * - The list shows within ten seconds of the question, once the chat's runner is there. After a reload and in a second tab stands what
 *   stood before.
 * - The sentence that was added reaches the agent and changes what it suggests; the helper that was stopped is named as missing.
 * - A Viewer sees every change and who decides, and nothing to press. Their own question gives the agent no tool that writes.
 * - At the end nothing waits, the documents say what was accepted, and the ring says how much of the chat is still known.
 */
import type { Browser, Locator, Page, Request } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { NETWORK_CHANGED } from '../support/load.ts'
import { runnerContainers } from '../support/runners.ts'
import { offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { aShop, nineChanges, waitingIn, type AgentChange, type Shop } from './support/changed-documents.ts'
import { editorMarkdown } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
import { showTab } from './support/side-panel.ts'

const ANA = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const QUESTION = 'Bring the requirements and the design in line with this meeting.'
const ADDED = 'Merging wish lists is not part of it.'
const MEETING = '# Weekly, 12 December\n\n- An item in both baskets keeps the higher number.\n- An item that is no longer sold stays in the basket.\n- A saved basket is kept for 90 days.\n- The checkout reads the basket and the prices once, and never writes to them.\n'
const HELPERS = ['Basket merge', 'Saved basket', 'The code that merges']
const TODO = ['Read the meeting', 'Read the three documents', 'Ask helpers about each part', 'Suggest the changes', 'Say what is still open']

const agentPart = (page: Page) => page.locator('[data-agent-chat]').filter({ visible: true })
const question = (page: Page) => agentPart(page).locator('[data-chat-question]')
const answer = (page: Page) => agentPart(page).locator('[data-chat-message="agent"]').last()
const todo = (page: Page) => answer(page).locator('[data-todo-line]')
const helper = (page: Page, n: number) => answer(page).locator(`[data-helper="h${n}"]`)
const box = (page: Page) => page.locator('[data-changed]')
const dock = (page: Page) => page.locator('[data-review-dock]')
const counter = (page: Page) => dock(page).locator('[data-dock-counter]')
const accept = (page: Page) => page.locator('[data-change-card] [data-change-decision="accept"]')
const dockRetry = (page: Page) => dock(page).locator('[data-dock-retry]')
const nextDocument = (page: Page) => dock(page).locator('[data-dock-next-document]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** Presses a control the way this walk works. */
type Press = (control: Locator) => Promise<void>

/**
 * Accepts the change in the text. A runner container that starts or stops changes the machine's network, and Chromium
 * then ends the requests of that moment (net::ERR_NETWORK_CHANGED): the bar says so, and the person presses Retry.
 * After any other failure Retry is not pressed, and the walk stops there.
 */
async function acceptChange(page: Page, press: Press, left: number): Promise<void> {
  let cut = 0
  const onFailed = (request: Request) => {
    if (request.url().endsWith('/accept') && request.failure()?.errorText === NETWORK_CHANGED) cut++
  }
  page.on('requestfailed', onFailed)
  try {
    await press(accept(page))
    const isThrough = async () => (await counter(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-dock-counter')))).join() !== `1/${left}`
    for (let retries = 0; ; retries++) {
      await expect.poll(async () => (await isThrough()) || (await dockRetry(page).isVisible()), { timeout: 30_000 }).toBe(true)
      if (await isThrough()) return
      expect(cut, 'a decision only fails because the network changed').toBeGreaterThan(retries)
      expect(retries, 'the network does not change all the time').toBeLessThan(4)
      await press(dockRetry(page))
    }
  } finally {
    page.off('requestfailed', onFailed)
  }
}

/** With the keyboard alone: Tab, or Shift+Tab, until the control has the focus, then Enter. */
async function tabTo(page: Page, control: Locator, max = 150): Promise<void> {
  await expect(control).toBeVisible()
  const isThere = () => control.evaluate((el) => el === document.activeElement)
  // the shorter way first: the order of the page says on which side of the focus it is
  const isBefore = await control.evaluate((el) => document.activeElement !== null && document.activeElement !== document.body && (document.activeElement.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
  for (let presses = 0; presses < max; presses++) {
    if (await isThere()) return
    await page.keyboard.press(isBefore ? 'Shift+Tab' : 'Tab')
  }
  expect(await isThere(), `Tab reaches ${String(control)}`).toBe(true)
}

interface Agent {
  /** What the agent was told by its helpers. */
  told: string
  /** The sentence that was added reached it. */
  heard: boolean
  /** Whatever a tool refused, but for the writing rules that it reads first. */
  refused: string[]
  /** What the tools said to the Viewer's agent, which tries to suggest a change all the same. */
  toldViewer: string[]
  /** The person saw the list of the last question: its answer ends then, and folds the list away. */
  sawList: PromiseWithResolvers<void>
}

/** The agent of the walk: plans, reads, asks helpers, suggests and says what is open, one step for each request of the model. */
function agentOfTheWalk(mark: string, shop: () => Shop, meeting: () => string): { agent: Agent; reply: Parameters<StartScriptedModel>[0] } {
  const agent: Agent = { told: '', heard: false, refused: [], toldViewer: [], sawList: Promise.withResolvers() }
  let step: 'plan' | 'read' | 'ask' | 'write' | 'suggest' | 'rules' | 'end' = 'plan'
  let seen = 0
  let changes: AgentChange[] = []
  let made = 0
  const helpers: Record<string, number> = {}
  return {
    agent,
    reply: (body) => {
      const said = JSON.stringify((body as { messages?: unknown }).messages ?? [])
      if (!said.includes(mark)) return undefined
      const call = (pattern: RegExp, args: Record<string, unknown>) => ({ name: offeredToolName(body, pattern) ?? 'not_offered', arguments: args })
      const { merge, saved, checkout } = shop().documents

      const part = new RegExp(`${mark} part (\\d)`).exec(JSON.stringify((body as { messages?: Array<{ role: string }> }).messages?.find((m) => m.role === 'user') ?? ''))?.[1]
      if (part === '3') return { content: '', holdUntil: new Promise<void>(() => undefined) }
      if (part) {
        helpers[part] = (helpers[part] ?? 0) + 1
        const document = part === '1' ? merge : saved
        return helpers[part] === 1 ? { toolCalls: [call(/read_spec_document$/, { document })] } : { content: `Part ${part} does not say what the meeting decided, see [doc:${document}].` }
      }
      if (said.includes(`${mark} viewer`)) {
        agent.toldViewer = toolResultTexts(body)
        if (agent.toldViewer.length === 0) return { toolCalls: [call(/suggest_spec_change$/, { document: merge, kind: 'insert', quote: { exact: 'Merging baskets of two customers.' }, text: ' Nor of two shops.', note: 'As the meeting decided.', requestId: `${mark}-viewer` })] }
        return { content: 'You may read this project. An Editor can ask for the changes.' }
      }

      const list = (done: number) => call(/update_todo_list$/, { todos: TODO.map((line, i) => `[${i < done ? 'x' : i === done ? '-' : ' '}] ${line}`).join('\n') })
      if (said.includes(`${mark} again`)) return toolResultTexts(body).length === 0 ? { toolCalls: [list(0)] } : { content: 'Nothing is left to change.', holdUntil: agent.sawList.promise }

      const results = toolResultTexts(body)
      const fresh = results.slice(seen)
      seen = results.length
      const suggest = () => {
        const { document, kind, exact, text, note = 'As the meeting decided.' } = changes[made]!
        return call(/suggest_spec_change$/, { document, kind, quote: { exact }, ...(text === undefined ? {} : { text }), note, requestId: `${mark}-${made}` })
      }
      switch (step) {
        case 'plan':
          step = 'read'
          return { toolCalls: [list(0), call(/read_knowledge_file$/, { fileId: meeting() })] }
        case 'read':
          step = 'ask'
          return { toolCalls: [list(1), ...[merge, saved, checkout].map((document) => call(/read_spec_document$/, { document }))] }
        case 'ask':
          step = 'write'
          return { toolCalls: [list(2), call(/ask_helpers$/, { tasks: HELPERS.map((title, i) => ({ title, find_out: `${mark} part ${i + 1}: what does it say about what the meeting decided?` })) })] }
        case 'write':
          agent.told = fresh.join('\n')
          agent.heard = said.includes(ADDED)
          changes = nineChanges(shop()).filter((change) => agent.heard || !change.text?.includes('wish lists'))
          step = 'suggest'
          return { toolCalls: [list(3), suggest()] }
        case 'suggest': {
          const names = fresh.filter((text) => text.includes('rules_not_read')).flatMap((text) => [...text.matchAll(/read_skill for \\?"([a-z0-9-]+)\\?"/g)].map((m) => m[1]!))
          if (names.length > 0) {
            step = 'rules'
            return { toolCalls: [...new Set(names)].map((skill) => call(/read_skill$/, { skill, project: shop().project.id })) }
          }
          agent.refused.push(...fresh.filter((text) => /"code\\?":/.test(text)))
          if (++made < changes.length) return { toolCalls: [suggest()] }
          step = 'end'
          return { toolCalls: [list(5)] }
        }
        case 'rules':
          agent.refused.push(...fresh.filter((text) => /call again with cursor|"next\\?":\s*\\?"\d/.test(text)).map((text) => `a skill has another page: ${text.slice(0, 80)}`))
          step = 'suggest'
          return { toolCalls: [suggest()] }
        default:
          return { content: `The three documents say now what the meeting decided. What the code does is missing here: that helper was stopped.` }
      }
    },
  }
}

interface Given {
  browser: Browser
  specsTeam: SpecsTeamBuilder
  scriptedModel: StartScriptedModel
  consoleGuard: ConsoleGuard
}

interface Walk {
  team: SpecsTeam
  shop: Shop
  agent: Agent
  mark: string
}

async function setUp({ browser, specsTeam, scriptedModel, consoleGuard }: Given, key: string): Promise<Walk> {
  const mark = `weekly-${crypto.randomUUID().slice(0, 8)}`
  let shop!: Shop
  let meeting = ''
  const { agent, reply } = agentOfTheWalk(mark, () => shop, () => meeting)
  const model = await scriptedModel(reply, { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  // Docker's networks come and go beside the test (support/workspace.ts)
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  shop = await aShop(team, model, { [ANA]: 'editor', [VIEWER]: 'viewer' }, key)
  const { file } = await clientOf(team).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: shop.project.id }, body: { name: `Weekly ${mark}`, markdown: MEETING } }, { idempotencyKey: crypto.randomUUID() })
  meeting = file.id
  return { team, shop, agent, mark }
}

/** Victor sees what waits and who decides, and nothing to press; an answer to their own question changes nothing. */
async function asViewer(team: SpecsTeam, shop: Shop, at: string, mark: string, agent: Agent): Promise<void> {
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 1440, height: 900 })
  await openShown(viewer, team, at, viewer.locator('[data-editor-ready="true"]'))
  await expect(counter(viewer)).toHaveText('1 of 4 changes', { timeout: 30_000 })
  await expect(dock(viewer).locator('[data-dock-who-decides]')).toHaveText('Editors of this project accept or reject them.')
  await expect(viewer.locator('[data-change-decision], [data-dock-accept-all], [data-dock-reject-all], [data-dock-undo]')).toHaveCount(0)
  await showTab(viewer, 'agent')
  // the chat is the Editor's: a Viewer's list does not have it
  await expect(agentPart(viewer).locator('[data-chat-item]')).toHaveCount(0)
  await question(viewer).fill(`${QUESTION} (${mark} viewer)`)
  await agentPart(viewer).locator('[data-chat-send]').click()
  await expect(answer(viewer)).toHaveAttribute('data-answer-status', 'done', { timeout: 180_000 })
  expect(agent.toldViewer.map((text) => text.split(':')[0])).toEqual(['forbidden'])
  await expect(box(viewer)).toHaveCount(0)
  expect(await Promise.all(Object.values(shop.documents).map((id) => waitingIn(team, id).then((ids) => ids.length)))).toEqual([4, 2, 3])
}

test.describe('with a runner container', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')
  test.skip(({ browserName }) => browserName !== 'chromium', 'the scripted run is Chromium only')

  for (const how of ['mouse', 'finger', 'keyboard'] as const) {
    test(`the walk with ${how === 'mouse' ? 'the mouse at 1440 pixels, a second tab and a Viewer' : how === 'finger' ? 'a finger at 390 pixels' : 'the keyboard alone'}`, async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
      test.setTimeout(600_000)
      const { team, shop, agent, mark } = await setUp({ browser, specsTeam, scriptedModel, consoleGuard }, how === 'mouse' ? 'WM' : how === 'finger' ? 'WF' : 'WK')
      const person = team.people[ANA]!
      const context = how === 'finger' ? await browser.newContext({ storageState: await person.context.storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(person.page.url()).origin }) : null
      const page = context ? await context.newPage() : person.page
      if (!context) await page.setViewportSize({ width: 1440, height: 900 })
      // a control that does not come says so, and not the test's whole time later
      page.setDefaultTimeout(30_000)
      const press: Press = async (control) => {
        if (how === 'mouse') return control.click()
        if (how === 'finger') return control.tap()
        await tabTo(page, control)
        await page.keyboard.press('Enter')
      }
      const shot = async (name: string) => {
        expect(await sideways(page), `${name}: no sideways scroll`).toBeLessThanOrEqual(1)
        if (process.env.LIV_PICTURES) await page.screenshot({ path: `${process.env.LIV_PICTURES}/walk-${how}-${name}.png` })
      }
      const at = `/o/${team.orgSlug}/specs/${shop.project.key}/s/${shop.specs.merge.slug}/requirements`
      try {
        // ask, with the meeting from Knowledge
        await openShown(page, team, at, page.locator('[data-editor-ready="true"]'))
        if (how === 'keyboard') await page.keyboard.press('Alt+j')
        else await showTab(page, 'agent')
        if (how !== 'keyboard') await press(question(page))
        await expect(question(page)).toBeFocused()
        await page.keyboard.type('@')
        await page.keyboard.type(mark)
        await expect(page.locator('[data-mention-choice="knowledge"]').first()).toBeVisible({ timeout: 15_000 })
        await page.keyboard.press('Enter')
        await expect(agentPart(page).locator('[data-chat-ref]')).toHaveCount(1)
        await expect(question(page)).toBeFocused()
        await page.keyboard.type(QUESTION)
        const asked = Date.now()
        if (how === 'keyboard') await page.keyboard.press('ControlOrMeta+Enter')
        else await press(agentPart(page).locator('[data-chat-send]'))
        await expect(answer(page).locator('[data-answer-waiting]').or(todo(page).first()).first()).toBeVisible({ timeout: 5_000 })
        await expect(todo(page)).toHaveCount(TODO.length, { timeout: 120_000 })
        const planned = Date.now() - asked
        console.log(`[liv] ${how}: the list showed ${planned} ms after the question, with the start of the runner`)

        // three helpers read at once, beside the list
        await expect(answer(page).locator('[data-helper]')).toHaveCount(3, { timeout: 60_000 })
        for (const n of [1, 2]) await expect(helper(page, n)).toHaveAttribute('data-helper-state', 'done', { timeout: 60_000 })
        await expect(helper(page, 3)).toHaveAttribute('data-helper-state', 'running')
        await expect(todo(page).nth(2)).toHaveAttribute('data-todo-state', 'doing')
        // stop and add something at any moment, wherever the person reads
        for (const end of [false, true]) {
          await agentPart(page).evaluate((el, toEnd) => {
            const scroller = el.closest('[data-agent-drawer-body]')!
            scroller.scrollTop = toEnd ? scroller.scrollHeight : 0
          }, end)
          for (const part of ['[data-chat-cancel]', '[data-chat-question]', '[data-chat-steer]']) await expect(agentPart(page).locator(part)).toBeInViewport({ ratio: 1 })
        }
        await shot('at-work')

        // a sentence goes into the answer that is being written
        if (how === 'keyboard') await tabTo(page, question(page))
        else await press(question(page))
        await page.keyboard.type(ADDED)
        await press(agentPart(page).locator('[data-chat-steer]'))
        await expect(agentPart(page).locator('[data-chat-message="person"]').filter({ hasText: ADDED })).toBeVisible({ timeout: 15_000 })

        // the same state after a reload and in a second tab
        const stands = (one: Page) => ({ todo: () => todo(one).evaluateAll((all) => all.map((el) => el.getAttribute('data-todo-state'))), helpers: () => answer(one).locator('[data-helper]').evaluateAll((all) => all.map((el) => `${el.getAttribute('data-helper')} ${el.getAttribute('data-helper-state')}`)) })
        const [list, cards] = [await stands(page).todo(), await stands(page).helpers()]
        if (how === 'mouse') {
          const second = await person.context.newPage()
          await second.setViewportSize({ width: 1440, height: 900 })
          await openShown(second, team, page.url(), second.locator('[data-editor-ready="true"]'))
          await showTab(second, 'agent')
          if ((await answer(second).count()) === 0) await agentPart(second).locator('[data-chat-item]').first().click()
          await expect.poll(stands(second).todo).toEqual(list)
          await expect.poll(stands(second).helpers).toEqual(cards)
          await expect(agentPart(second).locator('[data-chat-message="person"]').filter({ hasText: ADDED })).toBeVisible()
          await second.close()
          await reloadShown(page, team, page.locator('[data-editor-ready="true"]'))
          await showTab(page, 'agent')
          if ((await answer(page).count()) === 0) await agentPart(page).locator('[data-chat-item]').first().click()
          await expect.poll(stands(page).todo).toEqual(list)
          await expect.poll(stands(page).helpers).toEqual(cards)
        }

        // the helper that reads the code takes too long: it alone is stopped, and the answer goes on with what was added
        if (how === 'mouse') await helper(page, 3).hover()
        await press(helper(page, 3).locator('[data-helper-stop]'))
        await expect(answer(page)).toHaveAttribute('data-answer-status', 'done', { timeout: 60_000 })
        const fold = answer(page).locator('[data-answer-fold="helpers"]')
        await expect(fold).toHaveText(/^3 helpers, 1 stopped, /)
        await press(fold)
        await expect.poll(stands(page).helpers).toEqual(['h1 done', 'h2 done', 'h3 stopped'])
        await press(fold)
        expect(agent.refused, 'no tool refused anything').toEqual([])
        expect(agent.heard, 'the sentence that was added reached the agent').toBe(true)
        expect(agent.told).toMatch(/stopped by the person/i)
        await expect(answer(page).locator('[data-answer-body]').last()).toContainText('What the code does is missing here')
        await expect(box(page).locator('[data-changed-document]')).toHaveCount(3)
        await expect(box(page).locator('[data-changed-sum]')).toHaveText('9 changes')
        await expect(agentPart(page).locator('[data-chat-memory]')).toBeVisible()
        await expectNoSeriousViolations(page)
        await shot('changed')

        if (how === 'mouse') await asViewer(team, shop, at, mark, agent)

        // one bar through the three documents: every change is accepted, and nothing waits
        await press(box(page).locator(`[data-changed-document="${shop.documents.merge}"]`).getByRole('link'))
        for (const [document, n] of [[shop.documents.merge, 4], [shop.documents.saved, 2], [shop.documents.checkout, 3]] as const) {
          for (let left = n; left > 0; left--) {
            await expect(counter(page)).toHaveText(`1 of ${left} change${left > 1 ? 's' : ''}`, { timeout: 30_000 })
            if (left === n) await shot(`bar-${n}`)
            await acceptChange(page, press, left)
          }
          await expect.poll(() => waitingIn(team, document).then((ids) => ids.length), { timeout: 15_000 }).toBe(0)
          const now = await editorMarkdown(page, document === shop.documents.checkout ? 'design' : 'requirements')
          for (const change of nineChanges(shop).filter((one) => one.document === document)) expect(now).toContain(change.text!.trim())
          if (document !== shop.documents.checkout) await press(nextDocument(page))
        }
        await expect(dock(page)).toContainText('All changes are decided')
        // two sentences for one quote, in the order the agent wrote them
        expect(await editorMarkdown(page, 'design')).toContain('Prices come from the price list. They are read once for each order. A price that is missing stops the order.')
        await shot('decided')

        // #1854: with its runner on, the list of a long question shows within 10 seconds
        if (how === 'finger') await showTab(page, 'agent')
        await press(agentPart(page).locator('[data-chat-new]').first())
        await press(question(page))
        await page.keyboard.type(`${QUESTION} (${mark} again)`)
        const before = Date.now()
        await press(agentPart(page).locator('[data-chat-send]'))
        await expect(todo(page)).toHaveCount(TODO.length, { timeout: 30_000 })
        const again = Date.now() - before
        agent.sawList.resolve()
        console.log(`[liv] ${how}: with the runner on, the list showed ${again} ms after the question`)
        expect(again).toBeLessThan(10_000)
        await expect(answer(page)).toHaveAttribute('data-answer-status', 'done', { timeout: 60_000 })
      } finally {
        await context?.close()
      }
    })
  }
})
