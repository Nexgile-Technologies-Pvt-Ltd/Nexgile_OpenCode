/**
 * ACC-2 (#629): the agent's setup card. A fresh organisation (SPC-16's `specsTeam`) has no shared AI connection, so the
 * project's agent cannot work:
 *
 * - the Editor's Agent tab and Ask the agent show "The agent needs an AI connection" with who sets it up and a link to
 *   the AI settings page, no question box; **Draft with agent** opens the card and writes no job;
 * - the owner's card says "Set up the AI the agent uses"; **Set up** opens the AI settings page's own dialog right on
 *   the document, every workspace by default; on save the connection becomes the organisation's default, the card
 *   goes away without a reload and says "The agent is ready.", and **Draft with agent** then starts a job;
 * - the Editor's Ask the agent shows the question box again once the tab is opened anew;
 * - axe finds no serious violation on either card, and the card fits 320 px.
 *
 * The job's run needs runner containers (`runnerContainers()`); without them it is checked to be written and queued.
 *
 * The second test takes the corner cases found by hand: a connection's name of 100 characters in other scripts and
 * one long word wraps inside the card at 320 px; with the kill switch `specs.agent_drafting` off for the organisation
 * the card still names the missing connection first, then says that agent drafting is off, while Ask the agent (a kill
 * switch of its own) keeps its question box; when the readiness read fails, Draft with agent is refused by the platform
 * with the sentence, writes no job, and the card shows once the read answers again.
 *
 * The third test, beside a meeting's notes: **Set up** asks for the provider and its key only. The key picks its
 * provider until the person did, More choices opens by itself for a provider with an address or models to say and for a mistake inside
 * it, and once the connection is there the page says nothing of a missing one any more.
 *
 * The fourth is every other page where the agent is refused: the Editor reads whom to ask, and the owner connects one
 * right there, without losing the page.
 *
 * The fifth is a press of **Draft with agent** on an empty document while the card stands beside it already: the form opens for the
 * owner, whose request waits in the box once the connection is there, and the Editor is led to the card, with a ring around it.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { documentAction, runDocumentAction } from './support/document-actions.ts'
import { DESK, noWiderThanScreen } from './support/knowledge-shop.ts'
import { meetingShop, panelOf as meetingPanel, uploadMeeting, WEEKLY_MEETING } from './support/meeting.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const MODEL_KEY = 'e2e-fake-model-key'
const DRAFTED = '# Requirements Document\n\n## Requirements\n\n### Requirement 1\n\n**User Story:** As a person, I want my session to end, so that nobody else uses it.\n'

const panel = (page: Page) => page.locator('[data-agent-panel]')
const chat = (page: Page) => page.locator('[data-agent-chat]')
const card = (scope: ReturnType<typeof panel>) => scope.locator('[data-agent-setup]')
/** Where the tab Agent shows the card: with the chats. */
const home = (page: Page) => chat(page)
const openHome = (page: Page) => openPanel(page, 'agent-chat')
const field = (page: Page, name: string) => page.locator(`[data-settings-dialog="add-ai-connection"] [data-ai-field="${name}"]`)

async function jobsOf(team: SpecsTeam, projectId: string): Promise<number> {
  return (await clientOf(team).call('specs.agentJobs.list', { params: { orgId: team.orgId, projectId }, query: { limit: '20' } } as never) as { jobs: unknown[] }).jobs.length
}

