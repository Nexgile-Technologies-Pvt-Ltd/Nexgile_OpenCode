/**
 * TIM-4 (#2264): when all workspaces are busy, a question waits in line and begins by itself.
 *
 * One workspace for the whole organisation: the first question has it, the second waits. In the default host mode of the stack no runner takes
 * the first one's turn, so its workspace stays on its way; with runner containers a scripted model holds its answer. In both a second workspace
 * is allowed in the middle, and the question that waits begins by itself; with containers the end of the first answer does it too.
 *
 * - The card: the place, how many are busy, **Who is busy?** without a word of somebody else's question, **Change**, **Take it out of the line**;
 *   after a reload, in a second tab and in another chat of the same person; 320, 390 and 1440 pixels, light and dark, axe, keys alone.
 * - The switch off: as before, an error in the chat and no card.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { shareConnection } from './support/chat-turns.ts'
import { editorSpec, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { allowRunning, lineCard, saidOfLine, whoDialog } from './support/workspace-line.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const PRIVATE = 'What does the plum contract say?'
const QUESTION = 'Which rules of the handbook say how long an order may wait before it is sent again?'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const asked = (page: Page) => chat(page).locator('[data-chat-message="person"]').last()
const askPage = (team: SpecsTeam, spec: EditorSpec) => `${specsPaths.project(team.orgSlug, spec.project.key)}/ask`
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

async function ask(page: Page, text: string): Promise<void> {
  await box(page).fill(text)
  await expect(chat(page).locator('[data-chat-send]')).toBeEnabled()
  await chat(page).locator('[data-chat-send]').click()
}

/** An organisation with one workspace at once and two projects; `held` ends the first answers where the stack has runners. */
async function setUp(team: SpecsTeam, model: Parameters<typeof shareConnection>[1], guard: ConsoleGuard, isOn: boolean) {
  // Docker's networks come and go beside the test (support/workspace.ts)
  for (const g of [guard, ...Object.values(team.people).map((p) => p.consoleGuard)]) g.allow('net::ERR_NETWORK_CHANGED')
  await shareConnection(team, model)
  await setFlag('specs.full_depth', '--enabled', 'true', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  await allowRunning(team.orgId, 1)
  const one = await editorSpec(team, { [EDDIE]: 'editor' }, 'LNA')
  const two = await editorSpec(team, { [MIA]: 'editor', [EDDIE]: 'editor' }, 'LNB')
  const eddie = team.people[EDDIE]!.page
  const mia = team.people[MIA]!.page
  await openShown(eddie, team, askPage(team, one), box(eddie))
  await ask(eddie, PRIVATE)
  await expect(answer(eddie).locator('[data-answer-waiting]')).toBeVisible()
  await expect(async () => {
    const { running } = await clientOf(team).call('workspaces.line', { params: { orgId: team.orgId } })
    expect(running).toBe(1)
  }).toPass({ timeout: 20_000 }).catch((error: unknown) => {
    // with the switch off nobody may read the line; the workspace is there as soon as the turn asked for it
    if (isOn) throw error
  })
  await openShown(mia, team, askPage(team, two), box(mia))
  return { one, two, eddie, mia }
}

const members = [{ email: EDDIE, orgRole: 'editor' as const }, { email: MIA, orgRole: 'editor' as const }]

/** Focus goes to `target` with Tab alone. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('Tab did not reach it')
}

test('TIM-4: a question waits in line with its place, gets other words, goes out of the line, and begins by itself', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, members)
  let release: () => void = () => undefined
  const held = new Promise<void>((r) => { release = r })
  const model = await scriptedModel(() => ({ content: 'All done.', holdUntil: held }), { reply: 'ok' })
  const { one, two, eddie, mia } = await setUp(team, model, consoleGuard, true)

  await test.step('the card stands in the place of the answer', async () => {
    await ask(mia, QUESTION)
    await expect(lineCard(mia)).toBeVisible({ timeout: 20_000 })
    await expect(lineCard(mia)).toHaveAttribute('data-line-place', '1')
    await expect(lineCard(mia)).toContainText('Your request waits in line: place 1')
    await expect(lineCard(mia).locator('[data-line-words]')).toContainText('The only workspace is busy. It starts by itself')
    await expect(chat(mia).getByRole('alert')).toHaveCount(0)
    await expect(saidOfLine(mia)).toContainText('Place 1 of 1 in line')
    await expect(box(mia)).toBeEnabled()
  })

  await test.step('who is busy: the kind and the time of the work, and nothing of what was asked', async () => {
    await tabTo(mia, lineCard(mia).locator('[data-line-who]'))
    await mia.keyboard.press('Enter')
    await expect(whoDialog(mia)).toBeVisible()
    await expect(whoDialog(mia).locator('[data-line-busy]')).toHaveCount(1)
    await expect(whoDialog(mia).locator('[data-line-mine]')).toHaveCount(1)
    expect(await whoDialog(mia).innerText()).not.toContain('plum')
    // Mia is not in the first project: not even its name
    expect(await whoDialog(mia).innerText()).not.toContain(one.project.name)
    await expect(whoDialog(mia).locator('[data-line-busy] [data-line-stop]')).toHaveCount(0)
    for (const colorScheme of ['light', 'dark'] as const) {
      await mia.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(mia)
    }
    await mia.emulateMedia({ colorScheme: 'light' })
    await mia.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(mia)).toBeLessThanOrEqual(1)
    await whoDialog(mia).locator('[data-line-ask]').click()
    await expect(whoDialog(mia).locator('[data-line-asked]')).toBeVisible()
    await mia.keyboard.press('Escape')
    await expect(whoDialog(mia)).toHaveCount(0)
    await expect(lineCard(mia).locator('[data-line-who]')).toBeFocused()
  })

  await test.step('nothing is cut at any width, and axe finds nothing', async () => {
    for (const [width, height, colorScheme] of [[320, 700, 'light'], [390, 844, 'dark'], [1440, 900, 'dark'], [1440, 900, 'light']] as const) {
      await mia.setViewportSize({ width, height })
      await mia.emulateMedia({ colorScheme })
      expect(await sideways(mia), `${width}`).toBeLessThanOrEqual(1)
      const over = await lineCard(mia).evaluate((card) => [...card.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > card.getBoundingClientRect().right + 1).length)
      expect(over, `${width}`).toBe(0)
      await expectNoSeriousViolations(mia)
    }
  })

  await test.step('other words while it waits: the place stays, a second tab sees them, Escape changes nothing', async () => {
    const second = await mia.context().newPage()
    team.people[MIA]!.consoleGuard.attach(second)
    await openShown(second, team, mia.url(), lineCard(second))
    await lineCard(mia).locator('[data-line-change]').click()
    const words = lineCard(mia).getByRole('textbox')
    await expect(words).toBeFocused()
    await expect(words).toHaveValue(QUESTION)
    await words.fill('Never mind')
    await mia.keyboard.press('Escape')
    await expect(words).toHaveCount(0)
    await expect(asked(mia)).toContainText(QUESTION)
    await lineCard(mia).locator('[data-line-change]').click()
    await words.fill('How long may an order wait?')
    await lineCard(mia).locator('[data-line-change-save]').click()
    await expect(asked(mia)).toContainText('How long may an order wait?')
    await expect(lineCard(mia)).toHaveAttribute('data-line-place', '1')
    await expect(asked(second)).toContainText('How long may an order wait?')
    await second.close()
  })

  await test.step('it is still there after a reload', async () => {
    await reloadShown(mia, team, lineCard(mia))
    await expect(lineCard(mia)).toHaveAttribute('data-line-place', '1')
    await expect(asked(mia)).toContainText('How long may an order wait?')
  })

  await test.step('another person asks: place 2; what waits elsewhere stands in a card of its own, and is taken out there', async () => {
    await openShown(eddie, team, askPage(team, two), box(eddie))
    await ask(eddie, 'Who may change a price?')
    await expect(lineCard(eddie)).toHaveAttribute('data-line-place', '2', { timeout: 20_000 })
    await chat(eddie).getByRole('button', { name: en('specs.agent.chat.newChat'), exact: true }).first().click()
    await expect(lineCard(eddie, 'other')).toHaveAttribute('data-line-place', '2', { timeout: 20_000 })
    await expect(lineCard(eddie, 'other')).toContainText('Your other request waits in line: place 2')
    await tabTo(eddie, lineCard(eddie, 'other').locator('[data-line-out]'))
    await eddie.keyboard.press('Enter')
    await expect(lineCard(eddie, 'other')).toHaveCount(0)
    // the button went with the card: the keyboard goes on from the same place, not from the top of the page
    await expect(async () => expect(await chat(eddie).evaluate((el) => el.contains(document.activeElement))).toBe(true)).toPass({ timeout: 5_000 })
    await expect(saidOfLine(eddie)).toContainText(en('cloud.line.outDone'))
    const { waiting } = await clientOf(team).call('workspaces.line', { params: { orgId: team.orgId } })
    expect(waiting).toBe(1)
  })

  await test.step('taken out in its own chat: the answer ends stopped, and the question can be asked again', async () => {
    await lineCard(mia).locator('[data-line-out]').click()
    await expect(lineCard(mia)).toHaveCount(0)
    await expect(box(mia)).toBeFocused()
    await ask(mia, QUESTION)
    await expect(lineCard(mia)).toHaveAttribute('data-line-place', '1', { timeout: 20_000 })
  })

  await test.step('a second workspace is allowed: it begins by itself, once', async () => {
    await allowRunning(team.orgId, 2)
    await expect(lineCard(mia)).toHaveCount(0, { timeout: 45_000 })
    await expect(answer(mia).locator('[data-answer-waiting]')).toBeVisible()
    const line = await clientOf(team).call('workspaces.line', { params: { orgId: team.orgId } })
    expect([line.waiting, line.running]).toEqual([0, 2])
    await holds(() => lineCard(mia).count(), 0, 3_000, 'the card')
  })

  if (!runnerContainers()) return
  await test.step('with runners: both get their answers', async () => {
    release()
    await expect(answer(mia)).toContainText('All done.', { timeout: 120_000 })
    await expect(chat(mia).locator('[data-chat-message="agent"]')).toHaveCount(2)
  })
})

test('TIM-4: the end of the first answer lets the second begin', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), 'an answer ends only where the stack has runners')
  test.setTimeout(420_000)
  const team = await specsTeam(browser, members)
  let release: () => void = () => undefined
  const held = new Promise<void>((r) => { release = r })
  const model = await scriptedModel(() => ({ content: 'All done.', holdUntil: held }), { reply: 'ok' })
  const { eddie, mia } = await setUp(team, model, consoleGuard, true)
  await ask(mia, QUESTION)
  await expect(lineCard(mia)).toBeVisible({ timeout: 20_000 })
  // the model is asked only when the first workspace runs
  await expect(async () => expect(model.requests.length).toBeGreaterThan(0)).toPass({ timeout: 180_000 })
  release()
  await expect(answer(eddie)).toContainText('All done.', { timeout: 60_000 })
  await expect(lineCard(mia)).toHaveCount(0, { timeout: 60_000 })
  await expect(answer(mia)).toContainText('All done.', { timeout: 120_000 })
})

test('TIM-4: with the switch off a question that finds no workspace says so, and nothing waits', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, members)
  const model = await scriptedModel(() => ({ content: '', holdUntil: new Promise<void>(() => undefined) }), { reply: 'ok' })
  const { mia } = await setUp(team, model, consoleGuard, false)
  await expect(async () => {
    await ask(mia, QUESTION)
    await expect(answer(mia)).toHaveAttribute('data-answer-status', 'failed', { timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  await expect(lineCard(mia)).toHaveCount(0)
  await expect(chat(mia).locator('[data-line-who]')).toHaveCount(0)
  const refused = await clientOf(team, team.people[MIA]!).call('workspaces.line', { params: { orgId: team.orgId } }).then(() => null, (e: { code?: string; status?: number }) => e.status)
  expect(refused).toBe(403)
})
