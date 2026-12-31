/**
 * DPH-5 (#2240) in the web app: a second agent looks whether a page of requirements is complete, and has the gaps filled (docs/specs/checks.md#is-it-complete).
 * The agents work in a runner container, as they do for everybody, and a scripted model answers for both.
 *
 * - **A page that is there**: "Is it complete?" beside it, one press, Stop, the rest with a second press; what nobody knows stands as a question under its
 *   requirement; the second look at the same words asks no model again.
 * - **A page that the agent just wrote**: it is looked at by itself. The line under the answer says so, has Stop, Go on and the questions; the
 *   list of the written pages has a flag for what is open; once the page is created, the question stands in it.
 * - **Who may, two at once, and what fails**: a Viewer reads, a Commenter asks for it, two presses are one look, an agent that says nothing usable.
 *
 * The question itself (`specs-open-questions.e2e.ts`) and every way a check can end (`depth/__tests__/checks.integration.ts`) need no container.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { localStack, NEEDS_LOCAL_STACK } from '../support/notifications.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { depthPage, GIVE_BACK, KEY, looked, playOf, VOUCHER, WRITE, WRITTEN, type DepthPage } from './support/depth-check.ts'
import { openPanel } from './support/side-panel.ts'
import { editorContent, storedMarkdown } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { askedChat } from './support/turn-tools.ts'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const REQUIREMENTS = 3

const card = (page: Page) => page.locator('[data-complete-card]')
const line = (page: Page, state?: string) => page.locator(state ? `[data-depth-look="${state}"]` : '[data-depth-look]')
const boxes = (page: Page) => page.locator('[data-question-box]')
const members = (...emails: string[]) => emails.map((email) => ({ email, orgRole: 'editor' as const }))

/** Each new container is a new network, and a page that loads something at that moment loads it again. */
function containersCome(team: SpecsTeam): void {
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
}
async function openBeside(page: Page, at: DepthPage): Promise<void> {
  await openShown(page, at.team, at.path, editorContent(page))
  await openPanel(page, 'agent-chat')
  await expect(card(page)).toBeVisible()
}

test('one press has the page looked at; stopped, what it had stays; what nobody knows is a question under its requirement', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(290_000)
  const team = await specsTeam(browser, members(EDITOR, VIEWER, COMMENTER))
  containersCome(team)
  const at = await depthPage(team, scriptedModel, { [EDITOR]: 'editor', [VIEWER]: 'viewer', [COMMENTER]: 'commenter' })
  const before = await storedMarkdown(team, at.documentId)
  const { page } = team.people[EDITOR]!
  const held = gate()
  at.play(playOf(), held.promise)
  await openBeside(page, at)
  await expect(card(page).locator('[data-complete-unlooked]')).toHaveText(en('specs.depthCheck.card.unlooked'))
  // Victor reads how it stands and starts nothing; Mia may suggest, so she may ask for it
  const [victor, mia] = [team.people[VIEWER]!.page, team.people[COMMENTER]!.page]
  await openBeside(victor, at)
  await expect(card(victor).locator('button')).toHaveCount(0)
  await openBeside(mia, at)
  await expect(card(mia).locator('[data-complete-fill]')).toBeVisible()

  // pressed twice here and once by Mia: one look
  await Promise.all([card(page).locator('[data-complete-fill]').dblclick(), card(mia).locator('[data-complete-fill]').click()])
  await expect(line(page)).toContainText(new RegExp(`${en('specs.depthCheck.working_other', { count: REQUIREMENTS, number: REQUIREMENTS })}|${en('specs.depthCheck.waiting_other', { count: REQUIREMENTS, number: REQUIREMENTS })}`))
  await expect(line(victor)).toBeVisible({ timeout: 20_000 })
  await expect(victor.locator('[data-depth-look-stop]')).toHaveCount(0)
  await expect.poll(() => at.asked.length, { timeout: 90_000 }).toBeGreaterThan(0)
  await expectNoSeriousViolations(page, { include: '[data-complete-card]' })
  await page.locator('[data-depth-look-stop]').click()
  await expect(line(page, 'stopped')).toContainText(en('specs.depthCheck.found.stays'))
  await expect(line(page, 'stopped')).toBeFocused()
  await expect(line(victor, 'stopped')).toBeVisible({ timeout: 20_000 })
  held.open()

  // the rest with a second press
  at.play(playOf())
  await card(page).locator('[data-complete-fill]').click()
  await expect(line(page, 'done')).toContainText(en('specs.depthCheck.found.questions_one', { count: 1, number: 1 }), { timeout: 120_000 })
  await expect(boxes(page)).toHaveCount(1, { timeout: 20_000 })
  await expect(boxes(page)).toContainText(VOUCHER)
  await expect(boxes(victor)).toHaveCount(1, { timeout: 20_000 })
  await expect(card(page).locator('[data-complete-case="taken_back"]')).toHaveAttribute('data-complete-full', 'false')
  await expect(card(page).locator('[data-complete-case]').first()).toHaveAttribute('data-complete-full', 'true')
  // nothing is written that nobody pressed for
  expect(await storedMarkdown(team, at.documentId)).toBe(before)

  // the same words once more: nothing is asked of a model for them
  const asked = at.asked.filter((kind) => kind === 'look').length
  await looked(at)
  expect(at.asked.filter((kind) => kind === 'look').length).toBe(asked)
  await expect(boxes(page)).toHaveCount(1)
  await boxes(page).locator('[data-question-answer="0"]').click()
  await expect(boxes(page).locator('[data-offer-waits]')).toBeVisible()
  await expect(editorContent(page)).toContainText(GIVE_BACK)

  // the whole card, narrow, light and dark
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await openPanel(page, 'agent-chat')
    await expect(card(page)).toBeVisible()
    await expect.poll(() => sideways(page), { message: `at ${width} px` }).toEqual([])
  }
})