test('the agent\'s setup card: the Editor is told who sets it up; the owner sets up the AI on the document; Draft with agent then starts', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(runnerContainers() ? 480_000 : 180_000)
  const model = await scriptedModel(() => ({ content: `Here is the document.\n\n\`\`\`\`markdown\n${DRAFTED}\`\`\`\`\n` }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'SU')
  await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\nSessions end after a period of inactivity.\n')
  const settingsHref = `/o/${team.orgSlug}/settings/ai`

  // the Editor: who sets it up, a link to the AI settings, and no way to send anything
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'requirements')
  await openHome(editor)
  await expect(card(home(editor))).toHaveAttribute('data-agent-setup', 'no_default_connection')
  await expect(card(home(editor))).toContainText(en('specs.agent.setup.neededTitle'))
  await expect(card(home(editor))).toContainText(en('specs.agent.setup.askAdmin'))
  await expect(card(home(editor)).locator('[data-agent-setup-settings]')).toHaveAttribute('href', settingsHref)
  await expect(card(home(editor)).locator('[data-agent-setup-start]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)
  // Draft with agent opens the card and writes no job, a double click too
  await (await documentAction(editor, 'agent.draft')).dblclick()
  await expect(card(home(editor))).toBeVisible()
  await expect(panel(editor).locator('[data-agent-problem]')).toHaveCount(0)
  expect(await jobsOf(team, target.project.id)).toBe(0)
  // the card is there once, and the press leads the keyboard to what it offers
  await runDocumentAction(editor, 'agent.draft')
  await expect(card(chat(editor)).locator('[data-agent-setup-settings]')).toBeFocused()
  await expect(card(editor.locator('body'))).toHaveCount(1)
  // Ask the agent: the card instead of the question box
  await openPanel(editor, 'agent-chat')
  await expect(card(chat(editor))).toContainText(en('specs.agent.setup.askAdmin'))
  await expect(chat(editor).locator('[data-chat-question]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)

  // the owner: Set up, the AI settings page's dialog on the document, every workspace by default
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  await openHome(owner)
  await expect(card(home(owner))).toContainText(en('specs.agent.setup.title'))
  await expect(card(home(owner))).toContainText(en('specs.agent.setup.body'))
  await expectNoSeriousViolations(owner)
  // the card fits a phone's width
  await owner.setViewportSize({ width: 320, height: 800 })
  // the panel lies folded on a phone, until its button is pressed
  await showTab(owner, 'agent')
  await card(home(owner)).scrollIntoViewIfNeeded()
  const fits = await card(home(owner)).evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
  expect(fits).toBe(true)
  await owner.setViewportSize({ width: 1280, height: 900 })

  await card(home(owner)).locator('[data-agent-setup-start]').click()
  const dialog = owner.locator('[data-settings-dialog="add-ai-connection"]')
  await expect(dialog).toBeVisible()
  // the name is folded until a server of one's own is chosen
  await field(owner, 'preset').selectOption('custom')
  await field(owner, 'name').fill('Team model')
  await field(owner, 'baseUrl').fill(model.baseUrl)
  await field(owner, 'models').fill(model.model)
  await field(owner, 'apiKey').fill(MODEL_KEY)
  await expectNoSeriousViolations(owner)
  const url = owner.url()
  await dialog.locator('[data-ai-connection-save]').click()
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
  // no reload, the same page: the card goes away and says the agent is ready
  await expect(card(home(owner))).toHaveCount(0, { timeout: 15_000 })
  await expect(home(owner).locator('[data-agent-setup-done]')).toContainText(en('specs.agent.setup.ready'))
  expect(owner.url()).toBe(url)
  const { items } = await clientOf(team).call('ai.connections.list', { params: { orgId: team.orgId } })
  expect(items.map((c) => [c.name, c.workspaceScope])).toEqual([['Team model', 'all']])
  const { policy } = await clientOf(team).call('ai.policy.get', { params: { orgId: team.orgId } })
  expect(policy.defaultConnectionSlug).toBe(items[0]!.slug)
  const ready = await clientOf(team).call('specs.agentJobs.readiness', { params: { orgId: team.orgId, projectId: target.project.id } })
  // nobody entered what the custom server costs, so the pages show no estimate
  expect(ready).toEqual({ ready: true, reason: null, canFix: true, connection: { name: 'Team model', lastError: null }, withoutPrice: true })

  // Draft with agent now opens its box (GRN-6.2), and its button starts a job
  await runDocumentAction(owner, 'agent.draft')
  await panel(owner).locator('[data-agent-submit]').click()
  await expect(panel(owner).locator('[data-agent-status]')).toBeVisible()
  expect(await jobsOf(team, target.project.id)).toBe(1)
  if (runnerContainers()) {
    await expect(panel(owner).locator('[data-agent-status]')).toContainText(en('specs.agent.status.succeeded'), { timeout: 300_000 })
  }

  // the Editor's Ask the agent: the question box again once the tab is opened anew
  await showTab(editor, 'comments')
  await openPanel(editor, 'agent-chat')
  await expect(chat(editor).locator('[data-chat-question]')).toBeVisible({ timeout: 15_000 })
  await expect(card(chat(editor))).toHaveCount(0)
})

// 100 UTF-16 units: accents, an emoji, Devanagari and one long word
const LONG_NAME = `Équipe 🤖 मॉडल ${'A'.repeat(100)}`.slice(0, 100)

async function setDefault(team: SpecsTeam, slug: string | null): Promise<void> {
  const c = clientOf(team)
  const { policy } = await c.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await c.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion: policy.version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: slug } })
}

