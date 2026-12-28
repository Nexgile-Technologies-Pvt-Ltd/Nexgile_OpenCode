/**
 * ACC-5 (#636): Nexgile's own model for the Specs agent, in a new organisation with no shared AI connection. The stack's
 * platform-api has the platform's key and points the model at the fake model (`PLATFORM_HOSTED_MODEL_*`,
 * infra/.env.example); the rollout flag `specs.hosted_model` allows this test's organisation only.
 *
 * - Not allowed yet: Settings > AI has no "Nexgile's model" section, and the Editor's agent shows ACC-2's setup card.
 * - Allowed: the Editor's Agent tab and Ask the agent show no setup card, **Draft with agent** starts a job, and the
 *   job's request names `org-platform-default` (with runner containers: it reaches the runner and its tokens are the
 *   organisation's `platform` usage).
 * - Settings > AI: the owner sees the section with the switch on and the day's cap; an Editor sees whether it is in
 *   use and that owners change it, no switch. axe finds no serious violation; the section fits 320 px; the switch works
 *   by keyboard.
 * - The owner turns it off: the Editor's card comes back with the line that an owner turned it off, Draft writes no
 *   job; turned on again, the card goes.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { clientOf, expect, HAS_NEW_SCREENS, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { isNewPage, openPanel, showTab } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'

const panel = (page: Page) => page.locator('[data-agent-panel]')
const chat = (page: Page) => page.locator('[data-agent-chat]')
const card = (scope: ReturnType<typeof panel>) => scope.locator('[data-agent-setup]')
/** Where the agent's work stands, before there is any: on the new screens the tab Agent, which holds the chat then. */
const agentsPlace = async (page: Page) => ((await isNewPage(page)) ? showTab(page, 'agent') : openPanel(page, 'agent'))
/** Where that tab says that the agent has no model: in the panel of its jobs before, and with the chats on the new screens. */
const says = (page: Page) => (HAS_NEW_SCREENS ? chat(page) : panel(page))
const openSaying = (page: Page) => openPanel(page, HAS_NEW_SCREENS ? 'agent-chat' : 'agent')
const hosted = (page: Page) => page.locator('section[aria-labelledby="settings-ai-hosted"]')

async function jobsOf(team: SpecsTeam, projectId: string): Promise<number> {
  return (await clientOf(team).call('specs.agentJobs.list', { params: { orgId: team.orgId, projectId }, query: { limit: '20' } } as never) as { jobs: unknown[] }).jobs.length
}

async function readiness(team: SpecsTeam, projectId: string) {
  return clientOf(team).call('specs.agentJobs.readiness', { params: { orgId: team.orgId, projectId } })
}