test('a page that the agent wrote is looked at by itself: the line under the answer, its flag in the list, and the question on the page', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(290_000)
  const team = await specsTeam(browser, members(EDITOR))
  containersCome(team)
  const at = await depthPage(team, scriptedModel, { [EDITOR]: 'editor' })
  const held = gate()
  at.play(playOf(), held.promise)
  const { page } = team.people[EDITOR]!
  const project = specsPaths.project(team.orgSlug, KEY)
  const { chatId } = await askedChat(team, EDITOR, at.projectId, WRITE)
  await openShown(page, team, `${project}/ask?chat=${chatId}`, page.locator('[data-chat-message="person"]'))
  const answer = page.locator('[data-chat-message="agent"]').last()
  await expect(answer.locator('[data-chat-proposal]')).toBeVisible({ timeout: 120_000 })
  // it began by itself, and the page that is already open shows it
  await expect(line(page, 'working').or(line(page, 'waiting'))).toBeVisible({ timeout: 60_000 })
  // the list of the pages says that somebody looks at it
  const list = await page.context().newPage()
  await openShown(list, team, `${project}/take-over?chat=${chatId}`, list.locator('[data-page-to-take]'))
  await expect(list.locator('[data-page-looked-at]')).toHaveText(en('specs.takeOver.lookedAt'))
  await expect.poll(() => at.asked.length, { timeout: 90_000 }).toBeGreaterThan(0)
  await line(page).locator('[data-depth-look-stop]').click()
  await expect(line(page, 'stopped')).toBeVisible()
  await expect(list.locator('[data-page-looked-at]')).toHaveCount(0, { timeout: 20_000 })
  await expect(list.locator('[data-page-why]')).toHaveText(en('specs.takeOver.flag.unlooked', { text: 'Try the payment again, Pay with the link of the letter, Tell the partner' }))
  held.open()

  at.play(playOf())
  await line(page).locator('[data-depth-look-on]').click()
  await expect(line(page, 'done')).toContainText(en('specs.depthCheck.found.questions_one', { count: 1, number: 1 }), { timeout: 120_000 })
  await line(page).locator('[data-depth-look-questions] summary').press('Enter')
  await expect(line(page).locator('[data-depth-question]')).toHaveCount(1)
  await expect(line(page).locator('[data-depth-question]')).toContainText(VOUCHER)
  await expect(line(page).locator('[data-depth-question]')).toContainText('Give it back · It is lost')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await expect(list.locator('[data-page-why]')).toHaveText(en('specs.takeOver.flag.asked', { text: VOUCHER }), { timeout: 20_000 })
  await expect(list.locator('[data-page-to-take]')).toHaveAttribute('data-page-flags', '1')

  // taken over with the flag, the page has the question at its place, and nobody pays for a second look
  const looks = at.asked.length
  await list.locator('[data-page-take]').click()
  await expect(list.locator('[data-page-taken]')).toHaveCount(1, { timeout: 30_000 })
  await openShown(page, team, `${project}/features/${WRITTEN.name}`, boxes(page).first())
  await expect(boxes(page)).toHaveCount(1)
  await expect(boxes(page)).toContainText(VOUCHER)
  await expect(boxes(page).locator('[data-question-answer]')).toHaveText(['Give it back', 'It is lost'])
  expect(at.asked.length).toBe(looks)
})

test('an agent that says nothing usable, and a server that fails: the page stays, and somebody can try again', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(290_000)
  const team = await specsTeam(browser, members(EDITOR))
  containersCome(team)
  const at = await depthPage(team, scriptedModel, { [EDITOR]: 'editor' })
  const { page, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow(/depth-check|500|Failed to load/)
  at.play({ reply: () => 'I am sorry, I cannot do that.' })
  await openBeside(page, at)
  await page.route('**/depth-check', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : route.continue()))
  await card(page).locator('[data-complete-fill]').click()
  await expect(card(page).locator('[data-complete-problem]')).toBeVisible()
  await page.unroute('**/depth-check')
  await card(page).locator('[data-complete-fill]').click()
  await expect(card(page).locator('[data-complete-problem]')).toHaveCount(0)
  await expect(line(page, 'failed')).toContainText(en('specs.depthCheck.ended.not_answered'), { timeout: 120_000 })
  await expect(card(page).locator('[data-complete-unlooked]')).toBeVisible()
  await expect(boxes(page)).toHaveCount(0)
  at.play(playOf({}))
  await card(page).locator('[data-complete-fill]').click()
  await expect(line(page, 'done')).toContainText(en('specs.depthCheck.found.nothing'), { timeout: 120_000 })
  // everything has an answer: no button is left to press
  await expect(card(page).locator('[data-complete-fill], [data-complete-show]')).toHaveCount(0)
  expect((await clientOf(team).call('specs.depthCheck.ofDocument', { params: at.params })).gaps).toBe(0)
})