test('the setup card\'s corner cases: a long name at 320 px, the kill switch off, a failed read', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'SC')
  await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\nSessions end after a period of inactivity.\n')
  const c = clientOf(team)
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page

  // a connection shared with chosen workspaces only, named in 100 characters of other scripts and one long word: the
  // owner's card names it and wraps inside the card at 320 px (the answer is the platform's shape; the rule itself is
  // checked by readiness.integration.ts, without a workspace and its runner here)
  await owner.route('**/agent-readiness', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ready: false, reason: 'connection_not_shared', canFix: true, connection: { name: LONG_NAME, lastError: null } }) }),
  )
  await openDocument(owner, team, target, 'requirements')
  await openHome(owner)
  await expect(card(home(owner))).toHaveAttribute('data-agent-setup', 'connection_not_shared')
  await expect(card(home(owner))).toContainText(en('specs.agent.setup.notSharedTitle'))
  await expect(card(home(owner))).toContainText(LONG_NAME)
  await expect(card(home(owner)).locator('[data-agent-setup-start]')).toHaveCount(0)
  await expect(card(home(owner)).locator('[data-agent-setup-settings]')).toHaveText(en('specs.agent.setup.openSettings'))
  await owner.setViewportSize({ width: 320, height: 800 })
  // the panel lies folded on a phone, until its button is pressed
  await showTab(owner, 'agent')
  await card(home(owner)).scrollIntoViewIfNeeded()
  expect(await card(home(owner)).evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  await owner.setViewportSize({ width: 1280, height: 900 })
  await owner.unroute('**/agent-readiness')

  // the kill switch off for this organisation: what a person can fix is named first
  await setFlag('specs.agent_drafting', '--deny-org', team.orgSlug)
  try {
    // the platform has it (a job is refused for it)
    await expect(async () => {
      const code = await c.call('specs.agentJobs.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { kind: 'draft', documentId: target.documents.requirements! } }).then(
        () => 'created',
        (error: { code?: string }) => error.code,
      )
      expect(code).toBe('feature_disabled')
    }).toPass({ timeout: 60_000 })
    await owner.reload()
    await openHome(owner)
    await expect(card(home(owner))).toHaveAttribute('data-agent-setup', 'no_default_connection')
    await expect(card(home(owner)).locator('[data-agent-setup-start]')).toBeVisible()
    // set up: now the kill switch is what stops the agent, with nothing to press
    const { connection } = await c.call('ai.connections.create', {
      params: { orgId: team.orgId },
      body: { slug: 'team-model', name: 'Team model', presetId: 'deepseek', providerType: 'pi', models: ['deepseek-chat'], defaultModel: 'deepseek-chat', apiKey: 'sk-e2e-not-a-real-key-0000', workspaceScope: 'all' },
    })
    await setDefault(team, connection.slug)
    await owner.reload()
    // the switch does not stop the chats: the card comes when somebody asks for a draft
    await runDocumentAction(owner, 'agent.draft')
    await expect(card(panel(owner))).toHaveAttribute('data-agent-setup', 'feature_disabled')
    await expect(card(panel(owner))).toContainText(en('specs.agent.setup.offTitle'))
    await expect(card(panel(owner)).locator('a, button')).toHaveCount(0)
    await runDocumentAction(owner, 'agent.draft')
    await expect(card(panel(owner))).toBeVisible()
    expect(await jobsOf(team, target.project.id)).toBe(0)
    // Ask the agent has a kill switch of its own: its question box stays
    await openPanel(owner, 'agent-chat')
    await expect(chat(owner).locator('[data-chat-question]')).toBeVisible()
    await expect(card(chat(owner))).toHaveCount(0)
  } finally {
    await setFlag('specs.agent_drafting', '--remove-deny-org', team.orgSlug)
  }
  // on again: after a reload, no card
  await expect(async () => {
    await owner.reload()
    await openHome(owner)
    await expect(home(owner)).toBeVisible()
    await expect(card(home(owner))).toHaveCount(0, { timeout: 3_000 })
  }).toPass({ timeout: 60_000 })

  // the readiness read fails: the tab works as before, and the platform refuses Draft with the sentence
  await setDefault(team, null)
  team.people[EDITOR]!.consoleGuard.allow(/agent-readiness|agent-jobs/)
  await editor.route('**/agent-readiness', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'down' } }) }))
  await openDocument(editor, team, target, 'requirements')
  await openHome(editor)
  await expect(home(editor)).toBeVisible()
  await expect(card(home(editor))).toHaveCount(0)
  await runDocumentAction(editor, 'agent.draft')
  await panel(editor).locator('[data-agent-submit]').click()
  await expect(panel(editor).locator('[data-agent-problem]')).toContainText(en('specs.agent.errors.agentNotReady'), { timeout: 15_000 })
  expect(await jobsOf(team, target.project.id)).toBe(0)
  // the read answers again: the next refusal shows the card instead
  await editor.unroute('**/agent-readiness')
  await runDocumentAction(editor, 'agent.draft')
  await expect(card(home(editor))).toHaveAttribute('data-agent-setup', 'no_default_connection', { timeout: 15_000 })
  await expect(panel(editor).locator('[data-agent-problem]')).toHaveCount(0)
  expect(await jobsOf(team, target.project.id)).toBe(0)
})