test("Nexgile's model: a new organisation drafts with no shared connection; owners turn it off and on in Settings > AI", async ({ browser, specsTeam }) => {
  test.setTimeout(runnerContainers() ? 480_000 : 240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'HM')
  await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\nSessions end after a period of inactivity.\n')
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  const settings = `/o/${team.orgSlug}/settings/ai`

  // Not allowed yet: as before ACC-5
  expect((await clientOf(team).call('ai.hostedModel.get', { params: { orgId: team.orgId } })).hostedModel.offered).toBe(false)
  await owner.goto(settings)
  await expect(owner.locator('#settings-ai-policies')).toBeVisible({ timeout: 15_000 })
  await expect(hosted(owner)).toHaveCount(0)
  expect(await readiness(team, target.project.id)).toMatchObject({ ready: false, reason: 'no_default_connection' })

  // The rollout flag allows this organisation
  await setFlag('specs.hosted_model', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await readiness(team, target.project.id)).ready, { timeout: 30_000 }).toBe(true)
  expect(await readiness(team, target.project.id)).toEqual({ ready: true, reason: null, canFix: true, connection: null, hostedModel: 'in_use' })

  // The Editor: no setup card, Draft with agent starts a job
  await openDocument(editor, team, target, 'requirements')
  await agentsPlace(editor)
  await expect(card(panel(editor))).toHaveCount(0)
  await openPanel(editor, 'agent-chat')
  await expect(chat(editor).locator('[data-chat-question]')).toBeVisible({ timeout: 15_000 })
  await expect(card(chat(editor))).toHaveCount(0)
  await agentsPlace(editor)
  await runDocumentAction(editor, 'agent.draft')
  await panel(editor).locator('[data-agent-submit]').click()
  await expect(panel(editor).locator('[data-agent-status]')).toBeVisible()
  expect(await jobsOf(team, target.project.id)).toBe(1)
  if (runnerContainers()) {
    // the job reaches the runner on Nexgile's model, and its tokens are the organisation's platform usage (the fake model
    // has no price, so there is no cost to count)
    await expect(panel(editor).locator('[data-agent-status]')).not.toContainText(en('specs.agent.status.queued'), { timeout: 300_000 })
    const today = new Date().toISOString().slice(0, 10)
    await expect
      .poll(async () => {
        const { series } = await clientOf(team).call('usage.daily', { params: { orgId: team.orgId }, query: { meter: 'ai.tokens.input', groupBy: 'connectionKind', from: today, to: today } })
        return series.map((s) => s.key)
      }, { timeout: 120_000 })
      .toContain('platform')
  }

  // Settings > AI, the owner: the section with the switch on, the day's cap, axe, keyboard, 320 px
  await owner.goto(settings)
  await expect(hosted(owner)).toBeVisible({ timeout: 15_000 })
  await expect(hosted(owner)).toContainText(en('web.settings.ai.hostedTitle'))
  await expect(hosted(owner).locator('[data-ai-hosted-state]')).toHaveAttribute('data-ai-hosted-state', 'inUse')
  await expect(hosted(owner)).toContainText('$5.00')
  const toggle = hosted(owner).locator('[data-ai-hosted-toggle]')
  await expect(toggle).toBeChecked()
  await expect(toggle).toHaveAttribute('role', 'switch')
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 320, height: 800 })
  await hosted(owner).scrollIntoViewIfNeeded()
  expect(await hosted(owner).evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await owner.setViewportSize({ width: 1280, height: 900 })

  // An Editor: whether it is in use, that owners change it, no switch
  await editor.goto(settings)
  await expect(hosted(editor)).toBeVisible({ timeout: 15_000 })
  await expect(hosted(editor).locator('[data-ai-hosted-toggle]')).toHaveCount(0)
  await expect(hosted(editor).locator('[data-ai-hosted-read-only]')).toContainText(en('web.settings.ai.hostedOwnersOnly'))
  await expectNoSeriousViolations(editor)

  // The owner turns it off by keyboard: the notice, and the Editor's card comes back with the line
  await toggle.focus()
  await owner.keyboard.press('Space')
  await expect(hosted(owner).locator('[data-ai-hosted-state]')).toHaveAttribute('data-ai-hosted-state', 'off')
  await expect(hosted(owner)).toContainText(en('web.settings.ai.hostedTurnedOff'))
  await expect(toggle).not.toBeChecked()
  expect(await readiness(team, target.project.id)).toMatchObject({ ready: false, reason: 'no_default_connection', hostedModel: 'turned_off' })
  await openDocument(editor, team, target, 'requirements')
  await openSaying(editor)
  await expect(card(says(editor))).toHaveAttribute('data-agent-setup', 'no_default_connection')
  await expect(card(says(editor)).locator('[data-agent-setup-hosted-off]')).toContainText(en('specs.agent.setup.hostedOff'))
  await expectNoSeriousViolations(editor)
  const before = await jobsOf(team, target.project.id)
  await runDocumentAction(editor, 'agent.draft')
  await expect(card(says(editor))).toBeVisible()
  expect(await jobsOf(team, target.project.id)).toBe(before)

  // On again (a reload keeps it): the card goes once the tab is opened anew
  await owner.reload()
  await expect(hosted(owner).locator('[data-ai-hosted-toggle]')).not.toBeChecked()
  await hosted(owner).locator('[data-ai-hosted-toggle]').click()
  await expect(hosted(owner)).toContainText(en('web.settings.ai.hostedTurnedOn'))
  await expect(hosted(owner).locator('[data-ai-hosted-state]')).toHaveAttribute('data-ai-hosted-state', 'inUse')
  await openDocument(editor, team, target, 'requirements')
  await openSaying(editor)
  await expect(card(says(editor))).toHaveCount(0, { timeout: 15_000 })
})
