/**
 * TIM-4 (#2264): the same line for a draft, a test run and Cowork (`specs-agent-line.e2e.ts` has the question in the chat).
 *
 * One workspace for the whole organisation, and a question of Eddie has it. Mia starts a draft, lets the agent run a case, and sends a first message in Cowork:
 * each page shows its card with its place, in the order of the line, and each is taken out from its own page or from the list. What is left begins by itself
 * when a second workspace is allowed. axe and 320 pixels on each page.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { stack } from '../support/stack.ts'
import { asOwner } from '../support/workspace.ts'
import { shareConnection } from './support/chat-turns.ts'
import { editorSpec, openDocument } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'
import { allowRunning, lineCard, whoDialog } from './support/workspace-line.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Light, dark and a small phone, with the card on the page; `onPhone` opens what a phone keeps closed. */
async function looksRight(page: Page, card = lineCard(page, 'work'), onPhone?: () => Promise<void>): Promise<void> {
  for (const [width, height, colorScheme] of [[1280, 800, 'light'], [1280, 800, 'dark'], [320, 700, 'light']] as const) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme })
    if (width === 320) await onPhone?.()
    await expect(card).toBeVisible()
    expect(await sideways(page), `${width}`).toBeLessThanOrEqual(1)
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
}

test('TIM-4: a draft, a test run and a message in Cowork wait in one line, each with its card, and begin by themselves', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  for (const guard of [consoleGuard, ...Object.values(team.people).map((p) => p.consoleGuard)]) guard.allow('net::ERR_NETWORK_CHANGED')
  let release: () => void = () => undefined
  const held = new Promise<void>((r) => { release = r })
  await shareConnection(team, await scriptedModel(() => ({ content: 'All done.', holdUntil: held }), { reply: 'ok' }))
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  await asOwner(team.org, (c) => c.call('orgs.egress.set', { params: { orgId: team.orgId }, body: { allowedHosts: ['shop.acme.test'] } }))
  await allowRunning(team.orgId, 1)
  const one = await editorSpec(team, { [EDDIE]: 'editor' }, 'LPA')
  const two = await editorSpec(team, { [MIA]: 'editor' }, 'LPB')
  const eddie = team.people[EDDIE]!.page
  const mia = team.people[MIA]!.page
  for (const page of [eddie, mia]) page.setDefaultTimeout(20_000)
  const miaCalls = clientOf(team, team.people[MIA]!)
  const line = () => miaCalls.call('workspaces.line', { params: { orgId: team.orgId } })
  const params = { orgId: team.orgId, projectId: two.project.id }

  const ask = `${specsPaths.project(team.orgSlug, one.project.key)}/ask`
  const box = eddie.locator('[data-agent-chat] [data-chat-question]')
  await openShown(eddie, team, ask, box)
  await box.fill('Which rules are open?')
  await eddie.locator('[data-agent-chat] [data-chat-send]').click()
  await expect(async () => expect((await line()).running).toBe(1)).toPass({ timeout: 30_000 })

  const { job } = await miaCalls.call('specs.agentJobs.create', { params, body: { kind: 'draft', target: 'requirements', specId: two.spec.id } })
  await test.step('a draft: the card in the place of "Queued", with one button that takes it out', async () => {
    await openDocument(mia, team, two, 'requirements')
    await openPanel(mia, 'agent')
    await expect(lineCard(mia, 'work')).toHaveAttribute('data-line-place', '1', { timeout: 30_000 })
    await expect(lineCard(mia, 'work')).toContainText('This work waits in line: place 1')
    await expect(mia.locator('[data-agent-cancel]')).toHaveCount(0)
    await looksRight(mia, lineCard(mia, 'work'), () => openPanel(mia, 'agent'))
  })

  const owner = clientOf(team)
  const { testCase } = await owner.call('specs.testCases.create', { params, body: { title: 'An order is sent once', steps: [{ action: 'Press Send twice', expected: 'One order' }], status: 'active' } })
  const { run } = await miaCalls.call('specs.testRuns.create', { params, body: { name: 'Release check', caseIds: [testCase.id], testerId: userIdOf(team, MIA) } })
  const ofRun = { orgId: team.orgId, runId: run.id }
  const runPage = `${specsPaths.project(team.orgSlug, two.project.key)}/tests/runs/${run.id}`
  await test.step('a test run: the second place, and still there after a reload', async () => {
    await miaCalls.call('specs.testRuns.start', { params: ofRun })
    await miaCalls.call('specs.testRuns.agentRun', { params: ofRun, body: { environmentUrl: 'https://shop.acme.test/', testSystem: true } })
    await openShown(mia, team, runPage, lineCard(mia, 'work'))
    await expect(lineCard(mia, 'work')).toHaveAttribute('data-line-place', '2')
    await expect(mia.locator('[data-agent-stop]')).toHaveCount(0)
    await looksRight(mia)
    await reloadShown(mia, team, lineCard(mia, 'work'))
  })

  await test.step('the list has both; the draft is taken out there, and the test run moves up', async () => {
    await lineCard(mia, 'work').locator('[data-line-who]').click()
    await expect(whoDialog(mia).locator('[data-line-mine]')).toHaveCount(2)
    await whoDialog(mia).locator('[data-line-mine]').first().locator('[data-line-out]').click()
    await expect(whoDialog(mia).locator('[data-line-mine]')).toHaveCount(1)
    await mia.keyboard.press('Escape')
    await expect(lineCard(mia, 'work')).toHaveAttribute('data-line-place', '1')
    expect((await miaCalls.call('specs.agentJobs.get', { params: { orgId: team.orgId, jobId: job.id } })).job.status).toBe('canceled')
  })

  await test.step('Cowork: the first message waits, and is back in the box when it is taken out', async () => {
    await openShown(mia, team, `${stack.web}/o/${team.orgSlug}/agents/open`, mia.locator('[data-direct-chat], [data-draft-chat]').first())
    const message = mia.getByRole('textbox').last()
    await message.fill('Tell me what a purchase order is')
    await message.press('Enter')
    const start = mia.getByRole('button', { name: 'Start it and answer', exact: true })
    await expect(start.or(lineCard(mia))).toBeVisible({ timeout: 30_000 })
    if (await start.isVisible()) await start.click()
    await expect(lineCard(mia)).toBeVisible({ timeout: 30_000 })
    await looksRight(mia, lineCard(mia))
    await lineCard(mia).locator('[data-line-out]').click()
    await expect(lineCard(mia)).toHaveCount(0)
    await expect(mia.getByRole('textbox').last()).toHaveText('Tell me what a purchase order is')
  })

  await test.step('a second workspace is allowed: the test run begins by itself', async () => {
    await openShown(mia, team, runPage, lineCard(mia, 'work'))
    await allowRunning(team.orgId, 2)
    await expect(lineCard(mia, 'work')).toHaveCount(0, { timeout: 45_000 })
    const now = await line()
    expect([now.waiting, now.running]).toEqual([0, 2])
    await expect(mia.locator('[data-agent-stop]')).toBeVisible()
    await miaCalls.call('specs.testRuns.agentRunStop', { params: ofRun })
    release()
  })
})