test('a provider and its key are enough: the rest is folded, and the page stops asking once it is set up', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  const owner = team.owner.page
  const dialog = owner.locator('[data-settings-dialog="add-ai-connection"]')
  const more = dialog.locator('[data-ai-more]')
  const setUp = owner.locator('[data-agent-setup-start]')
  const connections = async () => (await clientOf(team).call('ai.connections.list', { params: { orgId: team.orgId } })).items

  await test.step('who may set it up is told so, everybody else whom to ask', async () => {
    for (const [person, isOwner] of [[team.owner, true], [team.people[EDITOR]!, false]] as const) {
      person.consoleGuard.allow(/status of 409/)
      await person.page.setViewportSize(DESK)
      await openShown(person.page, team, shop.filePath(file), person.page.locator('[data-meeting-hint-open]'))
      await person.page.locator('[data-meeting-hint-open]').click()
      await expect(meetingPanel(person.page).locator('[data-meeting-setup]')).toHaveCount(isOwner ? 1 : 0)
      if (isOwner) await expect(meetingPanel(person.page)).toContainText(en('specs.agent.setup.title'))
      await expect(meetingPanel(person.page).getByText(en('specs.agent.errors.agentNotReady'))).toHaveCount(isOwner ? 0 : 1)
    }
  })

  await test.step('two fields, the first with the focus, and what is folded is said', async () => {
    await setUp.click()
    await expect(dialog).toHaveAccessibleName(en('web.settings.ai.connectTitle'))
    await expect(field(owner, 'preset')).toBeFocused()
    await expect(dialog.locator('[data-ai-field]')).toHaveCount(2)
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await expect(dialog).toContainText(en('web.settings.ai.moreChoicesHint'))
    await expectNoSeriousViolations(owner)
    // all of it in sight, on a small phone too
    for (const width of [320, 390]) {
      await owner.setViewportSize({ width, height: 700 })
      for (const one of [field(owner, 'apiKey'), more, dialog.locator('[data-ai-connection-save]')]) await expect(one).toBeInViewport({ ratio: 1 })
      await noWiderThanScreen(owner)
    }
    await owner.setViewportSize(DESK)
  })

  await test.step('a key picks its provider, until the person did', async () => {
    const owned = dialog.locator('[data-ai-key-owner]')
    await field(owner, 'apiKey').fill('sk-e2e-plain')
    await expect(field(owner, 'preset')).toHaveValue('openai')
    await expect(owned).toHaveCount(0)
    await field(owner, 'apiKey').fill('sk-ant-e2e-fake')
    await expect(field(owner, 'preset')).toHaveValue('anthropic')
    await expect(owned).toHaveText(en('web.settings.ai.keyOwner', { provider: 'Anthropic' }))
    await field(owner, 'apiKey').fill('sk-or-e2e-fake')
    await expect(field(owner, 'preset')).toHaveValue('openrouter')
    await field(owner, 'preset').selectOption('deepseek')
    await expect(owned).toHaveText(en('web.settings.ai.keyOfAnother', { provider: 'OpenRouter' }))
    await field(owner, 'apiKey').fill('sk-ant-e2e-fake')
    await expect(field(owner, 'preset')).toHaveValue('deepseek')
    await expect(owned).toHaveText(en('web.settings.ai.keyOfAnother', { provider: 'Anthropic' }))
  })

  await test.step('the name follows the provider, until the person wrote one', async () => {
    await more.click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await expect(field(owner, 'name')).toHaveValue('DeepSeek')
    await field(owner, 'preset').selectOption('groq')
    await expect(field(owner, 'name')).toHaveValue('Groq')
    await field(owner, 'name').fill('Our model')
    await field(owner, 'preset').selectOption('openai')
    await expect(field(owner, 'name')).toHaveValue('Our model')
    await more.click()
    await expect(field(owner, 'name')).toHaveCount(0)
  })

  await test.step('a missing key is named, and a mistake in a folded field unfolds it', async () => {
    await field(owner, 'apiKey').fill('')
    await dialog.locator('[data-ai-connection-save]').click()
    await expect(dialog.locator('[data-error-summary]')).toContainText(en('web.settings.ai.keyRequired'))
    await expect(field(owner, 'apiKey')).toBeFocused()
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await field(owner, 'apiKey').fill(MODEL_KEY)
    // a server of one's own has an address and models to say
    await field(owner, 'preset').selectOption('custom')
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await more.click()
    await dialog.locator('[data-ai-connection-save]').click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await expect(field(owner, 'baseUrl')).toBeFocused()
    await expect(dialog.locator('[data-error-summary] li')).toHaveCount(2)
    await expectNoSeriousViolations(owner)
    expect(await connections()).toEqual([])
  })

  await test.step('saved, it is the default, and nothing on the page says any more that one is missing', async () => {
    await field(owner, 'baseUrl').fill(model.baseUrl)
    await field(owner, 'models').fill(model.model)
    await field(owner, 'models').press('Tab')
    await dialog.locator('[data-ai-connection-save]').click()
    await expect(dialog).toHaveCount(0, { timeout: 30_000 })
    await expect(setUp).toHaveCount(0, { timeout: 15_000 })
    await expect(meetingPanel(owner).locator('[data-meeting-setup]')).toHaveCount(0)
    await expect(meetingPanel(owner)).not.toContainText(en('specs.agent.errors.agentNotReady'))
    const [connection] = await connections()
    expect([connection!.name, connection!.presetId, connection!.workspaceScope]).toEqual(['Our model', 'custom', 'all'])
    expect((await clientOf(team).call('ai.policy.get', { params: { orgId: team.orgId } })).policy.defaultConnectionSlug).toBe(connection!.slug)
    // the button of the meeting now does what it says
    await meetingPanel(owner).locator('[data-meeting-find-decisions]').click()
    await expect(owner.locator('[data-meeting-reading]')).toBeVisible()
  })

  await test.step('for the Editor too, once they come back to the page', async () => {
    const editor = team.people[EDITOR]!.page
    await editor.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(meetingPanel(editor).getByText(en('specs.agent.errors.agentNotReady'))).toHaveCount(0)
  })
})

