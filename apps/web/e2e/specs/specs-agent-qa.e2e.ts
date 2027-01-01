/**
 * GRN-3.2: **Ask me questions** in the toolbar of a requirements and a design document, the way into the two Quick Q&A
 * skills (GRN-3). No runner is needed: the question it sends starts a turn no runner takes here, and the agent's first
 * card is stored as a turn that asked stores it (`support/chat-turns.ts`).
 *
 * - On the requirements, by keyboard: the drawer opens on a new chat about the document with the request filled in and
 *   the project's copy of Quick requirements Q&A chosen (its suggested chip pressed); nothing is sent; pressed again
 *   the request is not repeated and the person's words stay; Escape gives the focus back.
 * - On the design: the design's request takes the place of the requirements one, the words stay, Quick design Q&A is
 *   chosen. Sent, the question carries the skill and the design as its context; the agent's card then shows in the
 *   drawer. The tasks document has no button.
 * - A Commenter sees it (the answers become suggestions, which they may make); a Viewer does not; a person of another
 *   organisation cannot open the document. With question cards off the button goes, and is back when they are on.
 * - A project whose copy was deleted gets the request alone, no skill chosen. At 320 px nothing scrolls sideways;
 *   axe finds nothing serious.
 */
import type { Page } from '@playwright/test'
import type { AgentChatQuestion } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { documentActions, expectDocumentAction, expectFocusAt, expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { finishWithCard } from './support/chat-turns.ts'
import { questionOf } from './support/question-card.ts'
import { editorSpec, openDocument, seedDocument, SPEC_NAME } from './support/spec-editor.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { leaveAgent } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
const ACTION = 'agent.qa'
/**
 * The chips above the box are the first four skills of the page's category by title (AGT-3), so a Quick Q&A skill is
 * among them only while its category has at most three other skills (SYNC-3's Check design references made Quick
 * design Q&A fifth): no other chip is pressed, and the skill's own is whenever it shows.
 */
async function chipPressedIfShown(page: Page, name: string): Promise<void> {
  const chips = drawer(page).locator('[data-chat-skill-suggestion]')
  await expect(chips.first()).toBeVisible()
  await expect(chips.and(page.locator(`[aria-pressed="true"]:not([data-chat-skill-suggestion="${name}"])`))).toHaveCount(0)
  const own = drawer(page).locator(`[data-chat-skill-suggestion="${name}"]`)
  if ((await own.count()) > 0) await expect(own).toHaveAttribute('aria-pressed', 'true')
}

const REQUIREMENTS_REQUEST = en('specs.agent.qa.requestRequirements')
const DESIGN_REQUEST = en('specs.agent.qa.requestDesign')

const DESIGN = `# Design: ${SPEC_NAME}

## Overview

The toggle switches the theme and remembers the choice (meets 1.1 and 1.2).

## Data Models

The choice is kept in a cookie (to decide: a cookie, or local storage) for 30 days.
`

/** The agent's first card on the design, as Quick design Q&A asks it. */
const DECISIONS: AgentChatQuestion[] = [
  { id: 'q1', kind: 'choice', text: 'Data Models (criterion 1.2): where is the choice kept?', options: [{ id: 'a', label: 'A cookie' }, { id: 'b', label: 'Local storage' }], recommended: 'a', other: true },
]

/** The organisation's shared AI connection: the drawer shows its question box only with one it can use. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

test('GRN-3.2: Ask me questions opens the agent with the request and the Quick Q&A skill of the requirements, then of the design; the question goes with the skill and the document; a Commenter sees it, a Viewer and another organisation do not; the kill switch hides it; 320 px', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, model)
  const target = await editorSpec(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' }, 'QA')
  await seedDocument(team, target.documents.design!, DESIGN)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const copies = (await clientOf(team).call('specs.skills.list', { params })).items
  expect(copies.filter((s) => s.source === 'builtin/quick-requirements-qa' || s.source === 'builtin/quick-design-qa').map((s) => s.name).sort(), 'a new project has its copies of both skills').toEqual(['quick-design-qa', 'quick-requirements-qa'])
  const editor = team.people[EDITOR]!.page
  // chats created and questions sent
  let sends = 0
  let questions = 0
  editor.on('request', (r) => {
    if (r.method() !== 'POST') return
    const path = new URL(r.url()).pathname
    if (/\/agent-chats(\/[^/]+\/messages)?$/.test(path)) sends++
    if (/\/agent-chats\/[^/]+\/messages$/.test(path)) questions++
  })

  // the requirements, by keyboard: a new chat about the document, the request, the skill chosen; nothing sent
  await openDocument(editor, team, target, 'requirements')
  await expectDocumentAction(editor, ACTION, en('specs.agent.qa.action'))
  await focusDocumentAction(editor, ACTION)
  await editor.keyboard.press('Enter')
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUIREMENTS_REQUEST)
  await expect(box(editor)).toBeFocused()
  await expect(drawer(editor).locator('[data-chat-skill="quick-requirements-qa"]')).toBeVisible()
  await chipPressedIfShown(editor, 'quick-requirements-qa')
  await expect(drawer(editor).locator('[data-agent-chip]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-message]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  // pressed again with words of the person's own: the request once, their words after it (other scripts and emoji kept)
  await box(editor).fill(`${REQUIREMENTS_REQUEST}\n\nSurtout le thème sombre 🌙`)
  await runDocumentAction(editor, ACTION)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(`${REQUIREMENTS_REQUEST}\n\nSurtout le thème sombre 🌙`)
  // Escape closes the drawer and gives the focus back to the button
  await box(editor).focus()
  await editor.keyboard.press('Escape')
  await expect(drawer(editor)).toHaveCount(0)
  await expectFocusAt(editor, ACTION)

  // the design, by its tab (in the page: the box keeps its text): its request takes the place of the requirements one,
  // the words stay, its skill is chosen
  await editor.locator('[data-document-tab="design"]').click()
  await expect(editor.locator('[data-document-tab="design"]')).toHaveAttribute('aria-current', 'page')
  await expect(editor.locator('[data-editor-ready="true"]')).toContainText('to decide: a cookie, or local storage', { timeout: 30_000 })
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(`${DESIGN_REQUEST}\n\nSurtout le thème sombre 🌙`)
  await expect(drawer(editor).locator('[data-chat-skill="quick-design-qa"]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-skill="quick-requirements-qa"]')).toHaveCount(0)
  await chipPressedIfShown(editor, 'quick-design-qa')
  expect(sends, 'nothing was sent').toBe(0)

  // sent: the question carries the skill and the design as its context; the agent's card shows in the drawer
  await box(editor).fill(DESIGN_REQUEST)
  await drawer(editor).locator('[data-chat-send]').click()
  await expect(drawer(editor).locator('[data-chat-message="person"]')).toHaveCount(1)
  expect(questions, 'one question sent, once').toBe(1)
  const owner = clientOf(team, team.people[EDITOR]!)
  const chats = (await owner.call('specs.agentChats.list', { params })).items
  const { messages } = await owner.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chats[0]!.id } })
  const question = messages.find((m) => m.role === 'person')!
  expect([question.text, question.skills?.map((s) => s.name), question.context && question.context.kind === 'document' ? question.context.documentId : null]).toEqual([DESIGN_REQUEST, ['quick-design-qa'], target.documents.design])
  await finishWithCard(chats[0]!.id, 'I read the design and its requirements. One decision is open that changes how it is built.', DECISIONS)
  const card = drawer(editor).locator('[data-chat-questions]')
  await expect(card).toHaveAttribute('data-questions-state', 'open', { timeout: 15_000 })
  await expect(questionOf(card, 'q1')).toContainText('where is the choice kept?')
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  // closed (the drawer stays open across pages otherwise, and at 320 px it covers the page)
  await leaveAgent(editor)
  await expect(drawer(editor)).toHaveCount(0)

  // the tasks document has no button; Ask the agent is there
  await openDocument(editor, team, target, 'tasks')
  await expectDocumentAction(editor, 'agent.chat')
  await expectNoDocumentAction(editor, ACTION)

  // at 320 px: the toolbar wraps, the drawer covers the page, nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await openDocument(editor, team, target, 'design')
  await runDocumentAction(editor, ACTION)
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(DESIGN_REQUEST)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await leaveAgent(editor)
  await expect(drawer(editor)).toHaveCount(0)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // a Commenter sees it on both documents; a Viewer on neither
  const commenter = team.people[COMMENTER]!.page
  for (const kind of ['requirements', 'design'] as const) {
    await openDocument(commenter, team, target, kind)
    await expectDocumentAction(commenter, ACTION)
  }
  const viewer = team.people[VIEWER]!.page
  for (const kind of ['requirements', 'design'] as const) {
    await openDocument(viewer, team, target, kind)
    await expectDocumentAction(viewer, 'agent.chat')
    await expectNoDocumentAction(viewer, ACTION)
  }

  // a person of another organisation cannot open the document at all
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await signInAs(outsider, OUTSIDER)
    await outsider.goto(`/o/${team.orgSlug}/specs/${target.project.key}/s/${target.spec.slug}/design`)
    await expect(outsider.locator('[data-document-toolbar]')).toHaveCount(0)
    await expect(outsider.getByText('to decide: a cookie, or local storage')).toHaveCount(0)
  } finally {
    await outsiderContext.close()
  }

  // question cards off for the organisation: the button goes; on again, it is back
  await setFlag('specs.agent_questions', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => {
      await openDocument(editor, team, target, 'requirements')
      await expectDocumentAction(editor, 'agent.chat')
      return (await documentActions(editor)).filter((id) => id === ACTION).length
    }, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.agent_questions', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(async () => {
    await openDocument(editor, team, target, 'requirements')
    await expectDocumentAction(editor, 'agent.chat')
    return (await documentActions(editor)).filter((id) => id === ACTION).length
  }, { timeout: 90_000, intervals: [2_000] }).toBe(1)

  // the project's copy of Quick design Q&A deleted: the request alone, no skill chosen
  const designCopy = copies.find((s) => s.source === 'builtin/quick-design-qa')!
  await clientOf(team).call('specs.skills.delete', { params: { ...params, documentId: designCopy.id } })
  await editor.reload()
  await openDocument(editor, team, target, 'design')
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(DESIGN_REQUEST)
  await expect(drawer(editor).locator('[data-chat-skill]')).toHaveCount(0)
})