/** Every other page where somebody asks the agent for something and is refused: here the feedback, whose menu has **Suggest themes**. */
test('where the agent is refused for want of an AI connection, who may connect one does it right there, and goes on', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'RT')
  await clientOf(team).call('specs.feedback.submit', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Search finds too little', body: 'One letter wrong and the shop shows nothing at all.' } }, { idempotencyKey: randomUUID() })
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  const problem = (page: Page) => page.locator('[data-feedback-problem="specs.agent.errors.agentNotReady"]')
  const missing = problem(owner).locator('[data-ai-missing]')
  const dialog = owner.locator('[data-settings-dialog="add-ai-connection"]')
  const suggest = async (page: Page) => {
    await page.locator('[data-page-bar-menu]').click()
    await page.locator('[data-suggest-themes]').click()
  }

  await test.step('the Editor is told whom to ask, the owner gets a button', async () => {
    for (const person of [team.owner, team.people[EDITOR]!]) {
      person.consoleGuard.allow(/status of 409/)
      await person.page.setViewportSize(DESK)
      await openShown(person.page, team, `/o/${team.orgSlug}/specs/${target.project.key}/feedback`, person.page.locator('[data-page-bar-menu]'))
      await suggest(person.page)
    }
    await expect(problem(editor)).toHaveText(en('specs.agent.errors.agentNotReady'))
    await expect(missing).toContainText(en('specs.agent.missing.none'))
    await expect(problem(owner)).not.toContainText(en('specs.agent.errors.agentNotReady'))
    await expectNoSeriousViolations(owner)
    await owner.setViewportSize({ width: 320, height: 700 })
    await expect(missing.locator('[data-ai-connect]')).toBeInViewport({ ratio: 1 })
    await noWiderThanScreen(owner)
    await owner.setViewportSize(DESK)
  })

  await test.step('the form opens over the page; closed again, the focus is back at the button', async () => {
    await missing.locator('[data-ai-connect]').focus()
    await owner.keyboard.press('Enter')
    await expect(field(owner, 'preset')).toBeFocused()
    await owner.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(missing.locator('[data-ai-connect]')).toBeFocused()
  })

  await test.step('connected: the page says so and is the same page, and the same press begins now', async () => {
    const address = owner.url()
    await missing.locator('[data-ai-connect]').click()
    await field(owner, 'preset').selectOption('custom')
    await field(owner, 'apiKey').fill(MODEL_KEY)
    await field(owner, 'baseUrl').fill(model.baseUrl)
    await field(owner, 'models').fill(model.model)
    await field(owner, 'models').press('Tab')
    await dialog.locator('[data-ai-connection-save]').click()
    await expect(missing).toHaveText(en('specs.agent.missing.done'), { timeout: 30_000 })
    await expect(missing).toBeFocused()
    expect(owner.url()).toBe(address)
    await suggest(owner)
    await expect(missing).toHaveCount(0)
    await expect(owner.locator('[data-feedback-problem]')).toHaveCount(0)
  })

  await test.step('there is one, and only the default was taken away: it is offered by its name', async () => {
    const client = clientOf(team)
    const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
    const { version, defaultConnectionSlug, ...rest } = policy
    await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion: version, allowedModels: rest.allowedModels, allowedMcpServers: rest.allowedMcpServers, defaultPermissionMode: rest.defaultPermissionMode, allowWorkspaceConnections: rest.allowWorkspaceConnections, defaultConnectionSlug: null } })
    await owner.reload()
    await suggest(owner)
    await expect(missing).toContainText(en('specs.agent.missing.noDefault'))
    await missing.locator(`[data-ai-use="${defaultConnectionSlug}"]`).click()
    await expect(missing).toHaveText(en('specs.agent.missing.done'))
  })
})

test('Draft with agent on an empty document answers while the card stands there already', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'PR')
  const client = clientOf(team)
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  const draft = (page: Page) => page.locator('[data-document-alert="start-draft"] [data-piece-action="main"]')
  const setup = (page: Page) => card(chat(page))
  const dialog = owner.locator('[data-settings-dialog="add-ai-connection"]')
  const question = chat(owner).locator('[data-chat-question]')

  await test.step('the Editor is led to what the card offers, and sees which card it is', async () => {
    await editor.setViewportSize(DESK)
    await openDocument(editor, team, target, 'requirements')
    await openPanel(editor, 'agent-chat')
    await expect(setup(editor)).toBeVisible()
    await expect(setup(editor)).not.toHaveClass(/ring-accent/)
    await draft(editor).click()
    await expect(setup(editor).locator('[data-agent-setup-settings]')).toBeFocused()
    await expect(setup(editor)).toHaveClass(/ring-accent/)
    await expectNoSeriousViolations(editor)
    // the ring is of the press, and goes when the person goes on. Backwards: the button is the page's last stop, and a Tab stays there in Firefox
    await editor.keyboard.press('Shift+Tab')
    await expect(setup(editor)).not.toHaveClass(/ring-accent/)
  })

  await test.step('the form opens for the owner; closed again, nothing is lost and the same press opens it once more', async () => {
    await owner.setViewportSize(DESK)
    await openDocument(owner, team, target, 'requirements')
    await openPanel(owner, 'agent-chat')
    await expect(setup(owner)).toBeVisible()
    await draft(owner).dblclick()
    await expect(field(owner, 'preset')).toBeFocused()
    await expect(dialog).toHaveCount(1)
    await owner.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(setup(owner).locator('[data-agent-setup-start]')).toBeFocused()
    await draft(owner).focus()
    await owner.keyboard.press('Enter')
    await expect(field(owner, 'preset')).toBeFocused()
  })

  await test.step('connected: the request waits in the box', async () => {
    await field(owner, 'preset').selectOption('custom')
    await field(owner, 'apiKey').fill(MODEL_KEY)
    await field(owner, 'baseUrl').fill(model.baseUrl)
    await field(owner, 'models').fill(model.model)
    await field(owner, 'models').press('Tab')
    await dialog.locator('[data-ai-connection-save]').click()
    await expect(setup(owner)).toHaveCount(0, { timeout: 30_000 })
    await expect(question).toBeVisible()
    await expect(question).not.toHaveValue('')
  })

  await test.step('there is a connection and none is the default: the person chooses, so no form opens', async () => {
    const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
    const { version, defaultConnectionSlug: slug, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
    await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: null } })
    await reloadShown(owner, team, draft(owner))
    const offered = setup(owner).locator(`[data-agent-setup-use="${slug}"]`)
    await expect(offered).toBeVisible()
    await draft(owner).click()
    await expect(offered).toBeFocused()
    await expect(setup(owner)).toHaveClass(/ring-accent/)
    await expect(dialog).toHaveCount(0)
  })

  await test.step('pressed before the page knows the connections: the one that is there is offered, and no form for another one opens', async () => {
    let answer = () => {}
    const isAnswered = new Promise<void>((resolve) => (answer = resolve))
    // The card's own question waits; the one of the press is answered
    let asked = 0
    await owner.route(/\/ai-connections(\?|$)/, async (route) => {
      if (route.request().method() === 'GET' && asked++ === 0) await isAnswered
      await route.continue()
    })
    await reloadShown(owner, team, draft(owner))
    await expect(setup(owner).locator('[data-agent-setup-start]')).toBeVisible()
    await draft(owner).click()
    await expect(setup(owner).locator('[data-agent-setup-use]')).toBeFocused()
    await expect(setup(owner)).toHaveClass(/ring-accent/)
    await expect(dialog).toHaveCount(0)
    answer()
  })

  await test.step('on a phone, where both stand in the panel over the page, the press brings the card into view', async () => {
    await owner.setViewportSize({ width: 390, height: 560 })
    await reloadShown(owner, team, owner.locator('[data-editor-ready="true"]'))
    await showTab(owner, 'agent')
    await draft(owner).click()
    await expect(setup(owner).locator('[data-agent-setup-use]')).toBeFocused()
    await expect(setup(owner).locator('[data-agent-setup-use]')).toBeInViewport({ ratio: 1 })
    await expect(dialog).toHaveCount(0)
    await noWiderThanScreen(owner)
  })
})
